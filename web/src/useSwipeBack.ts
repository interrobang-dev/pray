import { useLayoutEffect, useRef, type RefObject } from 'react'
import { hasUnsavedEdit } from './unsavedEdits'
import { isSystemEdge, releaseVelocity, shouldCloseOnRelease, swipeDecision, usesSwipe, type SwipeSample } from './swipeBack'

declare global {
  interface Window {
    /** 안드로이드 앱의 당겨 새로고침 브리지 (android.md). true 를 알리면 그 손짓은 새로고침이 가로채지 않는다 */
    PrayPull?: { report: (isBlocked: boolean) => void }
  }
}

const SETTLE_MS = 200
/** 열려 있으면 밑의 패널을 움직이지 않는다 (창·팝오버·메뉴·빠른 찾기 결과) */
const OVERLAY = '.modal-overlay, .switching-overlay, .menu-list, [role="dialog"], [role="menu"], .ws-find-results'
/** 손짓을 스스로 쓰는 것: 입력칸(range 포함)·재생기·편집기 */
const OWN_GESTURE = 'input, textarea, video, audio, .cm-editor'

function hasSelection(): boolean {
  const selection = document.getSelection()
  return selection !== null && !selection.isCollapsed
}

function isBlockedStart(target: Element, panel: HTMLElement): boolean {
  if (document.querySelector(OVERLAY) || hasSelection()) return true
  if (target.closest(OWN_GESTURE) || (target instanceof HTMLElement && target.isContentEditable)) return true
  // 확대한 쪽 보기는 왼쪽 끝이라도 쪽을 옮기는 손짓이다
  const pages = target.closest('.ws-paged-scroll')
  if (pages && pages.scrollWidth > pages.clientWidth) return true
  for (let element: Element | null = target; element && element !== panel; element = element.parentElement) {
    const style = getComputedStyle(element)
    if (style.touchAction === 'none' || usesSwipe(style.overflowX, element.scrollLeft)) return true
  }
  return false
}

/**
 * 폰 한 열에서 패널을 오른쪽으로 밀면 `onClose`(← 버튼과 같은 길)를 부른다. `sessionId` 가 null 이면 걸지 않고, 바뀌면 하던 손짓을 버린다.
 * 끄는 동안 React state 를 바꾸지 않고 transform 을 바로 쓰며, 쉴 때는 스타일을 남기지 않는다 (fixed 자식의 기준이 바뀐다).
 *
 * pointer 가 아니라 touch 이벤트다: pointer 는 브라우저(안드로이드 WebView 포함)가 스크롤로 정하면 pointercancel 로 끝나고,
 * 막으려고 패널에 touch-action 을 걸면 안쪽 코드 블록·표의 가로 스크롤이 죽는다.
 * touch 는 첫 touchmove 에서 preventDefault 하면 스크롤이 시작되지 않으므로 touchmove 만 passive 가 아니게 건다.
 */
export function useSwipeBack(panelRef: RefObject<HTMLElement | null>, sessionId: string | null, onClose: () => void): void {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // layout effect 라야 닫힌 그 커밋에서 정리돼 화면이 깜박이지 않는다
  useLayoutEffect(() => {
    const panel = panelRef.current
    const layout = panel?.parentElement
    if (sessionId === null || !panel || !layout) return

    let phase: 'idle' | 'pending' | 'swipe' | 'settle' = 'idle'
    let start = { x: 0, y: 0 }
    let claimX = 0
    let offset = 0
    let samples: SwipeSample[] = []
    let animation: Animation | null = null

    const clear = () => {
      phase = 'idle'
      animation?.cancel()
      animation = null
      panel.style.transform = ''
      delete layout.dataset.swiping
    }

    /** 놓은 자리에서 `to` 까지 움직인 뒤 done. 움직임 줄이기면 바로 */
    const settle = (to: number, done: () => void) => {
      phase = 'settle'
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        done()
        return
      }
      animation = panel.animate([{ transform: `translateX(${offset}px)` }, { transform: `translateX(${to}px)` }], {
        duration: SETTLE_MS,
        easing: 'ease-out',
      })
      panel.style.transform = `translateX(${to}px)`
      animation.onfinish = done
    }

    /** 손가락이 늘거나 시스템이 가져감. 다 뗄 때까지 다시 잡지 않는다 */
    const giveUp = () => {
      if (phase === 'swipe') settle(0, clear)
      else if (phase === 'pending') phase = 'idle'
    }

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length > 1) {
        giveUp()
        return
      }
      if (phase === 'settle') return
      const { clientX: x, clientY: y } = event.touches[0]
      const target = event.target
      phase = !(target instanceof Element) || isSystemEdge(x) || isBlockedStart(target, panel) ? 'idle' : 'pending'
      start = { x, y }
      // 손짓 중에 다시 그려져 DOM 에서 빠진 요소의 touchend 는 그 요소에만 온다 (두 번 불려도 처음 것만 듣는다)
      if (phase === 'pending') {
        target?.addEventListener('touchend', onTouchEnd as EventListener, { once: true })
        target?.addEventListener('touchcancel', giveUp, { once: true })
      }
    }

    const onTouchMove = (event: TouchEvent) => {
      if (phase !== 'pending' && phase !== 'swipe') return
      if (event.touches.length > 1) {
        giveUp()
        return
      }
      const { clientX: x, clientY: y } = event.touches[0]
      if (phase === 'pending') {
        const decision = swipeDecision(x - start.x, y - start.y)
        if (decision === 'pending') return
        // cancelable 이 아니면 브라우저가 이미 스크롤 중이다. 길게 눌러 글자를 고르기 시작한 손짓도 놓아 둔다
        if (decision === 'ignore' || !event.cancelable || hasSelection() || document.querySelector(OVERLAY)) {
          phase = 'idle'
          return
        }
        phase = 'swipe'
        claimX = x
        samples = []
        layout.dataset.swiping = ''
        window.PrayPull?.report(true)
      }
      // 스크롤·이어지는 click 을 막고, xterm 처럼 touchmove 로 직접 스크롤하는 것에도 주지 않는다
      event.preventDefault()
      event.stopPropagation()
      offset = Math.max(0, x - claimX)
      samples.push({ x, at: event.timeStamp })
      panel.style.transform = `translateX(${offset}px)`
    }

    const onTouchEnd = (event: TouchEvent) => {
      if (phase === 'pending') phase = 'idle'
      if (phase !== 'swipe') return
      if (event.cancelable) event.preventDefault()
      const isClosing = shouldCloseOnRelease(offset, panel.offsetWidth, releaseVelocity(samples, event.timeStamp))
      if (isClosing && !hasUnsavedEdit()) {
        settle(panel.offsetWidth, () => onCloseRef.current())
        return
      }
      settle(0, clear)
      // 버릴지 묻는 동안과 취소한 뒤에 패널은 제자리다
      if (isClosing) onCloseRef.current()
    }

    panel.addEventListener('touchstart', onTouchStart, { capture: true, passive: true })
    panel.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
    panel.addEventListener('touchend', onTouchEnd, { capture: true })
    panel.addEventListener('touchcancel', giveUp, { capture: true })
    return () => {
      panel.removeEventListener('touchstart', onTouchStart, { capture: true })
      panel.removeEventListener('touchmove', onTouchMove, { capture: true })
      panel.removeEventListener('touchend', onTouchEnd, { capture: true })
      panel.removeEventListener('touchcancel', giveUp, { capture: true })
      clear()
    }
  }, [panelRef, sessionId])
}
