import { createServer, type Socket } from 'node:net'
import { existsSync } from 'node:fs'
import { LEGACY_PIPE_PATH, PIPE_PATH, LineDecoder, encode, type ClientMessage, type HostMessage } from './protocol.js'
import { isPipeAlive } from './legacyHost.js'
import { PtyPool } from './ptyPool.js'
import { listOffDuty, listWebSessions, pruneOffDuty, removeOffDuty, removeWebSession, renameSessionId, returnFromOffDuty } from './hq.js'
import { latestClearedId, type ClearEdges } from './sessionSwitch.js'
import { setupFileLog } from './runtime.js'

setupFileLog()
const pool = new PtyPool()
const clients = new Set<Socket>()
/** restart 요청 때의 종료 코드. 0 은 "의도한 중지" 라 트레이가 다시 띄우지 않는다 */
const RESTART_EXIT_CODE = 2
/** 퇴근 기록 정리 주기. 팀장이 정리한 팀원(released)은 6시간 보관이라 시작·종료 때만 정리하면 오래 남는다 */
const PRUNE_INTERVAL_MS = 60_000
/** `/clear` 로 바뀐 세션 ID 를 pid 기록에서 보는 주기 (ptyPool.syncSessionIds) */
const SESSION_ID_SYNC_MS = 1_000

function send(socket: Socket, message: HostMessage): void {
  if (!socket.destroyed) socket.write(encode(message))
}

function broadcast(message: HostMessage): void {
  for (const client of clients) send(client, message)
}

pool.on('output', (sessionId: string, data: string) => broadcast({ type: 'output', sessionId, data }))
pool.on('exit', (sessionId: string, exitCode: number) => {
  console.log(`exit ${sessionId} code=${exitCode}`)
  broadcast({ type: 'exit', sessionId, exitCode })
})
pool.on('rename', ({ from, to }: { from: string; to: string }) => {
  console.log(`세션 ID 바뀜 (/clear) ${from} → ${to}`)
  broadcast({ type: 'rename', from, to })
})
/** 호스트 시작 시각. 서버가 "시작 뒤 호스트 코드가 바뀌었다" 표시에 쓴다 (server/src/sourceStatus.ts) */
const STARTED_AT = Date.now() - process.uptime() * 1000

function sessionsMessage(): HostMessage {
  return { type: 'sessions', sessions: pool.list(), startedAt: STARTED_AT }
}

pool.on('change', () => broadcast(sessionsMessage()))

function handle(socket: Socket, message: ClientMessage): void {
  switch (message.type) {
    case 'list':
      send(socket, sessionsMessage())
      return
    case 'spawn':
      try {
        pool.spawn(message)
        console.log(`spawn ${message.sessionId} cwd=${message.cwd}`)
      } catch (error) {
        console.error(`spawn 실패 ${message.sessionId}`, error)
        send(socket, { type: 'error', sessionId: message.sessionId, message: String(error) })
      }
      return
    case 'attach': {
      const data = pool.snapshot(message.sessionId)
      if (data === null) {
        send(socket, { type: 'error', sessionId: message.sessionId, message: 'Session not found' })
        return
      }
      send(socket, { type: 'snapshot', sessionId: message.sessionId, data })
      return
    }
    case 'input':
      pool.write(message.sessionId, message.data)
      return
    case 'resize':
      pool.resize(message.sessionId, message.cols, message.rows)
      return
    case 'kill':
      pool.kill(message.sessionId, message.isReleased ? 'released' : 'dismissed')
      return
    case 'resume':
      resumeOffDuty(socket, message.sessionId)
      return
    case 'restart-session':
      try {
        pool.restart(message.sessionId, message.extraArgs, message.isShellReapOff)
        console.log(`restart-session ${message.sessionId}`)
      } catch (error) {
        console.error(`restart-session 실패 ${message.sessionId}`, error)
        send(socket, { type: 'error', sessionId: message.sessionId, message: String(error) })
      }
      return
    case 'forget':
      try {
        if (removeOffDuty(message.sessionId)) console.log(`퇴근 기록 지움 ${message.sessionId}`)
      } catch (error) {
        console.error(`hq.json 기록 실패 (퇴근 기록 지우기 ${message.sessionId})`, error)
        send(socket, { type: 'error', sessionId: message.sessionId, message: String(error) })
      }
      // 서버는 sessions 를 받으면 hq.json 을 다시 읽어 목록을 보낸다
      broadcast(sessionsMessage())
      return
    case 'restart':
      // 웹 세션은 호스트와 함께 끊기고, 다시 뜰 때 webSessions 를 --resume 한다
      console.log(`restart 요청 → 종료 코드 ${RESTART_EXIT_CODE} 로 나감 (트레이 앱이 다시 띄움)`)
      setTimeout(() => process.exit(RESTART_EXIT_CODE), 100)
      return
  }
}

const server = createServer((socket) => {
  clients.add(socket)
  const decoder = new LineDecoder()
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    for (const message of decoder.push(chunk)) handle(socket, message as ClientMessage)
  })
  socket.on('close', () => clients.delete(socket))
  socket.on('error', () => clients.delete(socket))
  send(socket, sessionsMessage())
})

/** 퇴근 기록의 cwd·extraArgs 그대로 --resume 하고 기록을 webSessions 로 되돌린다. 폴더·팀장 확인은 서버가 한다 */
function resumeOffDuty(socket: Socket, sessionId: string): void {
  try {
    const record = listOffDuty().find((r) => r.sessionId === sessionId)
    if (!record) throw new Error('No off-duty record')
    pool.spawn({ sessionId, cwd: record.cwd, resume: true, extraArgs: record.extraArgs, isShellReapOff: record.isShellReapOff === true })
    console.log(`resume (퇴근 기록) ${sessionId} cwd=${record.cwd}`)
  } catch (error) {
    console.error(`resume 실패 ${sessionId}`, error)
    send(socket, { type: 'error', sessionId, message: String(error) })
    return
  }
  // 띄운 뒤에 옮긴다. 실패하면 세션은 돌지만 기록이 퇴근에 남는다 (끝날 때 webSessions 에 없어 그대로)
  try {
    returnFromOffDuty(sessionId)
  } catch (error) {
    console.error(`hq.json 기록 실패 (퇴근 → webSessions ${sessionId})`, error)
  }
}

/** 지난번 호스트가 살려 두던 웹 세션을 --resume 으로 되살린다 */
function resumeWebSessions(): void {
  // hq.json 이 깨져 있으면 던진다. 호스트는 살려 두고 기록은 건드리지 않는다
  let records
  try {
    records = listWebSessions()
  } catch (error) {
    console.error('resume 전부 건너뜀 (hq.json 을 읽을 수 없음)', error)
    return
  }
  const clearEdges = new Map<string, ClearEdges>()
  for (const record of records) {
    if (!existsSync(record.cwd)) {
      console.log(`resume 건너뜀 (폴더 없음) ${record.sessionId} ${record.cwd}`)
      try {
        removeWebSession(record.sessionId)
      } catch (error) {
        console.error(`hq.json 기록 실패 (삭제 ${record.sessionId})`, error)
      }
      continue
    }
    // 꺼져 있던 사이(옛 호스트 코드 때 포함) `/clear` 로 바뀐 ID 면 새 ID 로 resume 한다. 옛 ID 로 resume 하면 /clear 전 대화로 돌아간다
    const sessionId = followClearedId(record.sessionId, clearEdges)
    try {
      pool.spawn({ sessionId, cwd: record.cwd, resume: true, extraArgs: record.extraArgs, isShellReapOff: record.isShellReapOff === true })
      console.log(`resume ${sessionId} cwd=${record.cwd}`)
    } catch (error) {
      console.error(`resume 실패 ${record.sessionId}`, error)
    }
  }
}

/** jsonl 의 `/clear` 사슬 끝 ID. 다르면 hq.json 을 바꾼다 — 못 바꾸면 옛 ID 그대로 (기록과 키가 어긋나면 끝날 때 기록을 못 찾는다) */
function followClearedId(sessionId: string, cache: Map<string, ClearEdges>): string {
  const latest = latestClearedId(sessionId, undefined, cache)
  if (latest === sessionId) return sessionId
  try {
    if (!renameSessionId(sessionId, latest)) return sessionId
  } catch (error) {
    console.error(`hq.json 기록 실패 (세션 ID 바꾸기 ${sessionId} → ${latest})`, error)
    return sessionId
  }
  console.log(`세션 ID 바뀜 (/clear, jsonl) ${sessionId} → ${latest}`)
  return latest
}

/** 정리가 hq.json 오류로 실패하는 중. 1분마다 도므로 실패·복구로 바뀔 때만 로그를 남긴다 */
let isPruneFailing = false

/** 보관 기간이 지난 퇴근 기록을 지운다 (시작 때·1분마다. 세션이 끝날 때도 ptyPool 이 한다) */
function pruneExpiredOffDuty(): void {
  let expired: string[]
  try {
    expired = pruneOffDuty()
  } catch (error) {
    if (!isPruneFailing) console.error('hq.json 기록 실패 (퇴근 기록 정리)', error)
    isPruneFailing = true
    return
  }
  if (isPruneFailing) console.log('퇴근 기록 정리 복구')
  isPruneFailing = false
  if (!expired.length) return
  console.log(`퇴근 기록 보관 기간 지남, 지움: ${expired.join(', ')}`)
  // 서버는 sessions 를 받으면 hq.json 을 다시 읽어 목록을 보낸다
  broadcast(sessionsMessage())
}

// 옛 이름의 호스트가 떠 있으면 뜨지 않는다 — pipe 이름이 달라 둘 다 떠서 같은 웹 세션을 두 번 resume 한다.
// 종료 코드 0 은 "의도한 중지" 라 트레이가 다시 띄우지 않는다
void isPipeAlive(LEGACY_PIPE_PATH).then((isLegacyAlive) => {
  if (isLegacyAlive) {
    console.error(`옛 호스트(${LEGACY_PIPE_PATH})가 떠 있어 뜨지 않고 끝냄. 옛 트레이를 Quit 한 뒤 다시 켠다`)
    process.exit(0)
  }
  server.listen(PIPE_PATH, () => {
    console.log(`Pray host listening on ${PIPE_PATH}`)
    pruneExpiredOffDuty()
    setInterval(pruneExpiredOffDuty, PRUNE_INTERVAL_MS)
    resumeWebSessions()
    setInterval(() => pool.syncSessionIds(), SESSION_ID_SYNC_MS)
  })
})
