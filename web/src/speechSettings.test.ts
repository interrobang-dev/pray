import { describe, expect, it } from 'vitest'
import { DEFAULT_SPEECH_SETTINGS, parseSpeechSettings, PC_SPEED_OPTIONS, pcSpeedValue, shownVoice, SPEECH_RATE_OPTIONS, speechRateValue } from './speechSettings'

describe('parseSpeechSettings', () => {
  it('없거나 깨진 값은 기본값 (Auto·Slow)', () => {
    expect(parseSpeechSettings(null)).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(parseSpeechSettings('{')).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(parseSpeechSettings('"x"')).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(DEFAULT_SPEECH_SETTINGS).toEqual({ engine: 'device', voice: null, rate: 'slow', pcVoice: 'F1', pcSpeed: 'slow' })
  })

  it('저장한 값을 읽고 모르는 칸만 기본값', () => {
    // 엔진 칸이 없던 옛 저장 값은 기기 음성 그대로
    expect(parseSpeechSettings(JSON.stringify({ voice: 'Microsoft Heami', rate: 'fast' }))).toEqual({ ...DEFAULT_SPEECH_SETTINGS, voice: 'Microsoft Heami', rate: 'fast' })
    expect(parseSpeechSettings(JSON.stringify({ voice: 3, rate: 'warp', engine: 'cloud', pcVoice: 'X1', pcSpeed: 'warp' }))).toEqual(DEFAULT_SPEECH_SETTINGS)
    expect(parseSpeechSettings(JSON.stringify({ voice: '  ', rate: 'normal' }))).toEqual({ ...DEFAULT_SPEECH_SETTINGS, rate: 'normal' })
    expect(parseSpeechSettings(JSON.stringify({ engine: 'pc', pcVoice: 'M3', pcSpeed: 'slower' }))).toEqual({ ...DEFAULT_SPEECH_SETTINGS, engine: 'pc', pcVoice: 'M3', pcSpeed: 'slower' })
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

describe('PC 목소리 속도', () => {
  it('칸 값은 0.75·0.85·0.95·1.05, 기본 Slow', () => {
    expect(PC_SPEED_OPTIONS.map((option) => option.speed)).toEqual([0.75, 0.85, 0.95, 1.05])
    expect(pcSpeedValue(DEFAULT_SPEECH_SETTINGS.pcSpeed)).toBe(0.85)
  })
})

describe('shownVoice', () => {
  it('목록에 있으면 그 이름, 없거나 Auto 면 null (Auto 로 보인다)', () => {
    expect(shownVoice('Heami', ['Heami', 'SunHi'])).toBe('Heami')
    expect(shownVoice('Gone', ['Heami'])).toBeNull()
    expect(shownVoice(null, ['Heami'])).toBeNull()
  })
})
