import { describe, expect, it } from 'vitest'
import { DEFAULT_SPEECH_SETTINGS, parseSpeechSettings, shownVoice, SPEECH_RATE_OPTIONS, speechRateValue } from './speechSettings'

describe('parseSpeechSettings', () => {
  it('없거나 깨진 값은 기본값 (Auto·Slow)', () => {
    expect(parseSpeechSettings(null)).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(parseSpeechSettings('{')).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(parseSpeechSettings('"x"')).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(DEFAULT_SPEECH_SETTINGS).toEqual({ voice: null, rate: 'slow' })
  })

  it('저장한 값을 읽고 모르는 칸만 기본값', () => {
    expect(parseSpeechSettings(JSON.stringify({ voice: 'Microsoft Heami', rate: 'fast' }))).toEqual({ voice: 'Microsoft Heami', rate: 'fast' })
    expect(parseSpeechSettings(JSON.stringify({ voice: 3, rate: 'warp' }))).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(parseSpeechSettings(JSON.stringify({ voice: '  ', rate: 'normal' }))).toEqual({ voice: null, rate: 'normal' })
  })
})

describe('속도', () => {
  it('칸 값', () => {
    expect(SPEECH_RATE_OPTIONS.map((option) => option.value)).toEqual(['slower', 'slow', 'normal', 'fast'])
    expect(speechRateValue('normal')).toBe(1)
    expect(speechRateValue('slow')).toBeLessThan(1)
  })

  it('Windows Chrome 이 rate 를 SAPI 정수 trunc(10·log10) 로 바꿔도 칸마다 다른 값 (-2·-1·0·+1)', () => {
    const sapi = SPEECH_RATE_OPTIONS.map((option) => Math.trunc(10 * Math.log10(option.rate)) + 0)
    expect(sapi).toEqual([-2, -1, 0, 1])
  })
})

describe('shownVoice', () => {
  it('목록에 있으면 그 이름, 없거나 Auto 면 null (Auto 로 보인다)', () => {
    expect(shownVoice('Heami', ['Heami', 'SunHi'])).toBe('Heami')
    expect(shownVoice('Gone', ['Heami'])).toBeNull()
    expect(shownVoice(null, ['Heami'])).toBeNull()
  })
})
