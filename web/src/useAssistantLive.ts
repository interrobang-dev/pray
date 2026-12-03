import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { assistantStateOf, lastReplyOf, LIVE_OFF, liveReducer, liveTargetOf, WAKE_TIMEOUT_MS, type AssistantState } from './assistantLive'
import { submitInput } from './sessionInput'
import { speak, type SpeechJob } from './speech'
import { speakableText } from './speechText'
import type { ChatMessage, Session } from './types'
import { fetchVoiceAvailable } from './voiceInput'
import { liveKind, useLiveListen } from './voiceLiveInput'

/**
 * 앱 전체 Live: 헤더 Live 버튼 하나로 비서 세션과 말로 대화한다. 규칙 → .claude/rules/voice.md "앱 전체 Live"
 * 듣기(useLiveListen) → 받아쓴 말을 바로 비서 입력으로(sessionInput 줄) → 비서 작업 중 쉬기 → 차례 끝 → 마지막 답 읽기(speech.ts) → 다시 듣기
 */

/** 띠 아래 줄 (보낸 글·읽는 글·알림). 6초 뒤 사라진다 (읽는 글은 읽는 동안 남는다) */
export interface LiveDetail {
  kind: 'sent' | 'reply' | 'note' | 'error'
  text: string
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

  const setDetail = useCallback((next: LiveDetail | null, isSticky = false) => {
    if (detailTimer.current) clearTimeout(detailTimer.current)
    detailTimer.current = null
    setDetailState(next)
    if (next && !isSticky) detailTimer.current = setTimeout(() => setDetailState(null), DETAIL_MS)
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

  const turnOff = useCallback(
    (note: string | null = null) => {
      dispatch({ type: 'stop' })
      setDetail(note ? { kind: 'error', text: note } : null)
    },
    [setDetail],
  )

  const toggle = useCallback(async () => {
    if (isOn) {
      turnOff()
      return
    }
    setDetail(null)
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

  // 차례 끝 → 마지막 답 받기
  useEffect(() => {
    if (phase.kind !== 'fetching' || !assistantId) return
    let isCurrent = true
    const since = sentAtRef.current
    fetch(`/api/sessions/${assistantId}/messages`, { cache: 'no-store' })
      .then((response) => (response.ok ? (response.json() as Promise<ChatMessage[]>) : []))
      .catch(() => [] as ChatMessage[])
      .then((messages) => {
        if (!isCurrent) return
        const reply = lastReplyOf(Array.isArray(messages) ? messages : [], since === null ? null : since - 2000)
        const text = reply ? speakableText(reply) : ''
        dispatch({ type: 'reply', text: text || null })
      })
    return () => {
      isCurrent = false
    }
  }, [phase.kind, assistantId])

  // 읽기: 읽는 동안 마이크는 닫혀 있다 (listening 이 아니라서). 단계를 떠나면 멈춘다
  const readingText = phase.kind === 'reading' ? phase.text : null
  const speechRef = useRef<SpeechJob | null>(null)
  useEffect(() => {
    if (readingText === null) return
    setDetail({ kind: 'reply', text: readingText }, true)
    const job = speak(readingText, (result) => {
      speechRef.current = null
      if (result.ok) setDetail(null)
      else setDetail({ kind: 'note', text: `Not read aloud · ${result.reason}` })
      dispatch({ type: 'readEnd' })
    })
    speechRef.current = job
    return () => {
      job.stop()
      if (speechRef.current === job) speechRef.current = null
    }
  }, [readingText, setDetail])

  /** 읽기 멈추기 (띠 탭·Esc) → 바로 듣기 */
  const stopReading = useCallback(() => {
    speechRef.current?.stop()
    speechRef.current = null
    setDetail(null)
    dispatch({ type: 'readEnd' })
  }, [setDetail])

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
      const sentAt = Date.now()
      sentAtRef.current = sentAt
      dispatch({ type: 'sent', now: sentAt })
      setDetail({ kind: 'sent', text })
      // 줄을 기다리는 사이 비서가 바뀌거나 퇴근했으면 보내지 않는다
      const isStillTarget = () => assistantStateOf(sessionsRef.current, id) !== 'missing' && assistantStateOf(sessionsRef.current, id) !== 'break'
      void submitInput(id, text, isStillTarget).then((failure) => {
        if (!failure) return
        setDetail({ kind: 'error', text: `Couldn't send · ${failure}` })
        // 보내지 못했으면 기다리지 않고 바로 다시 듣는다 (sent → 한 번 답을 찾아본 뒤 듣기로 돌아가는 것보다 빠르게)
        dispatch({ type: 'tick', now: sentAt + 60_000 })
      })
    },
    [assistantId, setDetail],
  )
  const listen = useLiveListen({
    isActive: phase.kind === 'listening' && assistantId !== null,
    sessionId: assistantId,
    onUtterance,
    onNote: (text) => setDetail({ kind: 'note', text }),
    onFailure: (text) => turnOff(`Live turned off · ${text}`),
  })

  return {
    isVisible: isAvailable && listen.kind !== null,
    isOn,
    phase,
    listen,
    isMicOpen: phase.kind === 'listening',
    detail,
    toggle,
    stopReading,
  }
}

export type AssistantLive = ReturnType<typeof useAssistantLive>
