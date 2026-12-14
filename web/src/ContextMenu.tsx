import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { contextMenuPosition } from './treeMenu'

/** 항목. 'separator' 는 구분선, isDisabled 는 흐리게 두고 누를 수 없다 (이유는 title) */
export type ContextMenuItem = { label: string; onSelect: () => void; isDisabled?: boolean; title?: string } | 'separator'

/** 길게 누른 손가락을 떼며 메뉴 첫 줄이 눌리지 않게, 연 뒤 이만큼은 누르기를 무시한다 */
const OPEN_CLICK_GUARD_MS = 300

/**
 * 마우스 자리(x, y)에 뜨는 `.menu-list` 메뉴 (Files 탭 트리 우클릭). body 에 portal 로 그려 Files 탭의 overflow·container 에 안 갇히고,
 * 화면 밖으로 넘치지 않게 그린 뒤 크기를 재 자리를 맞춘다. 바깥 mousedown·Esc(캡처 단계, 전파를 멈춘다)·스크롤·창 크기 변경으로 닫힌다.
 * 줄을 누르면 메뉴를 닫고 그 클릭 안에서 바로 onSelect 를 부른다 (복사가 사용자 동작 안이어야 해서 — CopyMenu 와 같다).
 * 키보드: 열리면 첫 줄에 포커스, ↑↓·Home·End 로 옮기고 Enter·Space 로 고른다(button 기본), Tab 은 닫는다. 닫힐 때 포커스가 메뉴 안이었으면 연 요소로 돌려준다
 */
export function ContextMenu({ x, y, label, items, onClose }: { x: number; y: number; label: string; items: ContextMenuItem[]; onClose: () => void }) {
  const menuRef = useRef<HTMLDivElement>(null)
  const openedAt = useRef(performance.now())
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  /** 열 때 포커스가 있던 요소 (키보드로 연 링크·트리 줄). 닫히면 돌려준다 */
  const returnFocusRef = useRef<Element | null>(document.activeElement)

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const { left, top } = contextMenuPosition({ x, y }, { width: menu.offsetWidth, height: menu.offsetHeight }, { width: window.innerWidth, height: window.innerHeight })
    menu.style.left = `${left}px`
    menu.style.top = `${top}px`
    menu.style.visibility = 'visible'
  }, [x, y])

  useEffect(() => {
    // 스크롤로 닫히지 않게 preventScroll (메뉴는 fixed 라 화면 안이다)
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    const menu = menuRef.current
    const returnTo = returnFocusRef.current
    return () => {
      // 메뉴 안에 포커스가 있었을 때만 (바깥을 눌러 닫았으면 그 자리에 둔다)
      if (menu?.contains(document.activeElement) || document.activeElement === document.body) {
        if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus({ preventScroll: true })
      }
    }
  }, [])

  function onMenuKeyDown(event: ReactKeyboardEvent) {
    event.stopPropagation()
    if (event.key === 'Tab') {
      event.preventDefault()
      onCloseRef.current()
      return
    }
    const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    if (buttons.length === 0) return
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      event.key === 'ArrowDown' ? (index + 1) % buttons.length
      : event.key === 'ArrowUp' ? (index <= 0 ? buttons.length - 1 : index - 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? buttons.length - 1
      : null
    if (next === null) return
    event.preventDefault()
    buttons[next].focus({ preventScroll: true })
  }

  useEffect(() => {
    const close = () => onCloseRef.current()
    const onDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [])

  return createPortal(
    <div
      ref={menuRef}
      className="menu-list context-menu"
      role="menu"
      aria-label={label}
      style={{ visibility: 'hidden' }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={onMenuKeyDown}
      // portal 이라도 React 이벤트는 연 요소(대화 속 링크·말풍선)로 올라간다 — 메뉴 안 click·Enter 가 링크를 열지 않게 멈춘다
      onClick={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
    >
      {items.map((item, index) =>
        item === 'separator' ? (
          <hr key={`separator-${index}`} className="menu-separator" />
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={item.isDisabled}
            title={item.title}
            onClick={(event) => {
              // 키보드(Enter·Space)로 누른 것(detail 0)은 막지 않는다
              if (event.detail !== 0 && performance.now() - openedAt.current < OPEN_CLICK_GUARD_MS) return
              onCloseRef.current()
              item.onSelect()
            }}
          >
            {item.label}
          </button>
        ),
      )}
    </div>,
    document.body,
  )
}
