import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { withCaption, type CaptionLine } from './callStage'
import { parseLiveShow, parseShowEnd, showEndText, type LiveShow } from './liveShow'
import {
  assistantStateOf,
  AWAITING_ANSWER_TEXT,
  canBargeIn,
  canStopTurn,
  interruptFailureText,
  isAwaitingAnswer,
  isMicPhase,
  LIVE_OFF,
  liveReducer,
  liveTargetOf,
  notReadText,
  REPLY_RETRY_MS,
  replyStepOf,
  SAID_POLL_MS,
  serverClockOffset,
  silentReasonText,
  speakingTextOf,
  typedTargetOf,
  unheardOf,
  WAKE_TIMEOUT_MS,
  type AssistantState,
  type SilentReason,
} from './assistantLive'
import { loadMessages, type HeldMessages } from './chatDelta'
import { FETCH_TIMEOUT_MS, timeoutSignal } from './fetchTimeout'
import { primePcAudio } from './pcSpeech'
import { enqueueInput, submitInput } from './sessionInput'
import { speak, type SpeechJob } from './speech'
import { speechSettings } from './speechSettings'
import { speakableText } from './speechText'
import type { ChatMessage, Session } from './types'
import { fetchVoiceAvailable, micFailure, openMicrophone } from './voiceInput'
import { isEchoOfReply } from './voiceLive'
import { liveKind, useLiveListen } from './voiceLiveInput'

/**
 * 앱 전체 Live: 헤더 Live 버튼 하나로 비서 세션과 말로 대화한다. 규칙 → .claude/rules/voice-live.md "앱 전체 Live", 통화 카드·따라가기 → live-call.md
 * 듣기(useLiveListen) → 받아쓴 말을 바로 비서 입력으로(sessionInput 줄) → 비서 작업 중(도중에 한 말은 적히는 대로 읽고, 소리가 없는 동안은 계속 듣기) → 차례 끝 → 마지막 답 읽기(speech.ts) → 다시 듣기.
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

  /** 차례 도중에 이미 읽은 말 (메시지 ID → 읽은 글). 최종 답에서 다시 읽지 않는다 */
  const heardRef = useRef(new Map<string, string>())

  /** 사람이 말하는 중이거나 받아쓰는 중 (아래 듣기 엔진이 적는다) */
  const isHearingRef = useRef(false)
  /** 비서가 일하는 중 보낸 말이 있다: 그 말이 연 다음 차례에서도 앞 차례부터(turnSinceRef) 못 읽은 답을 읽는다. 다 읽고 듣기로 오면 지운다 */
  const isCarriedRef = useRef(false)
  /** 못 읽은 답을 찾기 시작할 차례의 workingSince. 모르면 null */
  const turnSinceRef = useRef<string | null>(null)

  /** 이번 통화의 헛끼어들기 횟수 (되울림이거나 받아쓴 말이 없음. canBargeIn 이 앱 경로에서 본다) */
  const [failedBarges, setFailedBarges] = useState(0)
  /** 끼어든 말이 보낼 말이 될지 아직 모른다 */
  const isBargePending = useRef(false)

  /** 켜기 전 마이크 확인 중 (그 사이 다시 누르면 무시) */
  const isProbingMic = useRef(false)

  /** 끊는 중 (카드 Interrupt). 그동안 비서가 아직 바쁘다는 알림으로 듣기를 떠나지 않는다 */
  const [isInterrupting, setIsInterrupting] = useState(false)
  const isInterruptingRef = useRef(false)
  /** 끊은 횟수: 끊기 전에 줄에 선 말은 보내지 않는다 */
  const interruptCount = useRef(0)

  const turnOff = useCallback(
    (note: string | null = null) => {
      dispatch({ type: 'stop' })
      heardRef.current.clear()
      isBargePending.current = false
      setFailedBarges(0)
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
    else if (!(isInterruptingRef.current && assistantState === 'busy')) dispatch({ type: 'assistant', state: assistantState, now: Date.now(), isHearing: isHearingRef.current, keepsUnread: isCarriedRef.current })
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

  // 차례 도중 말: 비서가 일하는 동안 대화를 SAID_POLL_MS 간격으로 바뀐 뒤쪽만 다시 받아 새로 한 말을 읽는다.
  // 앞 차례 답을 읽지 않게 이번 차례 시작(workingSince, 서버 시계라 jsonl 시각과 바로 비교한다) 뒤 말만 본다 — 모르면(서버 재시작·옛 서버)
  // 읽지 않고 예전처럼 차례 끝을 기다린다. Live 를 켤 때 이미 하던 차례의 도중 말도 읽지 않는다
  const workingSince = sessions.find((s) => s.id === assistantId)?.workingSince ?? null
  const joinedTurnRef = useRef<string | null>(null)
  if (phase.kind === 'waking') joinedTurnRef.current = workingSince
  if (phase.kind === 'off' || phase.kind === 'waking' || (phase.kind === 'listening' && !phase.after)) {
    isCarriedRef.current = false
    turnSinceRef.current = null
  } else if (
    assistantState === 'busy' &&
    workingSince !== joinedTurnRef.current &&
    (turnSinceRef.current === null || (phase.kind === 'working' && !isCarriedRef.current))
  )
    turnSinceRef.current = workingSince
  const isMutedRef = useRef(isMuted)
  isMutedRef.current = isMuted
  useEffect(() => {
    if (phase.kind !== 'working' || !assistantId || !workingSince || workingSince === joinedTurnRef.current) return
    let isCurrent = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let held: HeldMessages | null = null
    const isCarried = isCarriedRef.current
    const since = Date.parse((isCarried ? turnSinceRef.current : null) ?? workingSince)
    const poll = async () => {
      const limit = timeoutSignal(FETCH_TIMEOUT_MS)
      try {
        const { messages, version } = await loadMessages(assistantId, held, limit.signal)
        if (!isCurrent) return
        // 실패 응답({ message })은 배열이 아니다
        if (Array.isArray(messages)) {
          held = version ? { sessionId: assistantId, version, messages } : null
          const { isStopped, said } = unheardOf(messages, since, heardRef.current, isCarried)
          if (isStopped) dispatch({ type: 'hush' })
          for (const { id, text, full } of said) {
            // 음소거 중에 한 말은 읽지 않고 지나간다 (풀었을 때 지난 말을 읽지 않게)
            heardRef.current.set(id, full)
            if (!isMutedRef.current) dispatch({ type: 'said', text })
          }
        }
      } catch {
        // 다음 번에 다시 받는다. 끝내 못 받으면 차례 끝에 최종 답을 읽는다
      } finally {
        limit.clear()
      }
      if (isCurrent) timer = setTimeout(() => void poll(), SAID_POLL_MS)
    }
    void poll()
    return () => {
      isCurrent = false
      if (timer) clearTimeout(timer)
    }
  }, [phase.kind, assistantId, workingSince])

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
      const step = replyStepOf(messages, since === null ? null : since + offset - 2000, Date.now() - startedAt, heardRef.current)
      if (step.type === 'wait') {
        timer = setTimeout(() => void attempt(), REPLY_RETRY_MS)
        return
      }
      // 일하는 중 보낸 말이 있으면 앞 차례 답까지 못 읽은 것을 모두 차례로 읽는다
      if (isCarriedRef.current && turnSinceRef.current && messages && !(step.type === 'give-up' && step.reason === 'stopped')) {
        const { said } = unheardOf(messages, Date.parse(turnSinceRef.current), heardRef.current, true)
        for (const { id, text, full } of said) {
          heardRef.current.set(id, full)
          dispatch({ type: 'said', text })
        }
        if (said.length > 0) {
          dispatch({ type: 'reply', text: null })
          return
        }
      }
      if (step.type === 'heard') {
        dispatch({ type: 'reply', text: null })
        return
      }
      if (step.type === 'give-up' && step.reason === 'stopped') {
        dispatch({ type: 'hush' })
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

  // 음소거를 켜면 읽던 도중 말을 멈추고, 답을 기다리는 중이면 다시 읽기를 그만두고 (읽지 않고) 듣기 단계로 — 마이크는 음소거라 닫힌 채다
  useEffect(() => {
    if (!isMuted) return
    isBargePending.current = false
    dispatch({ type: 'hush' })
  }, [isMuted])

  // 읽기: 단계를 떠나면 멈춘다 (글이 같으면 이어 읽는다). 끼어들기를 할 수 있으면(canBargeIn) 읽는 동안에도 마이크를 높은 문턱으로 연다 (아래 듣기)
  const readingText = speakingTextOf(phase)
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

  /** 지금 읽는 글 멈추기 (카드 Skip·Esc) → 이어 읽을 글이 있으면 그것, 일하는 중이면 최종 답을 기다리고, 없으면 바로 듣기 */
  const stopReading = useCallback(() => {
    speechRef.current?.stop()
    speechRef.current = null
    dispatch({ type: 'readEnd' })
  }, [])

  /**
   * 비서의 일을 끊는다 (카드 Interrupt): 읽기를 멈추고 바로 듣기로 간 뒤 서버가 PC 조작·차례·대기하던 말을 멈춘다. Live 가 꺼져 있어도 된다.
   * 중지를 입력 줄에 세워, 치던 말의 Enter 뒤·끊은 다음 하는 말 앞에 간다.
   * keepsMode 면 PC 조작 모드는 켜진 채 남긴다 (전체보기 — 화면을 계속 보며 새로 시킨다)
   */
  const interrupt = useCallback(async (keepsMode = false) => {
    if (isInterruptingRef.current) return
    isInterruptingRef.current = true
    setIsInterrupting(true)
    interruptCount.current += 1
    // 멈춘 뒤 스피커 꼬리가 첫말로 받아써지면 보내지 않게 한다
    bargeReplyRef.current = speakingTextOf(phaseRef.current)
    isBargePending.current = false
    speechRef.current?.stop()
    speechRef.current = null
    dispatch({ type: 'interrupt' })
    let failure: string | null = "Couldn't interrupt · Network error"
    await enqueueInput(async () => {
      const response = await fetch('/api/assistant/interrupt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepMode: keepsMode }),
      })
      failure = interruptFailureText(response.ok, (await response.json().catch(() => ({}))) as { outcome?: unknown; message?: unknown; text?: unknown }, response.status)
    }).catch(() => undefined)
    isInterruptingRef.current = false
    setIsInterrupting(false)
    if (failure) {
      setDetail({ kind: 'error', text: failure })
      // 아직 일하는 중이면 그 단계로 돌아간다
      if (assistantStateOf(sessionsRef.current, assistantId) === 'busy') dispatch({ type: 'assistant', state: 'busy', now: Date.now(), isHearing: isHearingRef.current })
    } else if (phaseRef.current.kind !== 'off') setDetail({ kind: 'note', text: 'Interrupted · Say what to do next' })
  }, [assistantId, setDetail])

  // Esc: 읽는 중에만 가로챈다 (대화 탭 중지·승인 Deny·모달 닫기로 가지 않게)
  const isReading = readingText !== null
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

  /** 비서 입력으로 보낸다 (말·글 같은 길). 못 보냈으면 알리고 false. 줄을 기다리는 사이 끊은 말은 버린 것이라 알리지 않는다 */
  const submitToAssistant = useCallback(
    async (id: string, text: string): Promise<boolean> => {
      // 줄을 기다리는 사이 비서가 바뀌거나 퇴근했으면 보내지 않는다
      const count = interruptCount.current
      const isStillTarget = () => count === interruptCount.current && assistantStateOf(sessionsRef.current, id) !== 'missing' && assistantStateOf(sessionsRef.current, id) !== 'break' && !isAwaitingAnswer(sessionsRef.current, id)
      const failure = await submitInput(id, text, isStillTarget)
      if (!failure || count !== interruptCount.current) return true
      setDetail({ kind: 'error', text: `Couldn't send · ${failure}` })
      return false
    },
    [setDetail],
  )

  /** 글로 시키기 (Live 가 꺼진 전체보기의 입력칸). 못 보냈으면 알림 줄에 까닭을 보이고 false */
  const sendText = useCallback(
    async (text: string): Promise<boolean> => {
      const { id, blocked } = typedTargetOf(sessionsRef.current)
      setDetail(blocked ? { kind: 'error', text: blocked } : null)
      return id !== null && submitToAssistant(id, text)
    },
    [setDetail, submitToAssistant],
  )

  const onUtterance = useCallback(
    (text: string) => {
      const id = assistantId
      if (!id) return
      // 끼어든 말이 읽던 답을 다시 받아쓴 것이면(에코 제거를 지난 스피커 소리) 보내지 않고 계속 듣는다
      const interrupted = bargeReplyRef.current
      bargeReplyRef.current = null
      isBargePending.current = false
      if (interrupted !== null && isEchoOfReply(text, interrupted)) {
        setFailedBarges((count) => count + 1)
        setDetail({ kind: 'note', text: 'Not sent · It sounded like the reply being read' })
        return
      }
      if (isAwaitingAnswer(sessionsRef.current, id)) {
        setDetail({ kind: 'error', text: AWAITING_ANSWER_TEXT })
        return
      }
      const current = phaseRef.current
      if (current.kind === 'listening' && current.after) isCarriedRef.current = true
      const sentAt = Date.now()
      sentAtRef.current = sentAt
      dispatch({ type: 'sent', now: sentAt, isBusy: !isInterruptingRef.current && assistantStateOf(sessionsRef.current, id) === 'busy' })
      addCaption('you', text)
      void submitToAssistant(id, text).then((isSent) => {
        if (isSent) return
        // 보내지 못했으면 기다리지 않고 바로 다시 듣는다 (sent → 한 번 답을 찾아본 뒤 듣기로 돌아가는 것보다 빠르게)
        dispatch({ type: 'tick', now: sentAt + 60_000 })
      })
    },
    [assistantId, setDetail, addCaption, submitToAssistant],
  )
  // 끼어들기: 읽는 중 사람이 말하기 시작하면(높은 문턱) 읽기를 멈추고 그 말을 끊지 않고 이어 받아써 보통처럼 보낸다
  const [listenKind] = useState(liveKind)
  /** 마지막으로 연 마이크에 에코 제거가 실제로 켜졌는지 */
  const [hasEchoCancellation, setHasEchoCancellation] = useState(false)
  const isBargeReady =
    readingText !== null &&
    canBargeIn({ listenKind, hasEchoCancellation, engine: readingEngine, isDeviceFallback: fallbackText === readingText, isMuted, failedBarges })
  /** 소리 없이 일하는 중 마이크를 연다. 승인·질문을 기다리는 동안은 아니다 (isAwaitingAnswer) */
  const isWorkMicOpen = phase.kind !== 'listening' && isMicPhase(phase) && !isMuted && !isAwaitingAnswer(sessions, assistantId)
  const onSpeechStart = useCallback(() => {
    const text = speakingTextOf(phaseRef.current)
    if (text !== null) {
      bargeReplyRef.current = text
      isBargePending.current = true
      speechRef.current?.stop()
      speechRef.current = null
    }
    dispatch({ type: 'bargeIn' })
  }, [])
  const listen = useLiveListen({
    isActive: (phase.kind === 'listening' || isWorkMicOpen || isBargeReady) && assistantId !== null && !isMuted,
    // 읽는 동안 마이크를 닫았어도 읽기가 끝난 직후에는 높은 문턱을 쓴다 (다시 연 마이크에 스피커 꼬리가 들어온다)
    isStrict: readingText !== null,
    onSpeechStart,
    onStarted: setHasEchoCancellation,
    sessionId: assistantId,
    onUtterance,
    onNote: (text) => {
      isBargePending.current = false // 받아쓰기 실패는 헛끼어들기로 세지 않는다
      setDetail({ kind: 'note', text })
    },
    onFailure: (text) => turnOff(`Live turned off · ${text}`),
  })

  isHearingRef.current = !isMuted && (listen.state === 'speaking' || listen.state === 'transcribing')

  // 비서 차례 도중에 말했는데 보낼 말이 없었거나(되울림·빈 받아쓰기) 말하다 음소거했으면 하던 단계로 돌아간다 — 최종 답을 놓치지 않게.
  // 보낼 말이 있으면 듣기 엔진이 listening 으로 돌아오는 것과 sent 가 한 번에 반영되어 여기 오지 않는다
  const isBargeIdle = phase.kind === 'listening' && phase.after !== undefined && (isMuted || listen.state === 'listening')
  useEffect(() => {
    if (isBargeIdle) dispatch({ type: 'resume', isBusy: assistantStateOf(sessionsRef.current, assistantId) === 'busy', now: Date.now() })
  }, [isBargeIdle, assistantId])

  // 끼어든 말을 받아썼는데 빈 글이면 헛끼어들기다 (보낼 말·되울림은 onUtterance 가 먼저 가른다)
  const isListeningIdle = phase.kind === 'listening' && listen.state === 'listening'
  useEffect(() => {
    if (!isListeningIdle || !isBargePending.current) return
    isBargePending.current = false
    setFailedBarges((count) => count + 1)
  }, [isListeningIdle])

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
    /** 답이나 차례 도중 말을 읽는 중 (카드 Skip) */
    isReading,
    listen,
    isMicOpen: (phase.kind === 'listening' && !isMuted) || isWorkMicOpen || isBargeReady,
    /** 읽는 중 말해서 끊을 수 있다 (카드 단계 글자) */
    canInterrupt: isBargeReady,
    /** 비서가 소리 없이 일하는 중 말할 수 있다 (카드 단계 글자) */
    canTalk: isWorkMicOpen && listen.state !== 'starting',
    isMuted,
    toggleMute: useCallback(() => setIsMuted((value) => !value), []),
    isFollowing,
    toggleFollow: useCallback(() => setIsFollowing((value) => !value), []),
    captions,
    show,
    detail,
    toggle,
    sendText,
    stopReading,
    /** 끊을 비서 차례가 있거나 끊는 중 (카드 Interrupt 를 보인다) */
    canStopTurn: isInterrupting || canStopTurn(sessions),
    isInterrupting,
    interrupt,
  }
}

export type AssistantLive = ReturnType<typeof useAssistantLive>
