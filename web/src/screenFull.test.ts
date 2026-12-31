import { describe, expect, it } from 'vitest'
import { parseScreenControl } from './screenControl'
import { areaAboveKeyboard, isScreenFullState, isScreenShared, shouldEndMode, typedTalk } from './screenFull'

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

describe('typedTalk', () => {
  it('내 말 → 비서의 대답. 없는 것은 뺀다', () => {
    expect(typedTalk({ heard: '열어 줘', reply: '열었어요' }).map((line) => [line.who, line.text])).toEqual([
      ['you', '열어 줘'],
      ['assistant', '열었어요'],
    ])
    expect(typedTalk({ heard: '열어 줘', reply: null })).toHaveLength(1)
    expect(typedTalk(null)).toEqual([])
  })
})

describe('areaAboveKeyboard', () => {
  it('키보드가 덮은 만큼 뺀 자리', () => {
    expect(areaAboveKeyboard({ height: 180, offsetTop: 40, scale: 1 }, 390)).toEqual({ height: 180, top: 40 })
  })

  it('주소창 정도의 차이·화면이 함께 줄어든 것·손가락 확대는 아니다', () => {
    expect(areaAboveKeyboard({ height: 334, offsetTop: 0, scale: 1 }, 390)).toBeNull()
    expect(areaAboveKeyboard({ height: 180, offsetTop: 0, scale: 1 }, 180)).toBeNull()
    expect(areaAboveKeyboard({ height: 195, offsetTop: 0, scale: 2 }, 390)).toBeNull()
  })
})

describe('isScreenFullState', () => {
  it('전체보기 기록만 알아본다', () => {
    expect(isScreenFullState({ prayScreenFull: true })).toBe(true)
    expect(isScreenFullState({ prayPanel: true })).toBe(false)
    expect(isScreenFullState(null)).toBe(false)
  })
})
