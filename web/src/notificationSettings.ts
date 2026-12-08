import {
  notificationSettingsOf,
  TOAST_SECONDS,
  UNTIL_HANDLED,
  type NotificationPatch,
  type ToastDuration,
  type ToastDurationKey,
  type ToastPosition,
  type ToastSize,
  type ToastStyle,
} from '@pray/host/notificationSettings'
import type { NotificationSettings } from './types'

export type NotificationKey = 'enabled' | 'done' | 'myTurn' | 'needsApproval' | 'handOver' | 'reminders' | 'scheduledFailed' | 'sound'

/** 스위치 줄. durationKey 가 있는 줄은 오른쪽에 Pray 토스트 시간 고르기가 있다 */
export const NOTIFICATION_ROWS: { key: NotificationKey; label: string; description: string | null; durationKey: ToastDurationKey | null }[] = [
  { key: 'done', label: 'Done', description: 'A session finished its turn', durationKey: 'done' },
  { key: 'myTurn', label: 'My turn', description: 'A session is waiting for your reply', durationKey: 'myTurn' },
  { key: 'needsApproval', label: 'Needs approval', description: 'A session needs tool approval', durationKey: 'needsApproval' },
  { key: 'handOver', label: 'Hand over', description: "A lead's context passed 150k", durationKey: 'handOver' },
  { key: 'reminders', label: 'Reminders', description: null, durationKey: 'reminders' },
  { key: 'scheduledFailed', label: 'Scheduled message failed', description: null, durationKey: 'scheduledFailed' },
  { key: 'sound', label: 'Sound', description: null, durationKey: null },
]

const KEYS: NotificationKey[] = ['enabled', ...NOTIFICATION_ROWS.map((row) => row.key)]

export const STYLE_OPTIONS: { value: ToastStyle; label: string }[] = [
  { value: 'pray', label: 'Pray toast' },
  { value: 'windows', label: 'Windows notification' },
]

export const POSITION_OPTIONS: { value: ToastPosition; label: string }[] = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' },
]

export const SIZE_OPTIONS: { value: ToastSize; label: string; hint: string }[] = [
  { value: 'standard', label: 'Standard', hint: 'Face, title, one line and team › part' },
  { value: 'compact', label: 'Compact', hint: 'Face, title and one line' },
]

/** 시간 고르기의 값·글자. select 값은 글이라 'until-handled' 또는 초 */
export const DURATION_OPTIONS: { value: string; label: string }[] = [
  { value: UNTIL_HANDLED, label: 'Until handled' },
  ...TOAST_SECONDS.map((seconds) => ({ value: String(seconds), label: `${seconds} sec` })),
]

/** select 값 → 시간. 모르는 값이면 null */
export function durationOfOption(value: string): ToastDuration | null {
  if (value === UNTIL_HANDLED) return UNTIL_HANDLED
  const seconds = Number(value)
  return (TOAST_SECONDS as readonly number[]).includes(seconds) ? (seconds as ToastDuration) : null
}

/**
 * 응답에서 설정 읽기: boolean 키는 모두 boolean 이어야 한다 (아니면 null). 토스트 키는 host 와 같은 해석 —
 * 옛 서버(토스트 키 없음)·틀린 값은 그 키만 기본값
 */
export function parseNotificationSettings(value: unknown): NotificationSettings | null {
  const settings = (value as { settings?: unknown } | null)?.settings
  if (typeof settings !== 'object' || settings === null) return null
  const record = settings as Record<string, unknown>
  if (!KEYS.every((key) => typeof record[key] === 'boolean')) return null
  return notificationSettingsOf(record)
}

/** patch 를 합친 새 설정 (toastDurations 는 종류마다) */
export function withNotificationPatch(settings: NotificationSettings, patch: NotificationPatch): NotificationSettings {
  return { ...settings, ...patch, toastDurations: { ...settings.toastDurations, ...patch.toastDurations } }
}

/**
 * 실패한 PUT 을 되돌릴 때: patch 의 키마다 아직 낙관적으로 바꾼 값이면 이전 값으로 (그 사이 다른 요청이 바꿨으면 그대로 둔다).
 * toastDurations 는 종류마다 같은 규칙
 */
export function revertNotificationPatch(settings: NotificationSettings, patch: NotificationPatch, previous: NotificationSettings): NotificationSettings {
  let next = settings
  for (const [key, attempted] of Object.entries(patch)) {
    if (key === 'toastDurations') continue
    const name = key as Exclude<keyof NotificationSettings, 'toastDurations'>
    if (next[name] === attempted) next = { ...next, [name]: previous[name] }
  }
  for (const [kind, attempted] of Object.entries(patch.toastDurations ?? {})) {
    const name = kind as ToastDurationKey
    if (next.toastDurations[name] === attempted) next = { ...next, toastDurations: { ...next.toastDurations, [name]: previous.toastDurations[name] } }
  }
  return next
}
