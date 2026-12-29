import { unwrapPastes } from './messages.js'

/**
 * 비서 자동 보고 (순수, 시계 주입): 비서가 지시한 세션의 그 차례가 끝나거나 승인·질문을 기다리면 비서에게 알릴 글을 만든다.
 * 지켜보기는 서버 메모리다 — 서버를 재시작하면 지켜보던 것이 사라진다 (훅 상태도 메모리라 재시작 뒤에는 차례 끝을 알 수 없다).
 * 보내기(대기열·미루기)는 index.ts 가 예약 보내기 경로(ScheduledSender.sendText)로 한다
 */

/** 이만큼 지나도 차례가 안 끝난 지켜보기는 버린다 (지시가 대기열에서 사라졌거나 세션이 끝나 훅이 다시 안 오는 경우) */
export const REPORT_WATCH_TTL_MS = 6 * 60 * 60_000

export type ReportKind = 'done' | 'approval' | 'question'

/** onHook 결과: 알릴 것, 차례 끝이라 jsonl 로 그 지시의 차례였는지 가려야 함('turn-end' → onTurnEnd), 없음 */
export type HookOutcome = ReportKind | 'turn-end' | null

/** jsonl 에서 본 지시 글의 대기열 흔적 (지켜보기 시작 뒤 줄만) */
export interface QueueTrace {
  /** 작업 중이라 대기열에 들어갔다 (queue-operation enqueue) */
  isQueued: boolean
  /** 그 차례 중간에 받아들였다 (attachment queued_command — 지금 차례가 그 지시를 품는다) */
  isAbsorbed: boolean
}

interface Watch {
  since: number
  /** 보낸 지시 글 (jsonl 대기열 흔적 맞추기). 모르면 null — 그때는 차례 끝을 바로 보고한다 */
  text: string | null
  /** 지시 뒤 UserPromptSubmit 을 봤는지. 보기 전의 Stop 은 앞 차례의 끝이라 보고하지 않는다 */
  hasStarted: boolean
  /** 대기열에 있던 지시가 앞 차례 Stop 뒤에 꺼내질 차례를 기다린다 — 다음 Stop 이 그 지시의 차례 끝이다 */
  isAwaitingDequeue: boolean
  /** 이번 기다림(승인·질문)을 이미 알렸는지. 다음 PostToolUse·UserPromptSubmit 에서 푼다 */
  isWaitReported: boolean
}

export class ReportWatches {
  private readonly watches = new Map<string, Watch>()

  constructor(private readonly ttlMs = REPORT_WATCH_TTL_MS) {}

  /** 비서가 지시를 넘긴다 (보내기 글을 쓰기 직전·Focus Zone·팀 새 세션·새 팀장 spawn 직전). 이미 지켜보면 새로 시작한다 */
  watch(sessionId: string, now: number, text: string | null = null): void {
    this.watches.set(sessionId, { since: now, text, hasStarted: false, isAwaitingDequeue: false, isWaitReported: false })
  }

  unwatch(sessionId: string): void {
    this.watches.delete(sessionId)
  }

  isWatched(sessionId: string, now: number): boolean {
    this.prune(now)
    return this.watches.has(sessionId)
  }

  /** `/clear` 로 세션 ID 가 바뀌었다 */
  rename(from: string, to: string): void {
    const watch = this.watches.get(from)
    if (!watch) return
    this.watches.delete(from)
    this.watches.set(to, watch)
  }

  /**
   * 훅 이벤트 하나. 알릴 것이 있으면 그 종류.
   * - UserPromptSubmit: 지시를 받았다 (작업 중이면 대기열에 들어갈 때 온다 — 꺼낼 때는 다시 오지 않는다)
   * - PermissionRequest: 승인 대기 (AskUserQuestion 이면 질문). 같은 기다림은 한 번만
   * - Stop·StopFailure: 시작을 봤으면 'turn-end' — 부르는 쪽이 jsonl 을 읽어 onTurnEnd 로 가른다.
   *   대기열에서 꺼낼 차례를 기다리던 중이면 이 끝이 그 지시의 차례 끝이라 바로 done
   * - SessionEnd: 알리지 않고 지켜보기만 끝낸다 (호스트 재시작에도 온다. 대기열도 프로세스와 함께 사라진다)
   */
  onHook(sessionId: string, event: string, toolName: string | null, now: number): HookOutcome {
    this.prune(now)
    const watch = this.watches.get(sessionId)
    if (!watch) return null
    if (event === 'UserPromptSubmit') {
      watch.hasStarted = true
      watch.isWaitReported = false
      return null
    }
    if (event === 'PostToolUse') {
      watch.isWaitReported = false
      return null
    }
    if (event === 'PermissionRequest') return this.waiting(watch, toolName === 'AskUserQuestion' ? 'question' : 'approval')
    if (event === 'Stop' || event === 'StopFailure') {
      if (!watch.hasStarted) return null
      if (watch.isAwaitingDequeue || watch.text === null) {
        this.watches.delete(sessionId)
        return 'done'
      }
      return 'turn-end'
    }
    if (event === 'SessionEnd') this.watches.delete(sessionId)
    return null
  }

  /** 지켜보는 지시 글 (onHook 이 'turn-end' 를 낸 뒤 jsonl 을 맞출 때). 없으면 null */
  textOf(sessionId: string): string | null {
    return this.watches.get(sessionId)?.text ?? null
  }

  /** 지켜보기를 시작한 시각 (jsonl 에서 그 뒤 줄만 본다). 없으면 null */
  sinceOf(sessionId: string): number | null {
    return this.watches.get(sessionId)?.since ?? null
  }

  /**
   * 'turn-end' 뒤 jsonl 로 가른 결과. 지시가 대기열에 들어갔는데 이 차례 중간에 받아들여지지 않았으면 이 끝은 앞 차례의 끝이라
   * 알리지 않고 다음 Stop 을 기다린다. 그 밖(대기열을 거치지 않음·차례 중간에 받아들임)과 jsonl 을 못 읽음(trace null)은 done
   */
  onTurnEnd(sessionId: string, trace: QueueTrace | null, now: number): ReportKind | null {
    this.prune(now)
    const watch = this.watches.get(sessionId)
    if (!watch) return null
    if (trace?.isQueued && !trace.isAbsorbed) {
      watch.isAwaitingDequeue = true
      return null
    }
    this.watches.delete(sessionId)
    return 'done'
  }

  /** 질문 훅(/api/hook/ask)이 질문을 붙잡았다 */
  onQuestion(sessionId: string, now: number): ReportKind | null {
    this.prune(now)
    const watch = this.watches.get(sessionId)
    return watch ? this.waiting(watch, 'question') : null
  }

  private waiting(watch: Watch, kind: ReportKind): ReportKind | null {
    if (watch.isWaitReported) return null
    watch.isWaitReported = true
    return kind
  }

  private prune(now: number): void {
    for (const [id, watch] of this.watches) if (now - watch.since > this.ttlMs) this.watches.delete(id)
  }
}

/** 맞추기용 글: 붙여넣기 감싸기를 풀고 줄바꿈·앞뒤 공백을 맞춘다 */
function sameTextKey(text: string): string {
  return unwrapPastes(text).replace(/\r\n?/g, '\n').trim()
}

function promptTextOf(prompt: unknown): string | null {
  if (typeof prompt === 'string') return prompt
  if (!Array.isArray(prompt)) return null
  const texts = prompt.flatMap((block: { type?: unknown; text?: unknown }) => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : []))
  return texts.length > 0 ? texts.join('\n') : null
}

/** 지켜보기 시작 시각보다 이만큼 앞 줄까지 본다 (서버·Claude Code 시각이 같은 PC 라 작은 여유만) */
export const TRACE_SLACK_MS = 5_000

/**
 * 지시 글이 대기열을 거쳤는지 jsonl 로 본다 (sinceMs 뒤 줄만). 대기열에 넣으면 `queue-operation` enqueue(content),
 * 차례 중간에 받아들이면 `attachment.type: queued_command`(prompt), 차례가 끝난 뒤 꺼내면 dequeue + user 줄,
 * 쉬는 중에 받으면 enqueue 없이 user 줄만 남는다 (queue-interrupt.md).
 * - 대기열: 같은 글의 enqueue 가 있으면 그렇다. 같은 글을 못 찾으면(붙여넣기 등으로 글이 바뀜) 같은 글의 user 줄이 없고 사람 쪽 enqueue 가 있을 때 그렇다고 어림한다
 * - 받아들임: 사람 쪽 queued_command 가 하나라도 있으면 그렇다 (글은 보지 않는다 — 놓치면 이미 끝난 차례 뒤의 Stop 을 기다려 보고가 오지 않는다. 늦은 보고보다 나쁘다)
 */
export function queueTraceOf(jsonl: string, text: string, sinceMs: number): QueueTrace {
  const key = sameTextKey(text)
  let hasEnqueue = false
  let hasSameEnqueue = false
  let hasSameUserLine = false
  let isAbsorbed = false
  for (const line of jsonl.split('\n')) {
    if (!line.includes('"queue-operation"') && !line.includes('"queued_command"') && !line.includes('"type":"user"')) continue
    let record: {
      type?: unknown
      operation?: unknown
      content?: unknown
      timestamp?: unknown
      isMeta?: unknown
      message?: { content?: unknown }
      attachment?: { type?: unknown; prompt?: unknown }
    }
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    const at = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN
    if (!(at >= sinceMs - TRACE_SLACK_MS)) continue
    if (record.type === 'queue-operation' && record.operation === 'enqueue' && typeof record.content === 'string' && !record.content.startsWith('<')) {
      hasEnqueue = true
      if (sameTextKey(record.content) === key) hasSameEnqueue = true
    } else if (record.type === 'attachment' && record.attachment?.type === 'queued_command') {
      const prompt = promptTextOf(record.attachment.prompt)
      if (prompt !== null && !prompt.startsWith('<')) isAbsorbed = true
    } else if (record.type === 'user' && record.isMeta !== true) {
      const content = promptTextOf(record.message?.content)
      if (content !== null && sameTextKey(content) === key) hasSameUserLine = true
    }
  }
  return { isQueued: hasSameEnqueue || (!hasSameUserLine && hasEnqueue), isAbsorbed }
}

export interface ReportItem {
  sessionId: string
  kind: ReportKind
  /** 말하기 좋은 이름 (spokenNameOf). 모르면 ID 앞 8자리 */
  name: string
}

const REPORT_TEXT: Record<ReportKind, string> = {
  done: '의 차례가 끝났다',
  approval: '이(가) 승인을 기다린다',
  question: '이(가) 질문 카드로 묻고 있다',
}

/**
 * 비서에게 보낼 한 줄. `<` 로 시작해 확인 2단계가 사람 입력으로 세지 않고(ConfirmGate.notePrompt) 대화에는 시스템 줄로 보인다.
 * 줄바꿈 없이 한 줄 (pty 에 한 번에 쓴다). 여러 개는 한 줄에 잇는다
 */
export function reportText(items: readonly ReportItem[]): string {
  const parts = items.map((item) => `${item.name}(${item.sessionId})${REPORT_TEXT[item.kind]}.`)
  const hasWait = items.some((item) => item.kind !== 'done')
  const ask = hasWait
    ? ' assistant_read_session 으로 읽고 사람에게 한두 문장으로 알려라. 승인·질문은 무엇을 묻는지 말하고 어떻게 할지 물어라.'
    : ' assistant_read_session 으로 결과를 읽고 사람에게 한두 문장으로 알려라.'
  return `<pray-report>비서가 지시한 세션 보고: ${parts.join(' ')}${ask}</pray-report>`
}

/** 보낼 보고들 (같은 세션은 마지막 것만 — 승인 뒤 끝났으면 끝만 알리면 된다) */
export class ReportOutbox<T extends { sessionId: string } = ReportItem> {
  private items: T[] = []

  push(item: T): void {
    this.items = [...this.items.filter((i) => i.sessionId !== item.sessionId), item]
  }

  get size(): number {
    return this.items.length
  }

  take(): T[] {
    const taken = this.items
    this.items = []
    return taken
  }

  /** 보내지 못했으면 되돌린다 (그 사이 들어온 같은 세션 것이 이긴다) */
  putBack(items: readonly T[]): void {
    const newer = new Set(this.items.map((i) => i.sessionId))
    this.items = [...items.filter((i) => !newer.has(i.sessionId)), ...this.items]
  }

  clear(): void {
    this.items = []
  }
}
