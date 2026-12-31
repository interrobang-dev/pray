import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { CardArea } from './reminders'
import { CORNER_SHADOW_PX, cornerCardsHeight, useCardArea } from './useCardArea'

/** 대화가 맨 아래에서 이만큼 안이면 맨 아래를 보고 있는 것으로 본다 (Chat.tsx 의 BOTTOM_SLACK_PX 와 같이) */
const BOTTOM_SLACK_PX = 40

/**
 * 카드가 덮은 높이를 알린다: style.css 가 뒤 스크롤 칸의 아래를 --corner-inset 만큼 비우고 ↓ 등을 그만큼 올린다.
 * 대화의 맨 아래를 보고 있었으면 붙은 채로 따라 내려가고, 위를 읽고 있었으면 아래 여백만 바뀌어 보던 자리가 그대로다.
 * --corner-rest = 접힌 카드의 높이. 터미널은 이만큼만 줄인다 (펼칠 때마다 pty 크기를 바꾸지 않는다)
 */
function setInset(app: HTMLElement, inset: number, isExpanded: boolean) {
  if (!isExpanded) app.style.setProperty('--corner-rest', `${inset}px`)
  const previous = parseFloat(app.style.getPropertyValue('--corner-inset')) || 0
  if (inset === previous) return
  const followed = [...app.querySelectorAll('.messages')].filter((element) => element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_SLACK_PX)
  app.style.setProperty('--corner-inset', `${inset}px`)
  if (inset > 0) app.dataset.cornerInset = ''
  else delete app.dataset.cornerInset
  // 줄어들 때는 브라우저가 맨 아래로 맞춘다
  if (inset > previous) for (const element of followed) element.scrollTop += inset - previous
}

/**
 * PC 조작 카드와 Live 통화 카드가 쌓이는 자리. 데스크톱은 style.css 가 왼쪽 아래에 띄우고,
 * 폰은 입력 상자 바로 위(목록은 상태 표시줄 위)에 겹쳐 띄운다 (자리는 잰다 → useCardArea.ts). 규칙 → .claude/rules/live-call.md "카드 모양"
 */
export function CornerCards({ isNarrow, children }: { isNarrow: boolean; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [hasCards, setHasCards] = useState(false)
  // 카드마다 스스로 그릴지 정해서(null) 그린 뒤에 센다
  useLayoutEffect(() => setHasCards(isNarrow && rootRef.current!.childElementCount > 0))

  // 스타일을 바로 넣는다: 켜기 효과(ScreenControlFx)가 같은 그리기 안에서 카드 자리를 잰다
  const place = useCallback((area: CardArea | null, app: HTMLElement) => {
    const root = rootRef.current
    if (!root || !area) return
    root.style.top = `${area.top}px`
    root.style.left = `${area.left}px`
    root.style.width = `${area.right - area.left}px`
    root.style.height = `${area.bottom - area.top + CORNER_SHADOW_PX}px`
    setInset(app, cornerCardsHeight(app), root.querySelector(':scope > .expanded') !== null)
  }, [])
  useCardArea(rootRef, hasCards, place)
  useLayoutEffect(() => {
    const root = rootRef.current
    const app = root?.parentElement
    if (!hasCards || !root || !app) return
    return () => {
      root.removeAttribute('style')
      setInset(app, 0, false)
    }
  }, [hasCards])

  return (
    <div ref={rootRef} className="corner-cards">
      {children}
    </div>
  )
}

/** 폰에서 카드를 접고 펼치는 상태 (App 이 갖는다 — 한 번에 하나만 펼친다). 데스크톱 모양은 바뀌지 않는다 */
export interface CornerFold {
  isExpanded: boolean
  onExpand: (isExpanded: boolean) => void
}

/** 접기·펼치기 버튼 (폰에서만 보인다). 누름은 카드의 tapToFold 가 받는다 */
export function CornerToggle({ isExpanded, label }: { isExpanded: boolean; label: string }) {
  return (
    <button type="button" className="corner-toggle" aria-expanded={isExpanded} aria-label={label} title={isExpanded ? 'Show less' : 'Show more'}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={isExpanded ? 'm6 9 6 6 6-6' : 'm6 15 6-6 6 6'} />
      </svg>
    </button>
  )
}

/** 카드를 탭하면 접고 편다. 다른 버튼을 누른 것과, 카드가 연 창(portal — React 이벤트는 여기까지 올라온다) 안을 누른 것은 아니다 */
export function tapToFold({ isExpanded, onExpand }: CornerFold) {
  return (event: MouseEvent<HTMLElement>) => {
    const target = event.target as Element
    if (!event.currentTarget.contains(target)) return
    const button = target.closest('button')
    if (!button || button.matches('.corner-toggle')) onExpand(!isExpanded)
  }
}
