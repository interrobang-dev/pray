/**
 * PC 목소리 워커 (자식 프로세스, ttsServer.ts 가 fork 로 띄운다). argv[2] = 모델 폴더(`…/tts/supertonic-3`).
 * 모델을 읽은 뒤 {type:'ready'}, 요청 {type:'synth', id, text, voice, speed} 마다 {type:'audio', id, wav} 또는 {type:'error', id, message}.
 * 읽기 실패는 {type:'failed', message} 뒤 끝난다. 추론은 Supertonic 예제(nodejs/helper.js)를 typed array 로 옮긴 것 — 잡음만 seed 고정.
 * 서버 프로세스 안에 두지 않는 이유: 네이티브 onnxruntime 이 죽어도 서버는 살고, 끄면 RAM(0.5~0.8GB)이 확실히 돌아온다. 규칙 → .claude/rules/voice-pc.md
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { encodeWav16, halveSampleRate, joinWithSilence, normalNoise, preprocessTtsText, textToIds, ttsTextChunks, type TtsVoice } from './tts.js'

/** 디노이즈 단계 (예제 기본 5 보다 많게 — 앞선 조사의 시험 소리를 8 로 만들었다) */
const TOTAL_STEPS = 8
/** 조각 사이 무음 (예제와 같다) */
const CHUNK_SILENCE_SECONDS = 0.3
/** 잡음 seed. 같은 글이면 같은 소리 (매번 다르게 틀리지 않게) */
const NOISE_SEED = 20261204
/** 앞선 조사(Areum)에서 실시간 5~6배가 나온 값 */
const INTRA_OP_THREADS = 4

type Message = { type: 'synth'; id: number; text: string; voice: TtsVoice; speed: number }

interface Config {
  ae: { sample_rate: number; base_chunk_size: number }
  ttl: { latent_dim: number; chunk_compress_factor: number }
}

interface Style {
  ttl: ort.Tensor
  dp: ort.Tensor
}

const send = (message: unknown) => process.send?.(message)

const modelDir = process.argv[2]
const onnxDir = join(modelDir, 'onnx')
let config: Config
let indexer: number[]
const options: ort.InferenceSession.SessionOptions = { executionProviders: ['cpu'], intraOpNumThreads: INTRA_OP_THREADS, interOpNumThreads: 1 }

let sampleRate = 0
let chunkSize = 0
let latentDim = 0

let sessions: Record<'dp' | 'textEncoder' | 'vectorEstimator' | 'vocoder', ort.InferenceSession>
const styles = new Map<TtsVoice, Style>()

function loadStyle(voice: TtsVoice): Style {
  const cached = styles.get(voice)
  if (cached) return cached
  const raw = JSON.parse(readFileSync(join(modelDir, 'voice_styles', `${voice}.json`), 'utf8')) as Record<'style_ttl' | 'style_dp', { dims: number[]; data: unknown[] }>
  const tensor = (part: { dims: number[]; data: unknown[] }) => new ort.Tensor('float32', Float32Array.from(part.data.flat(Infinity) as number[]), part.dims)
  const style = { ttl: tensor(raw.style_ttl), dp: tensor(raw.style_dp) }
  styles.set(voice, style)
  return style
}

async function synthChunk(text: string, style: Style, speed: number): Promise<Float32Array> {
  const ids = textToIds(preprocessTtsText(text), indexer)
  const textIds = new ort.Tensor('int64', BigInt64Array.from(ids, (id) => BigInt(id)), [1, ids.length])
  const textMask = new ort.Tensor('float32', new Float32Array(ids.length).fill(1), [1, 1, ids.length])

  const { duration } = await sessions.dp.run({ text_ids: textIds, style_dp: style.dp, text_mask: textMask })
  const seconds = (duration.data as Float32Array)[0] / speed
  const { text_emb: textEmb } = await sessions.textEncoder.run({ text_ids: textIds, style_ttl: style.ttl, text_mask: textMask })

  const wavLength = Math.floor(seconds * sampleRate)
  const latentLength = Math.max(1, Math.ceil(wavLength / chunkSize))
  const latentShape = [1, latentDim, latentLength]
  let latent = normalNoise(latentDim * latentLength, NOISE_SEED)
  const latentMask = new ort.Tensor('float32', new Float32Array(latentLength).fill(1), [1, 1, latentLength])
  const totalStep = new ort.Tensor('float32', Float32Array.of(TOTAL_STEPS), [1])
  for (let step = 0; step < TOTAL_STEPS; step++) {
    const result = await sessions.vectorEstimator.run({
      noisy_latent: new ort.Tensor('float32', latent, latentShape),
      text_emb: textEmb,
      style_ttl: style.ttl,
      text_mask: textMask,
      latent_mask: latentMask,
      total_step: totalStep,
      current_step: new ort.Tensor('float32', Float32Array.of(step), [1]),
    })
    latent = Float32Array.from(result.denoised_latent.data as Float32Array)
  }
  const { wav_tts: wav } = await sessions.vocoder.run({ latent: new ort.Tensor('float32', latent, latentShape) })
  return (wav.data as Float32Array).slice(0, wavLength)
}

async function synth(message: Message): Promise<Buffer> {
  const style = loadStyle(message.voice)
  const parts: Float32Array[] = []
  for (const chunk of ttsTextChunks(message.text)) parts.push(await synthChunk(chunk, style, message.speed))
  const joined = joinWithSilence(parts, Math.round(CHUNK_SILENCE_SECONDS * sampleRate))
  return encodeWav16(halveSampleRate(joined), sampleRate / 2)
}

// 요청은 서버가 하나씩 보내지만 여기서도 차례대로
let queue: Promise<unknown> = Promise.resolve()
process.on('message', (message: Message) => {
  if (message?.type !== 'synth') return
  queue = queue.then(async () => {
    try {
      const wav = await synth(message)
      send({ type: 'audio', id: message.id, wav: new Uint8Array(wav.buffer, wav.byteOffset, wav.byteLength) })
    } catch (error) {
      send({ type: 'error', id: message.id, message: String((error as Error)?.message ?? error) })
    }
  })
})
// 부모(서버)가 끝나 IPC 가 끊기면 같이 끝난다
process.on('disconnect', () => process.exit(0))

try {
  config = JSON.parse(readFileSync(join(onnxDir, 'tts.json'), 'utf8')) as Config
  indexer = JSON.parse(readFileSync(join(onnxDir, 'unicode_indexer.json'), 'utf8')) as number[]
  sampleRate = config.ae.sample_rate
  chunkSize = config.ae.base_chunk_size * config.ttl.chunk_compress_factor
  latentDim = config.ttl.latent_dim * config.ttl.chunk_compress_factor
  const [dp, textEncoder, vectorEstimator, vocoder] = await Promise.all(
    ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'].map((name) => ort.InferenceSession.create(join(onnxDir, `${name}.onnx`), options)),
  )
  sessions = { dp, textEncoder, vectorEstimator, vocoder }
  send({ type: 'ready' })
} catch (error) {
  send({ type: 'failed', message: String((error as Error)?.message ?? error) })
  process.exit(1)
}
