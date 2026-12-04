// 앱 툴팁(Tooltip.tsx)의 순수 함수: title 을 찾고 잠시 옮기고 되돌리기, 툴팁 자리 계산. 이름이 tooltip.ts 가 아닌 것은 Windows 가 대소문자를 가리지 않아 ./Tooltip 과 겹쳐서다

/** 툴팁이 보이는(또는 곧 보일) 동안 원래 title 을 담아 두는 속성 */
export const TITLE_DATA = 'data-pray-title'
/** title 이 접근 이름이라 aria-label 을 잠시 넣었다는 표시 */
const LABEL_MARK = 'data-pray-title-label'

/** 툴팁을 띄우지 않는 곳: 터미널(xterm)·CodeMirror(자기 툴팁)·사무실 캔버스 */
export const TOOLTIP_EXCLUDE = '.xterm, .cm-editor, canvas'

/** 테스트에서 가짜로 만들 수 있는 Element 의 일부 */
export interface TitledElement {
  readonly tagName: string
  readonly textContent: string | null
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  removeAttribute(name: string): void
  hasAttribute(name: string): boolean
}

/** 마우스·포커스가 닿은 요소에서 툴팁을 보일 요소. 브라우저처럼 가장 가까운 title 조상이고, title="" 이면 없음 */
export function findTitled(start: Element | null): Element | null {
  if (!start || start.closest(TOOLTIP_EXCLUDE)) return null
  const el = start.closest(`[title], [${TITLE_DATA}]`)
  if (!el) return null
  const text = el.getAttribute('title') ?? el.getAttribute(TITLE_DATA)
  return text && text.trim() ? el : null
}

/** title 말고 접근 이름이 될 것이 없는지 — 있으면 title 은 설명(description)이다 */
function titleIsName(el: TitledElement): boolean {
  if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) return false
  if (el.tagName === 'IMG' && el.getAttribute('alt')) return false
  return !(el.textContent ?? '').trim()
}

function addToken(list: string | null, token: string): string {
  const tokens = (list ?? '').split(/\s+/).filter(Boolean)
  return tokens.includes(token) ? tokens.join(' ') : [...tokens, token].join(' ')
}

function removeToken(el: TitledElement, name: string, token: string) {
  const rest = (el.getAttribute(name) ?? '')
    .split(/\s+/)
    .filter((t) => t && t !== token)
    .join(' ')
  if (rest) el.setAttribute(name, rest)
  else el.removeAttribute(name)
}

/**
 * title 을 TITLE_DATA 로 옮겨 브라우저 기본 툴팁이 같이 뜨지 않게 한다. 툴팁 글을 돌려준다.
 * 화면 읽기: title 이 이름이던 요소(글 없는 아이콘 버튼)는 aria-label 을 잠시 넣고,
 * 설명이던 요소는 aria-describedby 로 툴팁(tipId)을 잇는다 — 브라우저가 title 로 정하던 이름·설명과 같게.
 */
export function takeTitle(el: TitledElement, tipId: string): string {
  const title = el.getAttribute('title')
  if (title === null) return el.getAttribute(TITLE_DATA) ?? ''
  el.setAttribute(TITLE_DATA, title)
  el.removeAttribute('title')
  if (titleIsName(el)) {
    el.setAttribute('aria-label', title)
    el.setAttribute(LABEL_MARK, '')
  } else if (!el.hasAttribute(LABEL_MARK)) {
    el.setAttribute('aria-describedby', addToken(el.getAttribute('aria-describedby'), tipId))
  }
  return title
}

/**
 * 옮겨 둔 동안 React 가 title 을 다시 썼을 때(상태에 따라 바뀌는 글): 새 값을 받아 다시 옮긴다.
 * 돌려주는 값 = 새 툴팁 글 (빈 글이면 툴팁을 숨긴다). title 이 없으면 null (바뀐 것 없음).
 */
export function retakeTitle(el: TitledElement): string | null {
  const title = el.getAttribute('title')
  if (title === null) return null
  el.setAttribute(TITLE_DATA, title)
  el.removeAttribute('title')
  if (el.hasAttribute(LABEL_MARK)) el.setAttribute('aria-label', title)
  return title
}

/** 옮긴 title 을 되돌린다. 그 사이 title 이 새로 생겼으면(React 가 바꿈) 그 값을 두고 옛 값으로 덮지 않는다 */
export function restoreTitle(el: TitledElement, tipId: string) {
  const saved = el.getAttribute(TITLE_DATA)
  if (saved !== null && !el.hasAttribute('title')) el.setAttribute('title', saved)
  el.removeAttribute(TITLE_DATA)
  if (el.hasAttribute(LABEL_MARK)) {
    el.removeAttribute('aria-label')
    el.removeAttribute(LABEL_MARK)
  }
  removeToken(el, 'aria-describedby', tipId)
}

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

export interface TipPlace {
  left: number
  top: number
  above: boolean
}

/** 툴팁 자리: 요소 아래 가운데. 아래가 모자라면 위로 뒤집고(위도 모자라면 넓은 쪽), 좌우는 화면 안으로 당긴다. minTop = 트레이 창 제목 띠 아래 */
export function placeTooltip(
  anchor: Rect,
  tip: { width: number; height: number },
  view: { width: number; height: number; minTop: number },
  gap = 6,
  margin = 8,
): TipPlace {
  const top0 = view.minTop + margin
  const bottom0 = view.height - margin
  const below = anchor.top + anchor.height + gap
  const aboveTop = anchor.top - gap - tip.height
  const roomBelow = bottom0 - below
  const roomAbove = anchor.top - gap - top0
  const above = below + tip.height > bottom0 && (aboveTop >= top0 || roomAbove > roomBelow)
  let top = above ? aboveTop : below
  top = Math.max(top0, Math.min(top, bottom0 - tip.height))
  const center = anchor.left + anchor.width / 2 - tip.width / 2
  const left = Math.max(margin, Math.min(center, view.width - margin - tip.width))
  return { left: Math.round(left), top: Math.round(top), above }
}
