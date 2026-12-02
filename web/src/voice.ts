/**
 * 음성 입력(눌러서 말하기)의 순수 함수: 16kHz 로 줄이기, 16kHz mono 16bit wav 만들기·읽기, 말소리가 있는지(RMS), base64 풀기, 입력칸에 끼우기.
 * 녹음(브라우저 마이크·안드로이드 앱)은 voiceRecorder.ts, 버튼은 VoiceButton.tsx. 서버 규칙 → server/src/voice.ts
 */

/** 녹음 길이 상한(초). 서버 상한(server/src/voice.ts MAX_VOICE_SECONDS)과 같다. 넘으면 저절로 멈춘다 */
export const MAX_RECORD_SECONDS = 60
export const VOICE_SAMPLE_RATE = 16000

/** 16kHz 로 줄인다 (출력 한 칸에 드는 입력 칸들의 평균. 48kHz 마이크면 3칸 평균). 16kHz 보다 낮은 입력은 선형 보간 */
export function resampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  if (inputRate === VOICE_SAMPLE_RATE) return input
  const ratio = inputRate / VOICE_SAMPLE_RATE
  const length = Math.floor(input.length / ratio)
  const output = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    if (ratio >= 1) {
      const start = Math.floor(i * ratio)
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)))
      let sum = 0
      for (let j = start; j < end; j++) sum += input[j]
      output[i] = sum / (end - start)
    } else {
      const position = i * ratio
      const left = Math.floor(position)
      const right = Math.min(input.length - 1, left + 1)
      output[i] = input[left] + (input[right] - input[left]) * (position - left)
    }
  }
  return output
}

/** -1~1 소리 → 16bit 정수 (넘는 값은 자른다) */
export function toInt16(samples: Float32Array): Int16Array {
  const output = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]))
    output[i] = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff)
  }
  return output
}

/** 16kHz mono 16bit PCM wav (44바이트 머리 + data) */
export function encodeWav(samples: Int16Array): Uint8Array {
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, VOICE_SAMPLE_RATE, true)
  view.setUint32(28, VOICE_SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true)
  return new Uint8Array(buffer)
}

/** wav 의 data chunk 를 16bit 소리로 (안드로이드 앱 녹음의 말소리 판정용). 16kHz mono 16bit PCM 이 아니면 null */
export function wavSamples(bytes: Uint8Array): Int16Array | null {
  if (bytes.length < 12) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (offset: number) => String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
  if (ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') return null
  let offset = 12
  let isFormatOk = false
  while (offset + 8 <= bytes.length) {
    const id = ascii(offset)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.length) return null
      isFormatOk =
        view.getUint16(body, true) === 1 && view.getUint16(body + 2, true) === 1 && view.getUint32(body + 4, true) === VOICE_SAMPLE_RATE && view.getUint16(body + 14, true) === 16
      if (!isFormatOk) return null
    } else if (id === 'data') {
      if (!isFormatOk) return null
      const count = Math.floor(Math.min(size, bytes.length - body) / 2)
      const samples = new Int16Array(count)
      for (let i = 0; i < count; i++) samples[i] = view.getInt16(body + i * 2, true)
      return samples
    }
    offset = body + size + (size % 2)
  }
  return null
}

/** 말소리 판정: 50ms 칸마다 RMS(0~1)를 재서 SPEECH_RMS 이상인 칸이 SPEECH_WINDOWS 개(200ms) 이상이면 말이 있다 */
const WINDOW_SAMPLES = 800
export const SPEECH_RMS = 0.015
const SPEECH_WINDOWS = 4

/**
 * 너무 조용한 녹음이면 false (서버에 보내지 않는다 — whisper 는 무음에 "감사합니다." 같은 글을 지어낸다).
 * bench 음성: 가장 짧은 "승인"·"취소"(1.3초)는 7~8칸, 무음은 0칸. 고른 잡음·험은 RMS 로 못 가른다
 */
export function hasSpeech(samples: Int16Array): boolean {
  let loud = 0
  for (let start = 0; start + WINDOW_SAMPLES <= samples.length; start += WINDOW_SAMPLES) {
    let sum = 0
    for (let i = start; i < start + WINDOW_SAMPLES; i++) sum += samples[i] * samples[i]
    if (Math.sqrt(sum / WINDOW_SAMPLES) / 32768 >= SPEECH_RMS) {
      loud += 1
      if (loud >= SPEECH_WINDOWS) return true
    }
  }
  return false
}

/** base64 글 → 바이트 (꼴이 틀리면 던진다) */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/**
 * 받아 적은 글을 입력칸 선택 자리에 넣는다 (선택이 있으면 바꾼다). 앞뒤가 공백이 아닌 글자면 한 칸씩 띄운다.
 * → 새 글과 넣은 글 바로 뒤 커서
 */
export function insertTranscript(text: string, start: number, end: number, insert: string): { text: string; cursor: number } {
  const before = text.slice(0, start)
  const after = text.slice(end)
  const leading = before && !/\s$/.test(before) ? ' ' : ''
  const trailing = after && !/^\s/.test(after) ? ' ' : ''
  const piece = leading + insert + trailing
  return { text: before + piece + after, cursor: before.length + leading.length + insert.length }
}

/** 녹음 시간 "0:05" */
export function formatRecordTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
