import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { CardArea } from './reminders'
import { CORNER_SHADOW_PX, cornerCardsHeight, useCardArea } from './useCardArea'

/** 폰에서 카드에 가린 첫 줄까지 스크롤로 내려 볼 수 있게 위 여백을 주는 스크롤 칸들 (여백은 style.css 의 --corner-inset) */
const LISTS = '.sessions, .side-view'
const SCROLLERS = `${LISTS}, .messages, .ws-tree, .ws-search-results, .ws-change-list, .ws-commit-scroll, .code-view, .md-doc, .diff-view`
/** 목록은 처음 뜰 때 아직 줄이 없어 스크롤을 못 옮긴다. 이 안에 줄이 오면 마저 옮긴다 */
const LIST_LOAD_MS = 5000

interface Shift {
  /** 스크롤을 옮겨 맞춘 만큼 */
  applied: number
  seenAt: number
}

/** 스크롤 칸의 위 여백을 바꾸고 그만큼 스크롤도 옮긴다: 보이는 내용은 그대로 있고(밀리지 않고), 위로 더 스크롤하면 가린 첫 줄이 카드 아래로 나온다 */
function setInset(app: HTMLElement, inset: number, shifts: WeakMap<Element, Shift>) {
  const scrollers = [...app.querySelectorAll(SCROLLERS)].filter((element) => element.clientHeight > 0)
  const tops = scrollers.map((element) => element.scrollTop)
  if (inset > 0) app.style.setProperty('--corner-inset', `${inset}px`)
  else app.style.removeProperty('--corner-inset')
  const now = performance.now()
  scrollers.forEach((element, index) => {
    const isList = element.matches(LISTS)
    // 카드가 떠 있을 때 새로 연 대화·파일은 제 스크롤을 스스로 정했거나 첫 줄부터 보이면 된다
    const shift = shifts.get(element) ?? { applied: isList || app.dataset.cornerInset === undefined ? 0 : inset, seenAt: now }
    const delta = inset - shift.applied
    if (delta !== 0) {
      element.scrollTop = tops[index]! + delta
      const isLoading = isList && delta > 0 && now - shift.seenAt < LIST_LOAD_MS
      shift.applied = isLoading ? Math.min(inset, shift.applied + Math.round(element.scrollTop - tops[index]!)) : inset
    }
    shifts.set(element, shift)
  })
  if (inset > 0) app.dataset.cornerInset = ''
  else delete app.dataset.cornerInset
}

/**
 * PC 조작 카드와 Live 통화 카드가 쌓이는 자리. 데스크톱은 style.css 가 왼쪽 아래에 띄우고,
 * 폰은 머리·막대 아래, 입력 상자 위에 겹쳐 띄운다 (자리는 잰다 → useCardArea.ts). 규칙 → .claude/rules/live-call.md "카드 모양"
 */
export function CornerCards({ isNarrow, children }: { isNarrow: boolean; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const shiftsRef = useRef(new WeakMap<Element, Shift>())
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
    root.style.maxHeight = `${area.bottom - area.top + CORNER_SHADOW_PX}px`
    setInset(app, cornerCardsHeight(app), shiftsRef.current)
  }, [])
  useCardArea(rootRef, hasCards, place)
  useLayoutEffect(() => {
    const root = rootRef.current
    const app = root?.parentElement
    if (!hasCards || !root || !app) return
    return () => {
      root.removeAttribute('style')
      setInset(app, 0, shiftsRef.current)
    }
  }, [hasCards])

  return (
    <div ref={rootRef} className="corner-cards">
      {children}
    </div>
  )
}
