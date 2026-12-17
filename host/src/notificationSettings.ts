/**
 * 알림 설정 `~/.claude/pray/notifications.json`: 트레이 알림을 띄울지 (전체·종류별·소리)와 Pray 토스트의 방식·위치·크기·종류별 시간. 꼴·해석·patch 검증 순수 함수.
 * 파일 읽기·쓰기는 서버 `server/src/notificationSettings.ts`, 트레이는 CommonJS 빌드라 `desktop/src/notificationSettings.ts` 에 같은 규칙 사본 (같이 고친다)
 */

export interface NotificationSettings {
  /** 전체 스위치. false 면 트레이가 아무 알림도 띄우지 않는다 (트레이 메뉴 Notifications 체크) */
  enabled: boolean
  done: boolean
  myTurn: boolean
  needsApproval: boolean
  handOver: boolean
  reminders: boolean
  scheduledFailed: boolean
  /** false 면 소리 없이 */
  sound: boolean
  /** 알림 방식: Pray 가 그리는 토스트 창 또는 Windows 알림 */
  toastStyle: ToastStyle
  /** Pray 토스트를 띄울 주 모니터 작업 영역의 자리 (아홉 곳) */
  toastPosition: ToastPosition
  /** Pray 토스트 크기 */
  toastSize: ToastSize
  /** Pray 토스트가 남는 시간 (종류별). 초 또는 처리할 때까지 */
  toastDurations: ToastDurations
}

export const TOAST_STYLES = ['pray', 'windows'] as const
export type ToastStyle = (typeof TOAST_STYLES)[number]
/** 주 모니터 작업 영역의 아홉 자리 (위·가운데·아래 × 왼쪽·가운데·오른쪽). 앞 넷은 예전 모서리 값 그대로 */
export const TOAST_POSITIONS = [
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left',
  'top-center',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-center',
] as const
export type ToastPosition = (typeof TOAST_POSITIONS)[number]
export const TOAST_SIZES = ['standard', 'compact'] as const
export type ToastSize = (typeof TOAST_SIZES)[number]
/** 고를 수 있는 초 */
export const TOAST_SECONDS = [5, 7, 10, 15, 30, 60] as const
/** 사람이 누르거나 닫을 때까지 남는다 (원인이 풀리면 저절로 사라진다) */
export const UNTIL_HANDLED = 'until-handled'
export type ToastDuration = (typeof TOAST_SECONDS)[number] | typeof UNTIL_HANDLED
/** 시간을 고르는 알림 종류 (종류 스위치가 있는 것). 훅 경고·업데이트 받음은 7초 고정 */
export const TOAST_DURATION_KEYS = ['done', 'myTurn', 'needsApproval', 'handOver', 'reminders', 'scheduledFailed'] as const
export type ToastDurationKey = (typeof TOAST_DURATION_KEYS)[number]
export type ToastDurations = Record<ToastDurationKey, ToastDuration>
/** 종류 스위치가 없는 알림(훅 경고·업데이트 받음)·시험 토스트의 시간 */
export const FIXED_TOAST_SECONDS = 7

/** 답을 기다리는 것(승인·내 차례·Reminders)만 남기고 나머지는 7초 */
export const DEFAULT_TOAST_DURATIONS: ToastDurations = {
  done: 7,
  myTurn: UNTIL_HANDLED,
  needsApproval: UNTIL_HANDLED,
  handOver: 7,
  reminders: UNTIL_HANDLED,
  scheduledFailed: 7,
}

/** boolean 키 (전체·종류별·소리) */
export const NOTIFICATION_SETTING_KEYS = [
  'enabled',
  'done',
  'myTurn',
  'needsApproval',
  'handOver',
  'reminders',
  'scheduledFailed',
  'sound',
] as const satisfies readonly (keyof NotificationSettings)[]

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  done: true,
  myTurn: true,
  needsApproval: true,
  handOver: true,
  reminders: true,
  scheduledFailed: true,
  sound: true,
  toastStyle: 'pray',
  toastPosition: 'bottom-right',
  toastSize: 'standard',
  toastDurations: DEFAULT_TOAST_DURATIONS,
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

export function isToastDuration(value: unknown): value is ToastDuration {
  return value === UNTIL_HANDLED || (typeof value === 'number' && (TOAST_SECONDS as readonly number[]).includes(value))
}

/** 해석한 값 → 종류별 시간. 객체가 아니면 전부 기본값, 키가 없거나 허용 값이 아니면 그 키만 기본값 */
function toastDurationsOf(value: unknown): ToastDurations {
  const durations = { ...DEFAULT_TOAST_DURATIONS }
  if (!isPlainObject(value)) return durations
  for (const key of TOAST_DURATION_KEYS) {
    const each = value[key]
    if (isToastDuration(each)) durations[key] = each
  }
  return durations
}

/** 해석한 값 → 설정. 객체가 아니면 전부 기본값, 키가 없거나 꼴·허용 값이 아니면 그 키만 기본값 (toastDurations 는 종류마다) */
export function notificationSettingsOf(value: unknown): NotificationSettings {
  const settings = { ...DEFAULT_NOTIFICATION_SETTINGS, toastDurations: { ...DEFAULT_TOAST_DURATIONS } }
  if (!isPlainObject(value)) return settings
  for (const key of NOTIFICATION_SETTING_KEYS) {
    const each = value[key]
    if (typeof each === 'boolean') settings[key] = each
  }
  if (isOneOf(TOAST_STYLES, value.toastStyle)) settings.toastStyle = value.toastStyle
  if (isOneOf(TOAST_POSITIONS, value.toastPosition)) settings.toastPosition = value.toastPosition
  if (isOneOf(TOAST_SIZES, value.toastSize)) settings.toastSize = value.toastSize
  settings.toastDurations = toastDurationsOf(value.toastDurations)
  return settings
}

/** 파일 글 → 해석한 값. 없거나(null) 해석이 안 되면 null (알림 설정이라 막지 않고 기본값으로 읽는다). BOM 은 뗀다 */
export function parseNotificationJson(text: string | null): unknown {
  if (text === null) return null
  try {
    return JSON.parse(text.replace(/^﻿/, '')) as unknown
  } catch {
    return null
  }
}

/** 파일 글 → 설정 (없음·깨짐 = 전부 기본값) */
export function parseNotificationSettings(text: string | null): NotificationSettings {
  return notificationSettingsOf(parseNotificationJson(text))
}

/** PUT 의 일부 값. toastDurations 도 일부 종류만 보낼 수 있다 (지금 값에 종류마다 합친다) */
export type NotificationPatch = Partial<Omit<NotificationSettings, 'toastDurations'>> & { toastDurations?: Partial<ToastDurations> }

export type NotificationPatchResult = { patch: NotificationPatch } | { message: string }

/** PUT 본문의 settings 검증. 객체가 아니거나 모르는 키·꼴이 틀린 값이면 화면에 보낼 영어 문구 */
export function parseNotificationPatch(value: unknown): NotificationPatchResult {
  if (!isPlainObject(value)) return { message: 'settings must be an object' }
  const keys = NOTIFICATION_SETTING_KEYS as readonly string[]
  const patch: NotificationPatch = {}
  for (const [key, each] of Object.entries(value)) {
    if (keys.includes(key)) {
      if (typeof each !== 'boolean') return { message: `${key} must be true or false` }
      patch[key as (typeof NOTIFICATION_SETTING_KEYS)[number]] = each
    } else if (key === 'toastStyle') {
      if (!isOneOf(TOAST_STYLES, each)) return { message: `toastStyle must be one of ${TOAST_STYLES.join(', ')}` }
      patch.toastStyle = each
    } else if (key === 'toastPosition') {
      if (!isOneOf(TOAST_POSITIONS, each)) return { message: `toastPosition must be one of ${TOAST_POSITIONS.join(', ')}` }
      patch.toastPosition = each
    } else if (key === 'toastSize') {
      if (!isOneOf(TOAST_SIZES, each)) return { message: `toastSize must be one of ${TOAST_SIZES.join(', ')}` }
      patch.toastSize = each
    } else if (key === 'toastDurations') {
      if (!isPlainObject(each)) return { message: 'toastDurations must be an object' }
      const durations: Partial<ToastDurations> = {}
      for (const [kind, duration] of Object.entries(each)) {
        if (!isOneOf(TOAST_DURATION_KEYS, kind)) return { message: `Unknown toast duration: ${kind}` }
        if (!isToastDuration(duration)) return { message: `toastDurations.${kind} must be ${UNTIL_HANDLED} or one of ${TOAST_SECONDS.join(', ')}` }
        durations[kind] = duration
      }
      patch.toastDurations = durations
    } else {
      return { message: `Unknown notification setting: ${key}` }
    }
  }
  return { patch }
}

/**
 * 저장할 파일 내용: 지금 해석한 값의 모르는 키는 그대로 두고(새 코드가 더한 키를 옛 쪽이 지우지 않게) 아는 키는 해석한 설정 + patch.
 * toastDurations 는 종류마다 합친다 (그 안의 모르는 종류는 남지 않는다). 결과의 settings 는 합친 전체
 */
export function mergeNotificationFile(current: unknown, patch: NotificationPatch): { file: Record<string, unknown>; settings: NotificationSettings } {
  const now = notificationSettingsOf(current)
  const settings: NotificationSettings = { ...now, ...patch, toastDurations: { ...now.toastDurations, ...patch.toastDurations } }
  const file = { ...(isPlainObject(current) ? current : {}), ...settings }
  return { file, settings }
}
