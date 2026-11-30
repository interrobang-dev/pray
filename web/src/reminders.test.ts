import { describe, expect, it } from 'vitest'
import {
  applyReminder,
  cardArea,
  creatorLabel,
  formatDue,
  formatFiredDue,
  reminderCards,
  reminderSections,
  remindersOf,
  removeReminder,
  snoozeUntil,
  unacknowledgedCount,
} from './reminders'
import type { Reminder, Session, Team } from './types'

function reminder(id: string, patch: Partial<Reminder> = {}): Reminder {
  return {
    id,
    text: id,
    at: '2026-11-12T06:00:00.000Z',
    createdAt: '2026-11-12T00:00:00.000Z',
    createdBy: { kind: 'user' },
    firedAt: null,
    acknowledgedAt: null,
    ...patch,
  }
}

/** 이 PC 시각으로 만든 시각 (테스트가 어느 시간대에서 돌아도 같은 결과) */
function local(year: number, month: number, day: number, hour: number, minute: number): number {
  return new Date(year, month - 1, day, hour, minute).getTime()
}

describe('remindersOf', () => {
  it('옛 서버 응답(키 없음)은 빈 배열', () => {
    expect(remindersOf({ groups: [], teams: [] })).toEqual([])
  })
})

describe('reminderSections', () => {
  it('Fired 는 울린 시각 최근순, Upcoming 은 울릴 시각 이른 순, 확인한 것은 뺀다', () => {
    const list = [
      reminder('up-late', { at: '2026-11-13T00:00:00.000Z' }),
      reminder('fired-old', { firedAt: '2026-11-12T01:00:00.000Z' }),
      reminder('acked', { firedAt: '2026-11-12T03:00:00.000Z', acknowledgedAt: '2026-11-12T04:00:00.000Z' }),
      reminder('up-soon', { at: '2026-11-12T08:00:00.000Z' }),
      reminder('fired-new', { firedAt: '2026-11-12T02:00:00.000Z' }),
    ]
    const sections = reminderSections(list)
    expect(sections.fired.map((item) => item.id)).toEqual(['fired-new', 'fired-old'])
    expect(sections.upcoming.map((item) => item.id)).toEqual(['up-soon', 'up-late'])
  })

  it('넘긴 배열은 바꾸지 않는다', () => {
    const list = [reminder('b', { at: '2026-11-13T00:00:00.000Z' }), reminder('a')]
    reminderSections(list)
    expect(list.map((item) => item.id)).toEqual(['b', 'a'])
  })
})

describe('unacknowledgedCount', () => {
  it('울렸고 확인 전인 것만 센다', () => {
    const list = [
      reminder('upcoming'),
      reminder('fired', { firedAt: '2026-11-12T01:00:00.000Z' }),
      reminder('acked', { firedAt: '2026-11-12T01:00:00.000Z', acknowledgedAt: '2026-11-12T02:00:00.000Z' }),
    ]
    expect(unacknowledgedCount(list)).toBe(1)
    expect(unacknowledgedCount([])).toBe(0)
  })
})

describe('applyReminder · removeReminder', () => {
  it('같은 id 는 바꾸고 새 id 는 끝에 넣는다', () => {
    const list = [reminder('a'), reminder('b')]
    expect(applyReminder(list, reminder('a', { text: 'changed' })).map((item) => item.text)).toEqual(['changed', 'b'])
    expect(applyReminder(list, reminder('c')).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })

  it('지운다', () => {
    expect(removeReminder([reminder('a'), reminder('b')], 'a').map((item) => item.id)).toEqual(['b'])
  })
})

describe('formatDue', () => {
  const now = local(2026, 11, 12, 10, 0)

  it('오늘·내일·어제', () => {
    expect(formatDue(new Date(local(2026, 11, 12, 15, 30)).toISOString(), now)).toBe('Today 15:30')
    expect(formatDue(new Date(local(2026, 11, 13, 9, 0)).toISOString(), now)).toBe('Tomorrow 09:00')
    expect(formatDue(new Date(local(2026, 11, 11, 23, 5)).toISOString(), now)).toBe('Yesterday 23:05')
  })

  it('그 밖은 날짜, 해가 다르면 해까지', () => {
    expect(formatDue(new Date(local(2026, 11, 14, 9, 0)).toISOString(), now)).toBe('Nov 14 09:00')
    expect(formatDue(new Date(local(2027, 1, 3, 0, 0)).toISOString(), now)).toBe('Jan 3, 2027 00:00')
  })

  it('Fired 줄은 오늘이면 시각만', () => {
    expect(formatFiredDue(new Date(local(2026, 11, 12, 9, 0)).toISOString(), now)).toBe('09:00')
    expect(formatFiredDue(new Date(local(2026, 11, 11, 9, 0)).toISOString(), now)).toBe('Yesterday 09:00')
  })
})

describe('creatorLabel', () => {
  const team = { id: 't1', name: 'Pray', parts: [{ id: 'p1', name: 'Web', createdAt: '' }] } as unknown as Team
  const lead = { id: 's1', name: 'Mina', title: null, position: 'Lead' } as unknown as Session

  it('사람은 You', () => {
    expect(creatorLabel({ kind: 'user' }, [], [])).toBe('You')
  })

  it('리드는 역할·이름·팀 › 파트', () => {
    expect(creatorLabel({ kind: 'lead', teamId: 't1', partId: null, sessionId: 's1' }, [lead], [team])).toBe('[Lead] Mina · Pray')
    expect(creatorLabel({ kind: 'lead', teamId: 't1', partId: 'p1', sessionId: 's1' }, [lead], [team])).toBe('[Part lead] Mina · Pray › Web')
  })

  it('세션을 못 찾으면 팀 이름, 팀도 없으면 역할만', () => {
    expect(creatorLabel({ kind: 'lead', teamId: 't1', partId: 'p1', sessionId: 'gone' }, [lead], [team])).toBe('[Part lead] Pray › Web')
    expect(creatorLabel({ kind: 'lead', teamId: 'gone', partId: null, sessionId: null }, [], [team])).toBe('[Lead]')
  })
})

describe('snoozeUntil', () => {
  it('10 min·1 hour 는 지금부터 그만큼 뒤', () => {
    const now = local(2026, 11, 30, 14, 3) + 12_345
    expect(Date.parse(snoozeUntil('10m', now))).toBe(now + 10 * 60_000)
    expect(Date.parse(snoozeUntil('1h', now))).toBe(now + 60 * 60_000)
  })
  it('UTC ISO(Z 꼴)로 준다', () => {
    expect(snoozeUntil('tomorrow', local(2026, 11, 12, 10, 0))).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
  })
  it('Tomorrow 는 이 기기 달력의 다음 날 09:00 (저녁·이른 아침 모두)', () => {
    expect(Date.parse(snoozeUntil('tomorrow', local(2026, 11, 12, 23, 59)))).toBe(local(2026, 11, 13, 9, 0))
    expect(Date.parse(snoozeUntil('tomorrow', local(2026, 11, 12, 8, 0)))).toBe(local(2026, 11, 13, 9, 0))
  })
  it('자정 직후는 그날이 아니라 다음 날 09:00', () => {
    expect(Date.parse(snoozeUntil('tomorrow', local(2026, 11, 13, 0, 0)))).toBe(local(2026, 11, 14, 9, 0))
    expect(Date.parse(snoozeUntil('tomorrow', local(2026, 11, 13, 0, 1)))).toBe(local(2026, 11, 14, 9, 0))
  })
  it('월말·윤일·연말을 넘긴다', () => {
    expect(Date.parse(snoozeUntil('tomorrow', local(2026, 11, 30, 15, 0)))).toBe(local(2026, 12, 1, 9, 0))
    expect(Date.parse(snoozeUntil('tomorrow', local(2028, 2, 28, 15, 0)))).toBe(local(2028, 2, 29, 9, 0))
    expect(Date.parse(snoozeUntil('tomorrow', local(2026, 12, 31, 23, 30)))).toBe(local(2027, 1, 1, 9, 0))
  })
})

describe('reminderCards', () => {
  const fired = (n: number) => reminder(`f${n}`, { firedAt: `2026-11-12T0${n}:00:00.000Z` })
  it('없으면 빈 목록', () => {
    expect(reminderCards([reminder('up')])).toEqual({ cards: [], moreCount: 0 })
  })
  it('최근 울린 것부터 3개까지, 나머지는 개수', () => {
    const { cards, moreCount } = reminderCards([fired(1), fired(5), reminder('up'), fired(2), fired(4), fired(3)])
    expect(cards.map((card) => card.id)).toEqual(['f5', 'f4', 'f3'])
    expect(moreCount).toBe(2)
  })
  it('딱 3개면 나머지 없음, 확인한 것은 뺀다', () => {
    const acked = { ...fired(6), acknowledgedAt: '2026-11-12T07:00:00.000Z' }
    const { cards, moreCount } = reminderCards([fired(1), acked, fired(2), fired(3)])
    expect(cards.map((card) => card.id)).toEqual(['f3', 'f2', 'f1'])
    expect(moreCount).toBe(0)
  })
})

describe('cardArea', () => {
  const viewport = { top: 0, right: 1600, bottom: 878, left: 300 }
  it('머리들 중 맨 아래부터 바닥까지', () => {
    expect(cardArea(viewport, [46, 90])).toEqual({ top: 90, right: 1600, bottom: 878, left: 300 })
  })
  it('머리가 없으면 그 칸 그대로', () => {
    expect(cardArea(viewport, [])).toEqual(viewport)
  })
  it('머리가 칸보다 아래면 바닥을 넘지 않는다', () => {
    expect(cardArea({ ...viewport, bottom: 60 }, [90]).top).toBe(60)
  })
})
