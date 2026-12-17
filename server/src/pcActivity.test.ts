import { describe, expect, it } from 'vitest'
import { isPcInUse, parsePcActivity, PC_ACTIVITY_STALE_MS, PC_IN_USE_MS } from './pcActivity.js'

const NOW = 1_000_000_000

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
