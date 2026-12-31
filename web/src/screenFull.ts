import { useCallback, useEffect, useRef, useState } from 'react'
import { primePcAudio } from './pcSpeech'
import type { ScreenControlState } from './screenControl'
import { postScreenControl } from './ScreenControlMode'
import type { AssistantLive } from './useAssistantLive'

/**
 * 폰에서 PC 화면 전체보기를 열고 닫기: 모드·Live 켜기, 뒤로 가기 기록, 제가 켠 모드 끄기. 화면은 ScreenFullView.tsx.
 * 규칙 → .claude/rules/live-call.md "전체보기"
 */

/** 전체보기 기록의 history.state (뒤로 가기로 닫힌다. 패널 기록 → panelHistory.ts) */
const SCREEN_FULL_STATE = { prayScreenFull: true } as const

export function isScreenFullState(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { prayScreenFull?: unknown }).prayScreenFull === true
}

/** 화면을 볼 수 있는지 (서버는 모드가 켜져 있거나 조작 중일 때만 화면을 준다) */
export function isScreenShared(state: ScreenControlState | null): boolean {
  return state !== null && (state.isMode === true || state.status === 'active')
}

/** 닫을 때 모드를 끌지: 전체보기가 켠 그 모드가 아직 켜져 있을 때만 (그 사이 끄고 다시 켠 모드는 남의 것이다) */
export function shouldEndMode(state: ScreenControlState | null, openedModeId: string | null): boolean {
  return openedModeId !== null && state?.isMode === true && state.modeId === openedModeId
}

interface Options {
  state: ScreenControlState | null
  onState: (state: ScreenControlState) => void
  live: AssistantLive
}

export function useScreenFull({ state, onState, live }: Options) {
  const [isOpen, setIsOpen] = useState(false)
  const [isOpening, setIsOpening] = useState(false)
  const openedModeIdRef = useRef<string | null>(null)
  /** 닫으려고 기록을 되돌리는 중 (popstate 가 올 때까지) */
  const isClosingRef = useRef(false)
  const latestRef = useRef({ state, onState, live })
  latestRef.current = { state, onState, live }

  async function open() {
    if (isOpen || isOpening) return
    // 모드 요청을 기다리면 누른 순간이 지난다 (AudioContext 는 누른 순간에 열어야 한다 → useAssistantLive 의 toggle)
    if (live.isVisible && !live.isOn) primePcAudio()
    openedModeIdRef.current = null
    // 모드 밖의 조작 중이면 화면이 이미 온다 (서버도 그때는 모드 켜기를 거절한다)
    if (!isScreenShared(state)) {
      setIsOpening(true)
      const next = await postScreenControl('mode', onState)
      setIsOpening(false)
      if (!next?.isMode) return
      openedModeIdRef.current = next.modeId
    }
    const { live: current } = latestRef.current
    if (current.isVisible && !current.isOn) void current.toggle()
    history.pushState(SCREEN_FULL_STATE, '')
    isClosingRef.current = false
    setIsOpen(true)
  }

  // 닫기는 모두 기록을 되돌리는 한 길이다: 실제로 닫는 것은 아래 popstate
  const close = useCallback(() => {
    if (isClosingRef.current) return
    isClosingRef.current = true
    history.back()
  }, [])

  // 새로고침 뒤 남은 기록은 보통 기록으로
  useEffect(() => {
    if (isScreenFullState(history.state)) history.replaceState(null, '')
  }, [])

  useEffect(() => {
    if (!isOpen) return
    const onPop = (event: PopStateEvent) => {
      if (isScreenFullState(event.state)) return
      setIsOpen(false)
      const latest = latestRef.current
      if (shouldEndMode(latest.state, openedModeIdRef.current)) void postScreenControl('stop', latest.onState)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [isOpen])

  // 모드·조작이 끝나면(Stop·카드의 Interrupt·시간 초과. 전체보기의 Interrupt 는 모드를 남긴다) 보일 화면이 없어 함께 닫힌다
  const isShared = isScreenShared(state)
  useEffect(() => {
    if (isOpen && !isShared) close()
  }, [isOpen, isShared, close])

  return { isOpen, isOpening, open: () => void open(), close }
}
