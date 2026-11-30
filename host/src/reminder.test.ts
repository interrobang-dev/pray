import { describe, expect, it } from 'vitest'
import { dueRings, fireDue, parseReminderAt, REMINDER_LATE_MS, REMINDER_MAX_AHEAD_MS, REMINDER_PAST_GRACE_MS, REMINDER_RETENTION_MS, REMINDER_RING_MS, reminderRound, type Reminder, type RungMap } from './reminder.js'

const NOW = new Date('2026-11-12T05:00:00.000Z')

function reminder(fields: Partial<Reminder>): Reminder {
  return { id: 'r1', text: '가', at: NOW.toISOString(), createdAt: '', createdBy: { kind: 'user' }, firedAt: null, acknowledgedAt: null, ...fields }
}

describe('parseReminderAt', () => {
  it('takes an ISO time with Z or an offset and returns UTC ISO', () => {
    expect(parseReminderAt('2026-11-12T06:30:00Z', NOW)).toEqual({ at: '2026-11-12T06:30:00.000Z' })
    expect(parseReminderAt('2026-11-12T15:30+09:00', NOW)).toEqual({ at: '2026-11-12T06:30:00.000Z' })
    expect(parseReminderAt('2026-11-12T06:30:15.5Z', NOW)).toEqual({ at: '2026-11-12T06:30:15.500Z' })
  })

  it('reads a time without offset as this PC local time', () => {
    const local = new Date(NOW.getTime() + 3_600_000)
    const pad = (n: number) => String(n).padStart(2, '0')
    const written = `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}T${pad(local.getHours())}:${pad(local.getMinutes())}`
    expect(parseReminderAt(written, NOW)).toEqual({ at: local.toISOString() })
  })

  it.each([
    ['date only', '2026-11-13'],
    ['no minutes', '2026-11-13T10'],
    ['space instead of T', '2026-11-13 10:00'],
    ['day that does not exist', '2026-02-31T10:00Z'],
    ['hour 25', '2026-11-13T25:00Z'],
    ['minute 60', '2026-11-13T10:60Z'],
    ['words', 'tomorrow'],
    ['number', 1_700_000_000_000],
    ['missing', undefined],
  ])('refuses %s as format', (_label, value) => {
    expect(parseReminderAt(value, NOW)).toEqual({ error: 'format' })
  })

  it('takes a few seconds in the past but not more than the grace', () => {
    expect(parseReminderAt(new Date(NOW.getTime() - REMINDER_PAST_GRACE_MS).toISOString(), NOW)).toHaveProperty('at')
    expect(parseReminderAt(new Date(NOW.getTime() - REMINDER_PAST_GRACE_MS - 1000).toISOString(), NOW)).toEqual({ error: 'past' })
  })

  it('refuses a time more than a year ahead', () => {
    expect(parseReminderAt(new Date(NOW.getTime() + REMINDER_MAX_AHEAD_MS).toISOString(), NOW)).toHaveProperty('at')
    expect(parseReminderAt(new Date(NOW.getTime() + REMINDER_MAX_AHEAD_MS + 1000).toISOString(), NOW)).toEqual({ error: 'too-far' })
  })
})

describe('fireDue', () => {
  it('fires due reminders once, on time or late, and leaves future ones', () => {
    const onTime = reminder({ id: 'a', at: new Date(NOW.getTime() - 20_000).toISOString() })
    const late = reminder({ id: 'b', at: new Date(NOW.getTime() - REMINDER_LATE_MS - 1).toISOString() })
    const future = reminder({ id: 'c', at: new Date(NOW.getTime() + 1).toISOString() })
    const already = reminder({ id: 'd', firedAt: '2026-11-11T00:00:00.000Z', isLate: false })
    const input = [onTime, late, future, already]
    const { reminders, fired, prunedCount } = fireDue(input, NOW)
    expect(fired.map((r) => [r.id, r.firedAt, r.isLate])).toEqual([
      ['a', NOW.toISOString(), false],
      ['b', NOW.toISOString(), true],
    ])
    expect(reminders.map((r) => r.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(reminders[2]).toBe(future)
    expect(reminders[3]).toBe(already)
    expect(prunedCount).toBe(0)
    expect(input[0].firedAt).toBeNull()
    expect(fireDue(reminders, NOW).fired).toEqual([])
  })

  it('fires a reminder exactly at its time', () => {
    expect(fireDue([reminder({})], NOW).fired).toHaveLength(1)
  })

  it('drops acknowledged reminders after the retention, keeping the boundary and unacknowledged ones', () => {
    const old = reminder({ id: 'old', firedAt: '2026-11-01T00:00:00.000Z', acknowledgedAt: new Date(NOW.getTime() - REMINDER_RETENTION_MS - 1).toISOString() })
    const boundary = reminder({ id: 'edge', firedAt: '2026-11-01T00:00:00.000Z', acknowledgedAt: new Date(NOW.getTime() - REMINDER_RETENTION_MS).toISOString() })
    const unacknowledged = reminder({ id: 'open', firedAt: '2026-10-01T00:00:00.000Z' })
    const { reminders, fired, prunedCount } = fireDue([old, boundary, unacknowledged], NOW)
    expect(reminders.map((r) => r.id)).toEqual(['edge', 'open'])
    expect(fired).toEqual([])
    expect(prunedCount).toBe(1)
  })
})

describe('dueRings (다시 울리기)', () => {
  const firedAt = NOW.toISOString()
  const at = (ms: number) => NOW.getTime() + ms

  it('회차 = 울린 뒤 5분마다 1씩, 0 = 첫 울림 (시계가 되돌아가도 0 아래로 안 간다)', () => {
    expect(REMINDER_RING_MS).toBe(300_000)
    expect(reminderRound(firedAt, at(0))).toBe(0)
    expect(reminderRound(firedAt, at(299_999))).toBe(0)
    expect(reminderRound(firedAt, at(300_000))).toBe(1)
    expect(reminderRound(firedAt, at(3_600_000 * 24))).toBe(288)
    expect(reminderRound(firedAt, at(-1000))).toBe(0)
  })

  it('첫 울림과 5분마다 한 번씩, 확인할 때까지 끝없이', () => {
    const each = reminder({ firedAt })
    let rung: RungMap = new Map()
    const ring = (ms: number, list = [each]) => {
      const result = dueRings(rung, list, at(ms))
      rung = result.rung
      return result.due.map((r) => r.id)
    }
    expect(ring(0)).toEqual(['r1'])
    expect(ring(5_000)).toEqual([])
    expect(ring(299_000)).toEqual([])
    expect(ring(300_000)).toEqual(['r1'])
    expect(ring(301_000)).toEqual([])
    expect(ring(600_000)).toEqual(['r1'])
    const acknowledged = { ...each, acknowledgedAt: firedAt }
    expect(ring(601_000, [acknowledged])).toEqual([])
    // 확인 취소: 같은 회차는 이미 울렸고, 다음 회차에 다시 울린다
    expect(ring(602_000)).toEqual([])
    expect(ring(900_000)).toEqual(['r1'])
  })

  it('놓친 여러 회차는 한 번만, 켜기 전에 울린 확인 전 알림도 울린다', () => {
    const each = reminder({ firedAt })
    const first = dueRings(new Map(), [each], at(3_600_000))
    expect(first.due).toEqual([each])
    expect(dueRings(first.rung, [each], at(3_600_001)).due).toEqual([])
    const missed = dueRings(first.rung, [each], at(3_600_000 + 47 * 60_000))
    expect(missed.due).toEqual([each])
    expect(dueRings(missed.rung, [each], at(3_600_000 + 47 * 60_000 + 1)).due).toEqual([])
  })

  it('미룬 뒤 다시 울린 것(firedAt 이 다름)은 회차가 같거나 작아도 울린다', () => {
    const { rung } = dueRings(new Map(), [reminder({ firedAt })], at(900_000))
    const snoozed = dueRings(rung, [reminder({ firedAt: null })], at(901_000))
    expect(snoozed.due).toEqual([])
    const again = reminder({ firedAt: new Date(at(1_500_000)).toISOString() })
    expect(dueRings(snoozed.rung, [again], at(1_500_000)).due).toEqual([again])
  })

  it('시계가 되돌아가 회차가 작아지면 울리지 않고, 시각이 깨진 것·안 울린 것도 빼고, 지워진 것은 잊는다', () => {
    const each = reminder({ firedAt })
    const { rung } = dueRings(new Map(), [each], at(900_000))
    expect(dueRings(rung, [each], at(400_000)).due).toEqual([])
    expect(dueRings(new Map(), [reminder({}), reminder({ id: 'r2', firedAt: 'nope' })], at(0)).due).toEqual([])
    expect(dueRings(rung, [], at(900_000)).rung.size).toBe(0)
  })

  it('넘긴 Map 은 바꾸지 않는다', () => {
    const rung: RungMap = new Map()
    dueRings(rung, [reminder({ firedAt })], at(0))
    expect(rung.size).toBe(0)
  })
})
