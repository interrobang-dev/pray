import { useEffect, useRef, useState } from 'react'
import { base64ToBytes, encodeWav, hasSpeech, resampleTo16k, toInt16 } from './voice'
import { fetchVoiceAvailable, micFailure, openMicrophone, transcribe, type VoiceKind } from './voiceInput'
import { AUTO_SEND_MS, isReadyToAutoSend, LiveVad, livePauseOf, SENT_WAIT_MS, shouldRequestPartial, type LivePause } from './voiceLive'

/**
 * Live 음성 입력 (입력 상자 Live 버튼, Composer.tsx). 규칙 → .claude/rules/voice.md
 * 계속 듣기 → 말 감지(LiveVad) → 말하는 동안 1초마다 부분 자막 → 말 끝 → 받아쓰기 → 입력칸에 넣기 → 3초 카운트다운 → 입력 상자 보내기.
 * 마이크 경로는 눌러서 말하기와 같다: A 브라우저(getUserMedia), B 안드로이드 앱 브리지(`PrayApp.voiceLiveStart`, 'pray-voice-live' 이벤트의 pcm 조각)
 */

/** Live 를 쓸 마이크 경로. 앱이 voiceLiveStart 가 없는 옛 버전이면 null (Live 버튼을 숨긴다) */
export function liveKind(): VoiceKind | null {
  if (typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof window.AudioContext === 'function') return 'browser'
  if (typeof window.PrayApp?.voiceLiveStart === 'function') return 'app'
  return null
}

/** 마이크 흐름이 알리는 것. pcm = 16kHz mono 16bit 조각 */
type StreamEvent = { type: 'started' } | { type: 'pcm'; samples: Int16Array } | { type: 'denied' } | { type: 'error'; message: string }

interface Stream {
  stop(): void
}

/** 경로 A: getUserMedia → ScriptProcessor 4096 조각마다 16kHz 로 줄여 넘긴다 */
function startBrowserStream(onEvent: (event: StreamEvent) => void): Stream {
  let isDone = false
  let stream: MediaStream | null = null
  let context: AudioContext | null = null
  let processor: ScriptProcessorNode | null = null
  let source: MediaStreamAudioSourceNode | null = null
  function release() {
    processor?.disconnect()
    source?.disconnect()
    stream?.getTracks().forEach((track) => track.stop())
    void context?.close().catch(() => undefined)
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
      processor = context.createScriptProcessor(4096, 1, 1)
      const rate = context.sampleRate
      processor.onaudioprocess = (event) => {
        if (isDone) return
        onEvent({ type: 'pcm', samples: toInt16(resampleTo16k(new Float32Array(event.inputBuffer.getChannelData(0)), rate)) })
      }
      source.connect(processor)
      processor.connect(context.destination)
      onEvent({ type: 'started' })
    } catch (error) {
      if (isDone) return
      isDone = true
      release()
      onEvent(micFailure(error))
    }
  })()
  return {
    stop: () => {
      if (isDone) return
      isDone = true
      release()
    },
  }
}

/** 경로 B (안드로이드 앱 0.2.7+): voiceLiveStart → 'pray-voice-live' 이벤트 started·pcm(base64)·denied·error·stopped */
function startAppStream(onEvent: (event: StreamEvent) => void): Stream {
  const app = window.PrayApp
  let isDone = false
  function done() {
    isDone = true
    window.removeEventListener('pray-voice-live', onAppEvent)
  }
  function onAppEvent(event: Event) {
    if (isDone) return
    const detail = (event as CustomEvent<{ type?: unknown; pcm?: unknown; message?: unknown }>).detail
    const type = detail?.type
    if (type === 'started') onEvent({ type: 'started' })
    else if (type === 'pcm' && typeof detail.pcm === 'string') {
      let bytes: Uint8Array
      try {
        bytes = base64ToBytes(detail.pcm)
      } catch {
        return
      }
      onEvent({ type: 'pcm', samples: new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2)) })
    } else if (type === 'denied') {
      done()
      onEvent({ type: 'denied' })
    } else if (type === 'error' || type === 'stopped') {
      // stopped = 앱이 스스로 멈춤 (화면을 떠남 등)
      done()
      onEvent({ type: 'error', message: typeof detail?.message === 'string' && detail.message ? detail.message : 'Live listening stopped' })
    }
  }
  window.addEventListener('pray-voice-live', onAppEvent)
  let result = 'unsupported'
  try {
    result = app?.voiceLiveStart?.() ?? 'unsupported'
  } catch {
    // unsupported 와 같다
  }
  if (result !== 'ok') {
    done()
    queueMicrotask(() => onEvent({ type: 'error', message: result === 'busy' ? 'The app is already recording' : "This app version can't listen live" }))
  }
  return {
    stop: () => {
      if (isDone) return
      done()
      try {
        app?.voiceLiveStop?.()
      } catch {
        // 앱이 이미 멈췄다
      }
    },
  }
}

/** 화면에 보이는 Live 단계. paused 의 이유는 pause */
export type LiveState = 'off' | 'starting' | 'listening' | 'speaking' | 'transcribing' | 'countdown' | 'paused'

interface Options {
  sessionId: string
  /** 근무 중인 웹 세션의 대화 탭 (Composer 가 그려질 때). 아니면 끈다 */
  isWritable: boolean
  /** Claude 차례 (작업 중·승인 대기) */
  isClaudeTurn: boolean
  /** 입력칸 잠금 (질문 중·인계 중) */
  isLocked: boolean
  isDraftEmpty: boolean
  /** 눌러서 말하기가 마이크를 쓰는 중 */
  isPushToTalkBusy: boolean
  /** 받아 적은 글을 입력칸에 넣는다 */
  onText: (text: string) => void
  /** 입력 상자 보내기. 보냈으면 true (막혔으면 false) */
  onAutoSend: () => boolean
}

const NOTE_MS = 6000

/** Live 버튼의 상태와 동작 */
export function useLiveVoice({ sessionId, isWritable, isClaudeTurn, isLocked, isDraftEmpty, isPushToTalkBusy, onText, onAutoSend }: Options) {
  const [kind] = useState(liveKind)
  const [isAvailable, setIsAvailable] = useState(false)
  const [isOn, setIsOn] = useState(false)
  const [phase, setPhase] = useState<Exclude<LiveState, 'off' | 'paused'>>('starting')
  const [caption, setCaption] = useState('')
  const [countdownAt, setCountdownAt] = useState<number | null>(null)
  const [sentAt, setSentAt] = useState<number | null>(null)
  const [isHeld, setIsHeld] = useState(false)
  const [note, setNote] = useState<{ text: string; isError: boolean } | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const callbacks = useRef({ onText, onAutoSend })
  callbacks.current = { onText, onAutoSend }
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId
  /** Live 를 켠 세션. 받은 글·자동 보내기 전에 지금 세션과 같은지 다시 본다 */
  const liveSessionRef = useRef<string | null>(null)
  /** 이번에 Live 가 넣은 글이 입력칸에 있다 (보내거나 비우면 false) */
  const hasInsertedRef = useRef(false)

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

  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => setNote(null), NOTE_MS)
    return () => clearTimeout(timer)
  }, [note])

  function turnOff() {
    setIsOn(false)
    setIsHeld(false)
    setSentAt(null)
    setCountdownAt(null)
    setCaption('')
    hasInsertedRef.current = false
    liveSessionRef.current = null
  }
  // 세션을 바꾸거나, 쓸 수 없게 되거나(휴식·퇴근·외부), 대화 탭을 떠나면(언마운트) 끈다
  useEffect(() => {
    if (isOn) turnOff()
  }, [sessionId, isWritable])

  // 자동 보낸 뒤 Claude 가 작업을 시작했으면 기다림을 끝낸다 (그 뒤는 작업 중이라 쉰다). 시작하지 않으면 SENT_WAIT_MS 뒤 다시 듣는다
  useEffect(() => {
    if (isClaudeTurn) setSentAt(null)
  }, [isClaudeTurn])
  useEffect(() => {
    if (sentAt === null) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, sentAt + SENT_WAIT_MS - Date.now()) + 20)
    return () => clearTimeout(timer)
  }, [sentAt])

  // 입력칸이 비면(보냈거나 지움) Live 가 넣은 글도 없고, 취소해 잡아 둔 것도 푼다
  useEffect(() => {
    if (!isDraftEmpty) return
    hasInsertedRef.current = false
    setIsHeld(false)
    setCountdownAt(null)
  }, [isDraftEmpty])

  const pause: LivePause | null = isOn ? livePauseOf({ isClaudeTurn, isLocked, sentAt, now: Math.max(now, Date.now()), isHeld }) : null
  const shouldListen = isOn && pause === null

  /** 듣는 동안의 것 (shouldListen 효과 안에서만 쓴다) */
  const countdownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelCountdownRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    if (!shouldListen || !kind) return
    const liveSession = liveSessionRef.current
    const vad = new LiveVad()
    const controller = new AbortController()
    let partial: AbortController | null = null
    let lastPartialAt: number | null = null
    let utteranceId = 0
    let pendingFinals = 0
    let finals: Promise<void> = Promise.resolve()
    let isStopped = false
    setPhase('starting')
    setCaption('')

    function clearCountdown() {
      if (countdownTimerRef.current) clearTimeout(countdownTimerRef.current)
      countdownTimerRef.current = null
      setCountdownAt(null)
    }
    function fire() {
      countdownTimerRef.current = null
      setCountdownAt(null)
      // 보내기 직전 세션을 다시 본다 (다른 세션에 보내지 않게)
      if (isStopped || liveSession !== sessionRef.current) return
      if (callbacks.current.onAutoSend()) {
        hasInsertedRef.current = false
        setSentAt(Date.now())
        setNow(Date.now())
      } else {
        setIsHeld(true)
        setNote({ text: "Couldn't send automatically · Press Send when ready", isError: true })
      }
    }
    function settle() {
      if (isStopped) return
      if (isReadyToAutoSend({ hasInserted: hasInsertedRef.current, isSpeaking: vad.isSpeaking, pendingFinals })) {
        if (countdownTimerRef.current) return
        setPhase('countdown')
        setCountdownAt(Date.now())
        countdownTimerRef.current = setTimeout(fire, AUTO_SEND_MS)
      } else if (!vad.isSpeaking) {
        setPhase(pendingFinals > 0 ? 'transcribing' : 'listening')
      }
    }
    cancelCountdownRef.current = clearCountdown

    function enqueueFinal(samples: Int16Array) {
      if (!hasSpeech(samples)) return
      const wav = encodeWav(samples)
      pendingFinals += 1
      // 받은 차례대로 넣는다 (끊어 보낸 긴 말이 뒤섞이지 않게)
      const request = transcribe(wav, liveSession ?? sessionRef.current, controller.signal)
      finals = finals.then(async () => {
        try {
          const text = await request
          if (isStopped || liveSession !== sessionRef.current) return
          if (text) {
            callbacks.current.onText(text)
            hasInsertedRef.current = true
          }
        } catch (error) {
          if (!isStopped) setNote({ text: (error as Error).message, isError: true })
        } finally {
          pendingFinals -= 1
          if (!isStopped) {
            if (!vad.isSpeaking) setCaption('')
            settle()
          }
        }
      })
    }

    function requestPartial() {
      const samples = vad.current()
      if (!samples) return
      const id = utteranceId
      const own = new AbortController()
      partial = own
      lastPartialAt = Date.now()
      transcribe(encodeWav(samples), liveSession ?? sessionRef.current, own.signal, true)
        .then((text) => {
          if (!isStopped && id === utteranceId && vad.isSpeaking && text) setCaption(text)
        })
        .catch(() => undefined)
        .finally(() => {
          if (partial === own) partial = null
        })
    }

    function onEvent(event: StreamEvent) {
      if (isStopped) return
      if (event.type === 'started') {
        setPhase('listening')
      } else if (event.type === 'pcm') {
        for (const vadEvent of vad.push(event.samples)) {
          if (vadEvent.type === 'start') {
            utteranceId += 1
            lastPartialAt = null
            clearCountdown() // 말을 이어 하면 카운트다운을 멈추고 끝난 뒤 다시 센다
            setCaption('')
            setPhase('speaking')
          } else {
            if (vadEvent.type === 'end') {
              partial?.abort() // 최종 받아쓰기가 부분 요청 뒤에 밀리지 않게
              partial = null
            }
            enqueueFinal(vadEvent.samples)
            if (vadEvent.type === 'end') settle()
          }
        }
        if (shouldRequestPartial({ isSpeaking: vad.isSpeaking, isInFlight: partial !== null, utteranceMs: vad.utteranceMs, lastPartialAt, now: Date.now() })) requestPartial()
      } else {
        isStopped = true
        setNote({ text: event.type === 'denied' ? 'Microphone access was denied' : event.message, isError: true })
        turnOff()
      }
    }

    const stream = kind === 'browser' ? startBrowserStream(onEvent) : startAppStream(onEvent)
    return () => {
      isStopped = true
      stream.stop()
      controller.abort()
      partial?.abort()
      clearCountdown()
      cancelCountdownRef.current = () => undefined
      setCaption('')
    }
  }, [shouldListen, kind])

  /** Live 버튼 */
  function toggle() {
    if (isOn) {
      turnOff()
      return
    }
    if (!kind || isPushToTalkBusy || !isWritable) return
    setNote(null)
    liveSessionRef.current = sessionId
    hasInsertedRef.current = false
    setIsHeld(false)
    setSentAt(null)
    setIsOn(true)
  }

  /** 사람이 카운트다운을 취소(누름·Esc)하거나 Live 가 넣은 글을 고쳤다: 자동 보내기를 멈추고 입력칸이 빌 때까지 듣지 않는다 (글은 남긴다) */
  function hold() {
    if (!isOn || !hasInsertedRef.current) return
    cancelCountdownRef.current()
    setIsHeld(true)
  }

  // 카운트다운 중 Esc = 취소 (capture 단계에서 먼저 받아 대화의 Esc(작업 중지)·모달로 가지 않게)
  useEffect(() => {
    if (countdownAt === null) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      hold()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [countdownAt])

  const state: LiveState = !isOn ? 'off' : pause !== null ? 'paused' : countdownAt !== null ? 'countdown' : phase
  /** 마이크가 열려 있다 (켜는 중 포함) */
  const isMicOpen = state !== 'off' && state !== 'paused'
  return { isVisible: kind !== null && isAvailable, isOn, state, pause, caption, countdownAt, note, isMicOpen, toggle, hold }
}
