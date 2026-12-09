import { EventEmitter } from 'node:events'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import * as pty from 'node-pty'
import { RingBuffer } from './ringBuffer.js'
import type { HostSession } from './protocol.js'
import { addWebSession, discardWebSession, listWebSessions, moveToOffDuty, pruneOffDuty, renameSessionId, setWebSessionArgs, type OffDutyReason } from './hq.js'
import { pidRecordSessionId } from './sessionSwitch.js'
import { getArg } from './runtime.js'
import { dataDir } from './dataDir.js'
import { focusDirOf, isInFocusDir } from './focusZone.js'

const RING_LIMIT = 200_000
/** 작업 스케줄러 환경에는 사용자 PATH 가 없을 수 있어 설치 스크립트가 `--claude=<exe>` 로 넘긴다 */
const CLAUDE_COMMAND = getArg('claude') ?? process.env.PRAY_CLAUDE ?? 'claude.exe'
/** 웹 세션에만 불러오는 저장소의 mod (입력칸 제안을 서버로 보낸다). 절대 경로 */
/** 웹 세션에 불러올 mod 폴더. 설치판 트레이는 앱 리소스의 mod 를 PRAY_APP_MOD_DIR 로 준다 (없으면 저장소 mod) */
const MOD_DIR = process.env.PRAY_APP_MOD_DIR ?? join(import.meta.dirname, '..', '..', 'mod')
/** 1 이면 claude 가 메모리가 모자랄 때 백그라운드 shell 을 거두지 않는다 (웹 세션 기록 isShellReapOff) */
export const SHELL_REAP_OFF_ENV = 'CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP'

/**
 * 호스트가 Claude 세션 안에서 실행됐을 때 상속되는 변수.
 * CLAUDE* 를 남겨두면 자식 claude 가 중첩 실행으로 판단해 종료하고, NO_COLOR 를 남겨두면 색 없이 렌더링한다.
 * mod 폴더(CLAUDE_CODE_PLUGIN_DIRS)·shell 거두기 끄기(isShellReapOff)는 CLAUDE* 를 지운 뒤에 넣는다 (호스트가 물려받은 같은 변수는 지워진다)
 */
function childEnv(sessionId: string, isShellReapOff: boolean): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_') || key === 'NO_COLOR') continue
    // 설치판 트레이가 호스트·서버에만 주는 값. claude 가 띄우는 명령(시험 서버·electron 등)으로 새면 앱 리소스를 쓰거나 electron 이 node 로 돈다
    if (key.startsWith('PRAY_APP_') || key === 'ELECTRON_RUN_AS_NODE') continue
    env[key] = value
  }
  env.PRAY_SESSION = sessionId
  env.CLAUDE_CODE_PLUGIN_DIRS = MOD_DIR
  if (isShellReapOff) env[SHELL_REAP_OFF_ENV] = '1'
  return env
}

const projectsDir = join(homedir(), '.claude', 'projects')

/** `~/.claude/projects/<프로젝트>/<id>.jsonl` 이 있는지. 대화가 한 번도 없던 세션은 없고 resume 할 수 없다 */
function transcriptExists(sessionId: string): boolean {
  try {
    return readdirSync(projectsDir).some((name) => existsSync(join(projectsDir, name, `${sessionId}.jsonl`)))
  } catch {
    return false
  }
}

/** kill 요청의 퇴근 이유. released = 팀장이 정리한 팀원(team_dismiss), dismissed = 그 밖(화면 종료 버튼) */
export type KillReason = 'dismissed' | 'released'

/**
 * 끝난 웹 세션의 퇴근 이유. null 이면 기록 없이 지운다 — 다시 출근(resume)할 수 없거나(jsonl 없음),
 * Focus Zone 전용 폴더(`isFocus`, 쓰고 버리는 세션)라서. kill 은 종료 코드 1 로 끝나서(실측) 코드가 아니라 kill 요청 여부로 정리됨을 가린다. /exit 는 0
 */
export function offDutyReason(end: {
  killReason: KillReason | null
  exitCode: number | null
  hasTranscript: boolean
  isFocus?: boolean
}): OffDutyReason | null {
  if (!end.hasTranscript || end.isFocus) return null
  if (end.killReason) return end.killReason
  return end.exitCode === 0 ? 'exit' : 'error'
}

/** cwd 가 Focus Zone 전용 폴더(`~/.claude/pray/focus`) 자신이거나 그 아래인지 */
function isFocusCwd(cwd: string | null): boolean {
  return cwd !== null && isInFocusDir(cwd, focusDirOf(dataDir()))
}

/** webSessions 기록의 cwd (프로세스 없이 기록만 남은 세션의 kill 용). 없거나 hq.json 을 못 읽으면 null */
function recordedCwd(sessionId: string): string | null {
  try {
    return listWebSessions().find((s) => s.sessionId === sessionId)?.cwd ?? null
  } catch {
    return null
  }
}

/** hq.json 이 깨져 있으면 hq 함수가 던진다. 호스트가 죽으면 웹 세션이 전부 끊기므로 로그만 남기고 넘어간다 (기록은 그대로) */
function updateHq(what: string, update: () => void): void {
  try {
    update()
  } catch (error) {
    console.error(`hq.json 기록 실패 (${what})`, error)
  }
}

interface Entry {
  /** 지금 세션 ID (map 의 키). `/clear` 하면 같은 프로세스가 새 ID 로 바뀌어 syncSessionIds 가 바꾼다 */
  sessionId: string
  /** 띄울 때 넘긴 세션 ID (= 자식 env PRAY_SESSION. mod 가 서버에 보내는 키라 `/clear` 뒤에도 그대로다) */
  launchId: string
  pty: pty.IPty
  ring: RingBuffer
  cwd: string
  /** kill 요청으로 끝나는 중이면 그 퇴근 이유 */
  killReason: KillReason | null
  /** 다시 띄우는 중(restart)이면 새 인자. onExit 가 퇴근으로 옮기지 않고 이 인자로 --resume 한다 (kill 요청이 오면 kill 이 이긴다) */
  restartArgs: string[] | null
  /** 지금 띄운 값. restart 하면 다음에 띄울 값으로 바뀐다 */
  isShellReapOff: boolean
}

export interface SpawnOptions {
  sessionId: string
  cwd: string
  prompt?: string
  resume?: boolean
  /** claude 에 추가로 넘길 인자 (--name, --permission-mode, --mcp-config 등) */
  extraArgs?: string[]
  /** pty 크기. 다시 띄울 때(restart) 앞 pty 크기를 잇는다 — 화면 터미널 탭은 자기 크기가 바뀌기 전엔 resize 를 다시 보내지 않는다 */
  cols?: number
  rows?: number
  /** env CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1 로 띄운다 (웹 세션 기록 isShellReapOff) */
  isShellReapOff?: boolean
}

/** `/clear` 로 세션 ID 가 바뀐 것 하나 */
export interface SessionRename {
  from: string
  to: string
}

/** 이벤트: output(sessionId, data), exit(sessionId, exitCode), rename(SessionRename), change() */
export class PtyPool extends EventEmitter {
  private entries = new Map<string, Entry>()
  /** 바꾸지 않기로 한 `옛>새` (로그를 1초마다 남기지 않게) */
  private skippedRenames = new Set<string>()
  private readonly hasTranscript: (sessionId: string) => boolean

  constructor(hasTranscript = transcriptExists) {
    super()
    this.hasTranscript = hasTranscript
  }

  list(): HostSession[] {
    return [...this.entries].map(([sessionId, entry]) => ({ sessionId, cwd: entry.cwd, pid: entry.pty.pid, launchId: entry.launchId }))
  }

  has(sessionId: string): boolean {
    return this.entries.has(sessionId)
  }

  spawn({ sessionId, cwd, prompt, resume, extraArgs = [], cols = 120, rows = 30, isShellReapOff = false }: SpawnOptions): void {
    if (this.entries.has(sessionId)) throw new Error(`Already running: ${sessionId}`)
    const args = resume ? ['--resume', sessionId] : ['--session-id', sessionId]
    // --mcp-config 는 값을 여러 개 받아서 첫 지시를 뒤에 두면 설정 파일 이름으로 읽고 claude 가 종료된다
    if (prompt) args.push(prompt)
    args.push(...extraArgs)

    const child = pty.spawn(CLAUDE_COMMAND, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env: childEnv(sessionId, isShellReapOff),
    })
    const ring = new RingBuffer(RING_LIMIT)
    const entry: Entry = { sessionId, launchId: sessionId, pty: child, ring, cwd, killReason: null, restartArgs: null, isShellReapOff }
    this.entries.set(sessionId, entry)
    if (!resume) {
      const record = { sessionId, cwd, createdAt: new Date().toISOString(), extraArgs: extraArgs.length ? extraArgs : undefined, isShellReapOff: isShellReapOff || undefined }
      updateHq(`추가 ${sessionId}`, () => addWebSession(record))
    }

    // `/clear` 뒤에는 entry.sessionId 가 새 ID 다 (syncSessionIds)
    child.onData((data) => {
      ring.push(data)
      this.emit('output', entry.sessionId, data)
    })
    child.onExit(({ exitCode }) => {
      const id = entry.sessionId
      this.entries.delete(id)
      const restartArgs = entry.killReason ? null : entry.restartArgs
      if (restartArgs) {
        this.resumeAfterRestart(id, entry, restartArgs)
      } else {
        // 호스트 자체가 죽을 때는 여기가 돌지 않아 기록이 webSessions 에 남는다 (휴식 → 다음 호스트가 resume)
        const hasTranscript = this.hasTranscript(id)
        const isFocus = isFocusCwd(entry.cwd)
        this.recordEnd(id, offDutyReason({ killReason: entry.killReason, exitCode, hasTranscript, isFocus }), exitCode)
      }
      this.emit('exit', id, exitCode)
      this.emit('change')
    })
    this.emit('change')
  }

  snapshot(sessionId: string): string | null {
    return this.entries.get(sessionId)?.ring.toString() ?? null
  }

  write(sessionId: string, data: string): void {
    this.entries.get(sessionId)?.pty.write(data)
  }

  resize(sessionId: string, cols: number, rows: number): void {
    if (cols < 2 || rows < 2) return
    try {
      this.entries.get(sessionId)?.pty.resize(cols, rows)
    } catch {
      // claude 가 끝난 뒤 onExit 전에 오면 node-pty 가 던진다. 꺼진 세션 하나로 호스트가 죽으면 웹 세션이 전부 끊긴다
    }
  }

  /** 기록은 onExit 가 reason 퇴근으로 옮긴다. 프로세스 없이 기록만 남은 세션(휴식)은 바로 옮긴다 */
  kill(sessionId: string, reason: KillReason = 'dismissed'): void {
    const entry = this.entries.get(sessionId)
    if (!entry) {
      const hasTranscript = this.hasTranscript(sessionId)
      const isFocus = isFocusCwd(recordedCwd(sessionId))
      this.recordEnd(sessionId, offDutyReason({ killReason: reason, exitCode: null, hasTranscript, isFocus }), null)
      return
    }
    entry.killReason = reason
    entry.pty.kill()
  }

  /**
   * 근무 중인 웹 세션을 extraArgs 를 바꿔 다시 띄운다 (모델·effort 바꾸기). webSessions 기록을 먼저 바꾸고 claude 를 끄면
   * onExit 가 퇴근으로 옮기지 않고 그 인자로 --resume 한다. 프로세스가 없거나(휴식·퇴근) 끝나는 중이거나 기록이 없으면 던지고
   * 아무것도 바꾸지 않는다 (hq.json 을 못 쓰면 그 오류도 던진다 — 기록이 옛 인자인 채 끄면 다음 호스트가 옛 인자로 resume 한다).
   * 다시 띄우는 중에 또 오면 기록·인자만 새것으로 바꾼다 (이미 끄는 중이다).
   * isShellReapOff 를 빼면(모델 바꾸기·그냥 다시 띄우기) 지금 값 그대로 다시 띄운다
   */
  restart(sessionId: string, extraArgs: string[], isShellReapOff?: boolean): void {
    const entry = this.entries.get(sessionId)
    if (!entry) throw new Error(`Not running: ${sessionId}`)
    if (entry.killReason) throw new Error(`Ending: ${sessionId}`)
    const nextShellReapOff = isShellReapOff ?? entry.isShellReapOff
    if (!setWebSessionArgs(sessionId, extraArgs, nextShellReapOff)) throw new Error(`No web session record: ${sessionId}`)
    const isRestarting = entry.restartArgs !== null
    entry.restartArgs = extraArgs
    entry.isShellReapOff = nextShellReapOff
    if (!isRestarting) entry.pty.kill()
  }

  /**
   * `/clear` 로 세션 ID 가 바뀐 프로세스를 따라간다: pid 기록(`~/.claude/sessions/<pid>.json`)의 sessionId 가 키와 다르면
   * hq.json 의 그 ID 를 모두 새 ID 로 바꾸고(renameSessionId) 키를 바꾼다. 새 ID 가 이미 다른 세션이면 건너뛴다.
   * hq.json 을 못 쓰면 키도 그대로 두고 다음 회차에 다시 한다 (키만 바꾸면 끝날 때 기록을 못 찾는다). 끝나는 중인 세션은 건너뛴다
   */
  syncSessionIds(readSessionId: (pid: number) => string | null = pidRecordSessionId): SessionRename[] {
    const renames: SessionRename[] = []
    for (const [from, entry] of [...this.entries]) {
      if (entry.killReason || entry.restartArgs) continue
      const to = readSessionId(entry.pty.pid)
      if (!to || to === from || this.entries.has(to)) continue
      try {
        if (!renameSessionId(from, to)) {
          // 웹 세션 기록이 없거나 새 ID 가 이미 다른 기록(퇴근 세션 등)이다. 키만 바꾸면 기록과 어긋나서 그대로 둔다
          if (!this.skippedRenames.has(`${from}>${to}`)) console.error(`세션 ID 를 바꾸지 않음 (기록 없음·새 ID 기록 있음) ${from} → ${to}`)
          this.skippedRenames.add(`${from}>${to}`)
          continue
        }
      } catch (error) {
        console.error(`hq.json 기록 실패 (세션 ID 바꾸기 ${from} → ${to})`, error)
        continue
      }
      this.entries.delete(from)
      entry.sessionId = to
      this.entries.set(to, entry)
      renames.push({ from, to })
    }
    for (const rename of renames) this.emit('rename', rename)
    if (renames.length) this.emit('change')
    return renames
  }

  /** restart 로 끈 claude 를 같은 폴더·pty 크기·새 인자로 --resume 한다. 띄우지 못하면 claude 가 오류로 끝난 것과 같게 퇴근(error)으로 옮긴다 */
  private resumeAfterRestart(sessionId: string, entry: Entry, extraArgs: string[]): void {
    try {
      this.spawn({ sessionId, cwd: entry.cwd, resume: true, extraArgs, cols: entry.pty.cols, rows: entry.pty.rows, isShellReapOff: entry.isShellReapOff })
      console.log(`restart → resume ${sessionId}`)
    } catch (error) {
      console.error(`restart 뒤 resume 실패 ${sessionId}`, error)
      const hasTranscript = this.hasTranscript(sessionId)
      const isFocus = isFocusCwd(entry.cwd)
      this.recordEnd(sessionId, offDutyReason({ killReason: null, exitCode: null, hasTranscript, isFocus }), null)
    }
  }

  /** 끝난 웹 세션을 퇴근 기록으로 옮기거나(reason) 기록 없이 지우고(null), 보관 기간이 지난 퇴근 기록을 정리한다 */
  private recordEnd(sessionId: string, reason: OffDutyReason | null, exitCode: number | null): void {
    updateHq(`퇴근 ${sessionId}`, () => {
      if (reason === null) discardWebSession(sessionId)
      else moveToOffDuty(sessionId, { endedAt: new Date().toISOString(), reason, exitCode })
    })
    updateHq('퇴근 기록 정리', () => {
      const expired = pruneOffDuty()
      if (expired.length) console.log(`퇴근 기록 보관 기간 지남, 지움: ${expired.join(', ')}`)
    })
  }
}
