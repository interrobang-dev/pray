import { describe, expect, it } from 'vitest'
import { controlledUntilMs, humanActivityOf, isPcInUse, isPcLocked, parsePcActivity, PC_ACTIVITY_STALE_MS, PC_IN_USE_MS } from './pcActivity.js'

const NOW = 1_000_000_000

describe('isPcLocked', () => {
  it('새 신호가 잠김일 때만 잠김이다', () => {
    expect(isPcLocked(null, NOW)).toBe(false)
    expect(isPcLocked({ receivedAtMs: NOW, idleMs: 0, isLocked: false }, NOW)).toBe(false)
    expect(isPcLocked({ receivedAtMs: NOW, idleMs: 0, isLocked: true }, NOW)).toBe(true)
    expect(isPcLocked({ receivedAtMs: NOW - PC_ACTIVITY_STALE_MS - 1, idleMs: 0, isLocked: true }, NOW)).toBe(false)
  })
})

describe('isPcInUse', () => {
  it('신호가 없으면 쓰는 중이 아니다', () => {
    expect(isPcInUse(null, NOW)).toBe(false)
  })

  it('방금 입력이 있었으면 쓰는 중', () => {
    expect(isPcInUse({ receivedAtMs: NOW, idleMs: 0, isLocked: false }, NOW)).toBe(true)
  })

  it('화면 잠김이면 입력이 방금이어도 쓰는 중이 아니다', () => {
    expect(isPcInUse({ receivedAtMs: NOW, idleMs: 0, isLocked: true }, NOW)).toBe(false)
  })

  it('유휴 시간이 2분을 넘으면 쓰는 중이 아니다', () => {
    expect(isPcInUse({ receivedAtMs: NOW, idleMs: PC_IN_USE_MS - 1, isLocked: false }, NOW)).toBe(true)
    expect(isPcInUse({ receivedAtMs: NOW, idleMs: PC_IN_USE_MS, isLocked: false }, NOW)).toBe(false)
  })

  it('받은 뒤 흐른 시간을 유휴 시간에 더한다', () => {
    const activity = { receivedAtMs: NOW - 20_000, idleMs: PC_IN_USE_MS - 15_000, isLocked: false }
    expect(isPcInUse(activity, NOW - 10_000)).toBe(true)
    expect(isPcInUse(activity, NOW)).toBe(false)
  })

  it('신호가 30초보다 오래되면 모른다 = 쓰는 중이 아니다', () => {
    expect(isPcInUse({ receivedAtMs: NOW - PC_ACTIVITY_STALE_MS, idleMs: 0, isLocked: false }, NOW)).toBe(true)
    expect(isPcInUse({ receivedAtMs: NOW - PC_ACTIVITY_STALE_MS - 1, idleMs: 0, isLocked: false }, NOW)).toBe(false)
  })

  it('받은 시각이 지금보다 뒤면(시계가 되돌아감) 모른다', () => {
    expect(isPcInUse({ receivedAtMs: NOW + 1000, idleMs: 0, isLocked: false }, NOW)).toBe(false)
  })
})

describe('parsePcActivity', () => {
  it('맞는 꼴이면 받은 시각과 ms 로', () => {
    expect(parsePcActivity({ idleSeconds: 3, isLocked: false }, NOW)).toEqual({ receivedAtMs: NOW, idleMs: 3000, isLocked: false })
    expect(parsePcActivity({ idleSeconds: 0, isLocked: true }, NOW)).toEqual({ receivedAtMs: NOW, idleMs: 0, isLocked: true })
  })

  it('틀린 꼴은 null', () => {
    for (const body of [null, undefined, 'x', {}, { idleSeconds: -1, isLocked: false }, { idleSeconds: '3', isLocked: false }, { idleSeconds: Number.NaN, isLocked: false }, { idleSeconds: Infinity, isLocked: false }, { idleSeconds: 3 }, { idleSeconds: 3, isLocked: 'no' }]) {
      expect(parsePcActivity(body, NOW)).toBeNull()
    }
  })
})

describe('humanActivityOf', () => {
  const at = (receivedAtMs: number, idleMs: number) => ({ receivedAtMs, idleMs, isLocked: false })
  const ended = (stopReason: string | null) => controlledUntilMs({ status: stopReason ? 'stopped' : 'finished', stopReason, endedAt: new Date(NOW).toISOString() })
  const active = controlledUntilMs({ status: 'active', stopReason: null, endedAt: null })

  it('조작한 적이 없으면 신호 그대로', () => {
    expect(humanActivityOf(null, at(NOW, 0), controlledUntilMs({ status: 'idle', stopReason: null, endedAt: null }))).toEqual(at(NOW, 0))
  })

  it('조작 중에는 그 전 마지막 사람 활동 시각을 이어 간다', () => {
    let activity: ReturnType<typeof humanActivityOf> = at(NOW, 60_000)
    for (let i = 1; i <= 20; i += 1) activity = humanActivityOf(activity, at(NOW + i * 5000, 0), active)
    expect(activity).toEqual(at(NOW + 100_000, 160_000))
    expect(isPcInUse(activity, NOW + 100_000)).toBe(false)
    expect(humanActivityOf(null, at(NOW, 0), active)).toBeNull()
  })

  it('끝난 뒤에도 비서의 마지막 입력은 사람이 아니고, 그 뒤 새 입력부터 사람이다', () => {
    const before = at(NOW - 5000, 300_000)
    expect(isPcInUse(humanActivityOf(before, at(NOW + 4000, 4000), ended(null)), NOW + 4000)).toBe(false)
    expect(humanActivityOf(before, at(NOW + 10_000, 1000), ended(null))).toEqual(at(NOW + 10_000, 1000))
  })

  it('사람이 마우스로 넘겨받았으면 바로 사람 활동이다', () => {
    expect(humanActivityOf(at(NOW - 5000, 300_000), at(NOW + 1000, 1000), ended('mouse'))).toEqual(at(NOW + 1000, 1000))
  })
})
