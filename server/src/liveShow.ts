/**
 * 비서 보내기 연출 (앱 전체 Live 의 "지시하는 모습 보여 주기"). 규칙 → .claude/rules/live-call.md
 * Live 를 켜고 따라가기를 켠 화면은 `GET /api/assistant/live-follow` SSE 를 열어 둔다 (= 따라가는 화면). 비서가 지금 보내기를 확인하면
 * 서버는 따라가는 화면이 있을 때만 `show` 를 먼저 보내고 연출 시간만큼 기다린 뒤 실제로 보낸다 (예약 보내기 경로 그대로). 없으면 기다리지 않는다.
 * 실제 입력은 서버 한 곳이다 — 화면은 연출만 하고 보내지 않는다. 그래서 화면이 중간에 닫혀도 보내기가 빠지거나 두 번 가지 않는다
 */

/** 패널이 열리고 입력칸이 보일 때까지 */
export const SHOW_OPEN_MS = 900
/** 한 글자 치는 시간 */
export const SHOW_CHAR_MS = 35
/** 치기 연출의 최소·최대 (긴 글은 이 안에 다 친다) */
export const SHOW_MIN_TYPING_MS = 500
export const SHOW_MAX_TYPING_MS = 3500
/** 다 친 글을 보여 주고 보내기까지 */
export const SHOW_HOLD_MS = 500
/** 지연 상한: 비서 보내기는 이보다 더 늦어지지 않는다 */
export const SHOW_MAX_MS = SHOW_OPEN_MS + SHOW_MAX_TYPING_MS + SHOW_HOLD_MS

export interface ShowTiming {
  openMs: number
  typingMs: number
  holdMs: number
  totalMs: number
}

/** 글 길이로 연출 시간을 정한다 (순수). 합은 SHOW_MAX_MS 를 넘지 않는다 */
export function showTiming(text: string): ShowTiming {
  const typingMs = Math.min(SHOW_MAX_TYPING_MS, Math.max(SHOW_MIN_TYPING_MS, [...text].length * SHOW_CHAR_MS))
  return { openMs: SHOW_OPEN_MS, typingMs, holdMs: SHOW_HOLD_MS, totalMs: SHOW_OPEN_MS + typingMs + SHOW_HOLD_MS }
}

/** 화면에 보내는 show 이벤트 (화면 web/src/liveShow.ts 가 같은 꼴을 읽는다) */
export interface LiveShowEvent {
  id: string
  sessionId: string
  targetName: string
  /** 보내는 비서의 이름 (고른 인물을 따른다: Amy·Pray) */
  fromName: string
  text: string
  openMs: number
  typingMs: number
  holdMs: number
}

export interface ShowWriter {
  write(chunk: string): void
}

/** 따라가는 화면들(SSE 연결)과 연출 알리기. 던지지 않는다 (요청 처리 밖에서도 부른다) */
export class LiveShowHub {
  private readonly followers = new Set<ShowWriter>()

  /** 따라가는 화면 하나를 더한다. 돌려준 함수로 뺀다 (연결이 닫힐 때) */
  add(writer: ShowWriter): () => void {
    this.followers.add(writer)
    return () => {
      this.followers.delete(writer)
    }
  }

  get followerCount(): number {
    return this.followers.size
  }

  /** show 를 모든 따라가는 화면에 보낸다. 따라가는 화면이 없으면 보내지 않고 false (부른 쪽은 기다리지 않는다) */
  announce(show: LiveShowEvent): boolean {
    if (this.followers.size === 0) return false
    this.send('show', show)
    return true
  }

  /** 연출 뒤 결과 (화면이 통화 카드에 "보냄" 등을 띄운다) */
  finish(id: string, outcome: string): void {
    this.send('show-end', { id, outcome })
  }

  /** SSE 주석 줄 (연결 유지) */
  ping(chunk: string): void {
    for (const writer of [...this.followers]) this.write(writer, chunk)
  }

  private send(event: string, data: unknown): void {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const writer of [...this.followers]) this.write(writer, chunk)
  }

  private write(writer: ShowWriter, chunk: string): void {
    try {
      writer.write(chunk)
    } catch {
      // 닫히는 중인 연결 — close 가 곧 뺀다
      this.followers.delete(writer)
    }
  }
}

/** 지금 보내기의 결과 (confirm 응답에 그대로 싣는다) */
export type SendNowResult =
  | { outcome: 'sent'; isQueued: boolean }
  | { outcome: 'deferred'; reason: string | null }
  | { outcome: 'removed' }
  /** failed 또는 결과를 기다리다 넘은 sending (전과 같은 꼴) */
  | { outcome: string; failure: unknown }

export interface SendNowDeps {
  now(): number
  sleep(ms: number): Promise<void>
  hub: LiveShowHub
  /** 지금 판정 (예약 보내기 sendDecision 을 지금 시각으로). defer 면 이유 */
  decide(): { kind: 'send' } | { kind: 'defer'; reason: string } | { kind: 'fail' }
  /** 예약 메시지를 at(ISO)에 만든다. 만든 ID */
  add(at: string): string
  /** 받는 세션이 차례 중인지 (보내면 대기열로 들어간다) */
  isTargetWorking(): boolean
  /** 예약 보내기 회차를 한 번 돌리고 시작한 보내기를 기다린다 */
  tick(): Promise<void>
  /** 그 메시지의 지금 상태. 지워졌으면 null */
  statusOf(id: string): { status: string; failure?: unknown } | null
  /** 보내는 중(sending)이면 이만큼까지 결과를 기다린다 */
  resultWaitMs: number
}

/**
 * 비서의 "지금 보내기" (확인 2단계를 지난 뒤). 예약 보내기 경로로 한 번만 보낸다:
 * - 지금 보낼 수 있고(판정 send) 따라가는 화면이 있으면 → 예약 시각을 연출이 끝나는 때로 잡아 만들고, show 를 알리고, 그때까지 기다렸다 회차를 돌린다.
 *   기다리는 사이 서버가 꺼지면 메시지는 pending 으로 남아 다음 시작 때 보내진다 (빠지지 않는다). 화면이 닫혀도 서버는 그대로 보낸다 (두 번 가지 않는다)
 * - 아니면(따라가는 화면 없음·미룰 때) 지연 없이 지금 시각으로 만들고 바로 회차를 돌린다 (전과 같다)
 */
export async function sendNowWithShow(text: string, targetId: string, targetName: string, fromName: string, deps: SendNowDeps): Promise<SendNowResult> {
  const startedAt = deps.now()
  const decision = deps.decide()
  const timing = decision.kind === 'send' && deps.hub.followerCount > 0 ? showTiming(text) : null
  const dueAt = startedAt + (timing?.totalMs ?? 0)
  const id = deps.add(new Date(dueAt).toISOString())
  const isShown =
    timing !== null &&
    deps.hub.announce({ id, sessionId: targetId, targetName, fromName, text, openMs: timing.openMs, typingMs: timing.typingMs, holdMs: timing.holdMs })
  // 예약 시각 전에 회차를 돌리면 "아직 때가 아님" 으로 남는다 — 타이머가 조금 일찍 깨도 그때까지 기다린다
  while (deps.now() < dueAt) await deps.sleep(dueAt - deps.now())
  const deferral = isShown ? deps.decide() : decision
  const isQueued = deps.isTargetWorking()
  await deps.tick()
  const deadline = deps.now() + deps.resultWaitMs
  let current = deps.statusOf(id)
  while (current?.status === 'sending' && deps.now() < deadline) {
    await deps.sleep(200)
    current = deps.statusOf(id)
  }
  const result: SendNowResult = !current
    ? { outcome: 'removed' }
    : current.status === 'sent'
      ? { outcome: 'sent', isQueued }
      : current.status === 'pending'
        ? { outcome: 'deferred', reason: deferral.kind === 'defer' ? deferral.reason : null }
        : { outcome: current.status, failure: current.failure ?? null }
  if (isShown) deps.hub.finish(id, result.outcome)
  return result
}
