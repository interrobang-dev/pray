/**
 * PC 목소리(Supertonic 3, 로컬 ONNX)의 순수 함수: 모델 파일 목록·요청 검사·글 다듬기·조각 나누기·잡음(seed 고정)·wav 만들기.
 * 워커(ttsWorker.ts)·수명(ttsServer.ts)·받기(ttsModel.ts)가 같이 쓴다. 규칙 → .claude/rules/voice-pc.md
 */

/** HF 저장소와 고정 revision (2026-07 개발 종료. 같은 파일만 받는다) */
export const TTS_MODEL_REPO = 'supertone-oss-archive/supertonic-3'
export const TTS_MODEL_REVISION = 'aafc6e32416a594460b32413efc49d7fe4ce6d46'
/** `~/.claude/pray/tts/<이름>` */
export const TTS_MODEL_NAME = 'supertonic-3'

export interface TtsModelFile {
  path: string
  size: number
  sha256: string
}

/** 받을 파일 (sha256 = HF 의 LFS oid 와 같고, LFS 가 아닌 것은 git blob oid 를 맞춰 본 받은 파일의 값) */
export const TTS_MODEL_FILES: readonly TtsModelFile[] = [
  { path: 'onnx/duration_predictor.onnx', size: 3_700_147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
  { path: 'onnx/text_encoder.onnx', size: 36_416_150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
  { path: 'onnx/vector_estimator.onnx', size: 256_534_781, sha256: '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c' },
  { path: 'onnx/vocoder.onnx', size: 101_424_195, sha256: '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba' },
  { path: 'onnx/tts.json', size: 8_253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
  { path: 'onnx/unicode_indexer.json', size: 277_676, sha256: '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f' },
  { path: 'voice_styles/F1.json', size: 292_046, sha256: 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2' },
  { path: 'voice_styles/F2.json', size: 292_423, sha256: '7c722c6a72707b1a77f035d67f0d1351ba187738e06f7683e8c72b1df3477fc6' },
  { path: 'voice_styles/F3.json', size: 290_794, sha256: '12f6ef2573baa2defa1128069cb59f203e3ab67c92af77b42df8a0e3a2f7c6ab' },
  { path: 'voice_styles/F4.json', size: 291_808, sha256: 'c2fa764c1225a76dfc3e2c73e8aa4f70d9ee48793860eb34c295fff01c2e032b' },
  { path: 'voice_styles/F5.json', size: 291_479, sha256: '45966e73316415626cf41a7d1c6f3b4c70dbc1ba2bee5c1978ef0ce33244fc8d' },
  { path: 'voice_styles/M1.json', size: 291_748, sha256: 'e35604687f5d23694b8e91593a93eec0e4eca6c0b02bb8ed69139ab2ea6b0a5b' },
  { path: 'voice_styles/M2.json', size: 292_055, sha256: 'b76cbf62bac707c710cf0ae5aba5e31eea1a6339a9734bfae33ab98499534a50' },
  { path: 'voice_styles/M3.json', size: 290_198, sha256: 'ea1ac35ccb91b0d7ecad533a2fbd0eec10c91513d8951e3b25fbba99954e159b' },
  { path: 'voice_styles/M4.json', size: 291_522, sha256: 'ca8eefad4fcd989c9379032ff3e50738adc547eeb5e221b82593a6d7b3bac303' },
  { path: 'voice_styles/M5.json', size: 291_469, sha256: 'dd22b92740314321f8ae11c5e87f8dd60d060f15dd3a632b5adf77f471f77af2' },
  { path: 'LICENSE', size: 15_007, sha256: '0d944a9110fed9a9602d60e0423a272903e7bd21ab060490774efc77c2275e9f' },
]

export const TTS_MODEL_BYTES = TTS_MODEL_FILES.reduce((sum, file) => sum + file.size, 0)

export function ttsFileUrl(path: string): string {
  return `https://huggingface.co/${TTS_MODEL_REPO}/resolve/${TTS_MODEL_REVISION}/${path}`
}

export const TTS_VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'] as const
export type TtsVoice = (typeof TTS_VOICES)[number]

/** 한 요청의 글 상한 (글자 = 코드 포인트). 화면은 문장 단위(120자 안)로 보낸다 */
export const MAX_TTS_CHARS = 300
export const MIN_TTS_SPEED = 0.5
export const MAX_TTS_SPEED = 1.5

export interface TtsRequest {
  text: string
  voice: TtsVoice
  speed: number
}

/** POST 본문 → 요청. 틀리면 화면에 보일 영어 문구 */
export function parseTtsRequest(body: unknown): TtsRequest | { error: string } {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  if (!text) return { error: 'Text is required' }
  if ([...text].length > MAX_TTS_CHARS) return { error: `Text is over ${MAX_TTS_CHARS} characters` }
  if (!TTS_VOICES.includes(record.voice as TtsVoice)) return { error: 'Unknown voice' }
  const speed = record.speed
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < MIN_TTS_SPEED || speed > MAX_TTS_SPEED) return { error: 'Invalid speed' }
  return { text, voice: record.voice as TtsVoice, speed }
}

/**
 * 모델에 넣기 전 글 다듬기 (Supertonic 예제 helper.js 의 _preprocessText 와 같게): NFKD, 이모지 지우기, 기호 바꾸기,
 * 문장부호 앞 공백 지우기, 끝에 문장부호가 없으면 마침표. 언어 태그는 붙이지 않는다 (워커가 붙인다)
 */
export function preprocessTtsText(input: string): string {
  let text = input.normalize('NFKD')
  text = text.replace(
    /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu,
    '',
  )
  const replacements: Record<string, string> = {
    '–': '-', '‑': '-', '—': '-', _: ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'",
    '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ',
  }
  for (const [from, to] of Object.entries(replacements)) text = text.replaceAll(from, to)
  text = text.replace(/[♥☆♡©\\]/g, '')
  text = text.replaceAll('@', ' at ').replaceAll('e.g.,', 'for example, ').replaceAll('i.e.,', 'that is, ')
  text = text.replace(/ ([,.!?;:'])/g, '$1')
  text = text.replace(/"{2,}/g, '"').replace(/'{2,}/g, "'")
  text = text.replace(/\s+/g, ' ').trim()
  if (text && !/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(text)) text += '.'
  return text
}

/** 한국어 한 번에 넣는 글 상한 (예제 helper.js 의 ko·ja 120) */
export const TTS_CHUNK_CHARS = 120

/** 긴 글을 문장 끝에서 나눠 max 안으로 모은다. 한 문장이 max 를 넘으면 공백에서 자른다 */
export function ttsTextChunks(text: string, max = TTS_CHUNK_CHARS): string[] {
  const sentences = text
    .split(/\n+|(?<=[.!?。…])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
  const pieces: string[] = []
  for (const sentence of sentences) {
    let rest = sentence
    while (rest.length > max) {
      let cut = rest.slice(0, max + 1).lastIndexOf(' ')
      if (cut < max / 3) cut = max
      pieces.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) pieces.push(rest)
  }
  const chunks: string[] = []
  for (const piece of pieces) {
    const last = chunks.length - 1
    if (last >= 0 && chunks[last].length + 1 + piece.length <= max) chunks[last] = `${chunks[last]} ${piece}`
    else chunks.push(piece)
  }
  return chunks
}

/**
 * 다듬은 글 + 언어 태그 → 모델 글자 번호. 예제는 UTF-16 단위마다 indexer 를 본다. indexer 에 없는 글자(-1·undefined)는 뺀다
 * (예제는 -1 을 그대로 넣거나 undefined 로 던진다)
 */
export function textToIds(text: string, indexer: readonly number[], lang = 'ko'): number[] {
  const tagged = `<${lang}>${text}</${lang}>`
  const ids: number[] = []
  for (let i = 0; i < tagged.length; i++) {
    const id = indexer[tagged.charCodeAt(i)]
    if (typeof id === 'number' && id >= 0) ids.push(id)
  }
  return ids
}

/** seed 고정 난수 (mulberry32) — 같은 글·목소리·속도면 같은 소리가 나게 (예제는 Math.random 이라 매번 다르다) */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 표준 정규분포 잡음 n 개 (Box-Muller, 예제와 같은 식) */
export function normalNoise(count: number, seed: number): Float32Array {
  const random = seededRandom(seed)
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const u1 = Math.max(1e-10, random())
    const u2 = random()
    out[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  }
  return out
}

/** 샘플레이트를 반으로 (이웃 두 칸 평균 — 낮은 대역 거르기를 겸한다). 44.1kHz → 22.05kHz, 목소리에는 충분하고 보낼 크기가 반이 된다 */
export function halveSampleRate(samples: Float32Array): Float32Array {
  const out = new Float32Array(Math.floor(samples.length / 2))
  for (let i = 0; i < out.length; i++) out[i] = (samples[2 * i] + samples[2 * i + 1]) / 2
  return out
}

/** 조각들을 사이에 무음을 두고 잇는다 */
export function joinWithSilence(parts: readonly Float32Array[], silenceSamples: number): Float32Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0) + Math.max(0, parts.length - 1) * silenceSamples
  const out = new Float32Array(total)
  let offset = 0
  parts.forEach((part, index) => {
    if (index > 0) offset += silenceSamples
    out.set(part, offset)
    offset += part.length
  })
  return out
}

/** mono 16bit PCM wav (44바이트 머리). 칸 값은 -1~1 로 자른다 */
export function encodeWav16(samples: Float32Array, sampleRate: number): Buffer {
  const buffer = Buffer.alloc(44 + samples.length * 2)
  buffer.write('RIFF', 0, 'ascii')
  buffer.writeUInt32LE(36 + samples.length * 2, 4)
  buffer.write('WAVEfmt ', 8, 'ascii')
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36, 'ascii')
  buffer.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]))
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2)
  }
  return buffer
}
