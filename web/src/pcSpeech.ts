import { pcSpeedValue, type PcVoice, type SpeechRate } from './speechSettings'
import { pcSpeechChunks } from './speechText'

/**
 * PC 목소리 읽기: 이 PC 서버가 만든 소리(Supertonic 3, POST /api/voice/tts → wav)를 문장마다 받아 AudioContext 로 잇달아 튼다.
 * 앞 문장을 트는 동안 다음 문장을 받는다. 실패하면 남은 글을 기기 음성(fallback)으로 읽고 onFallback(이유)를 부른다.
 * 규칙 → .claude/rules/voice-pc.md
 */

/** 화면에 보일 PC 목소리 상태 (GET /api/voice 의 tts). remote = 음성을 넘겨 쓰는 다른 PC 이름 (config voice.remote, 아니면 null — 그때는 받기를 그 PC 에서 한다) */
export type PcVoiceStatus = (
  | { state: 'missing'; error: string | null; size: number }
  | { state: 'downloading'; received: number; total: number; size: number }
  | { state: 'ready'; size: number }
) & { remote: string | null }

/** GET /api/voice 의 tts. 못 읽거나 옛 서버(tts 없음)면 null */
export async function fetchPcVoiceStatus(): Promise<PcVoiceStatus | null> {
  try {
    const response = await fetch('/api/voice', { cache: 'no-store' })
    if (!response.ok) return null
    const body = (await response.json()) as { tts?: { state?: unknown; size?: unknown }; remote?: unknown }
    const tts = body.tts
    if (!tts || typeof tts.size !== 'number') return null
    const remote = typeof body.remote === 'string' ? body.remote : null
    if (tts.state === 'ready' || tts.state === 'missing' || tts.state === 'downloading') return { ...tts, remote } as PcVoiceStatus
    return null
  } catch {
    return null
  }
}

/** 모델 받기 시작 (Voice 탭 [Download]). 실패면 영어 문구를 던진다 */
export async function startPcVoiceDownload(): Promise<void> {
  const response = await fetch('/api/voice/tts/download', { method: 'POST' }).catch(() => null)
  if (!response?.ok) throw new Error("Couldn't start the download")
}

let context: AudioContext | null = null

/**
 * 사람이 누른 순간(Live 켜기·Voice 탭 Test) 부른다: AudioContext 를 만들고 resume.
 * 안드로이드 WebView(mediaPlaybackRequiresUserGesture 기본 true)는 사용자 동작 안에서만 시작할 수 있고, 한 번 돌기 시작하면
 * 그 뒤 소리(AudioBufferSourceNode)는 동작 없이도 튼다 — 그래서 한 번 연 것을 끄지(suspend·close) 않고 계속 쓴다
 */
export function primePcAudio(): void {
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return
  try {
    context ??= new Ctor()
    if (context.state === 'suspended') void context.resume().catch(() => undefined)
  } catch {
    context = null
  }
}

class PcSpeechError extends Error {}

/** 돌고 있는 AudioContext. 막혀 있으면(사용자 동작 없이 처음 연 경우) 1초 resume 해 본 뒤 던진다 */
async function runningContext(): Promise<AudioContext> {
  primePcAudio()
  const current = context
  if (!current) throw new PcSpeechError("This browser can't play audio")
  if (current.state !== 'running') await Promise.race([current.resume().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 1000))])
  if (current.state !== 'running') throw new PcSpeechError('Audio is blocked · Turn Live off and on')
  return current
}

/** 한 요청의 상한 (워커가 꺼져 있으면 띄우는 데 약 1초 + 문장 1초 안팎) */
const FETCH_TIMEOUT_MS = 20_000
/** 문장 사이 쉼 */
const SENTENCE_GAP_SECONDS = 0.15

async function fetchAudio(text: string, voice: PcVoice, speed: SpeechRate, signal: AbortSignal, audio: AudioContext): Promise<AudioBuffer> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), FETCH_TIMEOUT_MS)
  const onAbort = () => timeout.abort()
  signal.addEventListener('abort', onAbort)
  try {
    let response: Response
    try {
      response = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, speed: pcSpeedValue(speed) }),
        signal: timeout.signal,
      })
    } catch {
      throw new PcSpeechError(signal.aborted ? 'Stopped' : timeout.signal.aborted ? 'The PC took too long' : "Couldn't reach the PC")
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { message?: unknown } | null
      throw new PcSpeechError(typeof body?.message === 'string' && body.message ? body.message : `PC voice failed (HTTP ${response.status})`)
    }
    const bytes = await response.arrayBuffer().catch(() => {
      throw new PcSpeechError(signal.aborted ? 'Stopped' : "Couldn't reach the PC")
    })
    try {
      return await audio.decodeAudioData(bytes)
    } catch {
      throw new PcSpeechError("Couldn't play the PC voice")
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
  }
}

export interface PcSpeechOptions {
  voice: PcVoice
  speed: SpeechRate
  /** 남은 글을 기기 음성으로 읽기 */
  fallback: (text: string, onEnd: (result: { ok: true } | { ok: false; reason: string }) => void) => { stop(): void }
  /** 기기 음성으로 넘어갈 때 한 번 (이유 영어) */
  onFallback: (reason: string) => void
}

export function speakPc(text: string, options: PcSpeechOptions, onEnd: (result: { ok: true } | { ok: false; reason: string }) => void): { stop(): void } {
  const chunks = pcSpeechChunks(text)
  const controller = new AbortController()
  const sources = new Set<AudioBufferSourceNode>()
  let fallbackJob: { stop(): void } | null = null
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null
  let isDone = false
  const finish = (result: { ok: true } | { ok: false; reason: string }) => {
    if (isDone) return
    isDone = true
    onEnd(result)
  }

  /** index 부터 기기 음성으로. 이미 걸어 둔 소리가 끝난 뒤에 시작한다 (겹치지 않게) */
  const fallBack = (index: number, reason: string, waitSeconds: number) => {
    options.onFallback(reason)
    fallbackTimer = setTimeout(
      () => {
        fallbackTimer = null
        if (isDone) return
        fallbackJob = options.fallback(chunks.slice(index).join('\n'), finish)
      },
      Math.max(0, waitSeconds * 1000),
    )
  }

  void (async () => {
    if (chunks.length === 0) return finish({ ok: true })
    let audio: AudioContext
    try {
      audio = await runningContext()
    } catch (error) {
      if (!isDone) fallBack(0, (error as Error).message, 0)
      return
    }
    let nextStart = 0
    for (let index = 0; index < chunks.length; index++) {
      let buffer: AudioBuffer
      try {
        buffer = await fetchAudio(chunks[index], options.voice, options.speed, controller.signal, audio)
      } catch (error) {
        if (!isDone) fallBack(index, (error as Error).message, nextStart - audio.currentTime)
        return
      }
      if (isDone) return
      const source = audio.createBufferSource()
      source.buffer = buffer
      source.connect(audio.destination)
      const startAt = Math.max(audio.currentTime + 0.03, nextStart)
      source.start(startAt)
      nextStart = startAt + buffer.duration + SENTENCE_GAP_SECONDS
      sources.add(source)
      const isLast = index === chunks.length - 1
      source.onended = () => {
        sources.delete(source)
        if (isLast) finish({ ok: true })
      }
    }
  })()

  return {
    stop: () => {
      if (isDone) return
      isDone = true
      controller.abort()
      if (fallbackTimer) clearTimeout(fallbackTimer)
      fallbackJob?.stop()
      for (const source of sources) {
        source.onended = null
        try {
          source.stop()
        } catch {
          // 아직 시작 전이거나 이미 끝남
        }
      }
      sources.clear()
    },
  }
}
