import { createHash } from 'node:crypto'
import { open, readFile, stat, type FileHandle } from 'node:fs/promises'
import { buildMessages, MessageLineParser, parseInstructionLog, queuedPromptsOf, type ChatMessage, type InstructionRecord, type MessageLine, type QueuedPrompt } from './messages.js'
import { READ_CHUNK_BYTES, readLines } from './sessions.js'

/**
 * 대화 API(`GET /api/sessions/:id/messages`) 의 서버 캐시와 버전.
 * 일하는 세션은 몇 초마다 jsonl 이 덧붙고 화면은 그때마다 대화를 다시 받는다. 큰 세션은 jsonl 이 100MB 를 넘어
 * 전체를 읽고 해석하는 데 1초 가까이 걸려서, 덧붙은 바이트만 읽어 해석하고(TranscriptMessageCache) 화면이 가진 버전과
 * 비교해 처음 달라진 자리부터만 보낸다(MessageVersions)
 */

interface ParsedTranscript {
  size: number
  mtimeMs: number
  /** 끝난 줄(줄바꿈까지)만 parser 에 넣은 바이트 수. 그 뒤(덜 쓰였을 수 있는 마지막 줄)는 매번 다시 읽는다 */
  committedBytes: number
  /** committedBytes 바로 앞 최대 256바이트 (복사본). 덧붙은 것만 읽을 때 앞부분이 그대로인지 본다 */
  guard: Buffer
  parser: MessageLineParser
  /** 덜 쓰였을 수 있는 마지막 줄 (해석이 안 되면 null) */
  tailLine: MessageLine | null
  messages: ChatMessage[]
}

/** 끝난 줄과 마지막 줄 */
function linesOf({ parser, tailLine }: ParsedTranscript): readonly (MessageLine | null)[] {
  return tailLine ? [...parser.lines, tailLine] : parser.lines
}

/**
 * jsonl 경로 → 해석한 메시지 (parseMessages 와 같은 결과). 크기·수정 시각이 그대로면 그 결과 그대로(같은 객체),
 * 커졌고 지난번 끝 바로 앞 바이트(guard)가 그대로면 덧붙은 바이트만 읽어 줄 단계(MessageLineParser)에 넣고 뒷단계(buildMessages)만 다시 한다.
 * 줄어들었거나 앞이 바뀌었으면 처음부터 읽는다. 덜 쓰인 마지막 줄은 넣지 않고 그때그때 peek 로 해석한다 (전체를 split 한 것과 같다).
 * 조각으로 읽어 조각 사이에 이벤트 루프가 돈다. 같은 파일을 동시에 읽으면 전체를 두 번 읽게 되어 앞의 것이 끝나기를 기다린다.
 * 크기·수정 시각이 같은데 내용만 바뀐 파일은 모른다 (jsonl 은 덧붙기만 한다). 최근에 쓴 maxEntries 개 파일만 둔다
 */
export class TranscriptMessageCache {
  private readonly entries = new Map<string, ParsedTranscript>()
  /** jsonl 경로 → 읽는 중인 작업 */
  private readonly updating = new Map<string, Promise<unknown>>()
  private readonly maxEntries: number
  private readonly readChunkBytes: number

  /** readChunkBytes 는 테스트가 줄보다 작은 조각을 시험하려고 준다 */
  constructor(maxEntries: number, readChunkBytes = READ_CHUNK_BYTES) {
    this.maxEntries = maxEntries
    this.readChunkBytes = readChunkBytes
  }

  /** size·mtimeMs 는 읽기 직전 stat 값이고 그 크기까지만 읽는다 (그 뒤 덧붙은 것은 다음 번에). 파일을 못 읽으면 null */
  async read(path: string, size: number, mtimeMs: number): Promise<ChatMessage[] | null> {
    return (await this.entryOf(path, size, mtimeMs))?.messages ?? null
  }

  /**
   * 대기 중인 사람 쪽 글(queuedPrompts 와 같다)과 그것을 본 끝난 줄의 끝 바이트. 못 읽으면 null.
   * 대기 글은 파일 끝에서 멀리 있을 수도 있어 끝부분이 아니라 전체를 해석한 줄로 본다. 키를 보낸 뒤의 결말은 end 부터 읽는다
   */
  async queued(path: string, size: number, mtimeMs: number): Promise<{ prompts: QueuedPrompt[]; end: number } | null> {
    const entry = await this.entryOf(path, size, mtimeMs)
    return entry && { prompts: queuedPromptsOf(linesOf(entry)), end: entry.committedBytes }
  }

  private async entryOf(path: string, size: number, mtimeMs: number): Promise<ParsedTranscript | null> {
    for (let running = this.updating.get(path); running; running = this.updating.get(path)) {
      await running.catch(() => {})
      // 기다리는 사이 앞의 것이 더 길게 읽었을 수 있어, 받은 크기로 되돌아가지 않게 다시 stat 한다
      const stats = await stat(path).catch(() => null)
      if (!stats) return null
      size = stats.size
      mtimeMs = stats.mtimeMs
    }
    const cached = this.entries.get(path)
    // 해석 중 예외가 나도 반쯤 바뀐 것이 남지 않게 먼저 뺀다
    this.entries.delete(path)
    const update = this.update(path, size, mtimeMs, cached)
    this.updating.set(path, update)
    let entry: ParsedTranscript | null
    try {
      entry = await update
    } finally {
      this.updating.delete(path)
    }
    if (!entry) return null
    this.entries.set(path, entry)
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break
      this.entries.delete(oldest)
    }
    return entry
  }

  private async update(path: string, size: number, mtimeMs: number, cached: ParsedTranscript | undefined): Promise<ParsedTranscript | null> {
    if (cached && cached.size === size && cached.mtimeMs === mtimeMs) return cached
    try {
      const handle = await open(path, 'r')
      try {
        if (cached && size >= cached.committedBytes) {
          const guard = Buffer.alloc(cached.guard.length)
          const { bytesRead } = await handle.read(guard, 0, guard.length, cached.committedBytes - guard.length)
          // 읽는 사이 줄었으면(size 까지 못 읽음) 처음부터 다시 읽는다
          if (bytesRead === guard.length && guard.equals(cached.guard) && (await this.append(handle, cached, size, mtimeMs)) === size) return cached
        }
        const fresh: ParsedTranscript = { size, mtimeMs, committedBytes: 0, guard: Buffer.alloc(0), parser: new MessageLineParser(), tailLine: null, messages: [] }
        await this.append(handle, fresh, size, mtimeMs)
        return fresh
      } finally {
        await handle.close()
      }
    } catch (error) {
      // 파일 오류(syscall 이 있다)만 null. 해석 예외는 그대로 던진다
      if (error instanceof Error && 'syscall' in error) return null
      throw error
    }
  }

  /** entry.committedBytes 부터 size 까지 읽어 끝난 줄을 넣고 마지막 줄은 peek 로 해석해 메시지를 다시 만든다. 반환: 실제로 읽은 끝 */
  private async append(handle: FileHandle, entry: ParsedTranscript, size: number, mtimeMs: number): Promise<number> {
    const { committedBytes, guard, tail, readEnd } = await readLines(handle, entry.committedBytes, size, entry.guard, this.readChunkBytes, (line) =>
      entry.parser.push(line),
    )
    const tailLine = entry.parser.peek(tail.toString('utf8'))
    entry.tailLine = tailLine
    entry.messages = buildMessages(linesOf(entry))
    entry.committedBytes = committedBytes
    entry.guard = guard
    entry.size = size
    entry.mtimeMs = mtimeMs
    return readEnd
  }
}

/** 메시지 → JSON 글. 같은 객체는 한 번만 만든다 (해석 캐시는 jsonl 이 그대로면 같은 객체를 준다) */
const jsonByMessage = new WeakMap<ChatMessage, string>()

/** 메시지마다 JSON 글. `[${jsons.join(',')}]` 이 JSON.stringify(messages) 와 같다 */
export function messageJsons(messages: readonly ChatMessage[]): string[] {
  return messages.map((message) => {
    let json = jsonByMessage.get(message)
    if (json === undefined) {
      json = JSON.stringify(message)
      jsonByMessage.set(message, json)
    }
    return json
  })
}

/** 메시지 목록의 버전: 응답 내용의 sha1. 내용이 같으면 서버를 다시 켜도 같다 (JSON 객체는 스스로 끝이 정해져 ',' 로 이어도 겹치지 않는다) */
export function versionOf(jsons: readonly string[]): string {
  const hash = createHash('sha1')
  for (const json of jsons) hash.update(json).update(',')
  return hash.digest('hex')
}

/** 두 목록에서 처음 달라진 자리. 하나가 다른 하나의 앞부분이면 짧은 쪽 길이 */
export function firstDifference(previous: readonly string[], next: readonly string[]): number {
  const length = Math.min(previous.length, next.length)
  for (let index = 0; index < length; index++) {
    if (previous[index] !== next[index]) return index
  }
  return length
}

interface Version {
  version: string
  jsons: string[]
}

/**
 * 세션마다 최근에 보낸 메시지 목록 버전들 (최근 maxVersions 개, 최근에 쓴 maxSessions 개 세션).
 * 화면이 가진 버전(since)을 알면 그 목록과 지금 목록에서 처음 달라진 자리를 준다. 앞 메시지도 바뀔 수 있어
 * (도구 결과가 앞의 도구 호출에 붙음, 대기 표시, 지시 from, message.id 로 합쳐지는 assistant) "마지막 ID 뒤" 가 아니라 글 비교다.
 * 같은 글은 앞 버전의 문자열을 다시 써서 버전이 여럿이어도 메모리는 대략 한 벌이다
 */
export class MessageVersions {
  private readonly sessions = new Map<string, Version[]>()
  private readonly maxSessions: number
  private readonly maxVersions: number

  constructor(maxSessions: number, maxVersions: number) {
    this.maxSessions = maxSessions
    this.maxVersions = maxVersions
  }

  /** 지금 목록을 기록하고 그 버전을 준다. fromIndex = since 버전 목록과 처음 달라진 자리, since 가 없거나 모르는 버전이면 0 */
  update(sessionId: string, jsons: string[], since: string | null): { version: string; fromIndex: number } {
    const version = versionOf(jsons)
    const history = this.sessions.get(sessionId) ?? []
    // 기록하며 밀려나기 전에 찾는다
    const base = since === null ? undefined : history.find((entry) => entry.version === since)
    this.sessions.delete(sessionId)
    this.sessions.set(sessionId, history)
    for (const oldest of this.sessions.keys()) {
      if (this.sessions.size <= this.maxSessions) break
      this.sessions.delete(oldest)
    }
    const known = history.findIndex((entry) => entry.version === version)
    if (known >= 0) {
      history.push(...history.splice(known, 1))
    } else {
      const latest = history.at(-1)?.jsons ?? []
      history.push({ version, jsons: jsons.map((json, index) => (latest[index] === json ? latest[index] : json)) })
      if (history.length > this.maxVersions) history.shift()
    }
    return { version, fromIndex: base ? firstDifference(base.jsons, jsons) : 0 }
  }
}

/** instructions.jsonl 을 크기·수정 시각이 같으면 다시 읽지 않는다. 세션별로 고른 기록(parseInstructionLog)도 같이 둔다 */
export class InstructionLogCache {
  private readonly path: string
  private file: { size: number; mtimeMs: number; text: string; bySession: Map<string, InstructionRecord[]> } | null = null

  constructor(path: string) {
    this.path = path
  }

  /** 그 세션이 받은 지시. 파일이 없거나 못 읽으면 [] */
  async recordsOf(sessionId: string): Promise<InstructionRecord[]> {
    let stats: { size: number; mtimeMs: number }
    try {
      stats = await stat(this.path)
    } catch {
      this.file = null
      return []
    }
    if (!this.file || this.file.size !== stats.size || this.file.mtimeMs !== stats.mtimeMs) {
      // stat 을 읽기 전에 했으므로 그 사이 덧붙은 것은 다음 번에 크기가 달라 다시 읽는다
      const text = await readFile(this.path, 'utf8').catch(() => null)
      this.file = text === null ? null : { size: stats.size, mtimeMs: stats.mtimeMs, text, bySession: new Map() }
      if (!this.file) return []
    }
    let records = this.file.bySession.get(sessionId)
    if (!records) {
      records = parseInstructionLog(this.file.text, sessionId)
      this.file.bySession.set(sessionId, records)
    }
    return records
  }
}
