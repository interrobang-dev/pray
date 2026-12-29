import { open, readdir, stat, type FileHandle } from 'node:fs/promises'
import { constants } from 'node:buffer'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import type { AskQuestion, HookStatus, Session, SessionStatus, Shell } from './types.js'
import type { HookState } from './hookState.js'
import {
  applyTranscriptRecord,
  copyTranscriptState,
  newTranscriptState,
  parseRecord,
  summaryOf,
  type TranscriptState,
  type TranscriptSummary,
  type TurnOutcome,
} from './transcript.js'
import {
  applyBackgroundRecord,
  copyBackgroundState,
  hasWakingTask,
  newBackgroundState,
  runningBackgroundTasksOf,
  runningShellsOf,
  shellsOf,
  type BackgroundState,
  type BackgroundTask,
  type ShellRecord,
} from './shells.js'
import { turnEndStatus, type TurnEndFacts } from './turnEnd.js'
import { isResting } from './rest.js'
import { readLiveSessions, type ClaudeActivity, type LiveSession } from './liveSessions.js'
import { modelSettingOf } from './memberModel.js'
import { claudeUpdateOf, installedClaudeVersion } from './claudeVersion.js'
import { partOfSession, roleOf, teamOf, type Team } from '@pray/host/team'
import type { OffDutyRecord, SessionCharacter, SessionGender, WebSessionRecord } from '@pray/host/hq'

const claudeDir = join(homedir(), '.claude')
export const projectsDir = join(claudeDir, 'projects')
const sessionsDir = join(claudeDir, 'sessions')

/** jsonl 한 번 읽어 세션 목록에 쓰는 것: 요약, 지금 도는 백그라운드 shell(Session.shells)과 백그라운드 작업 전부(shell·MCP·에이전트, waiting 판정) */
export interface TranscriptAnalysis {
  summary: TranscriptSummary
  shells: Shell[]
  /** 끝난 것까지 전부 (출력 파일 경로 포함. shell 출력 API 용이라 화면에 내보내지 않는다) */
  shellRecords: ShellRecord[]
  backgroundTasks: BackgroundTask[]
}

/** 덧붙은 것만 읽을 때 앞부분이 그대로인지(다른 파일로 바뀌지 않았는지) 보려고 같이 다시 읽는, 지난번에 넣은 끝 바로 앞 바이트 수 */
const GUARD_BYTES = 256
/** 한 번에 읽는 바이트. 조각 사이에 이벤트 루프가 돈다 (처음 읽는 큰 jsonl 이 다른 요청을 오래 막지 않게) */
export const READ_CHUNK_BYTES = 4 * 1024 * 1024
const NEWLINE = 0x0a
/** 끝에서 거꾸로 읽을 때 한 번에 읽는 바이트 (줄 해석까지 한 조각씩이라 앞으로 읽기보다 작게 둔다) */
const BACKWARD_CHUNK_BYTES = 1024 * 1024
/** readSince 가 처음 읽는 끝부분. 큰 세션에서는 20분 남짓일 때도 있어(도구 결과·그림) 모자라면 4배씩 늘린다 */
const SINCE_TAIL_BYTES = 16 * 1024 * 1024
/** 문자열 하나로 읽을 수 있는 크기 (읽는 사이 덧붙을 여유를 뺀다) */
const MAX_TEXT_BYTES = constants.MAX_STRING_LENGTH - 16 * 1024 * 1024

interface CachedSummary {
  /** 읽기 직전 stat 값 (파일이 읽는 사이 줄었으면 실제로 읽은 끝) */
  size: number
  mtimeMs: number
  /** 끝난 줄(줄바꿈까지)만 상태에 넣은 바이트 수. 그 뒤(덜 쓰였을 수 있는 마지막 줄)는 다음 번에 다시 읽는다 */
  committedBytes: number
  /** committedBytes 바로 앞 최대 GUARD_BYTES 바이트 (복사본) */
  guard: Buffer
  transcript: TranscriptState
  background: BackgroundState
  analysis: TranscriptAnalysis
}

/** 끝부분을 어떤 시각까지 거슬러 읽은 것. isCovered = 그 시각 뒤의 줄이 다 들어 있다 */
export interface TranscriptSince {
  text: string
  isCovered: boolean
}

/** 첫 claude 응답 줄이 sinceMs 보다 앞인지 (jsonl 은 시간순으로 덧붙는다. 대기 메시지 첨부의 시각은 보낸 때라 보지 않는다) */
function startsBefore(text: string, sinceMs: number): boolean {
  for (let start = 0; start < text.length; ) {
    const newline = text.indexOf('\n', start)
    const end = newline < 0 ? text.length : newline
    const line = text.slice(start, end)
    start = end + 1
    if (!line.includes('"assistant"')) continue
    const record = parseRecord(line)
    if (record?.type !== 'assistant' || typeof record.timestamp !== 'string') continue
    return Date.parse(record.timestamp) < sinceMs
  }
  return false
}

/**
 * 파일의 [start, end) 를 조각으로 읽어 끝난 줄마다 onLine. guard = start 바로 앞 최대 GUARD_BYTES 바이트.
 * 반환: 마지막 줄바꿈 다음 위치(committedBytes)와 그 바로 앞 guard, 그 뒤 남은 바이트, 실제로 읽은 끝
 */
export async function readLines(
  handle: FileHandle,
  start: number,
  end: number,
  guard: Buffer,
  chunkBytes: number,
  onLine: (line: string) => void,
): Promise<{ committedBytes: number; guard: Buffer; tail: Buffer; readEnd: number }> {
  let position = start
  /** 아직 줄바꿈을 못 본 앞 조각들 (한 줄이 조각보다 길 수 있다) */
  let pending: Buffer[] = []
  let committedBytes = start
  while (position < end) {
    const chunk = Buffer.alloc(Math.min(chunkBytes, end - position))
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, position)
    if (bytesRead === 0) break
    const bytes = chunk.subarray(0, bytesRead)
    position += bytesRead
    const lastNewline = bytes.lastIndexOf(NEWLINE)
    if (lastNewline < 0) {
      pending.push(bytes)
      continue
    }
    // 줄바꿈은 UTF-8 여러 바이트 글자 안에 나오지 않아 줄바꿈 바이트로 잘라 풀면 글자가 깨지지 않는다
    const finished = Buffer.concat([...pending, bytes.subarray(0, lastNewline + 1)])
    for (const line of finished.toString('utf8', 0, finished.length - 1).split('\n')) onLine(line)
    // 복사한다 (subarray 는 읽은 조각 전체를 붙잡는다)
    guard = Buffer.from(Buffer.concat([guard, finished.subarray(-GUARD_BYTES)]).subarray(-GUARD_BYTES))
    committedBytes = position - bytesRead + lastNewline + 1
    pending = [Buffer.from(bytes.subarray(lastNewline + 1))]
  }
  return { committedBytes, guard, tail: Buffer.concat(pending), readEnd: position }
}

/**
 * 파일의 [0, end) 를 조각으로 끝에서부터 거꾸로 읽어 줄마다 onLine (줄바꿈 제외, 빈 줄 포함). onLine 이 true 면 멈춘다.
 * 조각 버퍼 하나를 돌려 써 메모리가 조각(보다 긴 줄이면 그 줄) 크기에 머문다 — 그래서 line 은 onLine 안에서만 쓴다
 */
export async function readLinesBackward(handle: FileHandle, end: number, chunkBytes: number, onLine: (line: Buffer) => boolean): Promise<void> {
  const buffer = Buffer.alloc(Math.min(chunkBytes, end))
  /** 아직 줄의 처음을 못 본 뒤 조각들 (한 줄이 조각보다 길 수 있다) */
  let pending: Buffer[] = []
  for (let position = end; position > 0; ) {
    const start = Math.max(0, position - chunkBytes)
    const { bytesRead } = await handle.read(buffer, 0, position - start, start)
    const bytes = buffer.subarray(0, bytesRead)
    position = start
    let lineEnd = bytes.length
    let newline = bytes.lastIndexOf(NEWLINE)
    while (newline >= 0) {
      const head = bytes.subarray(newline + 1, lineEnd)
      const line = pending.length > 0 ? Buffer.concat([head, ...pending]) : head
      pending = []
      if (onLine(line)) return
      lineEnd = newline
      newline = lineEnd > 0 ? bytes.lastIndexOf(NEWLINE, lineEnd - 1) : -1
    }
    // 복사한다 (버퍼는 다음 조각이 덮어쓴다)
    if (lineEnd > 0) pending.unshift(Buffer.from(bytes.subarray(0, lineEnd)))
  }
  if (pending.length > 0) onLine(Buffer.concat(pending))
}

/**
 * 세션 jsonl 의 경로와 요약·백그라운드 shell 을 서버 메모리에 둔다. 세션 목록은 5초마다 다시 만드는데
 * 끝난 세션의 파일은 바뀌지 않으므로, 크기·수정 시각이 그대로면 다시 읽지 않고 재사용한다.
 * 일하는 세션의 jsonl 은 계속 덧붙고 수백 MB 가 되기도 해서, 커졌고 지난번 끝 바로 앞 바이트(GUARD_BYTES)가 그대로면
 * 덧붙은 바이트만 읽어 줄 단위 중간 상태(TranscriptState·BackgroundState)에 이어서 넣는다. 줄었거나 앞이 바뀌었으면 처음부터 읽는다.
 * 덜 쓰인 마지막 줄은 상태에 넣지 않고, 해석이 되면 상태 복사본에 넣어 결과만 만든다 (전체를 한 번에 해석한 것과 같다).
 * 크기·수정 시각이 같은데 내용만 바뀐 파일은 모른다 (jsonl 은 덧붙기만 한다)
 */
export class TranscriptCache {
  private readonly projectsDir: string
  /** 세션 ID → jsonl 경로. 찾은 것만 둔다 (새 세션은 잠시 뒤 파일이 생긴다) */
  private readonly paths = new Map<string, string>()
  /** jsonl 경로 → 읽기 직전의 크기·수정 시각과 그때까지의 중간 상태·결과 */
  private readonly summaries = new Map<string, CachedSummary>()
  /** jsonl 경로 → 읽는 중인 작업. 같은 파일을 동시에 읽으면 같은 줄이 상태에 두 번 들어가서 끝나기를 기다린다 */
  private readonly updating = new Map<string, Promise<unknown>>()

  private readonly readChunkBytes: number

  /** readChunkBytes 는 테스트가 줄보다 작은 조각을 시험하려고 준다 */
  constructor(projectsDir: string, readChunkBytes = READ_CHUNK_BYTES) {
    this.projectsDir = projectsDir
    this.readChunkBytes = readChunkBytes
  }

  /**
   * start 바이트부터 끝까지. 없으면 null. 파일 전체는 512MB(V8 문자열 한계)를 넘으면 문자열로 못 읽어, 덧붙은 끝만 보면 되는 곳은 이것을 쓴다.
   * start 가 줄·글자 중간이면 그 잘린 첫 줄은 버린다
   */
  async readFrom(sessionId: string, start: number): Promise<string | null> {
    const found = await this.locate(sessionId)
    if (!found) return null
    try {
      const handle = await open(found.path, 'r')
      try {
        // 한 바이트 앞부터 읽어 그것이 줄바꿈이면 start 가 줄의 처음이다
        const from = Math.max(0, start - 1)
        const buffer = Buffer.alloc(Math.max(0, found.stats.size - from))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, from)
        const bytes = buffer.subarray(0, bytesRead)
        if (start <= 0) return bytes.toString('utf8')
        const newline = bytes.indexOf(NEWLINE)
        return newline < 0 ? '' : bytes.toString('utf8', newline + 1)
      } finally {
        await handle.close()
      }
    } catch {
      this.forget(sessionId)
      return null
    }
  }

  /**
   * 끝에서부터 sinceMs 뒤의 줄이 다 들어올 때까지 읽은 글. 없거나 못 읽으면 null.
   * 문자열 한계까지 읽어도 못 미치면 isCovered false. 크기 인자는 테스트가 작은 파일로 경계를 보려고 준다
   */
  async readSince(sessionId: string, sinceMs: number, tailBytes = SINCE_TAIL_BYTES, maxBytes = MAX_TEXT_BYTES): Promise<TranscriptSince | null> {
    const file = await this.file(sessionId)
    if (!file) return null
    for (let bytes = tailBytes; ; bytes *= 4) {
      const start = Math.max(0, file.size - Math.min(bytes, maxBytes))
      const text = await this.readFrom(sessionId, start)
      if (text === null) return null
      const isCovered = start === 0 || startsBefore(text, sinceMs)
      if (isCovered || bytes >= maxBytes) return { text, isCovered }
    }
  }

  /** 끝에서부터 줄마다 onLine (true 면 멈춤, readLinesBackward). 없거나 도중에 못 읽으면 false. chunkBytes 는 테스트가 경계를 보려고 준다 */
  async readBackward(sessionId: string, onLine: (line: Buffer) => boolean, chunkBytes = BACKWARD_CHUNK_BYTES): Promise<boolean> {
    const found = await this.locate(sessionId)
    if (!found) return false
    try {
      const handle = await open(found.path, 'r')
      try {
        await readLinesBackward(handle, found.stats.size, chunkBytes, onLine)
        return true
      } finally {
        await handle.close()
      }
    } catch {
      this.forget(sessionId)
      return false
    }
  }

  /** jsonl 경로와 지금 크기·수정 시각 (내용은 읽지 않는다). 없으면 null */
  async file(sessionId: string): Promise<{ path: string; size: number; mtimeMs: number } | null> {
    const found = await this.locate(sessionId)
    return found && { path: found.path, size: found.stats.size, mtimeMs: found.stats.mtimeMs }
  }

  async summarize(sessionId: string): Promise<TranscriptSummary | null> {
    return (await this.analyze(sessionId))?.summary ?? null
  }

  async analyze(sessionId: string): Promise<TranscriptAnalysis | null> {
    const found = await this.locate(sessionId)
    if (!found) return null
    const { path } = found
    const { size, mtimeMs } = found.stats
    const cached = this.summaries.get(path)
    if (cached && cached.size === size && cached.mtimeMs === mtimeMs) return cached.analysis
    const running = this.updating.get(path)
    if (running) {
      await running
      return this.analyze(sessionId)
    }
    // 읽다 실패해도 반쯤 바뀐 상태가 남지 않게 먼저 뺀다
    this.summaries.delete(path)
    const update = this.update(path, size, mtimeMs, cached)
    this.updating.set(path, update)
    let entry: CachedSummary
    try {
      entry = await update
    } catch {
      this.forget(sessionId)
      return null
    } finally {
      this.updating.delete(path)
    }
    // 읽는 사이 retain 이 지운 세션이면 두지 않는다 (경로 Map 에 없으면 다시 지울 길이 없다)
    if (this.paths.get(sessionId) === path) this.summaries.set(path, entry)
    return entry.analysis
  }

  /** stat 크기까지 읽어 상태를 만든다. cached 를 이어 쓸 수 있으면 덧붙은 것만 읽는다. 읽기 실패는 던진다 */
  private async update(path: string, size: number, mtimeMs: number, cached: CachedSummary | undefined): Promise<CachedSummary> {
    const handle = await open(path, 'r')
    try {
      if (cached && size >= cached.committedBytes) {
        const guard = Buffer.alloc(cached.guard.length)
        const { bytesRead } = await handle.read(guard, 0, guard.length, cached.committedBytes - guard.length)
        if (bytesRead === guard.length && guard.equals(cached.guard)) return await this.append(handle, cached, size, mtimeMs)
      }
      const fresh: CachedSummary = {
        size: 0,
        mtimeMs: 0,
        committedBytes: 0,
        guard: Buffer.alloc(0),
        transcript: newTranscriptState(),
        background: newBackgroundState(),
        analysis: { summary: summaryOf(newTranscriptState()), shells: [], shellRecords: [], backgroundTasks: [] },
      }
      return await this.append(handle, fresh, size, mtimeMs)
    } finally {
      await handle.close()
    }
  }

  /** entry.committedBytes 부터 size 까지 읽어 끝난 줄은 상태에 넣고, 덜 쓰인 마지막 줄은 복사본에만 넣어 결과를 만든다 */
  private async append(handle: FileHandle, entry: CachedSummary, size: number, mtimeMs: number): Promise<CachedSummary> {
    const { transcript, background } = entry
    const { committedBytes, guard, tail, readEnd } = await readLines(handle, entry.committedBytes, size, entry.guard, this.readChunkBytes, (line) => {
      const record = parseRecord(line)
      if (!record) return
      applyTranscriptRecord(transcript, record)
      applyBackgroundRecord(background, record)
    })
    entry.committedBytes = committedBytes
    entry.guard = guard
    const lastRecord = parseRecord(tail.toString('utf8'))
    let finalTranscript = transcript
    let finalBackground = background
    if (lastRecord) {
      finalTranscript = copyTranscriptState(transcript)
      finalBackground = copyBackgroundState(background)
      applyTranscriptRecord(finalTranscript, lastRecord)
      applyBackgroundRecord(finalBackground, lastRecord)
    }
    entry.analysis = {
      summary: summaryOf(finalTranscript),
      shells: runningShellsOf(finalBackground),
      shellRecords: shellsOf(finalBackground),
      backgroundTasks: runningBackgroundTasksOf(finalBackground),
    }
    // 읽는 사이 파일이 줄었으면 실제로 읽은 끝을 크기로 둔다 (다음 번에 크기가 달라 다시 본다)
    entry.size = readEnd
    entry.mtimeMs = mtimeMs
    return entry
  }

  /** ids 에 없는 세션의 캐시를 지운다 (메모리가 계속 늘지 않게) */
  retain(ids: ReadonlySet<string>): void {
    for (const sessionId of this.paths.keys()) {
      if (!ids.has(sessionId)) this.forget(sessionId)
    }
  }

  private forget(sessionId: string): void {
    const path = this.paths.get(sessionId)
    if (path === undefined) return
    this.summaries.delete(path)
    this.paths.delete(sessionId)
  }

  /** 기억한 경로를 stat 하고, 실패하면(이동·삭제) 잊고 projects 아래 폴더를 다시 훑는다 */
  private async locate(sessionId: string): Promise<{ path: string; stats: Stats } | null> {
    const cachedPath = this.paths.get(sessionId)
    if (cachedPath !== undefined) {
      try {
        return { path: cachedPath, stats: await stat(cachedPath) }
      } catch {
        this.forget(sessionId)
      }
    }
    let projectNames: string[]
    try {
      projectNames = await readdir(this.projectsDir)
    } catch {
      return null
    }
    for (const projectName of projectNames) {
      const path = join(this.projectsDir, projectName, `${sessionId}.jsonl`)
      try {
        const stats = await stat(path)
        this.paths.set(sessionId, path)
        return { path, stats }
      } catch {
        continue
      }
    }
    return null
  }
}

const transcripts = new TranscriptCache(projectsDir)

/** jsonl 의 start 바이트부터 끝까지 (잘린 첫 줄은 버린다). 없으면 null */
export async function findTranscriptFrom(sessionId: string, start: number): Promise<string | null> {
  return transcripts.readFrom(sessionId, start)
}

/** jsonl 끝에서 sinceMs 뒤의 줄이 다 들어올 때까지 읽은 글 (TranscriptCache.readSince). 없으면 null */
export async function findTranscriptSince(sessionId: string, sinceMs: number): Promise<TranscriptSince | null> {
  return transcripts.readSince(sessionId, sinceMs)
}

/** jsonl 을 끝에서부터 한 줄씩 onLine 에 준다 (true 면 멈춤, TranscriptCache.readBackward). 없거나 도중에 못 읽으면 false */
export async function readTranscriptBackward(sessionId: string, onLine: (line: Buffer) => boolean): Promise<boolean> {
  return transcripts.readBackward(sessionId, onLine)
}

/** jsonl 경로와 크기·수정 시각 (같은 경로 캐시로 찾는다). 없으면 null */
export async function findTranscriptFile(sessionId: string): Promise<{ path: string; size: number; mtimeMs: number } | null> {
  return transcripts.file(sessionId)
}

/** 세션 목록과 같은 캐시의 요약 (stat 이 같으면 다시 읽지 않는다). jsonl 이 없으면 null */
export async function findTranscriptSummary(sessionId: string): Promise<TranscriptSummary | null> {
  return transcripts.summarize(sessionId)
}

/** 세션 목록과 같은 캐시의 분석 (요약·shell·백그라운드 작업). jsonl 이 없으면 null */
export async function findTranscriptAnalysis(sessionId: string): Promise<TranscriptAnalysis | null> {
  return transcripts.analyze(sessionId)
}

/** 살아 있는 pid 기록 (cwd 포함). 없으면 undefined */
export async function findLiveSession(sessionId: string): Promise<LiveSession | undefined> {
  return (await readLiveSessions(sessionsDir)).find((s) => s.sessionId === sessionId)
}

/** 살아 있는 pid 기록 전부 (근무 중인 외부·웹 세션) */
export function listLiveSessions(): Promise<LiveSession[]> {
  return readLiveSessions(sessionsDir)
}

/** pid 기록이 살아 있는 세션인지. 근무 판정은 이것 또는 호스트 목록 (listSessions 의 attendance 와 같은 기준) */
export async function isLiveSession(sessionId: string): Promise<boolean> {
  return (await readLiveSessions(sessionsDir)).some((s) => s.sessionId === sessionId)
}

/**
 * 훅 상태로 본 상태. 호스트 재시작 때 claude 가 끝나며 SessionEnd 가 오는데 --resume 으로 다시 떠도 SessionStart 훅이 오지 않아
 * 근무 중인데 ended 로 남는다. 그래서 근무 중인 ended 는 끝나기 직전이 my-turn 이면 my-turn, 아니면 idle 로 보인다
 * (working·needs-approval 은 프로세스와 함께 사라졌다). 휴식·퇴근은 훅 상태 그대로
 */
export function displayStatus(hook: HookState | undefined, attendance: Session['attendance']): HookStatus {
  if (!hook) return 'unknown'
  if (attendance !== 'present' || hook.status !== 'ended') return hook.status
  return hook.statusBeforeEnd === 'my-turn' ? 'my-turn' : 'idle'
}

/**
 * 세션 목록의 표시 상태 (Session.status). displayStatus 가 my-turn 인 근무 중 세션만 waiting·done·my-turn 으로 가른다 (turnEnd.ts).
 * 휴식·퇴근과 그 밖의 상태는 displayStatus 그대로.
 * 근무 중인데 훅 상태로 차례를 알 수 없으면(훅 없음·unknown, 또는 ended 인데 끝나기 직전이 my-turn 이 아님 — 서버·호스트 재시작) jsonl 의 마지막 차례(turn)로 다시 만든다:
 * ended → 마지막 말로 turnEnd 규칙, interrupted·cut → my-turn, in-progress → 훅을 모르면 working(프로세스가 살아 있다. 다음 훅이 고친다)·재시작 뒤 ended 면 my-turn(프로세스가 죽었다 다시 떠 차례가 끊겼다),
 * none → 지금대로(unknown·idle). 훅 상태가 있는 평소 경우는 그대로다.
 * 단 in-progress 라도 Claude Code 의 pid 기록(activity)이 그 차례의 사람 입력 뒤에 idle·shell 이 됐으면 차례는 끝났다
 * (답도 중지 줄도 Stop 도 없이 끊긴 요청) — 끝난 말이 없으니 interrupted 처럼 my-turn
 */
export function sessionStatus(
  hook: HookState | undefined,
  attendance: Session['attendance'],
  facts: () => Omit<TurnEndFacts, 'lastPromptAt' | 'isInterrupted'>,
  turn: TurnOutcome | null = null,
  activity: ClaudeActivity | null = null,
): SessionStatus {
  if (attendance === 'present' && turn && turn.kind !== 'none') {
    const isHookUnknown = !hook || hook.status === 'unknown'
    const isRestarted = hook?.status === 'ended' && hook.statusBeforeEnd !== 'my-turn'
    if (isHookUnknown || isRestarted) {
      if (turn.kind === 'ended') {
        return turnEndStatus({ ...facts(), lastAssistantText: turn.text, lastPromptAt: hook?.lastPromptAt ?? null, isInterrupted: false })
      }
      if (turn.kind === 'in-progress' && isHookUnknown && !isIdleSince(activity, turn.inputAt ?? null)) return 'working'
      return 'my-turn'
    }
  }
  const status = displayStatus(hook, attendance)
  if (status !== 'my-turn' || attendance !== 'present' || !hook) return status
  return turnEndStatus({ ...facts(), lastPromptAt: hook.lastPromptAt, isInterrupted: hook.isInterrupted })
}

/** Claude Code 가 이 차례의 사람 입력(inputAt) 뒤에 쉬는 상태(idle·shell)가 됐는지. 기록에 status 가 없거나 입력 시각을 모르면 false */
export function isIdleSince(activity: ClaudeActivity | null, inputAt: string | null): boolean {
  if (!activity || (activity.status !== 'idle' && activity.status !== 'shell') || inputAt === null) return false
  const input = Date.parse(inputAt)
  return Number.isFinite(input) && activity.statusUpdatedAt > input
}

/** 목록에 싣는 마지막 말의 글자 수 (공백·`#`·`*` 빼고). 쓰는 곳 중 가장 긴 것(화면 자리 카드 300자)보다 길어야 한다 */
export const PREVIEW_TEXT_LIMIT = 400

/**
 * 마지막 말의 앞부분: 공백·`#`·`*` 가 아닌 글자가 PREVIEW_TEXT_LIMIT 개 나올 때까지 (앞 공백은 세지 않고 그대로 둔다).
 * 쓰는 곳이 앞을 글자 수로 자르거나(자리 카드 300자·team_status 200자) 줄 머리 `#`·`**`·공백을 떼고 빈 줄을 건너뛴 첫 줄 120자를 쓰므로(알림)
 * 떼이는 글자를 세지 않으면 어느 쪽도 전문과 결과가 같다. 서로게이트 쌍은 가르지 않는다
 */
export function previewText(text: string | null): string | null {
  if (text === null) return null
  let count = 0
  for (let index = 0; index < text.length; index++) {
    if (/[\s#*]/.test(text[index]) || ++count < PREVIEW_TEXT_LIMIT) continue
    const isPair = (text.codePointAt(index) ?? 0) > 0xffff
    return text.slice(0, index + (isPair ? 2 : 1))
  }
  return text
}

export async function listSessions(
  hookStates: Map<string, HookState>,
  webSessions: Map<string, string>,
  teams: Team[] = [],
  names: Record<string, string> = {},
  /** 서버가 붙잡고 있는 AskUserQuestion (세션 ID → 질문) */
  questions: ReadonlyMap<string, AskQuestion[]> = new Map(),
  /** mod 가 POST /api/hook/suggestion 으로 보낸 입력칸 제안 (세션 ID → 글) */
  suggestions: ReadonlyMap<string, string> = new Map(),
  /** hq.json webSessions. 프로세스가 없으면 휴식 */
  recorded: WebSessionRecord[] = [],
  /** hq.json offDuty (퇴근) */
  offDuty: OffDutyRecord[] = [],
  /** hq.json characters (사용자가 고른 도트 인물·자동 배정) */
  characters: Record<string, SessionCharacter> = {},
  /** hq.json genders (서버가 이름을 지은 세션의 성별) */
  genders: Record<string, SessionGender> = {},
  /** hq.json positions (세션 역할) */
  positions: Record<string, string> = {},
  /** 팀원 세션의 가장 최근 task (teamState). 표시 상태 done 판정용 */
  latestTaskOf: (sessionId: string) => TurnEndFacts['latestTask'] = () => null,
  /** 인계 중이면 직전 지시자 이름 (index.ts 의 handoffState) */
  handoverOf: (sessionId: string) => Session['handover'] = () => null,
  /** hq.json restedAt (사람이 쉬게 한 시각) */
  restedAt: Record<string, string> = {},
): Promise<Session[]> {
  const live = await readLiveSessions(sessionsDir)
  const installedVersion = installedClaudeVersion()
  const recordedById = new Map(recorded.map((r) => [r.sessionId, r]))
  const offDutyById = new Map(offDuty.map((r) => [r.sessionId, r]))
  // 훅 상태만 있는 세션(끝난 외부 세션 등)은 넣지 않는다. 훅 상태는 상태 표시용
  const ids = new Set<string>([
    ...live.map((s) => s.sessionId),
    ...webSessions.keys(),
    ...recordedById.keys(),
    ...offDutyById.keys(),
  ])
  transcripts.retain(ids)

  const sessions = await Promise.all(
    [...ids].map(async (id): Promise<Session> => {
      const liveEntry = live.find((s) => s.sessionId === id)
      const hook = hookStates.get(id)
      const analysis = await transcripts.analyze(id)
      const transcript = analysis?.summary
      // 근무가 이긴다 (터미널에서 직접 resume 한 퇴근 세션은 근무 중인 외부 세션)
      const attendance = liveEntry || webSessions.has(id) ? 'present' : recordedById.has(id) ? 'break' : 'off'
      const record = recordedById.get(id) ?? offDutyById.get(id)
      const cwd =
        attendance === 'present' ? (liveEntry?.cwd ?? hook?.cwd ?? webSessions.get(id) ?? '') : (record?.cwd ?? '')
      const isWeb = webSessions.has(id) || attendance !== 'present'
      const off = attendance === 'off' ? offDutyById.get(id) : undefined
      const team = teamOf(cwd, teams)
      const part = partOfSession(id, cwd, team)
      const heldQuestions = questions.get(id)
      const role = roleOf(id, isWeb, team, part)
      const lastAssistantText = hook?.lastAssistantText ?? transcript?.lastAssistantText ?? null
      const turnEndedAt = transcript?.turnEndedAt ?? null
      const status = sessionStatus(hook, attendance, () => ({
        hasRunningBackground: hasWakingTask(analysis?.backgroundTasks ?? []),
        latestTask: role === 'member' ? latestTaskOf(id) : null,
        lastAssistantText,
      }), transcript?.turn ?? null, liveEntry?.activity ?? null)
      const isRestingNow = isResting({ restedAt: restedAt[id], attendance, status, lastPromptAt: hook?.lastPromptAt ?? null, turnEndedAt })
      return {
        id,
        cwd,
        name: names[id] ?? null,
        position: positions[id] ?? null,
        character: characters[id] ?? null,
        gender: genders[id] ?? null,
        title: transcript?.title ?? null,
        createdAt: record?.createdAt || (transcript?.startedAt ?? null),
        formerIds: record?.formerSessionIds ?? [],
        status: isRestingNow ? 'idle' : status,
        kind: isWeb ? 'web' : 'external',
        attendance,
        isAlive: attendance === 'present',
        offDuty: off ? { endedAt: off.endedAt, reason: off.reason, exitCode: off.exitCode } : null,
        lastAt: transcript?.lastAt ?? hook?.updatedAt ?? null,
        turnEndedAt,
        // 상태 판정(위)은 전문으로 한다
        lastAssistantText: previewText(lastAssistantText),
        model: transcript?.model ?? null,
        effort: transcript?.effort ?? null,
        modelSetting: isWeb ? modelSettingOf(record?.extraArgs ?? []) : null,
        isShellReapOff: isWeb && record?.isShellReapOff === true,
        contextTokens: transcript?.contextTokens ?? null,
        turnUsage: transcript?.turnUsage ?? null,
        pendingTool: hook?.pendingTool ?? null,
        approvalRequestedAt: hook?.status === 'needs-approval' ? hook.updatedAt : null,
        workingSince: hook?.workingSince ?? null,
        teamId: team?.id ?? null,
        partId: part?.id ?? null,
        role,
        question: heldQuestions ? { questions: heldQuestions } : null,
        suggestion: isWeb ? (suggestions.get(id) ?? null) : null,
        handover: handoverOf(id),
        isResting: isRestingNow,
        // 프로세스가 없으면(휴식·퇴근) 그 프로세스가 띄운 shell 도 없다
        shells: attendance === 'present' ? (analysis?.shells ?? []) : [],
        claudeUpdate: liveEntry ? claudeUpdateOf(liveEntry.version, installedVersion) : null,
      }
    }),
  )
  return sessions.sort(compareByCreatedAt)
}

/** 시각 문자열 → ms. 비었거나 해석이 안 되면 null */
function createdAtMs(createdAt: string | null): number | null {
  if (!createdAt) return null
  const ms = Date.parse(createdAt)
  return Number.isNaN(ms) ? null : ms
}

/**
 * 세션 목록 순서: 생성 시각 오름차순(오래된 것 먼저), 모르는 것은 맨 뒤, 같으면 id 오름차순.
 * 문자열이 아니라 시각으로 비교한다 (밀리초 유무·Z/오프셋이 다른 ISO 도 맞게)
 */
export function compareByCreatedAt(a: Pick<Session, 'id' | 'createdAt'>, b: Pick<Session, 'id' | 'createdAt'>): number {
  const aMs = createdAtMs(a.createdAt)
  const bMs = createdAtMs(b.createdAt)
  if (aMs !== bMs) {
    if (aMs === null) return 1
    if (bMs === null) return -1
    return aMs - bMs
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
