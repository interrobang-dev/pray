/**
 * 비서 보내기 연출의 순수 함수 (앱 전체 Live "지시하는 모습 보여 주기"). 규칙 → .claude/rules/live-call.md
 * 서버(server/src/liveShow.ts)가 따라가는 화면에 `show` 를 먼저 보내고 연출 시간만큼 기다린 뒤 실제로 보낸다.
 * 화면은 받은 때부터 opening(그 세션 패널 열기) → typing(입력칸 자리에 한 글자씩) → sending(다 친 글, 곧 보내짐) → done 으로 그리기만 한다 — 실제 입력은 서버가 한다
 */

export interface LiveShow {
  id: string
  sessionId: string
  targetName: string
  /** 보내는 비서의 이름 (Amy·Pray. 옛 서버는 보내지 않는다 — 그러면 Amy) */
  fromName: string
  text: string
  openMs: number
  typingMs: number
  holdMs: number
  /** 화면이 받은 시각 (ms). 단계는 이것부터 센다 */
  receivedAt: number
}

/** 다 친 뒤 서버가 Enter 를 보내기까지(출력이 700ms 조용해질 때) 기다리는 여유. 이 뒤로는 연출을 거둔다 (보낸 말풍선이 대화에 뜬다) */
export const SHOW_SEND_GRACE_MS = 1500

export type ShowStage = 'opening' | 'typing' | 'sending' | 'done'

/** show 이벤트 data → LiveShow. 꼴이 틀리면 null */
export function parseLiveShow(data: string, receivedAt: number): LiveShow | null {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return null
  }
  const v = value as Partial<Record<keyof LiveShow, unknown>> | null
  if (!v || typeof v.id !== 'string' || typeof v.sessionId !== 'string' || typeof v.text !== 'string') return null
  const ms = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null)
  const openMs = ms(v.openMs)
  const typingMs = ms(v.typingMs)
  const holdMs = ms(v.holdMs)
  if (openMs === null || typingMs === null || holdMs === null) return null
  return {
    id: v.id,
    sessionId: v.sessionId,
    targetName: typeof v.targetName === 'string' && v.targetName ? v.targetName : v.sessionId.slice(0, 8),
    fromName: typeof v.fromName === 'string' && v.fromName ? v.fromName : 'Amy',
    text: v.text,
    openMs,
    typingMs,
    holdMs,
    receivedAt,
  }
}

/** show-end 이벤트 data → { id, outcome }. 꼴이 틀리면 null */
export function parseShowEnd(data: string): { id: string; outcome: string } | null {
  try {
    const value = JSON.parse(data) as { id?: unknown; outcome?: unknown } | null
    return value && typeof value.id === 'string' && typeof value.outcome === 'string' ? { id: value.id, outcome: value.outcome } : null
  } catch {
    return null
  }
}

/** 지금 단계와 입력칸 자리에 보일 글 (글자 단위 — 한글이 반쪽으로 잘리지 않게 코드 포인트로 센다) */
export function showStageAt(show: LiveShow, now: number): { stage: ShowStage; typed: string } {
  const elapsed = now - show.receivedAt
  const chars = [...show.text]
  if (elapsed < show.openMs) return { stage: 'opening', typed: '' }
  const typingElapsed = elapsed - show.openMs
  if (typingElapsed < show.typingMs) {
    const count = show.typingMs > 0 ? Math.floor((chars.length * typingElapsed) / show.typingMs) : chars.length
    return { stage: 'typing', typed: chars.slice(0, count).join('') }
  }
  if (typingElapsed < show.typingMs + show.holdMs + SHOW_SEND_GRACE_MS) return { stage: 'sending', typed: show.text }
  return { stage: 'done', typed: show.text }
}

/** 연출이 끝난 때 (ms, receivedAt 기준 절대 시각) */
export function showDoneAt(show: LiveShow): number {
  return show.receivedAt + show.openMs + show.typingMs + show.holdMs + SHOW_SEND_GRACE_MS
}

/** 실제 보내기 결과 한 줄 (통화 카드 알림) */
export function showEndText(targetName: string, outcome: string): { text: string; isError: boolean } {
  if (outcome === 'sent') return { text: `Instruction sent to ${targetName}`, isError: false }
  if (outcome === 'deferred') return { text: `${targetName} is busy · Will send when it's free`, isError: false }
  if (outcome === 'removed') return { text: 'Instruction was removed before sending', isError: true }
  return { text: `Couldn't send to ${targetName} · Check Reminders`, isError: true }
}
