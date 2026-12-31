import { useLayoutEffect, useRef, type RefObject } from 'react'
import { cardArea, type CardArea } from './reminders'

/** 세션 패널에서 떠 있는 카드가 가리면 안 되는 위쪽 것들 (머리·돌아가기 띠·검색 막대·Files 탭 막대와 전환·찾기 상자·diff 머리) */
const PANEL_HEADS = '.panel-header, .jump-back, .chat-search, .ws-toolbar, .ws-side-tabs, .ws-search-box, .ws-diff-head'
/** 세션 패널의 내용 칸. 그 아래 끝 밑에 승인 막대·질문 카드·입력 상자·터미널 키 줄이 있다 */
const PANEL_CONTENTS = '.messages-pane, .terminal, .ws-body'
/** 비서가 입력칸에 치는 연출. 글이 길면 입력 상자 위로 자라 폰에서는 카드가 그 위로 비킨다 */
const TYPING = '.live-typing'

function visibleBoxes(root: Element, selector: string): DOMRect[] {
  return [...root.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()).filter((box) => box.height > 0)
}

/** 카드를 놓을 자리: 패널이 열려 있으면 그 내용 칸, 폰 목록은 탭 줄(All TODOs 보기는 입력칸) 아래, 그 밖은 화면 전체 */
function measureArea(app: HTMLElement): CardArea | null {
  const layout = app.querySelector(':scope > .layout')
  if (!layout) return null
  const { top, right, bottom, left } = layout.getBoundingClientRect()
  const isPhone = window.matchMedia('(max-width: 768px)').matches
  const panel = layout.querySelector(':scope > .panel')
  if (panel) {
    const box = panel.getBoundingClientRect()
    const contentBottom = visibleBoxes(panel, PANEL_CONTENTS)[0]?.bottom ?? box.bottom
    const typingTop = isPhone ? visibleBoxes(panel, TYPING)[0]?.top : undefined
    return cardArea(
      { top: box.top, right: box.right, bottom: Math.min(contentBottom, typingTop ?? contentBottom), left: box.left },
      visibleBoxes(panel, PANEL_HEADS).map((head) => head.bottom),
    )
  }
  return cardArea({ top, right, bottom, left }, isPhone ? visibleBoxes(layout, '.side-tabs, .all-todos-add').map((box) => box.bottom) : [])
}

/** 폰 .corner-cards 의 아래 여백 (style.css 의 padding-bottom 과 같이). 카드 그림자가 잘리지 않을 자리라 덮은 높이로 세지 않는다 */
export const CORNER_SHADOW_PX = 20

/** 폰에서 PC 조작·Live 통화 카드가 아래에서부터 덮은 높이 (데스크톱은 다른 자리라 0). 칸은 자리 전체 높이이고 카드는 그 아래 끝에 붙어 있다 */
export function cornerCardsHeight(app: HTMLElement): number {
  const root = app.querySelector<HTMLElement>(':scope > .corner-cards')
  const first = root?.firstElementChild
  if (!root || !first || !window.matchMedia('(max-width: 768px)').matches) return 0
  const top = first.getBoundingClientRect().top - parseFloat(getComputedStyle(first).marginTop)
  const room = root.clientHeight - CORNER_SHADOW_PX
  return Math.round(Math.max(0, Math.min(room, root.getBoundingClientRect().bottom - CORNER_SHADOW_PX - top)))
}

/**
 * 떠 있는 카드(ReminderCards·폰의 CornerCards)의 자리 재기: 화면의 머리·막대 아래, 입력 상자 위.
 * 카드가 있는 동안만(isShown), 화면이 바뀔 때(탭·패널·띠·승인 막대·창 크기) 한 프레임에 한 번 다시 재 onArea 를 부른다. root 는 `.app` 의 자식이다
 */
export function useCardArea(rootRef: RefObject<HTMLElement | null>, isShown: boolean, onArea: (area: CardArea | null, app: HTMLElement) => void) {
  const onAreaRef = useRef(onArea)
  onAreaRef.current = onArea
  useLayoutEffect(() => {
    const app = rootRef.current?.parentElement
    if (!isShown || !app) return
    let frame = 0
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure)
    }
    const resize = new ResizeObserver(schedule)
    const watched = new Set<Element>()
    function measure() {
      frame = 0
      // 패널을 미는 동안(useSwipeBack.ts)은 밀린 자리를 재지 않게 앞 자리를 둔다 (닫히면 DOM 이 바뀌어 다시 잰다)
      if (app!.querySelector(':scope > .layout[data-swiping]')) return
      onAreaRef.current(measureArea(app!), app!)
      // 새로 생긴 것만 지켜본다 (observe 는 처음에 꼭 한 번 불러서, 다시 걸면 매 프레임 잰다)
      const targets = new Set(app!.querySelectorAll(`.layout, .panel, .corner-cards > *, ${PANEL_HEADS}, ${PANEL_CONTENTS}, ${TYPING}`))
      for (const element of watched) {
        if (targets.has(element)) continue
        resize.unobserve(element)
        watched.delete(element)
      }
      for (const element of targets) {
        if (watched.has(element)) continue
        watched.add(element)
        resize.observe(element)
      }
    }
    const mutation = new MutationObserver(schedule)
    mutation.observe(app, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    measure()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutation.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [rootRef, isShown])
}
