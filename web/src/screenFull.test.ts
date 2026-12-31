import { describe, expect, it } from 'vitest'
import { parseScreenControl } from './screenControl'
import { isScreenFullState, isScreenShared, shouldEndMode } from './screenFull'

const stateOf = (value: object) => parseScreenControl({ status: 'idle', isMode: false, ...value })

describe('isScreenShared', () => {
  it('모드가 켜져 있거나 조작 중일 때만', () => {
    expect(isScreenShared(stateOf({ isMode: true }))).toBe(true)
    expect(isScreenShared(stateOf({ status: 'active' }))).toBe(true)
    expect(isScreenShared(stateOf({ status: 'finished' }))).toBe(false)
    expect(isScreenShared(null)).toBe(false)
  })
})

describe('shouldEndMode', () => {
  it('전체보기가 켠 모드가 아직 켜져 있으면 끈다', () => {
    expect(shouldEndMode(stateOf({ isMode: true, modeId: 'a' }), 'a')).toBe(true)
  })

  it('열 때 이미 켜져 있던 모드·새로 켠 모드·꺼진 모드는 그대로', () => {
    expect(shouldEndMode(stateOf({ isMode: true, modeId: 'a' }), null)).toBe(false)
    expect(shouldEndMode(stateOf({ isMode: true, modeId: 'b' }), 'a')).toBe(false)
    expect(shouldEndMode(stateOf({ isMode: false, modeId: 'a' }), 'a')).toBe(false)
  })
})

describe('isScreenFullState', () => {
  it('전체보기 기록만 알아본다', () => {
    expect(isScreenFullState({ prayScreenFull: true })).toBe(true)
    expect(isScreenFullState({ prayPanel: true })).toBe(false)
    expect(isScreenFullState(null)).toBe(false)
  })
})
