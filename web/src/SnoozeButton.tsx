import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { SNOOZE_CHOICES, type SnoozeKind } from './reminders'
import { priorityMenuPlacement } from './teamTodos'

interface Props {
  className?: string
  /** 어느 알림인지 (읽어 주기용) */
  text: string
  isDisabled: boolean
  onSnooze: (kind: SnoozeKind) => void
}

/**
 * Snooze 버튼 + 10 min·1 hour·Tomorrow 9:00 메뉴 (알림 카드·Reminders 창 Fired 줄).
 * 메뉴는 body 에 fixed 로 띄워 스크롤 칸·모달에 잘리지 않는다. ContextMenu 를 쓰지 않는 것은 그쪽이 아무 스크롤에나 닫혀서다 —
 * 카드 아래 대화가 답을 받으며 스크롤될 때마다 닫힌다. 마우스로 열면 포커스를 옮기지 않고(입력칸·터미널에 남는다) 키보드로 열면 첫 줄로 간다
 */
export function SnoozeButton({ className, text, isDisabled, onSnooze }: Props) {
  const [isOpen, setIsOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const isKeyboardOpen = useRef(false)

  useLayoutEffect(() => {
    const button = buttonRef.current
    const menu = menuRef.current
    if (!isOpen || !button || !menu) return
    const { left, top } = priorityMenuPlacement(
      button.getBoundingClientRect(),
      { width: menu.offsetWidth, height: menu.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    )
    menu.style.left = `${left}px`
    menu.style.top = `${top}px`
    menu.style.visibility = 'visible'
    if (isKeyboardOpen.current) menu.querySelector('button')?.focus()
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const close = () => setIsOpen(false)
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close()
    }
    // Reminders 창의 Esc(창 닫기)·대화 단축키까지 가지 않게 캡처에서 멈춘다
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (menuRef.current?.contains(document.activeElement)) buttonRef.current?.focus()
      close()
    }
    // 버튼이 든 칸이 스크롤되면 자리가 어긋나므로 닫는다 (대화 스크롤은 상관없다)
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(buttonRef.current)) close()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', close)
    }
  }, [isOpen])

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      event.preventDefault()
      setIsOpen(false)
      buttonRef.current?.focus()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const items = [...event.currentTarget.querySelectorAll('button')]
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={className}
        aria-label={`Snooze "${text}"`}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        // disabled 는 누르던 키보드 포커스를 잃게 해서 쓰지 않는다
        aria-disabled={isDisabled}
        onClick={(event) => {
          if (isDisabled) return
          isKeyboardOpen.current = event.detail === 0
          setIsOpen((prev) => !prev)
        }}
      >
        Snooze
      </button>
      {isOpen &&
        createPortal(
          <div
            ref={menuRef}
            className="menu-list snooze-menu"
            role="menu"
            aria-label="Snooze for"
            onMouseDown={(event) => event.preventDefault()}
            onKeyDown={onMenuKeyDown}
          >
            {SNOOZE_CHOICES.map(({ kind, label }) => (
              <button
                key={kind}
                type="button"
                role="menuitem"
                onClick={() => {
                  if (menuRef.current?.contains(document.activeElement)) buttonRef.current?.focus()
                  setIsOpen(false)
                  if (!isDisabled) onSnooze(kind)
                }}
              >
                {label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
