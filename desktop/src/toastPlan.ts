/**
 * Pray 토스트(트레이가 직접 그리는 알림 창)의 규칙: 무엇이 같은 알림인지·남는 시간·마우스 올림 멈춤·넘칠 때 묶기·자리·원인이 풀렸는지.
 * Electron 을 쓰지 않는 순수 함수 (창은 prayToast.ts)
 */
import { CONTEXT_WARN_TOKENS, type NotifyKind, type NotifySession } from './notify'
import {
  FIXED_TOAST_SECONDS,
  settingKeyOf,
  UNTIL_HANDLED,
  type NotificationSettings,
  type ToastDuration,
  type ToastPosition,
  type ToastSize,
} from './notificationSettings'
import type { NoticeRingKind } from './icon'

/** 알림이 무엇에 대한 것인지. 같은 키(toastKeyOf)의 새 알림은 앞 것을 대신하고, 원인이 풀렸는지 판정에 쓴다 */
export type ToastSource =
  | { type: 'session'; sessionId: string; kind: NotifyKind }
  | { type: 'reminder'; reminderId: string; firedAt: string }
  | { type: 'scheduled'; scheduledId: string }
  | { type: 'hook' }
  | { type: 'update' }
  | { type: 'test' }

/** 같은 세션·같은 Reminder·같은 예약 보내기면 같은 키 */
export function toastKeyOf(source: ToastSource): string {
  switch (source.type) {
    case 'session':
      return `session:${source.sessionId}`
    case 'reminder':
      return `reminder:${source.reminderId}`
    case 'scheduled':
      return `scheduled:${source.scheduledId}`
    default:
      return source.type
  }
}

/** 남는 시간(ms). null = 처리할 때까지 (사람이 누르거나 닫거나 원인이 풀릴 때까지) */
export function toastDurationMs(source: ToastSource, settings: Pick<NotificationSettings, 'toastDurations'>): number | null {
  let duration: ToastDuration
  if (source.type === 'session') duration = settings.toastDurations[settingKeyOf(source.kind)]
  else if (source.type === 'reminder') duration = settings.toastDurations.reminders
  else if (source.type === 'scheduled') duration = settings.toastDurations.scheduledFailed
  else duration = FIXED_TOAST_SECONDS as ToastDuration
  return duration === UNTIL_HANDLED ? null : duration * 1000
}

/** 테두리 색이 있는 종류 (묶음 카드의 가장 급한 색). 훅 경고·업데이트·시험은 없음 */
export function ringKindOf(source: ToastSource): NoticeRingKind | null {
  if (source.type === 'session') return source.kind
  if (source.type === 'reminder') return 'reminder'
  if (source.type === 'scheduled') return 'scheduled-failed'
  return null
}

/** 묶음 카드 그림의 테두리: 가장 급한 종류 (승인 대기 → 내 차례 → Reminder → 예약 실패 → 인계 → 끝남). 없으면 null (Pray 마크) */
export function urgentRingKind(kinds: readonly (NoticeRingKind | null)[]): NoticeRingKind | null {
  const order: NoticeRingKind[] = ['needs-approval', 'my-turn', 'reminder', 'scheduled-failed', 'hand-over', 'done']
  return order.find((kind) => kinds.includes(kind)) ?? null
}

export interface ToastItem {
  key: string
  source: ToastSource
  /** 묶음 카드의 한 줄 ("팀 › 파트 · 제목") */
  line: string
  /** 처리할 때까지 남는 것 */
  isSticky: boolean
  /** 남은 시간(ms). 남는 것은 null */
  remainingMs: number | null
  /** 시간이 흐르기 시작한 시각. 멈췄으면(마우스 올림) null */
  runningSince: number | null
}

export function newToastItem(source: ToastSource, line: string, durationMs: number | null, now: number): ToastItem {
  return {
    key: toastKeyOf(source),
    source,
    line,
    isSticky: durationMs === null,
    remainingMs: durationMs,
    runningSince: durationMs === null ? null : now,
  }
}

/** 같은 키가 있으면 그 자리에서 바꾸고(위치가 튀지 않게), 없으면 끝(모서리에서 가장 먼 쪽)에 더한다 */
export function upsertToast(items: readonly ToastItem[], item: ToastItem): ToastItem[] {
  const index = items.findIndex((each) => each.key === item.key)
  if (index < 0) return [...items, item]
  return items.map((each, i) => (i === index ? item : each))
}

/** 남은 시간(ms). 남는 것은 null */
export function remainingOf(item: ToastItem, now: number): number | null {
  if (item.remainingMs === null) return null
  return item.runningSince === null ? item.remainingMs : item.remainingMs - (now - item.runningSince)
}

/** 마우스를 올린 카드의 알림: 시간을 멈춘다 */
export function pauseToasts(items: readonly ToastItem[], keys: ReadonlySet<string>, now: number): ToastItem[] {
  return items.map((item) =>
    keys.has(item.key) && item.runningSince !== null ? { ...item, remainingMs: remainingOf(item, now), runningSince: null } : item,
  )
}

/** 마우스가 떠난 뒤 다시 흐를 때 적어도 이만큼은 남긴다 (떠나자마자 사라지지 않게) */
export const MIN_RESUME_MS = 2000

/** 마우스가 떠난 카드의 알림: 남은 시간(적어도 MIN_RESUME_MS)부터 다시 흐른다 */
export function resumeToasts(items: readonly ToastItem[], keys: ReadonlySet<string>, now: number): ToastItem[] {
  return items.map((item) =>
    keys.has(item.key) && item.remainingMs !== null && item.runningSince === null
      ? { ...item, remainingMs: Math.max(item.remainingMs, MIN_RESUME_MS), runningSince: now }
      : item,
  )
}

/** 시간이 다 된 알림의 키 */
export function expiredToastKeys(items: readonly ToastItem[], now: number): string[] {
  return items.filter((item) => item.runningSince !== null && (remainingOf(item, now) ?? 1) <= 0).map((item) => item.key)
}

/** 다음에 시간이 다 되는 때까지(ms). 흐르는 것이 없으면 null */
export function nextExpiryMs(items: readonly ToastItem[], now: number): number | null {
  const left = items.filter((item) => item.runningSince !== null).map((item) => Math.max(0, remainingOf(item, now) ?? 0))
  return left.length > 0 ? Math.min(...left) : null
}

/** 화면에 따로 띄우는 카드 수의 상한. 넘으면 (상한 - 1)장 + 묶음 카드 한 장 */
export const MAX_VISIBLE_TOASTS = 4

/**
 * 넘칠 때: 따로 띄울 것(singles)과 묶음 카드에 넣을 것(more). 남는 것(처리할 때까지)을 먼저 따로 띄우고 그다음 오래된 것부터 —
 * 묶음에 든 남는 알림도 없어지지 않고 자리가 나면 다시 따로 뜬다. 둘 다 원래 순서를 지킨다
 */
export function planToasts(items: readonly ToastItem[], max = MAX_VISIBLE_TOASTS): { singles: ToastItem[]; more: ToastItem[] } {
  if (items.length <= max) return { singles: [...items], more: [] }
  const ranked = [...items].sort((a, b) => Number(b.isSticky) - Number(a.isSticky))
  const chosen = new Set(ranked.slice(0, max - 1).map((item) => item.key))
  return { singles: items.filter((item) => chosen.has(item.key)), more: items.filter((item) => !chosen.has(item.key)) }
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** 카드 폭 (DIP). Compact 는 머리·제목·본문만이라 좁다 */
export const TOAST_WIDTHS: Record<ToastSize, number> = { standard: 360, compact: 300 }
/** 화면 가장자리와 카드 사이·카드 사이 (DIP) */
export const TOAST_MARGIN = 12
export const TOAST_GAP = 8

/**
 * 카드 자리 (주 모니터 작업 영역 기준, DIP — Electron 이 배율을 맞춘다). 0번이 기준 자리에 가장 가깝고 뒤로 갈수록 멀어진다:
 * 아래 줄이면 아래 가장자리에서 위로, 위 줄이면 위 가장자리에서 아래로 쌓는다. 가운데 줄은 0번 카드를 세로 가운데에 두고 그 아래로 쌓는다
 * (묶음 전체를 가운데 맞추면 새 카드가 올 때마다 떠 있는 카드가 움직여서) — 다만 아래 가장자리(12px)를 넘으면 넘는 만큼 전체를 위로 올린다
 * (배율 150% 노트북은 작업 영역이 약 670 DIP 라 4장이면 넘는다. 위 가장자리보다는 올리지 않는다). 가운데 열은 가로 가운데.
 * 모서리·위·아래 줄은 작업 영역을 넘는 카드도 자리는 준다 (상한이 있어 보통 넘지 않는다)
 */
export function layoutToasts(heights: readonly number[], area: Rect, position: ToastPosition, width: number): Rect[] {
  const isRight = position.endsWith('right')
  const isCenter = position.endsWith('center')
  const isBottom = position.startsWith('bottom')
  const isMiddle = position.startsWith('middle')
  const x = isCenter ? area.x + (area.width - width) / 2 : isRight ? area.x + area.width - TOAST_MARGIN - width : area.x + TOAST_MARGIN
  let edge = isBottom ? area.y + area.height - TOAST_MARGIN : isMiddle ? area.y + (area.height - (heights[0] ?? 0)) / 2 : area.y + TOAST_MARGIN
  const ys = heights.map((height) => {
    const y = isBottom ? edge - height : edge
    edge = isBottom ? edge - height - TOAST_GAP : edge + height + TOAST_GAP
    return y
  })
  let shift = 0
  if (isMiddle && heights.length > 0) {
    const overflow = ys[ys.length - 1] + heights[heights.length - 1] - (area.y + area.height - TOAST_MARGIN)
    shift = Math.max(0, Math.min(overflow, ys[0] - (area.y + TOAST_MARGIN)))
  }
  return heights.map((height, index) => ({ x: Math.round(x), y: Math.round(ys[index] - shift), width, height }))
}

/**
 * 세션 알림의 원인이 풀렸는지: 세션이 없어졌거나 근무가 아니거나, 알린 상태(done·my-turn·needs-approval)가 아니게 됐거나
 * (다시 일하기 시작함 포함), 인계는 리드가 아니거나 문맥이 경고 단계 아래로 내려갔을 때
 */
export function isSessionToastResolved(source: Extract<ToastSource, { type: 'session' }>, sessions: readonly NotifySession[]): boolean {
  const session = sessions.find((each) => each.id === source.sessionId)
  if (!session || !session.isAlive) return true
  if (source.kind === 'hand-over') {
    return session.role !== 'lead' || !(typeof session.contextTokens === 'number' && session.contextTokens >= CONTEXT_WARN_TOKENS)
  }
  return session.status !== source.kind
}

/** 지금 화면에서 보고 있는 세션의 알림인지. Reminders·예약 실패는 대화를 보는 것으로 처리되지 않아 (확인을 눌러야 한다) 아니다 */
export function isViewedSessionToast(source: ToastSource, viewedSessionId: string): boolean {
  return source.type === 'session' && source.sessionId === viewedSessionId
}

/** 예약 보내기 실패 알림의 원인이 풀렸는지: 목록에서 없어졌거나 실패가 아니거나 사람이 확인했을 때 */
export function isScheduledToastResolved(
  scheduledId: string,
  items: readonly { id: string; status: string; acknowledgedAt: string | null }[],
): boolean {
  const item = items.find((each) => each.id === scheduledId)
  return !item || item.status !== 'failed' || item.acknowledgedAt !== null
}
