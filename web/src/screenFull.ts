import { useCallback, useEffect, useRef, useState } from 'react'
import type { CaptionLine } from './callStage'
import type { ScreenControlState, ScreenControlView } from './screenControl'
import { postScreenControl } from './ScreenControlMode'

/**
 * 폰에서 PC 화면 전체보기를 열고 닫기: 모드 켜기(Live 는 켜지 않는다), 뒤로 가기 기록, 제가 켠 모드 끄기. 화면은 ScreenFullView.tsx.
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

/** Live 가 꺼져 있을 때 팝업에 보일 대화: PC 조작 상태의 내 말과 비서의 대답 */
export function typedTalk(view: Pick<ScreenControlView, 'heard' | 'reply'> | null): CaptionLine[] {
  const lines: CaptionLine[] = []
  if (view?.heard) lines.push({ id: 0, who: 'you', text: view.heard })
  if (view?.reply) lines.push({ id: 1, who: 'assistant', text: view.reply })
  return lines
}

/** 이보다 많이 가려지면 화면 키보드다 (주소창이 숨고 나타나는 만큼은 아니다) */
const KEYBOARD_MIN_PX = 120

/**
 * 키보드가 화면 높이를 줄이지 않고 덮는 브라우저(폰 Chrome·Safari)에서 남은 자리.
 * 높이가 함께 줄거나(안드로이드 앱) 손가락으로 확대한 것이면 null — CSS 높이를 그대로 쓴다
 */
export function areaAboveKeyboard(viewport: { height: number; offsetTop: number; scale: number }, pageHeight: number): { height: number; top: number } | null {
  if (Math.abs(viewport.scale - 1) > 0.01 || pageHeight - viewport.height < KEYBOARD_MIN_PX) return null
  return { height: viewport.height, top: viewport.offsetTop }
}

export function useAreaAboveKeyboard() {
  const [area, setArea] = useState<{ height: number; top: number } | null>(null)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const measure = () => setArea(areaAboveKeyboard(viewport, window.innerHeight))
    measure()
    viewport.addEventListener('resize', measure)
    viewport.addEventListener('scroll', measure)
    return () => {
      viewport.removeEventListener('resize', measure)
      viewport.removeEventListener('scroll', measure)
    }
  }, [])
  return area
}

interface Options {
  state: ScreenControlState | null
  onState: (state: ScreenControlState) => void
}

export function useScreenFull({ state, onState }: Options) {
  const [isOpen, setIsOpen] = useState(false)
  const [isOpening, setIsOpening] = useState(false)
  const openedModeIdRef = useRef<string | null>(null)
  /** 닫으려고 기록을 되돌리는 중 (popstate 가 올 때까지) */
  const isClosingRef = useRef(false)
  const latestRef = useRef({ state, onState })
  latestRef.current = { state, onState }

  async function open() {
    if (isOpen || isOpening) return
    openedModeIdRef.current = null
    // 모드 밖의 조작 중이면 화면이 이미 온다 (서버도 그때는 모드 켜기를 거절한다)
    if (!isScreenShared(state)) {
      setIsOpening(true)
      const next = await postScreenControl('mode', onState)
      setIsOpening(false)
      if (!next?.isMode) return
      openedModeIdRef.current = next.modeId
    }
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
