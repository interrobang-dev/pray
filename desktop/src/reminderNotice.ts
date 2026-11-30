/** 알림(Reminders)이 울렸을 때의 Windows 알림 판정과 글자. Electron 을 쓰지 않는 순수 함수 */
import { bundleToast, fitOneLine, nameOf, placeLabel, placeOf, type NotifySession } from './notify'
import type { ToastActions, ToastContent } from './toast'

/** 만든 이. host/src/reminder.ts 의 ReminderCreator 사본 (desktop 은 CommonJS 빌드라 host 를 import 하지 않는다) */
export type NotifyReminderCreator =
  | { kind: 'user' }
  | { kind: 'lead'; teamId: string; partId: string | null; sessionId: string | null }

/** `GET /api/reminders` 의 한 항목. host/src/reminder.ts 의 Reminder 사본 — 서버 꼴을 고치면 같이 고친다 */
export interface NotifyReminder {
  id: string
  text: string
  /** 울릴 시각 (UTC ISO) */
  at: string
  createdAt: string
  createdBy: NotifyReminderCreator
  /** 서버가 울린 시각. 아직이면(미룬 것 포함) null */
  firedAt: string | null
  /** 서버가 꺼져 있던 사이 지나 늦게 울렸다. 울리기 전에는 키가 없다 */
  isLate?: boolean
  /** 사람이 확인한 시각. 확인 전이면 null */
  acknowledgedAt: string | null
}

/** `/api/office` 중 알림 자리 글자와 누를 때 대상에 쓰는 필드 (notify.ts 의 NotifyOffice 에 지금 리드를 더한 것) */
export interface ReminderOffice {
  teams: { id: string; name: string; leadSessionId?: string; parts?: { id: string; name: string; leadSessionId?: string }[] }[]
}

// host/src/reminder.ts 의 다시 울리기 판정 사본 (sessionNotice.test.ts 가 같은 결과인지 본다 — 같이 고친다)

/** 확인하거나 미룰 때까지 이 간격으로 다시 울린다 (횟수 상한 없음) */
export const REMINDER_RING_MS = 5 * 60_000

/** 몇 번째 울림인지: 0 = 첫 울림, 그 뒤 5분마다 1씩. 저장하지 않고 firedAt 으로 센다 */
export function reminderRound(firedAt: string, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(firedAt)) / REMINDER_RING_MS))
}

/** 알림 ID → 마지막으로 울린(꺼 둬서 적기만 한 것 포함) firedAt 과 회차 */
export type RungMap = ReadonlyMap<string, { firedAt: string; round: number }>

/**
 * 이번에 울릴 것: 울렸고 확인 전인 것 중 (firedAt, 회차)가 rung 보다 새로운 것 (넣은 순서). 놓친 여러 회차는 한 번만 울리고,
 * 미룬 뒤 다시 울린 것은 firedAt 이 달라 울린다. 돌려주는 rung 은 due 를 적고 목록에 없는 것을 뺀 새 Map (넘긴 것은 안 바꾼다).
 * rung 은 메모리에만 있어 처음(빈 Map)에는 확인 전인 것을 모두 한 번 울린다
 */
export function dueRings<T extends Pick<NotifyReminder, 'id' | 'firedAt' | 'acknowledgedAt'>>(rung: RungMap, reminders: readonly T[], now: number): { due: T[]; rung: RungMap } {
  const next = new Map<string, { firedAt: string; round: number }>()
  const due: T[] = []
  for (const reminder of reminders) {
    const last = rung.get(reminder.id)
    if (last) next.set(reminder.id, last)
    const { firedAt } = reminder
    if (firedAt === null || reminder.acknowledgedAt !== null || Number.isNaN(Date.parse(firedAt))) continue
    const round = reminderRound(firedAt, now)
    if (last && last.firedAt === firedAt && round <= last.round) continue
    next.set(reminder.id, { firedAt, round })
    due.push(reminder)
  }
  return { due, rung: next }
}

/** 띄운 토스트가 아직 유효한지: 그때 울린 그대로(firedAt)이고 확인 전. 아니면(확인·미루기·삭제) 토스트를 닫는다 */
export function isStillRinging(reminders: readonly NotifyReminder[], reminderId: string, firedAt: string): boolean {
  return reminders.some((each) => each.id === reminderId && each.firedAt === firedAt && each.acknowledgedAt === null)
}

export type SnoozeChoice = '10m' | '1h' | 'tomorrow'

const SNOOZE_INPUT_ID = 'snooze'
const SNOOZE_CHOICES: { id: SnoozeChoice; content: string }[] = [
  { id: '10m', content: '10 min' },
  { id: '1h', content: '1 hour' },
  { id: 'tomorrow', content: 'Tomorrow 9:00' },
]

/** 버튼 arguments. 앞의 type=action&action=<번호> 는 Electron 44 가 action 활성화로 보내는 꼴이고, 뒤가 우리 값 (tag= 는 넣지 않는다 — 있으면 Notification 객체의 action 이벤트로도 온다) */
function actionArgument(index: number, kind: string, reminderId?: string): string {
  return `type=action&action=${index}&reminder=${kind}${reminderId === undefined ? '' : `&id=${encodeURIComponent(reminderId)}`}`
}

/** 알림 하나의 버튼: [10 min ▾][Snooze] · [Done] */
export function reminderActions(reminderId: string): ToastActions {
  return {
    select: { id: SNOOZE_INPUT_ID, defaultId: '10m', choices: SNOOZE_CHOICES },
    buttons: [
      { content: 'Snooze', argument: actionArgument(0, 'snooze', reminderId), inputId: SNOOZE_INPUT_ID },
      { content: 'Done', argument: actionArgument(1, 'done', reminderId) },
    ],
  }
}

/** 묶음 알림의 버튼. 버튼이 하나라도 있어야 화면에 남는다 (scenario="reminder") */
export function bundleActions(): ToastActions {
  return { buttons: [{ content: 'Open', argument: actionArgument(0, 'open') }] }
}

export type ReminderActivation = { kind: 'done'; reminderId: string } | { kind: 'snooze'; reminderId: string; choice: SnoozeChoice } | { kind: 'open' }

/** Notification.handleActivation 으로 온 값 → 무엇을 눌렀는지. 우리 버튼이 아니면(본문 클릭 등) null. 고른 값이 없거나 모르면 10분 */
export function parseReminderActivation(argument: string, userInputs: Record<string, string> | undefined): ReminderActivation | null {
  const params = new URLSearchParams(argument)
  if (params.get('type') !== 'action') return null
  const kind = params.get('reminder')
  if (kind === 'open') return { kind }
  const reminderId = params.get('id')
  if (!reminderId) return null
  if (kind === 'done') return { kind, reminderId }
  if (kind !== 'snooze') return null
  const choice = SNOOZE_CHOICES.find((each) => each.id === userInputs?.[SNOOZE_INPUT_ID])?.id ?? '10m'
  return { kind, reminderId, choice }
}

/** 미룰 시각 (UTC ISO). 내일 9시는 이 PC 시각 */
export function snoozeUntil(choice: SnoozeChoice, now: Date): string {
  if (choice === 'tomorrow') return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9).toISOString()
  return new Date(now.getTime() + (choice === '10m' ? 10 : 60) * 60_000).toISOString()
}

/** 등록한 리드 세션 (그림의 인물 머리). 사람이 등록했거나 세션을 못 찾으면 undefined (Pray 마크) */
export function reminderSession(reminder: NotifyReminder, sessions: readonly NotifySession[]): NotifySession | undefined {
  const creator = reminder.createdBy
  if (creator.kind !== 'lead' || !creator.sessionId) return undefined
  return sessions.find((session) => session.id === creator.sessionId)
}

/** "[Lead] 이름" · "[Part lead] 이름". 역할은 화면 creatorLabel(web/src/reminders.ts)처럼 partId 로, 세션을 못 찾으면 이름 없이. 사람이 등록한 것은 null */
function senderOf(reminder: NotifyReminder, sessions: readonly NotifySession[]): string | null {
  const creator = reminder.createdBy
  if (creator.kind !== 'lead') return null
  const role = creator.partId ? '[Part lead]' : '[Lead]'
  const session = reminderSession(reminder, sessions)
  return session ? `${role} ${nameOf(session)}` : role
}

/** "[Lead] 이름 · Reminder" (늦었으면 "Late reminder"). 사람이 등록한 것은 "Reminder", 리드 세션을 못 찾으면 "[Lead] Reminder" */
export function reminderTitle(reminder: NotifyReminder, sessions: readonly NotifySession[]): string {
  const label = reminder.isLate ? 'Late reminder' : 'Reminder'
  const sender = senderOf(reminder, sessions)
  if (!sender) return label
  return reminderSession(reminder, sessions) ? `${sender} · ${label}` : `${sender} ${label}`
}

/** 한 알림의 토스트: 제목 · 글 한 줄(fitOneLine) · 회색 줄 "팀 › 파트" (사람이 등록한 것·팀을 못 찾으면 줄 없음) */
export function reminderToast(
  reminder: NotifyReminder,
  sessions: readonly NotifySession[],
  office: ReminderOffice | null,
  iconUrl: string | null,
): ToastContent {
  const creator = reminder.createdBy
  const place = creator.kind === 'lead' ? placeOf({ teamId: creator.teamId, partId: creator.partId }, office) : null
  return { title: reminderTitle(reminder, sessions), body: fitOneLine(reminder.text), attribution: placeLabel(place), iconUrl }
}

/** 묶음 알림의 한 줄: "[Lead] 이름 · 글" (사람이 등록한 것은 글만) */
export function reminderBundleLine(reminder: NotifyReminder, sessions: readonly NotifySession[]): string {
  const sender = senderOf(reminder, sessions)
  return sender ? `${sender} · ${reminder.text}` : reminder.text
}

/** 묶음 알림 "Pray · N reminders": 본문은 bundleToast 와 같이 줄마다 (자르지 않는다) */
export function reminderBundleToast(lines: string[], iconUrl: string | null): ToastContent {
  return { ...bundleToast(lines, iconUrl), title: `Pray · ${lines.length} reminder${lines.length === 1 ? '' : 's'}` }
}

/**
 * 누를 때 열 세션: 그 지휘 단위(팀 직속·파트)의 지금 리드 — Hand over 로 등록한 리드가 바뀌었을 수 있다.
 * 지금 리드가 없거나 사무실 정보를 못 받았으면 등록한 리드(createdBy.sessionId). 사람이 등록한 것은 null (창만 연다)
 */
export function reminderTarget(reminder: NotifyReminder, office: ReminderOffice | null): string | null {
  const creator = reminder.createdBy
  if (creator.kind !== 'lead') return null
  const team = office?.teams.find((each) => each.id === creator.teamId)
  const unit = creator.partId ? team?.parts?.find((each) => each.id === creator.partId) : team
  return unit?.leadSessionId ?? creator.sessionId
}
