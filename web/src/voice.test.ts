import { describe, expect, it } from 'vitest'
import { base64ToBytes, encodeWav, formatRecordTime, hasSpeech, insertTranscript, resampleTo16k, toInt16, wavSamples } from './voice'

/** 주파수 f, 크기 amp(0~1)의 사인파 16kHz n개 */
function sine(n: number, amp: number, f = 220): Int16Array {
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) out[i] = Math.round(Math.sin((2 * Math.PI * f * i) / 16000) * amp * 32767)
  return out
}

describe('encodeWav / wavSamples', () => {
  it('16kHz mono 16bit 44바이트 머리이고 다시 읽으면 같은 소리', () => {
    const samples = Int16Array.from([0, 1, -1, 32767, -32768])
    const wav = encodeWav(samples)
    expect(wav.length).toBe(44 + 10)
    const view = new DataView(wav.buffer)
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF')
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint16(34, true)).toBe(16)
    expect(Array.from(wavSamples(wav)!)).toEqual(Array.from(samples))
  })
  it('다른 꼴은 null', () => {
    const wav = encodeWav(new Int16Array(4))
    new DataView(wav.buffer).setUint32(24, 44100, true)
    expect(wavSamples(wav)).toBeNull()
    expect(wavSamples(new Uint8Array([1, 2, 3]))).toBeNull()
  })
})

describe('resampleTo16k / toInt16', () => {
  it('48kHz 는 3칸 평균으로 1/3 길이', () => {
    const input = Float32Array.from([0.3, 0.3, 0.3, -0.6, -0.6, -0.6, 0.9])
    const out = resampleTo16k(input, 48000)
    expect(out.length).toBe(2)
    expect(out[0]).toBeCloseTo(0.3)
    expect(out[1]).toBeCloseTo(-0.6)
  })
  it('16kHz 면 그대로, 44.1kHz 길이', () => {
    const input = new Float32Array(441)
    expect(resampleTo16k(input, 16000)).toBe(input)
    expect(resampleTo16k(input, 44100).length).toBe(160)
  })
  it('-1~1 밖은 자른다', () => {
    expect(Array.from(toInt16(Float32Array.from([2, -2, 0, 0.5])))).toEqual([32767, -32768, 0, 16384])
  })
})

describe('hasSpeech', () => {
  it('무음·아주 작은 소리는 false', () => {
    expect(hasSpeech(new Int16Array(16000))).toBe(false)
    expect(hasSpeech(sine(16000, 0.005))).toBe(false)
  })
  it('말 크기 소리가 200ms 이상이면 true', () => {
    expect(hasSpeech(sine(16000, 0.1))).toBe(true)
    const shortBurst = new Int16Array(16000)
    shortBurst.set(sine(3200, 0.2), 4000) // 200ms
    expect(hasSpeech(shortBurst)).toBe(true)
  })
  it('딸깍 한 번(100ms)은 false', () => {
    const click = new Int16Array(16000)
    click.set(sine(1600, 0.5), 8000)
    expect(hasSpeech(click)).toBe(false)
  })
})

describe('base64ToBytes', () => {
  it('풀고 공백·줄바꿈은 무시', () => {
    expect(Array.from(base64ToBytes('UklG\nRg=='))).toEqual([0x52, 0x49, 0x46, 0x46])
  })
})

describe('insertTranscript', () => {
  it('빈 입력칸', () => {
    expect(insertTranscript('', 0, 0, '승인')).toEqual({ text: '승인', cursor: 2 })
  })
  it('글자 사이면 앞뒤를 한 칸 띄운다', () => {
    expect(insertTranscript('ab', 1, 1, 'X')).toEqual({ text: 'a X b', cursor: 3 })
  })
  it('공백 옆이면 더 띄우지 않고, 선택은 바꾼다', () => {
    expect(insertTranscript('hello world', 6, 11, '세계')).toEqual({ text: 'hello 세계', cursor: 8 })
    expect(insertTranscript('끝 ', 2, 2, '말')).toEqual({ text: '끝 말', cursor: 3 })
  })
})

describe('formatRecordTime', () => {
  it('분:초', () => {
    expect(formatRecordTime(0)).toBe('0:00')
    expect(formatRecordTime(5.9)).toBe('0:05')
    expect(formatRecordTime(60)).toBe('1:00')
  })
})
