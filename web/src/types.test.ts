import { describe, expect, it } from 'vitest'
import { currentSessionId, formatAgo, offDutyLabel, placeOf } from './types'

describe('placeOf', () => {
  const teamNames = new Map([['t1', 'Pray']])
  it('비서는 자리 글자 없음', () => expect(placeOf({ teamId: null, isAssistant: true }, teamNames)).toBeNull())
  it('팀이 있으면 팀 이름', () => expect(placeOf({ teamId: 't1' }, teamNames)).toBe('Pray'))
  it('팀이 없으면 Focus Zone', () => expect(placeOf({ teamId: null }, teamNames)).toBe('Focus Zone'))
})

const NOW = Date.parse('2026-10-23T12:00:00.000Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

describe('formatAgo', () => {
  it('uses one unit: just now, minutes, hours, days', () => {
    expect(formatAgo(ago(0), NOW)).toBe('just now')
    expect(formatAgo(ago(5), NOW)).toBe('5m ago')
    expect(formatAgo(ago(180), NOW)).toBe('3h ago')
    expect(formatAgo(ago(2 * 1440), NOW)).toBe('2d ago')
  })
})

describe('offDutyLabel', () => {
  it('names each off duty reason with how long ago', () => {
    expect(offDutyLabel({ endedAt: ago(0), reason: 'exit', exitCode: 0 }, NOW).text).toBe('Left · just now')
    expect(offDutyLabel({ endedAt: ago(180), reason: 'dismissed', exitCode: 1 }, NOW).text).toBe('Ended · 3h ago')
    expect(offDutyLabel({ endedAt: ago(10), reason: 'released', exitCode: 1 }, NOW).text).toBe('Released by lead · 10m ago')
    expect(offDutyLabel({ endedAt: ago(2 * 1440), reason: 'error', exitCode: 1 }, NOW).text).toBe('Exited with error (code 1) · 2d ago')
    expect(offDutyLabel({ endedAt: ago(5), reason: 'error', exitCode: null }, NOW).text).toBe('Exited with error · 5m ago')
  })

  it('marks only errors red', () => {
    expect(offDutyLabel({ endedAt: ago(10), reason: 'released', exitCode: 1 }, NOW).isError).toBe(false)
    expect(offDutyLabel({ endedAt: ago(10), reason: 'dismissed', exitCode: 1 }, NOW).isError).toBe(false)
    expect(offDutyLabel({ endedAt: ago(10), reason: 'error', exitCode: 1 }, NOW).isError).toBe(true)
  })
})

describe('currentSessionId', () => {
  const sessions = [{ id: 'c', formerIds: ['a', 'b'] }, { id: 'x' }, { id: 'y', formerIds: [] }]

  it('keeps an ID in the list, follows an ID cleared away to its current session, and leaves an unknown ID as is', () => {
    expect(currentSessionId(sessions, 'x')).toBe('x')
    expect(currentSessionId(sessions, 'a')).toBe('c')
    expect(currentSessionId(sessions, 'b')).toBe('c')
    expect(currentSessionId(sessions, 'zzz')).toBe('zzz')
  })
})
