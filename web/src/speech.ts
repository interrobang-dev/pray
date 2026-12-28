import { speakPc } from './pcSpeech'
import { speechRateValue, speechSettings } from './speechSettings'
import { onDeviceKoreanVoices, pickSpeechVoice, speechChunks, speechErrorText } from './speechText'

/**
 * 비서 답 읽기(TTS). 엔진 둘 (설정 창 Voice 탭): PC 목소리(pcSpeech.ts, 이 PC 서버가 만든 소리 → .claude/rules/voice-pc.md) 또는
 * 기기 내장 음성 — 규칙 → .claude/rules/voice-live.md "앱 전체 Live". 기기 음성 경로:
 * - app: 안드로이드 앱 0.2.8+ 의 네이티브 TextToSpeech (`PrayApp.ttsSpeak`, 'pray-tts' 이벤트). 앱이 기기 내장 한국어 음성만 고른다
 * - browser: `speechSynthesis` 의 한국어이고 `localService === true` 인 음성 (클라우드 음성은 글을 밖으로 보낸다)
 * 고른 음성·속도는 읽을 때마다 speechSettings() 에서 읽는다 (설정 창 Voice 탭)
 */

export type SpeechKind = 'app' | 'browser'

/** 읽기 경로. 없으면 null (읽지 않고 글만 보인다) */
export function speechKind(): SpeechKind | null {
  if (typeof window.PrayApp?.ttsSpeak === 'function') return 'app'
  if (typeof window.speechSynthesis?.speak === 'function' && typeof window.SpeechSynthesisUtterance === 'function') return 'browser'
  return null
}

/** 읽기 결과. ok false 면 reason = 화면에 보일 이유 (영어). pcReason = PC 목소리가 먼저 실패해 기기 음성으로 넘어왔으면 그 이유 */
export type SpeechResult = { ok: true } | { ok: false; reason: string; pcReason?: string }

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
    const settings = speechSettings()
    const voice = pickSpeechVoice(voices, settings.voice)
    const rate = speechRateValue(settings.rate)
    if (!voice) return finish({ ok: false, reason: NO_VOICE })
    const chunks = speechChunks(text)
    if (chunks.length === 0) return finish({ ok: true })
    synth.cancel()
    chunks.forEach((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk)
      utterance.voice = voice
      utterance.lang = voice.lang
      utterance.rate = rate
      if (index === chunks.length - 1) utterance.onend = () => finish({ ok: true })
      utterance.onerror = (event) => {
        // stop() 의 cancel 은 interrupted·canceled 로 온다 (그때는 이미 isDone)
        if (event.error === 'interrupted' || event.error === 'canceled') return
        synth.cancel()
        finish({ ok: false, reason: speechErrorText(event.error) })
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

/**
 * 앱 경로: ttsSpeak(text, id) → "ok" | 그 밖. 결과는 'pray-tts' {type: done·error, id, message?}.
 * 앱 0.2.9+(ttsVoices 가 있음)이면 ttsSpeak(text, id, voiceName, rate) 로 고른 음성("" = Auto)·속도를 넘긴다 — 옛 앱에 인자 넷으로 부르면 메서드를 못 찾아 던진다
 */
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
    if (typeof app?.ttsVoices === 'function') {
      const settings = speechSettings()
      result = app.ttsSpeak?.(text, id, settings.voice ?? '', speechRateValue(settings.rate)) ?? 'unsupported'
    } else result = app?.ttsSpeak?.(text, id) ?? 'unsupported'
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

/** 기기 음성으로 읽는다. 읽을 경로가 없으면 바로 실패로 끝난다 */
function speakDevice(text: string, onEnd: (result: SpeechResult) => void): SpeechJob {
  const kind = speechKind()
  if (kind === 'app') return speakApp(text, onEnd)
  if (kind === 'browser') return speakBrowser(text, onEnd)
  queueMicrotask(() => onEnd({ ok: false, reason: "This browser can't read aloud" }))
  return { stop: () => undefined }
}

/**
 * 글(이미 speakableText 로 다듬은 것)을 고른 엔진으로 읽는다. PC 목소리가 실패하면 남은 글을 기기 음성으로 읽고
 * onNote("Read with device voice · <이유>") 를 부른다
 */
export function speak(text: string, onEnd: (result: SpeechResult) => void, onNote?: (note: string) => void): SpeechJob {
  const settings = speechSettings()
  if (settings.engine !== 'pc') return speakDevice(text, onEnd)
  let pcReason: string | null = null
  return speakPc(
    text,
    {
      voice: settings.pcVoice,
      speed: settings.pcSpeed,
      fallback: speakDevice,
      onFallback: (reason) => {
        pcReason = reason
        onNote?.(`Read with device voice · ${reason}`)
      },
    },
    (result) => onEnd(!result.ok && pcReason ? { ...result, pcReason } : result),
  )
}

/** 설정 창에 보일 음성 목록. names = 고를 수 있는 기기 내장 한국어 음성 이름, auto = Auto 가 지금 고를 음성 */
export interface SpeechVoiceList {
  kind: SpeechKind | null
  names: string[]
  auto: string | null
  /** 음성을 고를 수 있나 (옛 앱 0.2.8 은 못 한다) */
  canChooseVoice: boolean
  /** 속도를 넘길 수 있나 (옛 앱 0.2.8 은 못 한다) */
  canChooseRate: boolean
}

/** 앱이 엔진을 준비하는 동안 'pray-tts' {type: 'voices'} 를 이만큼 기다린다 */
const APP_VOICES_WAIT_MS = 5000

/** 앱 ttsVoices() → {ready, voices: [이름]}. 못 읽으면 null */
function readAppVoices(): { isReady: boolean; names: string[] } | null {
  try {
    const parsed = JSON.parse(window.PrayApp?.ttsVoices?.() ?? '') as { ready?: unknown; voices?: unknown }
    const names = Array.isArray(parsed.voices) ? parsed.voices.filter((name): name is string => typeof name === 'string' && name !== '') : []
    return { isReady: parsed.ready === true, names }
  } catch {
    return null
  }
}

function appVoices(): Promise<string[]> {
  const first = readAppVoices()
  if (!first) return Promise.resolve([])
  if (first.isReady) return Promise.resolve(first.names)
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener('pray-tts', onEvent)
      resolve(readAppVoices()?.names ?? [])
    }
    function onEvent(event: Event) {
      if ((event as CustomEvent<{ type?: unknown }>).detail?.type === 'voices') done()
    }
    const timer = setTimeout(done, APP_VOICES_WAIT_MS)
    window.addEventListener('pray-tts', onEvent)
  })
}

export async function listSpeechVoices(): Promise<SpeechVoiceList> {
  const kind = speechKind()
  if (kind === 'app') {
    if (typeof window.PrayApp?.ttsVoices !== 'function') return { kind, names: [], auto: null, canChooseVoice: false, canChooseRate: false }
    const names = await appVoices()
    // 앱의 Auto 는 목록의 처음 것 (Speech.pickVoice)
    return { kind, names, auto: names[0] ?? null, canChooseVoice: true, canChooseRate: true }
  }
  if (kind === 'browser') {
    const voices = await loadVoices()
    return {
      kind,
      names: onDeviceKoreanVoices(voices).map((voice) => voice.name),
      auto: pickSpeechVoice(voices)?.name ?? null,
      canChooseVoice: true,
      canChooseRate: true,
    }
  }
  return { kind, names: [], auto: null, canChooseVoice: false, canChooseRate: false }
}
