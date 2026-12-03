import { describe, expect, it } from 'vitest'
import {
  encodeWav16,
  halveSampleRate,
  joinWithSilence,
  MAX_TTS_CHARS,
  normalNoise,
  parseTtsRequest,
  preprocessTtsText,
  textToIds,
  TTS_MODEL_BYTES,
  TTS_MODEL_FILES,
  ttsFileUrl,
  ttsTextChunks,
} from './tts.js'

describe('parseTtsRequest', () => {
  it('글·목소리·속도를 받는다 (글은 앞뒤 공백을 뗀다)', () => {
    expect(parseTtsRequest({ text: ' 안녕하세요. ', voice: 'F1', speed: 0.85 })).toEqual({ text: '안녕하세요.', voice: 'F1', speed: 0.85 })
  })
  it('틀린 것은 영어 문구', () => {
    expect(parseTtsRequest(null)).toEqual({ error: 'Text is required' })
    expect(parseTtsRequest({ text: '  ', voice: 'F1', speed: 1 })).toEqual({ error: 'Text is required' })
    expect(parseTtsRequest({ text: '가'.repeat(MAX_TTS_CHARS + 1), voice: 'F1', speed: 1 })).toEqual({ error: 'Text is over 300 characters' })
    expect(parseTtsRequest({ text: '가', voice: 'X9', speed: 1 })).toEqual({ error: 'Unknown voice' })
    expect(parseTtsRequest({ text: '가', voice: 'M5', speed: '1' })).toEqual({ error: 'Invalid speed' })
    expect(parseTtsRequest({ text: '가', voice: 'M5', speed: 2 })).toEqual({ error: 'Invalid speed' })
    expect(parseTtsRequest({ text: '가', voice: 'M5', speed: Number.NaN })).toEqual({ error: 'Invalid speed' })
  })
  it('300자는 코드 포인트로 센다 (이모지 하나 = 한 글자)', () => {
    expect('text' in parseTtsRequest({ text: '😀'.repeat(MAX_TTS_CHARS), voice: 'F1', speed: 1 })).toBe(true)
  })
})

describe('preprocessTtsText', () => {
  it('기호를 바꾸고 문장부호 앞 공백을 떼고 끝에 마침표', () => {
    expect(preprocessTtsText('web/src — 완료 ,  확인 🙂').normalize('NFC')).toBe('web src - 완료, 확인.')
    expect(preprocessTtsText('네!').normalize('NFC')).toBe('네!')
  })
  it('NFKD 로 한글을 자모로 푼다 (모델 indexer 가 자모 번호를 쓴다)', () => {
    expect(preprocessTtsText('가.')).toBe('가.')
  })
})

describe('ttsTextChunks', () => {
  it('문장 끝에서 나눠 상한 안으로 모은다', () => {
    expect(ttsTextChunks('하나. 둘. 셋.', 6)).toEqual(['하나. 둘.', '셋.'])
  })
  it('긴 문장은 공백에서 잘라 상한 안으로 다시 모은다', () => {
    expect(ttsTextChunks('가나 다라 마바 사아', 5)).toEqual(['가나 다라', '마바 사아'])
  })
})

describe('textToIds', () => {
  it('언어 태그를 붙이고 indexer 에 없는 글자(-1·범위 밖)는 뺀다', () => {
    const indexer: number[] = []
    for (const ch of '<ko>/a') indexer[ch.charCodeAt(0)] = ch.charCodeAt(0)
    indexer['b'.charCodeAt(0)] = -1
    expect(String.fromCharCode(...textToIds('ab', indexer))).toBe('<ko>a</ko>')
  })
})

describe('normalNoise', () => {
  it('seed 가 같으면 같고 다르면 다르다. 평균 0·분산 1 근처', () => {
    const a = normalNoise(20_000, 7)
    expect(normalNoise(20_000, 7)).toEqual(a)
    expect(normalNoise(10, 8)).not.toEqual(a.slice(0, 10))
    const mean = a.reduce((s, v) => s + v, 0) / a.length
    const variance = a.reduce((s, v) => s + (v - mean) ** 2, 0) / a.length
    expect(Math.abs(mean)).toBeLessThan(0.03)
    expect(Math.abs(variance - 1)).toBeLessThan(0.05)
  })
})

describe('wav', () => {
  it('샘플레이트 반으로 = 이웃 두 칸 평균 (홀수 끝 칸은 버림)', () => {
    expect(Array.from(halveSampleRate(Float32Array.of(0, 1, 0.5, 0.5, 1)))).toEqual([0.5, 0.5])
  })
  it('조각 사이에 무음', () => {
    expect(Array.from(joinWithSilence([Float32Array.of(1), Float32Array.of(2, 3)], 2))).toEqual([1, 0, 0, 2, 3])
    expect(joinWithSilence([], 2).length).toBe(0)
  })
  it('16bit mono wav 머리와 칸 값 (-1~1 로 자름)', () => {
    const wav = encodeWav16(Float32Array.of(0, 1, -2), 22050)
    expect(wav.length).toBe(50)
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.readUInt32LE(4)).toBe(42)
    expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ')
    expect(wav.readUInt16LE(22)).toBe(1)
    expect(wav.readUInt32LE(24)).toBe(22050)
    expect(wav.readUInt32LE(28)).toBe(44100)
    expect(wav.readUInt16LE(34)).toBe(16)
    expect(wav.readUInt32LE(40)).toBe(6)
    expect([wav.readInt16LE(44), wav.readInt16LE(46), wav.readInt16LE(48)]).toEqual([0, 32767, -32767])
  })
})

describe('모델 파일', () => {
  it('고정 revision 주소, 합 약 380MB, sha256 은 64자 hex', () => {
    expect(ttsFileUrl('onnx/tts.json')).toBe('https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/aafc6e32416a594460b32413efc49d7fe4ce6d46/onnx/tts.json')
    expect(TTS_MODEL_BYTES).toBe(TTS_MODEL_FILES.reduce((s, f) => s + f.size, 0))
    expect(Math.round(TTS_MODEL_BYTES / 1e6)).toBe(401)
    for (const file of TTS_MODEL_FILES) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(TTS_MODEL_FILES.filter((f) => f.path.startsWith('voice_styles/'))).toHaveLength(10)
  })
})
