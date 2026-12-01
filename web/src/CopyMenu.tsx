import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { CopyStatusIcon, useCopyStatus } from './CopyButton'
import { copyRich, copyText } from './copyText'
import { markdownToRich } from './richCopy'
import { priorityMenuPlacement } from './teamTodos'

export interface CopyMenuItem {
  label: string
  /** 줄의 툴팁 (무엇이 복사되는지, 막힌 이유) */
  title?: string
  isDisabled?: boolean
  /** 누르면 부른다. 성공하면 true — 버튼에 ✓·✕ 를 보인다 */
  copy: () => Promise<boolean>
}

/**
 * 복사 버튼 + 고르는 메뉴 (Files 탭 위 막대). 버튼은 `CopyButton` 과 같은 `.copy-button` 모양·✓·✕ 이고, 누르면 아래에 메뉴가 뜬다.
 * 바깥 누르기·Esc 로 닫는다. 줄을 누르면 메뉴를 닫고 그 복사를 한다 (클립보드 쓰기가 같은 클릭 안에서 일어나게 바로 부른다).
 * isFloating(말풍선): 감싸는 span 없이 버튼만 그리고(자리 CSS 가 `.msg > .copy-button` 직속을 본다) 메뉴는 body 에 fixed 로 띄운다 —
 * 대화 스크롤 칸에 잘리거나 다른 말풍선 밑에 깔리지 않게. 대화가 스크롤되면(새 답이 와서 저절로도) 버튼을 따라가고, 버튼이 칸 밖으로 나가면 닫는다
 */
export function CopyMenu({ label, items, isFloating = false }: { label: string; items: CopyMenuItem[]; isFloating?: boolean }) {
  const [isOpen, setIsOpen] = useState(false)
  const { status, title: statusTitle, run } = useCopyStatus()
  const rootRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const isKeyboardOpenRef = useRef(false)

  useLayoutEffect(() => {
    if (!isOpen || !isFloating) return
    const place = () => {
      const button = buttonRef.current
      const menu = menuRef.current
      if (!button || !menu) return
      const { left, top } = priorityMenuPlacement(
        button.getBoundingClientRect(),
        { width: menu.offsetWidth, height: menu.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      )
      menu.style.left = `${left}px`
      menu.style.top = `${top}px`
      menu.style.visibility = 'visible'
    }
    const onScroll = (event: Event) => {
      const scroller = event.target
      const button = buttonRef.current
      if (!(scroller instanceof Element) || !button || !scroller.contains(button)) return
      const box = scroller.getBoundingClientRect()
      const rect = button.getBoundingClientRect()
      if (rect.bottom < box.top || rect.top > box.bottom) setIsOpen(false)
      else place()
    }
    place()
    if (isKeyboardOpenRef.current) menuRef.current?.querySelector('button')?.focus()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
    }
  }, [isOpen, isFloating])

  useEffect(() => {
    if (!isOpen) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (![rootRef, buttonRef, menuRef].some((ref) => ref.current?.contains(target))) setIsOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      if (isFloating && menuRef.current?.contains(document.activeElement)) buttonRef.current?.focus({ preventScroll: true })
      setIsOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [isOpen, isFloating])

  // body 에 띄운 메뉴는 Tab 차례가 문서 끝이라 화살표로 옮기고 Tab 은 버튼으로 돌아간다
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      event.preventDefault()
      setIsOpen(false)
      buttonRef.current?.focus({ preventScroll: true })
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll('button')]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
  }

  const title = statusTitle ?? label
  const button = (
    <button
      ref={buttonRef}
      type="button"
      className="copy-button"
      data-status={status}
      title={title}
      aria-label={title}
      aria-haspopup="menu"
      aria-expanded={isOpen}
      onClick={(event: ReactMouseEvent) => {
        // 말풍선·details 같은 부모 동작을 막는다 (CopyButton 과 같다)
        if (isFloating) {
          event.preventDefault()
          event.stopPropagation()
        }
        isKeyboardOpenRef.current = event.detail === 0
        setIsOpen((previous) => !previous)
      }}
    >
      <CopyStatusIcon status={status} />
    </button>
  )
  const menu = isOpen && (
    <div
      ref={menuRef}
      className={isFloating ? 'menu-list floating-copy-menu' : 'menu-list'}
      role="menu"
      aria-label={isFloating ? label : undefined}
      onKeyDown={isFloating ? onMenuKeyDown : undefined}
      // portal 이어도 React 부모(말풍선)로 클릭이 올라간다
      onClick={isFloating ? (event) => event.stopPropagation() : undefined}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          disabled={item.isDisabled}
          title={item.title}
          onClick={() => {
            if (isFloating) buttonRef.current?.focus({ preventScroll: true })
            setIsOpen(false)
            void run(item.copy)
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
  if (isFloating) {
    return (
      <>
        {button}
        {menu && createPortal(menu, document.body)}
      </>
    )
  }
  return (
    <span ref={rootRef} className={isOpen ? 'menu copy-menu open' : 'menu copy-menu'}>
      {button}
      {menu}
    </span>
  )
}

/** 마크다운으로 그린 말풍선의 복사 메뉴: Copy(보이는 모양 — 서식 + 기호 없는 글) · Copy as Markdown(원문). 마크다운은 누를 때만 푼다 */
export function RichCopyButton({ markdown }: { markdown: string }) {
  return (
    <CopyMenu
      label="Copy"
      isFloating
      items={[
        {
          label: 'Copy',
          copy: () => {
            const { html, text } = markdownToRich(markdown)
            return copyRich(html, text)
          },
        },
        { label: 'Copy as Markdown', copy: () => copyText(markdown) },
      ]}
    />
  )
}
