import { describe, expect, it } from 'vitest'
import type { NotifySession } from './notify'
import {
  bundleActions,
  dueRings,
  isStillRinging,
  parseReminderActivation,
  reminderActions,
  REMINDER_RING_MS,
  reminderBundleLine,
  reminderBundleToast,
  reminderSession,
  reminderTarget,
  reminderTitle,
  reminderToast,
  snoozeUntil,
  type NotifyReminder,
  type ReminderOffice,
} from './reminderNotice'

function reminder(overrides: Partial<NotifyReminder> = {}): NotifyReminder {
  return {
    id: 'r1',
    text: 'Check the deploy',
    at: '2026-11-12T06:30:00.000Z',
    createdAt: '2026-11-12T05:00:00.000Z',
    createdBy: { kind: 'user' },
    firedAt: '2026-11-12T06:30:10.000Z',
    isLate: false,
    acknowledgedAt: null,
    ...overrides,
  }
}

function leadBy(sessionId: string | null, partId: string | null = null): NotifyReminder['createdBy'] {
  return { kind: 'lead', teamId: 't1', partId, sessionId }
}

function session(overrides: Partial<NotifySession> = {}): NotifySession {
  return {
    id: 'lead-1',
    name: 'Park',
    position: 'Lead',
    title: null,
    status: 'my-turn',
    isAlive: true,
    lastAssistantText: null,
    pendingTool: null,
    role: 'lead',
    ...overrides,
  }
}

const office: ReminderOffice = {
  teams: [
    {
      id: 't1',
      name: 'Pray',
      leadSessionId: 'lead-2',
      parts: [
        { id: 'p1', name: 'Web', leadSessionId: 'part-lead-2' },
        { id: 'p2', name: 'Server' },
      ],
    },
  ],
}

describe('dueRings', () => {
  const fired = Date.parse('2026-11-12T06:30:10.000Z')

  it('첫 폴링에서도 확인 전인 것을 모두 한 번 울리고(켜기 전에 울린 것 포함) 넣은 순서를 지킨다', () => {
    const reminders = [
      reminder({ id: 'old', firedAt: '2026-11-10T00:00:00.000Z' }),
      reminder({ id: 'upcoming', firedAt: null }),
      reminder({ id: 'acknowledged', acknowledgedAt: '2026-11-12T06:31:00.000Z' }),
      reminder({ id: 'fresh' }),
      reminder({ id: 'broken', firedAt: 'not a time' }),
    ]
    const first = dueRings(new Map(), reminders, fired)
    expect(first.due.map((each) => each.id)).toEqual(['old', 'fresh'])
    expect(dueRings(first.rung, reminders, fired + 1000).due).toEqual([])
  })

  it('5분마다 다시, 미룬 뒤 다시 울린 것도', () => {
    const { rung } = dueRings(new Map(), [reminder()], fired)
    expect(dueRings(rung, [reminder()], fired + REMINDER_RING_MS - 1).due).toEqual([])
    expect(dueRings(rung, [reminder()], fired + REMINDER_RING_MS).due).toHaveLength(1)
    const again = reminder({ firedAt: '2026-11-12T06:31:00.000Z' })
    expect(dueRings(rung, [again], fired + 60_000).due).toEqual([again])
  })
})

describe('isStillRinging', () => {
  it('울렸고 확인 전이고 그때 울린 그대로일 때만', () => {
    const firedAt = reminder().firedAt!
    expect(isStillRinging([reminder()], 'r1', firedAt)).toBe(true)
    expect(isStillRinging([], 'r1', firedAt)).toBe(false)
    expect(isStillRinging([reminder({ acknowledgedAt: '2026-11-12T06:31:00.000Z' })], 'r1', firedAt)).toBe(false)
    expect(isStillRinging([reminder({ firedAt: null })], 'r1', firedAt)).toBe(false)
    expect(isStillRinging([reminder({ firedAt: '2026-11-12T07:00:00.000Z' })], 'r1', firedAt)).toBe(false)
  })
})

describe('토스트 버튼', () => {
  it('Done·Snooze 버튼의 arguments 가 되읽힌다 (미룰 시간은 selection 값)', () => {
    const { buttons, select } = reminderActions('ab12cd34')
    expect(buttons.map((each) => each.content)).toEqual(['Snooze', 'Done'])
    expect(select!.choices.map((each) => each.content)).toEqual(['10 min', '1 hour', 'Tomorrow 9:00'])
    expect(select!.defaultId).toBe('10m')
    // Electron 44 는 type=action 이 있어야 action 활성화로 보낸다
    for (const each of buttons) expect(each.argument).toContain('type=action')
    expect(buttons[0].inputId).toBe(select!.id)
    expect(parseReminderActivation(buttons[1].argument, {})).toEqual({ kind: 'done', reminderId: 'ab12cd34' })
    for (const choice of ['10m', '1h', 'tomorrow'] as const) {
      expect(parseReminderActivation(buttons[0].argument, { [select!.id]: choice })).toEqual({ kind: 'snooze', reminderId: 'ab12cd34', choice })
    }
  })

  it('고른 값이 안 왔거나 모르는 값이면 기본 10분', () => {
    const { buttons } = reminderActions('r1')
    expect(parseReminderActivation(buttons[0].argument, undefined)).toEqual({ kind: 'snooze', reminderId: 'r1', choice: '10m' })
    expect(parseReminderActivation(buttons[0].argument, { snooze: 'x' })).toEqual({ kind: 'snooze', reminderId: 'r1', choice: '10m' })
  })

  it('묶음은 Open 버튼 하나', () => {
    const { buttons } = bundleActions()
    expect(buttons.map((each) => each.content)).toEqual(['Open'])
    expect(parseReminderActivation(buttons[0].argument, {})).toEqual({ kind: 'open' })
  })

  it('다른 활성화(본문 클릭·세션 알림·꼴이 다름)는 null', () => {
    for (const each of ['open', '', 'type=action&action=0', 'type=action&action=0&reminder=done', 'reminder=done&id=r1', 'type=action&action=0&reminder=toString&id=r1']) {
      expect(parseReminderActivation(each, {})).toBeNull()
    }
  })

  it('미룰 시각: 10분·1시간 뒤, 내일(이 PC 날짜) 오전 9시', () => {
    const now = new Date(2026, 10, 30, 23, 50, 12, 345)
    expect(snoozeUntil('10m', now)).toBe(new Date(now.getTime() + 600_000).toISOString())
    expect(snoozeUntil('1h', now)).toBe(new Date(now.getTime() + 3_600_000).toISOString())
    expect(snoozeUntil('tomorrow', now)).toBe(new Date(2026, 11, 1, 9, 0).toISOString())
    expect(snoozeUntil('tomorrow', new Date(2026, 10, 30, 0, 5))).toBe(new Date(2026, 11, 1, 9, 0).toISOString())
  })
})

describe('reminderTitle', () => {
  it('사람이 등록한 것은 "Reminder", 늦었으면 "Late reminder"', () => {
    expect(reminderTitle(reminder(), [])).toBe('Reminder')
    expect(reminderTitle(reminder({ isLate: true }), [])).toBe('Late reminder')
  })

  it('리드가 등록한 것은 "[Lead] 이름 · Reminder", 파트장은 "[Part lead]"', () => {
    const sessions = [session(), session({ id: 'part-lead-1', name: '[Lead] Kim', position: null })]
    expect(reminderTitle(reminder({ createdBy: leadBy('lead-1') }), sessions)).toBe('[Lead] Park · Reminder')
    expect(reminderTitle(reminder({ createdBy: leadBy('part-lead-1', 'p1'), isLate: true }), sessions)).toBe('[Part lead] Kim · Late reminder')
  })

  it('리드 세션을 못 찾거나 sessionId 가 없으면 이름 없이', () => {
    expect(reminderTitle(reminder({ createdBy: leadBy('gone') }), [session()])).toBe('[Lead] Reminder')
    expect(reminderTitle(reminder({ createdBy: leadBy(null, 'p2') }), [session()])).toBe('[Part lead] Reminder')
  })
})

describe('reminderSession', () => {
  it('등록한 리드 세션. 사람 등록·못 찾음은 undefined', () => {
    const lead = session()
    expect(reminderSession(reminder({ createdBy: leadBy('lead-1') }), [lead])).toBe(lead)
    expect(reminderSession(reminder({ createdBy: leadBy('gone') }), [lead])).toBeUndefined()
    expect(reminderSession(reminder({ createdBy: leadBy(null) }), [lead])).toBeUndefined()
    expect(reminderSession(reminder(), [lead])).toBeUndefined()
  })
})

describe('reminderToast', () => {
  it('제목 · 한 줄로 자른 글 · "팀 › 파트"', () => {
    const text = '배포가 끝났는지 확인하고 결과를 팀장에게 알려 주세요'
    const toast = reminderToast(reminder({ text, createdBy: leadBy('lead-1', 'p1') }), [session()], office, 'file:///icon.png')
    expect(toast).toEqual({ title: '[Part lead] Park · Reminder', body: '배포가 끝났는지 확인하고 결과를…', attribution: 'Pray › Web', iconUrl: 'file:///icon.png' })
  })

  it('팀 직속은 팀 이름, 사람 등록·사무실 정보 없음은 회색 줄 없음', () => {
    expect(reminderToast(reminder({ createdBy: leadBy('lead-1') }), [], office, null).attribution).toBe('Pray')
    expect(reminderToast(reminder({ createdBy: leadBy('lead-1') }), [], null, null).attribution).toBe('')
    expect(reminderToast(reminder(), [], office, null)).toEqual({ title: 'Reminder', body: 'Check the deploy', attribution: '', iconUrl: null })
  })
})

describe('reminderBundleToast', () => {
  it('"Pray · N reminders", 줄마다 보낸 이 · 글 (사람 등록은 글만, 자르지 않는다)', () => {
    const sessions = [session()]
    const lines = [
      reminderBundleLine(reminder({ createdBy: leadBy('lead-1') }), sessions),
      reminderBundleLine(reminder({ text: 'Stand-up' }), sessions),
      reminderBundleLine(reminder({ createdBy: leadBy('gone', 'p1'), text: 'Merge the part branch' }), sessions),
      reminderBundleLine(reminder({ text: 'Lunch' }), sessions),
    ]
    expect(reminderBundleToast(lines, 'file:///mark.png')).toEqual({
      title: 'Pray · 4 reminders',
      body: '[Lead] Park · Check the deploy\nStand-up\n[Part lead] · Merge the part branch\nLunch',
      attribution: '',
      iconUrl: 'file:///mark.png',
    })
  })
})

describe('reminderTarget', () => {
  it('그 지휘 단위의 지금 리드 (Hand over 로 바뀌었을 수 있다)', () => {
    expect(reminderTarget(reminder({ createdBy: leadBy('lead-1') }), office)).toBe('lead-2')
    expect(reminderTarget(reminder({ createdBy: leadBy('part-lead-1', 'p1') }), office)).toBe('part-lead-2')
  })

  it('지금 리드가 없거나 팀·파트·사무실 정보가 없으면 등록한 리드', () => {
    expect(reminderTarget(reminder({ createdBy: leadBy('part-lead-1', 'p2') }), office)).toBe('part-lead-1')
    expect(reminderTarget(reminder({ createdBy: leadBy('part-lead-1', 'gone') }), office)).toBe('part-lead-1')
    expect(reminderTarget(reminder({ createdBy: { kind: 'lead', teamId: 'gone', partId: null, sessionId: 'lead-1' } }), office)).toBe('lead-1')
    expect(reminderTarget(reminder({ createdBy: leadBy('lead-1') }), null)).toBe('lead-1')
    expect(reminderTarget(reminder({ createdBy: leadBy(null, 'p2') }), office)).toBeNull()
  })

  it('사람이 등록한 것은 null (창만 연다)', () => {
    expect(reminderTarget(reminder(), office)).toBeNull()
  })
})
