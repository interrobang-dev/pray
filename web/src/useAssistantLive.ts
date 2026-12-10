import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { withCaption, type CaptionLine } from './callStage'
import { parseLiveShow, parseShowEnd, showEndText, type LiveShow } from './liveShow'
import {
  assistantStateOf,
  canBargeIn,
  LIVE_OFF,
  liveReducer,
  liveTargetOf,
  notReadText,
  REPLY_RETRY_MS,
  replyStepOf,
  serverClockOffset,
  silentReasonText,
  WAKE_TIMEOUT_MS,
  type AssistantState,
  type SilentReason,
} from './assistantLive'
import { primePcAudio } from './pcSpeech'
import { submitInput } from './sessionInput'
import { speak, type SpeechJob } from './speech'
import { speechSettings } from './speechSettings'
import { speakableText } from './speechText'
import type { ChatMessage, Session } from './types'
import { fetchVoiceAvailable, micFailure, openMicrophone } from './voiceInput'
import { isEchoOfReply } from './voiceLive'
import { liveKind, useLiveListen } from './voiceLiveInput'

/**
 * 앱 전체 Live: 헤더 Live 버튼 하나로 비서 세션과 말로 대화한다. 규칙 → .claude/rules/voice.md "앱 전체 Live", 통화 카드·따라가기 → live-call.md
 * 듣기(useLiveListen) → 받아쓴 말을 바로 비서 입력으로(sessionInput 줄) → 비서 작업 중 쉬기 → 차례 끝 → 마지막 답 읽기(speech.ts) → 다시 듣기.
 * 따라가기를 켜 두면 서버의 보내기 연출(show)을 받는다 (App 이 그 세션을 연다)
 */

/** 통화 카드 알림 줄 (알림·오류. 꺼진 이유도). 6초 뒤 사라진다 — untilSpeech 면(답을 소리로 못 낸 이유·기기 음성으로 넘어감) 다음 말을 시작할 때까지 남는다 */
export interface LiveDetail {
  kind: 'note' | 'error'
  text: string
  untilSpeech?: boolean
}

const DETAIL_MS = 6000
/** 상태 확인 주기 (보낸 뒤 기다림·깨우기 시간 초과) */
const TICK_MS = 1000

interface Options {
  sessions: readonly Session[]
  /** 비서 세션 ID 를 준다 (없거나 퇴근했으면 띄운다). 실패면 문구를 던진다 */
  ensureAssistant: () => Promise<string>
}

export function useAssistantLive({ sessions, ensureAssistant }: Options) {
  const [isAvailable, setIsAvailable] = useState(false)
  const [phase, dispatch] = useReducer(liveReducer, LIVE_OFF)
  const [assistantId, setAssistantId] = useState<string | null>(null)
  const [detail, setDetailState] = useState<LiveDetail | null>(null)
  const detailTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions
  const isOn = phase.kind !== 'off'
  /** 음소거: Live 는 그대로이고 듣는 단계에서도 마이크만 닫는다 */
  const [isMuted, setIsMuted] = useState(false)
  /** 따라가기: 비서가 다른 세션에 보낼 때 그 세션을 열어 연출을 보인다 (기본 켬. 이 페이지 동안 기억) */
  const [isFollowing, setIsFollowing] = useState(true)
  /** 자막 (내 말·비서 답 최근 몇 줄) */
  const [captions, setCaptions] = useState<CaptionLine[]>([])
  const nextCaptionId = useRef(1)
  const addCaption = useCallback((who: CaptionLine['who'], text: string) => {
    setCaptions((lines) => withCaption(lines, { id: nextCaptionId.current++, who, text }))
  }, [])
  /** 지금 보이는 보내기 연출 (서버 show). 연출이 끝나면 화면 쪽(LiveCall·LiveTyping)이 시각으로 거둔다 */
  const [show, setShow] = useState<LiveShow | null>(null)
  const showRef = useRef(show)
  showRef.current = show

  const setDetail = useCallback((next: LiveDetail | null, isSticky = false) => {
    if (detailTimer.current) clearTimeout(detailTimer.current)
    detailTimer.current = null
    setDetailState(next)
    if (next && !isSticky && !next.untilSpeech) detailTimer.current = setTimeout(() => setDetailState(null), DETAIL_MS)
  }, [])

  useEffect(() => {
    if (!liveKind()) return
    let isCurrent = true
    void fetchVoiceAvailable().then((value) => {
      if (isCurrent) setIsAvailable(value)
    })
    return () => {
      isCurrent = false
    }
  }, [])

  /** 켜기 전 마이크 확인 중 (그 사이 다시 누르면 무시) */
  const isProbingMic = useRef(false)

  const turnOff = useCallback(
    (note: string | null = null) => {
      dispatch({ type: 'stop' })
      setIsMuted(false)
      setCaptions([])
      setShow(null)
      setDetail(note ? { kind: 'error', text: note } : null)
    },
    [setDetail],
  )

  const toggle = useCallback(async () => {
    if (isOn) {
      turnOff()
      return
    }
    if (isProbingMic.current) return
    // PC 목소리를 틀 AudioContext 는 누른 순간에 연다 (안드로이드 WebView 는 사용자 동작 없이 소리를 시작하지 못한다)
    primePcAudio()
    setDetail(null)
    // 브라우저 경로는 통화 카드를 띄우기 전에 마이크를 한 번 열어 본다 — 마이크가 없거나 막혔으면 카드가 잠깐 떴다 사라지는 대신 오류만 보인다.
    // 권한 창도 여기서 뜬다 (허락은 기억되어 듣기 엔진이 다시 열 때는 묻지 않는다). 앱 경로는 앱이 권한을 다뤄 그대로 둔다
    if (liveKind() === 'browser') {
      isProbingMic.current = true
      try {
        const stream = await openMicrophone()
        for (const track of stream.getTracks()) track.stop()
      } catch (error) {
        const failure = micFailure(error)
        setDetail({ kind: 'error', text: failure.type === 'denied' ? 'Microphone access was denied' : failure.message })
        return
      } finally {
        isProbingMic.current = false
      }
    }
    dispatch({ type: 'start', now: Date.now() })
    try {
      setAssistantId(await ensureAssistant())
    } catch (error) {
      turnOff((error as Error).message)
    }
  }, [isOn, ensureAssistant, turnOff, setDetail])

  // 비서 상태 → 전이. 비서가 Hand over 로 바뀌면 새 비서를 따라가고(liveTargetOf), 켠 뒤 비서가 퇴근·사라지면 끈다
  const target = liveTargetOf(sessions, assistantId)
  const assistantState: AssistantState = target.state
  useEffect(() => {
    if (!isOn || !assistantId) return
    if (target.id && target.id !== assistantId) {
      setAssistantId(target.id)
      setDetail({ kind: 'note', text: 'Live moved to the new assistant' })
      return
    }
    if (assistantState === 'missing' && phase.kind !== 'waking') turnOff('Live turned off · The assistant ended')
    else dispatch({ type: 'assistant', state: assistantState, now: Date.now() })
    // phase 는 넣지 않는다: 상태가 바뀔 때만 알린다
  }, [isOn, assistantId, target.id, assistantState, turnOff, setDetail]) // eslint-disable-line react-hooks/exhaustive-deps

  // 시간 확인: 보낸 뒤 기다림·깨우기 시간 초과
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const needsTick = phase.kind === 'sent' || phase.kind === 'waking'
  useEffect(() => {
    if (!needsTick) return
    const timer = setInterval(() => {
      const now = Date.now()
      const current = phaseRef.current
      if (current.kind === 'waking' && now - current.since >= WAKE_TIMEOUT_MS) turnOff("Live turned off · The assistant didn't start")
      else dispatch({ type: 'tick', now })
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [needsTick, turnOff])

  // 보낸 시각: 답을 고를 때 그 뒤 답만 (앞 차례 답을 다시 읽지 않게)
  const sentAtRef = useRef<number | null>(null)

  // 차례 끝 → 마지막 답 받기. 실제 claude 는 Stop 훅을 보낸 뒤 약 0.1초 뒤에 답 줄을 jsonl 에 쓰므로, 이번 차례 답이 아직 없으면(turnReplyOf pending)
  // fetching("Getting the reply…") 그대로 REPLY_RETRY_MS 마다 REPLY_RETRY_LIMIT_MS 까지 다시 받는다 (replyStepOf). 단계를 떠나면(끄기·새 차례) 그만둔다
  const silentNote = useCallback(
    (reason: SilentReason) => {
      const text = silentReasonText(reason)
      if (text) setDetail({ kind: 'note', text, untilSpeech: true })
    },
    [setDetail],
  )
  useEffect(() => {
    if (phase.kind !== 'fetching' || !assistantId) return
    let isCurrent = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const since = sentAtRef.current
    const startedAt = Date.now()
    const attempt = async () => {
      const requestedAt = Date.now()
      let messages: ChatMessage[] | null = null
      // 답 시각(jsonl)은 PC 시계라 보낸 시각도 서버 시계로 바꿔 비교한다 (폰 시계가 몇 초 빠르면 바로 온 답을 버렸다)
      let offset = 0
      try {
        const response = await fetch(`/api/sessions/${assistantId}/messages`, { cache: 'no-store' })
        offset = serverClockOffset(response.headers.get('date'), requestedAt, Date.now())
        const body: unknown = response.ok ? await response.json() : null
        messages = Array.isArray(body) ? (body as ChatMessage[]) : null
      } catch {
        messages = null
      }
      if (!isCurrent) return
      const step = replyStepOf(messages, since === null ? null : since + offset - 2000, Date.now() - startedAt)
      if (step.type === 'wait') {
        timer = setTimeout(() => void attempt(), REPLY_RETRY_MS)
        return
      }
      if (step.type === 'give-up') {
        silentNote(step.reason)
        dispatch({ type: 'reply', text: null })
        return
      }
      const text = speakableText(step.text)
      if (!text) silentNote('empty')
      dispatch({ type: 'reply', text: text || null })
    }
    void attempt()
    return () => {
      isCurrent = false
      if (timer) clearTimeout(timer)
    }
  }, [phase.kind, assistantId, silentNote])

  // 답을 기다리는 동안 음소거하면 다시 읽기를 그만두고 (읽지 않고) 듣기 단계로 — 마이크는 음소거라 닫힌 채다
  const isFetching = phase.kind === 'fetching'
  const wasMutedRef = useRef(isMuted)
  useEffect(() => {
    if (isMuted && !wasMutedRef.current && isFetching) dispatch({ type: 'reply', text: null })
    wasMutedRef.current = isMuted
  }, [isMuted, isFetching])

  // 읽기: 단계를 떠나면 멈춘다. 끼어들기를 할 수 있으면(canBargeIn) 읽는 동안에도 마이크를 높은 문턱으로 연다 (아래 듣기)
  const readingText = phase.kind === 'reading' ? phase.text : null
  const speechRef = useRef<SpeechJob | null>(null)
  /** 이번 읽기의 엔진 (읽기를 시작할 때 speak 가 고르는 것과 같은 값) */
  const readingEngine = useMemo(() => (readingText === null ? 'device' : speechSettings().engine), [readingText])
  /** PC voice 가 실패해 기기 음성으로 넘어간 읽기의 글 — 그 읽기는 끼어들기를 그만둔다 */
  const [fallbackText, setFallbackText] = useState<string | null>(null)
  /** 끼어들어 멈춘 답 — 그 뒤 첫 받아쓴 말이 이 답의 되울림이면 보내지 않는다 */
  const bargeReplyRef = useRef<string | null>(null)
  useEffect(() => {
    if (readingText === null) return
    addCaption('assistant', readingText)
    bargeReplyRef.current = null
    setFallbackText(null)
    const job = speak(
      readingText,
      (result) => {
        speechRef.current = null
        if (!result.ok) setDetail({ kind: 'note', text: notReadText(result.reason, result.pcReason ?? null), untilSpeech: true })
        dispatch({ type: 'readEnd' })
      },
      (note) => {
        setFallbackText(readingText)
        setDetail({ kind: 'note', text: note, untilSpeech: true })
      },
    )
    speechRef.current = job
    return () => {
      job.stop()
      if (speechRef.current === job) speechRef.current = null
    }
  }, [readingText, setDetail, addCaption])

  /** 읽기 멈추기 (카드 Skip·Esc·끼어들기) → 바로 듣기 */
  const stopReading = useCallback(() => {
    speechRef.current?.stop()
    speechRef.current = null
    dispatch({ type: 'readEnd' })
  }, [])

  // Esc: 읽는 중에만 가로챈다 (대화 탭 중지·승인 Deny·모달 닫기로 가지 않게)
  const isReading = phase.kind === 'reading'
  useEffect(() => {
    if (!isReading) return
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      stopReading()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [isReading, stopReading])

  // 폰 앱이 화면을 떠남: 새 앱은 'pray-app' {type:'pause'}, 옛 앱은 visibilitychange 로 끈다
  useEffect(() => {
    if (!isOn) return
    function onApp(event: Event) {
      if ((event as CustomEvent<{ type?: unknown }>).detail?.type === 'pause') turnOff()
    }
    function onVisibility() {
      if (document.visibilityState === 'hidden' && liveKind() === 'app') turnOff()
    }
    window.addEventListener('pray-app', onApp)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pray-app', onApp)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [isOn, turnOff])

  const onUtterance = useCallback(
    (text: string) => {
      const id = assistantId
      if (!id) return
      // 끼어든 말이 읽던 답을 다시 받아쓴 것이면(에코 제거를 지난 스피커 소리) 보내지 않고 계속 듣는다
      const interrupted = bargeReplyRef.current
      bargeReplyRef.current = null
      if (interrupted !== null && isEchoOfReply(text, interrupted)) {
        setDetail({ kind: 'note', text: 'Not sent · It sounded like the reply being read' })
        return
      }
      const sentAt = Date.now()
      sentAtRef.current = sentAt
      dispatch({ type: 'sent', now: sentAt })
      addCaption('you', text)
      // 줄을 기다리는 사이 비서가 바뀌거나 퇴근했으면 보내지 않는다
      const isStillTarget = () => assistantStateOf(sessionsRef.current, id) !== 'missing' && assistantStateOf(sessionsRef.current, id) !== 'break'
      void submitInput(id, text, isStillTarget).then((failure) => {
        if (!failure) return
        setDetail({ kind: 'error', text: `Couldn't send · ${failure}` })
        // 보내지 못했으면 기다리지 않고 바로 다시 듣는다 (sent → 한 번 답을 찾아본 뒤 듣기로 돌아가는 것보다 빠르게)
        dispatch({ type: 'tick', now: sentAt + 60_000 })
      })
    },
    [assistantId, setDetail, addCaption],
  )
  // 끼어들기: 읽는 중 사람이 말하기 시작하면(높은 문턱) 읽기를 멈추고 그 말을 끊지 않고 이어 받아써 보통처럼 보낸다
  const [listenKind] = useState(liveKind)
  /** 마지막으로 연 마이크에 브라우저 에코 제거가 실제로 켜졌는지 */
  const [hasEchoCancellation, setHasEchoCancellation] = useState(false)
  const isBargeReady =
    readingText !== null &&
    canBargeIn({ listenKind, hasEchoCancellation, engine: readingEngine, isDeviceFallback: fallbackText === readingText, isMuted })
  const onBargeIn = useCallback(() => {
    const current = phaseRef.current
    if (current.kind !== 'reading') return
    bargeReplyRef.current = current.text
    stopReading()
  }, [stopReading])
  const listen = useLiveListen({
    isActive: (phase.kind === 'listening' || isBargeReady) && assistantId !== null && !isMuted,
    isStrict: isBargeReady,
    onBargeIn,
    onStarted: setHasEchoCancellation,
    sessionId: assistantId,
    onUtterance,
    onNote: (text) => setDetail({ kind: 'note', text }),
    onFailure: (text) => turnOff(`Live turned off · ${text}`),
  })

  // 다음 말을 시작하면 소리로 못 낸 이유·기기 음성 알림을 지운다 (계속 쌓이지 않게 — 알림 줄은 하나다)
  const isHearing = listen.state === 'speaking'
  useEffect(() => {
    if (!isHearing) return
    setDetailState((current) => (current?.untilSpeech ? null : current))
  }, [isHearing])

  // 따라가는 화면: Live 가 켜져 있고 따라가기를 켠 동안만 연결을 열어 둔다 — 서버는 이 연결이 있을 때만 보내기 연출을 알리고 기다린다
  useEffect(() => {
    if (!isOn || !isFollowing) return
    const source = new EventSource('/api/assistant/live-follow')
    source.addEventListener('show', (event) => {
      const next = parseLiveShow((event as MessageEvent<string>).data, Date.now())
      if (next) setShow(next)
    })
    source.addEventListener('show-end', (event) => {
      const end = parseShowEnd((event as MessageEvent<string>).data)
      if (!end) return
      const current = showRef.current
      if (current?.id !== end.id) return
      const note = showEndText(current.targetName, end.outcome)
      setDetail({ kind: note.isError ? 'error' : 'note', text: note.text })
    })
    return () => {
      source.close()
      setShow(null)
    }
  }, [isOn, isFollowing, setDetail])

  return {
    isVisible: isAvailable && listen.kind !== null,
    isOn,
    phase,
    listen,
    isMicOpen: (phase.kind === 'listening' && !isMuted) || isBargeReady,
    /** 읽는 중 말해서 끊을 수 있다 (카드 단계 글자) */
    canInterrupt: isBargeReady,
    isMuted,
    toggleMute: useCallback(() => setIsMuted((value) => !value), []),
    isFollowing,
    toggleFollow: useCallback(() => setIsFollowing((value) => !value), []),
    captions,
    show,
    detail,
    toggle,
    stopReading,
  }
}

export type AssistantLive = ReturnType<typeof useAssistantLive>
