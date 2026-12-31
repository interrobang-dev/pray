import { useEffect, useRef, useState } from 'react'
import { micLevel } from './callStage'
import { base64ToBytes, encodeWav, hasSpeech, resampleTo16k, toInt16 } from './voice'
import { micFailure, openMicrophone, transcribe, type VoiceKind } from './voiceInput'
import { BARGE_TAIL_GUARD_MS, isReadyToSend, LiveVad, shouldRequestPartial } from './voiceLive'

/**
 * Live 듣기 엔진 (앱 전체 Live, useAssistantLive.ts 가 쓴다). 규칙 → .claude/rules/voice-live.md
 * 계속 듣기 → 말 감지(LiveVad) → 말하는 동안 1초마다 부분 자막 → 말 끝 → 받아쓰기 → 받아쓴 말 한 번(onUtterance).
 * 마이크 경로는 눌러서 말하기와 같다: A 브라우저(getUserMedia), B 안드로이드 앱 브리지(`PrayApp.voiceLiveStart`, 'pray-voice-live' 이벤트의 pcm 조각)
 */

/** Live 를 쓸 마이크 경로. 앱이 voiceLiveStart 가 없는 옛 버전이면 null (헤더 Live 버튼을 숨긴다) */
export function liveKind(): VoiceKind | null {
  if (typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof window.AudioContext === 'function') return 'browser'
  if (typeof window.PrayApp?.voiceLiveStart === 'function') return 'app'
  return null
}

/**
 * 마이크 흐름이 알리는 것. pcm = 16kHz mono 16bit 조각.
 * started 의 echoCancellation = 브라우저가 실제로 에코 제거를 켰는지 (`track.getSettings()`), 앱은 AcousticEchoCanceler 를 켰는지 (알 수 없음·옛 앱은 false)
 */
type StreamEvent = { type: 'started'; echoCancellation: boolean } | { type: 'pcm'; samples: Int16Array } | { type: 'denied' } | { type: 'error'; message: string }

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
        onEvent({
          type: 'pcm',
          samples: toInt16(resampleTo16k(new Float32Array(event.inputBuffer.getChannelData(0)), rate)),
        })
      }
      source.connect(processor)
      processor.connect(context.destination)
      // 요청(echoCancellation: true)이 받아들여졌는지 — 끼어들기는 이것이 true 일 때만 한다
      const settings = stream.getAudioTracks()[0]?.getSettings?.()
      onEvent({ type: 'started', echoCancellation: settings?.echoCancellation === true })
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
    const detail = (event as CustomEvent<{ type?: unknown; pcm?: unknown; message?: unknown; echoCancellation?: unknown }>).detail
    const type = detail?.type
    // 옛 앱(0.2.10 이하)은 에코 제거 없이 녹음하고 echoCancellation 을 싣지 않는다 (→ android.md)
    if (type === 'started') onEvent({ type: 'started', echoCancellation: detail.echoCancellation === true })
    else if (type === 'pcm' && typeof detail.pcm === 'string') {
      let bytes: Uint8Array
      try {
        bytes = base64ToBytes(detail.pcm)
      } catch {
        return
      }
      onEvent({
        type: 'pcm',
        samples: new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2)),
      })
    } else if (type === 'denied') {
      done()
      onEvent({ type: 'denied' })
    } else if (type === 'error' || type === 'stopped') {
      // stopped = 앱이 스스로 멈춤 (화면을 떠남 등)
      done()
      onEvent({
        type: 'error',
        message: typeof detail?.message === 'string' && detail.message ? detail.message : 'Live listening stopped',
      })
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
    queueMicrotask(() =>
      onEvent({
        type: 'error',
        message: result === 'busy' ? 'The app is already recording' : "This app version can't listen live",
      }),
    )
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

/** 듣기 엔진의 단계 */
export type ListenState = 'starting' | 'listening' | 'speaking' | 'transcribing'

interface ListenOptions {
  /** 마이크를 연다. false 가 되면 닫고 기다리던 받아쓰기도 버린다 */
  isActive: boolean
  /**
   * 끼어들기 문턱 (비서 답을 읽는 중). true 면 말 시작을 BARGE_* 로 판정하고, false 가 된 뒤에도 BARGE_TAIL_GUARD_MS 동안은 그 문턱을 쓴다
   * (읽기가 끝나도 마이크가 이어 열려 있어 스피커 꼬리를 말로 보지 않게). 말하는 중에 바뀌어도 그 말은 이어진다
   */
  isStrict?: boolean
  /** 말 시작을 알아챘다 (부른 쪽이 읽기를 멈추거나 듣기 단계로 간다). 그 말은 끊기지 않고 이어서 받아쓴다 */
  onSpeechStart?: () => void
  /** 마이크가 열렸다. echoCancellation = 에코 제거가 실제로 켜졌는지 (옛 앱은 false) */
  onStarted?: (echoCancellation: boolean) => void
  /** 받아쓰기 힌트에 쓸 세션 (서버가 그 세션 정보로 힌트를 만든다) */
  sessionId: string | null
  /** 말과 받아쓰기가 다 끝난 한 번의 말 (끊어 받아쓴 긴 말은 이어 붙인다). 빈 글은 오지 않는다 */
  onUtterance: (text: string) => void
  /** 받아쓰기 실패 (듣기는 이어진다) */
  onNote: (text: string) => void
  /** 마이크 오류 (거부·앱이 멈춤 등). 부른 쪽이 Live 를 끈다 */
  onFailure: (text: string) => void
}

/** Live 듣기: isActive 동안 마이크를 열고 말을 받아쓴다 */
export function useLiveListen({ isActive, isStrict = false, onSpeechStart, onStarted, sessionId, onUtterance, onNote, onFailure }: ListenOptions) {
  const [kind] = useState(liveKind)
  const [state, setState] = useState<ListenState>('starting')
  const [caption, setCaption] = useState('')
  const callbacks = useRef({ onUtterance, onNote, onFailure, onSpeechStart, onStarted })
  callbacks.current = { onUtterance, onNote, onFailure, onSpeechStart, onStarted }
  /** 끼어들기 문턱을 쓸지: isStrict 이거나, isStrict 가 꺼진 지 BARGE_TAIL_GUARD_MS 안 */
  const strictRef = useRef({ isOn: isStrict, until: 0 })
  if (strictRef.current.isOn !== isStrict) strictRef.current = { isOn: isStrict, until: isStrict ? 0 : Date.now() + BARGE_TAIL_GUARD_MS }
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId
  /** 마이크 레벨 0~1 (통화 카드 파형이 rAF 로 읽는다 — state 로 두면 조각마다 App 전체가 다시 그려진다) */
  const levelRef = useRef(0)

  useEffect(() => {
    if (!isActive || !kind) return
    const vad = new LiveVad()
    const controller = new AbortController()
    let partial: AbortController | null = null
    let lastPartialAt: number | null = null
    let utteranceId = 0
    let pendingFinals = 0
    let finals: Promise<void> = Promise.resolve()
    /** 이번 말에서 받아쓴 글 (끊어 보낸 긴 말은 여럿) */
    let texts: string[] = []
    let isStopped = false
    setState('starting')
    setCaption('')

    function settle() {
      if (isStopped) return
      if (
        isReadyToSend({
          hasText: texts.length > 0,
          isSpeaking: vad.isSpeaking,
          pendingFinals,
        })
      ) {
        const text = texts.join(' ')
        texts = []
        setCaption('')
        setState('listening')
        callbacks.current.onUtterance(text)
      } else if (!vad.isSpeaking) {
        setState(pendingFinals > 0 ? 'transcribing' : 'listening')
      }
    }

    function enqueueFinal(samples: Int16Array) {
      if (!hasSpeech(samples)) return
      pendingFinals += 1
      // 받은 차례대로 잇는다 (끊어 보낸 긴 말이 뒤섞이지 않게)
      const request = transcribe(encodeWav(samples), sessionRef.current ?? '', controller.signal, 'live')
      finals = finals.then(async () => {
        try {
          const text = await request
          if (!isStopped && text) texts.push(text)
        } catch (error) {
          if (!isStopped) callbacks.current.onNote((error as Error).message)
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
      transcribe(encodeWav(samples), sessionRef.current ?? '', own.signal, 'partial')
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
        callbacks.current.onStarted?.(event.echoCancellation)
        setState('listening')
      } else if (event.type === 'pcm') {
        levelRef.current = micLevel(event.samples)
        const strict = strictRef.current
        vad.isStrict = strict.isOn || Date.now() < strict.until
        for (const vadEvent of vad.push(event.samples)) {
          if (vadEvent.type === 'start') {
            callbacks.current.onSpeechStart?.()
            utteranceId += 1
            lastPartialAt = null
            setCaption('')
            setState('speaking')
          } else {
            if (vadEvent.type === 'end') {
              partial?.abort() // 최종 받아쓰기가 부분 요청 뒤에 밀리지 않게
              partial = null
            }
            enqueueFinal(vadEvent.samples)
            if (vadEvent.type === 'end') settle()
          }
        }
        if (
          shouldRequestPartial({
            isSpeaking: vad.isSpeaking,
            isInFlight: partial !== null,
            utteranceMs: vad.utteranceMs,
            lastPartialAt,
            now: Date.now(),
          })
        )
          requestPartial()
      } else {
        isStopped = true
        callbacks.current.onFailure(event.type === 'denied' ? 'Microphone access was denied' : event.message)
      }
    }

    const stream = kind === 'browser' ? startBrowserStream(onEvent) : startAppStream(onEvent)
    return () => {
      isStopped = true
      stream.stop()
      controller.abort()
      partial?.abort()
      levelRef.current = 0
      setCaption('')
    }
  }, [isActive, kind])

  return { kind, state, caption, levelRef }
}
