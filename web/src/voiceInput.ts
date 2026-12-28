import { useEffect, useRef, useState } from 'react'
import { base64ToBytes, encodeWav, hasSpeech, MAX_RECORD_SECONDS, resampleTo16k, toInt16, wavSamples } from './voice'

/**
 * 음성 입력의 녹음과 상태 (입력 상자 마이크 버튼, Composer.tsx). 규칙 → .claude/rules/voice.md
 * - 경로 A(browser): getUserMedia + AudioContext 로 PCM 을 모아 16kHz mono 16bit wav 를 만든다 (PC 브라우저·트레이 창. 보안 컨텍스트에서만 있다)
 * - 경로 B(app): 안드로이드 앱 WebView 의 `window.PrayApp.voiceStart` 등 (앱이 녹음하고 'pray-voice' 이벤트로 알린다)
 */

export type VoiceKind = 'browser' | 'app'

/** 이 화면에서 쓸 녹음 경로. 둘 다 안 되면 null (버튼을 숨긴다) */
export function voiceKind(): VoiceKind | null {
  if (typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof window.AudioContext === 'function') return 'browser'
  if (typeof window.PrayApp?.voiceStart === 'function') return 'app'
  return null
}

/** 녹음기가 알리는 것. stopped 의 wav = 16kHz mono 16bit wav 바이트 */
type RecorderEvent = { type: 'started' } | { type: 'stopped'; wav: Uint8Array } | { type: 'denied' } | { type: 'error'; message: string }

interface Recorder {
  stop(): void
  cancel(): void
}

/** getUserMedia 실패 → 알릴 것 (눌러서 말하기·Live 같이 쓴다) */
export function micFailure(error: unknown): { type: 'denied' } | { type: 'error'; message: string } {
  const name = (error as DOMException).name
  if (name === 'NotAllowedError' || name === 'SecurityError') return { type: 'denied' }
  if (name === 'NotFoundError') return { type: 'error', message: 'No microphone found' }
  return { type: 'error', message: `Couldn't start the microphone (${name || 'error'})` }
}

/** 마이크 열기 (두 녹음 경로 같은 설정) */
export function openMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
}

/** 경로 A. 시작하자마자 recorder 를 돌려주고 결과는 onEvent 로 */
function startBrowserRecorder(onEvent: (event: RecorderEvent) => void): Recorder {
  let isDone = false
  let stream: MediaStream | null = null
  let context: AudioContext | null = null
  let processor: ScriptProcessorNode | null = null
  let source: MediaStreamAudioSourceNode | null = null
  const chunks: Float32Array[] = []
  let sampleCount = 0

  function release() {
    processor?.disconnect()
    source?.disconnect()
    stream?.getTracks().forEach((track) => track.stop())
    void context?.close().catch(() => undefined)
  }
  function finish(isCancel: boolean) {
    if (isDone) return
    isDone = true
    const rate = context?.sampleRate ?? 48000
    release()
    if (isCancel) return
    const merged = new Float32Array(sampleCount)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.length
    }
    onEvent({ type: 'stopped', wav: encodeWav(toInt16(resampleTo16k(merged, rate))) })
  }

  void (async () => {
    try {
      stream = await openMicrophone()
      if (isDone) {
        release()
        return
      }
      context = new AudioContext()
      source = context.createMediaStreamSource(stream)
      // ScriptProcessor 는 낡았지만 따로 worklet 파일 없이 어디서나 돈다. 출력은 쓰지 않아 무음이다
      processor = context.createScriptProcessor(4096, 1, 1)
      const maxSamples = MAX_RECORD_SECONDS * context.sampleRate
      processor.onaudioprocess = (event) => {
        if (isDone) return
        const data = event.inputBuffer.getChannelData(0)
        chunks.push(new Float32Array(data))
        sampleCount += data.length
        if (sampleCount >= maxSamples) finish(false)
      }
      source.connect(processor)
      processor.connect(context.destination)
      onEvent({ type: 'started' })
    } catch (error) {
      isDone = true
      release()
      onEvent(micFailure(error))
    }
  })()

  return { stop: () => finish(false), cancel: () => finish(true) }
}

/** 경로 B (안드로이드 앱). 앱이 'pray-voice' 이벤트로 started·stopped·denied·error 를 알린다 */
function startAppRecorder(onEvent: (event: RecorderEvent) => void): Recorder {
  const app = window.PrayApp
  let isDone = false
  function onAppEvent(event: Event) {
    if (isDone) return
    const detail = (event as CustomEvent<{ type?: unknown; message?: unknown }>).detail
    const type = detail?.type
    if (type === 'started') {
      onEvent({ type: 'started' })
    } else if (type === 'stopped') {
      done()
      let wav: Uint8Array
      try {
        wav = base64ToBytes(app?.voiceTakeWav?.() ?? '')
      } catch {
        onEvent({ type: 'error', message: "Couldn't read the recording" })
        return
      }
      if (wav.length === 0) onEvent({ type: 'error', message: 'Nothing was recorded' })
      else onEvent({ type: 'stopped', wav })
    } else if (type === 'denied') {
      done()
      onEvent({ type: 'denied' })
    } else if (type === 'error') {
      done()
      onEvent({ type: 'error', message: typeof detail?.message === 'string' && detail.message ? detail.message : 'Recording failed' })
    }
  }
  function done() {
    isDone = true
    window.removeEventListener('pray-voice', onAppEvent)
  }
  window.addEventListener('pray-voice', onAppEvent)
  let result = 'unsupported'
  try {
    result = app?.voiceStart?.() ?? 'unsupported'
  } catch {
    // 아래 unsupported 와 같다
  }
  if (result !== 'ok') {
    done()
    // 이벤트 처리 안에서 상태를 바꾸지 않게 다음 차례에 알린다
    queueMicrotask(() => onEvent({ type: 'error', message: result === 'busy' ? 'The app is already recording' : "This app version can't record" }))
  }
  return {
    stop: () => {
      if (!isDone) app?.voiceStop?.()
    },
    cancel: () => {
      if (isDone) return
      done()
      app?.voiceCancel?.()
    },
  }
}

/** GET /api/voice 결과 (페이지마다 한 번) */
let availability: Promise<boolean> | null = null
export function fetchVoiceAvailable(): Promise<boolean> {
  availability ??= fetch('/api/voice', { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: { isAvailable?: unknown } | null) => body?.isAvailable === true)
    .catch(() => {
      availability = null // 다음에 다시 묻는다
      return false
    })
  return availability
}

export type VoiceState = 'idle' | 'starting' | 'recording' | 'transcribing'

/**
 * 받아쓰기 API. 성공이면 글(말이 없거나 지어낸 문구면 빈 글), 실패면 던진다 (영어 문구).
 * live = Live 가 자동으로 보낼 말 (서버가 추임새도 빈 글로), partial = Live 부분 자막 (서버가 로그를 안 남기고, 끊기면 whisper 에 안 보낸다)
 */
export async function transcribe(wav: Uint8Array, sessionId: string, signal: AbortSignal, mode?: 'live' | 'partial'): Promise<string> {
  let response: Response
  try {
    response = await fetch(`/api/voice/transcribe?sessionId=${encodeURIComponent(sessionId)}${mode ? `&${mode}=1` : ''}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: new Blob([wav as Uint8Array<ArrayBuffer>], { type: 'audio/wav' }),
      signal,
    })
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new Error('Transcription failed: network error')
  }
  const body = (await response.json().catch(() => ({}))) as { text?: unknown; message?: unknown }
  if (!response.ok || typeof body.text !== 'string') throw new Error(typeof body.message === 'string' ? body.message : `Transcription failed (HTTP ${response.status})`)
  return body.text
}

/** 알림 글이 저절로 사라지는 시간 */
const NOTE_MS = 6000

/**
 * 마이크 버튼의 상태와 동작. onText = 받아 적은 글(빈 글이 아님)을 입력칸에 넣는다.
 * 녹음 중 Esc 는 녹음만 멈춘다 (capture 단계에서 막아 대화의 Esc(작업 중지)·승인 막대 Esc 로 가지 않는다).
 * 세션을 바꾸거나 언마운트되면 녹음은 버리고 받아쓰기 결과도 버린다
 */
export function useVoiceInput(sessionId: string, onText: (text: string) => void) {
  const [kind] = useState(voiceKind)
  const [isAvailable, setIsAvailable] = useState(false)
  const [state, setState] = useState<VoiceState>('idle')
  const [note, setNote] = useState<{ text: string; isError: boolean } | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const recorderRef = useRef<Recorder | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const onTextRef = useRef(onText)
  onTextRef.current = onText
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId

  useEffect(() => {
    if (!kind) return
    let isCurrent = true
    void fetchVoiceAvailable().then((value) => {
      if (isCurrent) setIsAvailable(value)
    })
    return () => {
      isCurrent = false
    }
  }, [kind])

  // 알림 글은 6초 뒤 사라진다
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), NOTE_MS)
    return () => clearTimeout(timer)
  }, [note])

  function reset() {
    recorderRef.current?.cancel()
    recorderRef.current = null
    abortRef.current?.abort()
    abortRef.current = null
    setState('idle')
    setStartedAt(null)
  }
  // 세션을 바꾸거나 언마운트되면 버린다
  useEffect(() => reset, [sessionId])

  function fail(text: string) {
    recorderRef.current = null
    setState('idle')
    setStartedAt(null)
    setNote({ text, isError: true })
  }

  async function send(wav: Uint8Array) {
    const samples = wavSamples(wav)
    if (!samples || !hasSpeech(samples)) {
      setState('idle')
      setNote({ text: 'No speech detected', isError: false })
      return
    }
    setState('transcribing')
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const text = await transcribe(wav, sessionRef.current, controller.signal)
      if (controller.signal.aborted) return
      if (text) onTextRef.current(text)
      else setNote({ text: 'No speech detected', isError: false })
      setState('idle')
    } catch (error) {
      if (controller.signal.aborted) return
      fail((error as Error).message)
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  function start() {
    if (!kind || state !== 'idle') return
    setNote(null)
    setState('starting')
    const onEvent = (event: RecorderEvent) => {
      if (event.type === 'started') {
        setState('recording')
        setStartedAt(Date.now())
      } else if (event.type === 'stopped') {
        recorderRef.current = null
        setStartedAt(null)
        void send(event.wav)
      } else if (event.type === 'denied') {
        fail('Microphone access was denied')
      } else {
        fail(event.message)
      }
    }
    recorderRef.current = kind === 'browser' ? startBrowserRecorder(onEvent) : startAppRecorder(onEvent)
  }

  function stop() {
    recorderRef.current?.stop()
  }

  /** 버튼: 쉬는 중이면 시작, 녹음 중(시작 중 포함)이면 멈춤. 받아쓰는 중에는 아무것도 안 한다 */
  function toggle() {
    if (state === 'idle') start()
    else if (state === 'recording') stop()
    else if (state === 'starting') {
      // 권한 창을 기다리는 중에 다시 누르면 취소
      reset()
    }
  }

  // 녹음 중 Esc = 멈추고 보낸다 (capture 단계에서 먼저 받아 다른 Esc 처리로 안 가게)
  useEffect(() => {
    if (state !== 'recording' && state !== 'starting') return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      if (state === 'recording') stop()
      else reset()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [state])

  return { isVisible: kind !== null && isAvailable, state, note, startedAt, toggle }
}
