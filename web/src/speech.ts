import { pickSpeechVoice, speechChunks } from './speechText'

/**
 * 비서 답 읽기(TTS). 기기 내장 음성만 쓴다 — 규칙 → .claude/rules/voice.md "앱 전체 Live"
 * - app: 안드로이드 앱 0.2.8+ 의 네이티브 TextToSpeech (`PrayApp.ttsSpeak`, 'pray-tts' 이벤트). 앱이 기기 내장 한국어 음성만 고른다
 * - browser: `speechSynthesis` 의 한국어이고 `localService === true` 인 음성 (클라우드 음성은 글을 밖으로 보낸다)
 */

export type SpeechKind = 'app' | 'browser'

/** 읽기 경로. 없으면 null (읽지 않고 글만 보인다) */
export function speechKind(): SpeechKind | null {
  if (typeof window.PrayApp?.ttsSpeak === 'function') return 'app'
  if (typeof window.speechSynthesis?.speak === 'function' && typeof window.SpeechSynthesisUtterance === 'function') return 'browser'
  return null
}

/** 읽기 결과. ok false 면 reason = 화면에 보일 이유 (영어) */
export type SpeechResult = { ok: true } | { ok: false; reason: string }

export interface SpeechJob {
  /** 멈춘다 (onEnd 는 부르지 않는다) */
  stop(): void
}

/** 음성 목록이 늦게 채워지는 브라우저가 있어 voiceschanged 를 이만큼 기다린다 */
const VOICES_WAIT_MS = 1500

function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const synth = window.speechSynthesis
  const now = synth.getVoices()
  if (now.length > 0) return Promise.resolve(now)
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      synth.removeEventListener('voiceschanged', done)
      resolve(synth.getVoices())
    }
    const timer = setTimeout(done, VOICES_WAIT_MS)
    synth.addEventListener('voiceschanged', done)
  })
}

const NO_VOICE = 'No on-device Korean voice'

function speakBrowser(text: string, onEnd: (result: SpeechResult) => void): SpeechJob {
  const synth = window.speechSynthesis
  let isDone = false
  const finish = (result: SpeechResult) => {
    if (isDone) return
    isDone = true
    onEnd(result)
  }
  void loadVoices().then((voices) => {
    if (isDone) return
    const voice = pickSpeechVoice(voices)
    if (!voice) return finish({ ok: false, reason: NO_VOICE })
    const chunks = speechChunks(text)
    if (chunks.length === 0) return finish({ ok: true })
    synth.cancel()
    chunks.forEach((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk)
      utterance.voice = voice
      utterance.lang = voice.lang
      if (index === chunks.length - 1) utterance.onend = () => finish({ ok: true })
      utterance.onerror = (event) => {
        // stop() 의 cancel 은 interrupted·canceled 로 온다 (그때는 이미 isDone)
        if (event.error === 'interrupted' || event.error === 'canceled') return
        synth.cancel()
        finish({ ok: false, reason: `Couldn't read aloud (${event.error})` })
      }
      synth.speak(utterance)
    })
  })
  return {
    stop: () => {
      if (isDone) return
      isDone = true
      synth.cancel()
    },
  }
}

let nextSpeechId = 1

/** 앱 경로: ttsSpeak(text, id) → "ok" | 그 밖. 결과는 'pray-tts' {type: done·error, id, message?} */
function speakApp(text: string, onEnd: (result: SpeechResult) => void): SpeechJob {
  const app = window.PrayApp
  const id = `s${nextSpeechId++}`
  let isDone = false
  const finish = (result: SpeechResult) => {
    if (isDone) return
    isDone = true
    window.removeEventListener('pray-tts', onAppEvent)
    onEnd(result)
  }
  function onAppEvent(event: Event) {
    const detail = (event as CustomEvent<{ type?: unknown; id?: unknown; message?: unknown }>).detail
    if (detail?.id !== id) return
    if (detail.type === 'done') finish({ ok: true })
    else if (detail.type === 'error')
      finish({
        ok: false,
        reason: typeof detail.message === 'string' && detail.message ? detail.message : "Couldn't read aloud",
      })
  }
  window.addEventListener('pray-tts', onAppEvent)
  let result = 'unsupported'
  try {
    result = app?.ttsSpeak?.(text, id) ?? 'unsupported'
  } catch {
    // unsupported 와 같다
  }
  if (result !== 'ok') queueMicrotask(() => finish({ ok: false, reason: "This app version can't read aloud" }))
  return {
    stop: () => {
      if (isDone) return
      isDone = true
      window.removeEventListener('pray-tts', onAppEvent)
      try {
        app?.ttsStop?.()
      } catch {
        // 앱이 이미 멈췄다
      }
    },
  }
}

/** 글(이미 speakableText 로 다듬은 것)을 읽는다. 읽을 경로가 없으면 바로 실패로 끝난다 */
export function speak(text: string, onEnd: (result: SpeechResult) => void): SpeechJob {
  const kind = speechKind()
  if (kind === 'app') return speakApp(text, onEnd)
  if (kind === 'browser') return speakBrowser(text, onEnd)
  queueMicrotask(() => onEnd({ ok: false, reason: "This browser can't read aloud" }))
  return { stop: () => undefined }
}
