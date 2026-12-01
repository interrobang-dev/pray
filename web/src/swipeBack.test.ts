import { describe, expect, it } from 'vitest'
import { isSystemEdge, releaseVelocity, shouldCloseOnRelease, swipeDecision, usesSwipe } from './swipeBack'

describe('swipeDecision', () => {
  it('조금 움직인 것은 아직 모른다', () => {
    expect(swipeDecision(0, 0)).toBe('pending')
    expect(swipeDecision(9, 0)).toBe('pending')
  })
  it('오른쪽으로 분명히 가로면 밀기', () => {
    expect(swipeDecision(10, 0)).toBe('swipe')
    expect(swipeDecision(15, 10)).toBe('swipe')
    expect(swipeDecision(15, -10)).toBe('swipe')
  })
  it('세로·대각선·왼쪽은 아님', () => {
    expect(swipeDecision(0, 20)).toBe('ignore')
    expect(swipeDecision(20, 20)).toBe('ignore')
    expect(swipeDecision(14, 10)).toBe('ignore')
    expect(swipeDecision(-30, 0)).toBe('ignore')
  })
})

describe('usesSwipe', () => {
  it('가로로 스크롤해 둔 칸만', () => {
    expect(usesSwipe('auto', 5)).toBe(true)
    expect(usesSwipe('scroll', 5)).toBe(true)
    expect(usesSwipe('auto', 0)).toBe(false)
    expect(usesSwipe('hidden', 5)).toBe(false)
    expect(usesSwipe('visible', 5)).toBe(false)
  })
})

describe('releaseVelocity', () => {
  it('놓기 전 100ms 의 평균 속도', () => {
    expect(releaseVelocity([{ x: 0, at: 0 }, { x: 100, at: 900 }, { x: 180, at: 980 }], 1000)).toBe(1)
  })
  it('멈췄다 놓거나 움직임이 하나면 0', () => {
    expect(releaseVelocity([{ x: 0, at: 0 }, { x: 80, at: 50 }], 500)).toBe(0)
    expect(releaseVelocity([{ x: 80, at: 490 }], 500)).toBe(0)
    expect(releaseVelocity([{ x: 0, at: 490 }, { x: 9, at: 490 }], 500)).toBe(0)
  })
  it('왼쪽은 음수', () => {
    expect(releaseVelocity([{ x: 100, at: 950 }, { x: 50, at: 1000 }], 1000)).toBe(-1)
  })
})

describe('shouldCloseOnRelease', () => {
  it('폭의 1/3 을 넘으면 닫는다', () => {
    expect(shouldCloseOnRelease(131, 390, 0)).toBe(true)
    expect(shouldCloseOnRelease(130, 390, 0)).toBe(false)
  })
  it('짧아도 빠르게 튕기면 닫는다', () => {
    expect(shouldCloseOnRelease(60, 390, 0.8)).toBe(true)
    expect(shouldCloseOnRelease(60, 390, 0.3)).toBe(false)
    expect(shouldCloseOnRelease(20, 390, 2)).toBe(false)
  })
})

describe('isSystemEdge', () => {
  it('맨 왼쪽 20px', () => {
    expect(isSystemEdge(19)).toBe(true)
    expect(isSystemEdge(20)).toBe(false)
  })
})
