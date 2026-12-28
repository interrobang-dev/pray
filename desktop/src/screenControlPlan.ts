/**
 * PC 조작 표시(screenControlCard.ts)의 순수 부분: 서버 상태 읽기, 무엇을 띄울지, 카드 글자·자리, 카드 HTML.
 * 상태 꼴은 서버 screenControl.ts 의 ScreenControlState 중 트레이가 쓰는 칸 (desktop 은 CommonJS 라 server 를 import 하지 못한다 — 같이 고친다)
 */
import { colorsCss, DIALOG_LOOK, escapeHtml, type DialogTheme } from './confirmHtml'
import { FIXED_TOAST_SECONDS, type ToastPosition } from './notificationSettings'
import type { Rect } from './toastPlan'

export interface ScreenControlStatus {
  id: string | null
  status: 'idle' | 'active' | 'finished' | 'stopped'
  /** 비서가 쓴 마지막 메모. 아직 없으면 시킨 일(goal) */
  note: string
  /** 끝난 결과 한 줄: 비서의 요약 또는 멈춘 이유 */
  result: string
}

/** 멈춤 전역 단축키. 비서가 누르는 조합에서는 서버가 거절한다 (server/src/screenAction.ts parseKeys — 같이 고친다) */
export const STOP_SHORTCUT = { accelerator: 'Control+Alt+Escape', label: 'Ctrl+Alt+Esc' } as const

const STATUSES: readonly unknown[] = ['idle', 'active', 'finished', 'stopped']
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** GET /api/screen-control 응답(또는 Stop 응답의 state). 꼴이 다르면 null */
export function parseScreenControl(value: unknown): ScreenControlStatus | null {
  if (typeof value !== 'object' || value === null) return null
  const { id, status, goal, notes, summary, message } = value as Record<string, unknown>
  if (!STATUSES.includes(status)) return null
  const last = Array.isArray(notes) ? (notes[notes.length - 1] as { text?: unknown } | undefined) : undefined
  return {
    id: typeof id === 'string' ? id : null,
    status: status as ScreenControlStatus['status'],
    note: textOf(last?.text) || textOf(goal),
    result: textOf(summary) || textOf(message),
  }
}

/** 지금 띄울 것 */
export type CardMode =
  | { kind: 'hidden' }
  | { kind: 'active'; control: ScreenControlStatus }
  | { kind: 'result'; control: ScreenControlStatus; until: number }

const HIDDEN: CardMode = { kind: 'hidden' }

/** 서버 상태를 받았을 때. 끝난 상태는 다음 조작까지 서버에 남으므로 진행 중인 것을 본 뒤에만 결과를 띄운다 */
export function nextMode(previous: CardMode, control: ScreenControlStatus, now: number): CardMode {
  if (control.status === 'active') return { kind: 'active', control }
  // idle = 서버가 다시 떴다 (조작도 사라졌다)
  if (previous.kind === 'active' && control.status !== 'idle') return { kind: 'result', control, until: now + FIXED_TOAST_SECONDS * 1000 }
  return previous.kind === 'result' && now < previous.until ? previous : HIDDEN
}

/** 서버에 이만큼 연달아 못 닿으면 조작도 끝난 것이다 (입력을 넣는 도우미는 서버의 자식이다) */
export const MAX_FAILURES = 3

export function modeAfterFailure(previous: CardMode, failures: number, now: number): CardMode {
  if (previous.kind === 'active') return failures >= MAX_FAILURES ? HIDDEN : previous
  return previous.kind === 'result' && now < previous.until ? previous : HIDDEN
}

/** 다음 확인까지 (ms). 떠 있으면 자주, 서버에 못 닿으면 드물게 */
export function pollDelay(mode: CardMode, failures: number): number {
  if (mode.kind !== 'hidden') return 500
  return failures > 0 ? 5000 : 1000
}

export interface CardView {
  title: string
  body: string
  /** 회색 줄 (멈추는 법). 빈 글이면 없음 */
  hint: string
  hasStop: boolean
}

export function cardViewOf(mode: Exclude<CardMode, { kind: 'hidden' }>, isShortcutOn: boolean, hasStopFailed: boolean): CardView {
  if (mode.kind === 'result') return { title: 'Pray stopped controlling this PC', body: mode.control.result, hint: '', hasStop: false }
  const hint = hasStopFailed
    ? "Couldn't stop. Move the mouse to take over"
    : isShortcutOn
      ? `Press ${STOP_SHORTCUT.label} to stop`
      : 'Click Stop or move the mouse to stop'
  return { title: 'Pray is controlling this PC', body: mode.control.note, hint, hasStop: true }
}

/** 카드 폭 (DIP) */
export const CARD_WIDTH = 400

/** 위 가운데. 토스트를 그 자리에 띄우게 골랐으면 아래 가운데 (layoutToasts 로 자리를 잡는다) */
export function cardPosition(toastPosition: ToastPosition): ToastPosition {
  return toastPosition === 'top-center' ? 'bottom-center' : 'top-center'
}

export function isInside(point: { x: number; y: number }, rect: Rect): boolean {
  return point.x >= rect.x && point.x < rect.x + rect.width && point.y >= rect.y && point.y < rect.y + rect.height
}

/** 페이지의 Stop 버튼 신호 (document.title. 토스트와 같은 방법) */
export function isStopTitle(title: string): boolean {
  return /^pray-screen:\d+:stop$/.test(title)
}

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src file:"

/**
 * 카드 페이지. 비서가 쓴 글은 HTML 에 넣지 않고 페이지의 `show(view)` 가 textContent 로만 넣는다 — 메모가 바뀔 때마다 페이지를 다시 읽지 않아 깜빡이지 않는다.
 * show 는 내용 높이와 Stop 버튼 자리(페이지 기준)를 돌려준다
 */
export function cardHtml(page: { theme: DialogTheme | null; fontCss: string; iconDataUrl: string }): string {
  const fontSize = page.theme?.fontSize ?? DIALOG_LOOK.fontSize
  const px = (base: number) => Math.round(((base * fontSize) / DIALOG_LOOK.fontSize) * 100) / 100
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>Pray</title>
<style>
${page.fontCss}
${colorsCss(page.theme)}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--panel); color: var(--text); overflow: hidden; }
body { font-family: ${DIALOG_LOOK.fontFamily}; font-size: ${px(13)}px; line-height: 1.4; user-select: none; border: 2px solid var(--accent); }
.card { display: flex; gap: 12px; align-items: center; padding: 10px 12px; }
.mark { width: 32px; height: 32px; flex: none; border-radius: 50%; }
.text { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
p { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
p:empty { display: none; }
#title { font-size: ${px(14)}px; font-weight: 650; }
#body { white-space: normal; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
#body:empty { display: none; }
#hint { color: var(--muted); font-size: ${px(12)}px; }
#stop { flex: none; font: inherit; font-weight: 600; color: var(--on-red); background: var(--red-fill); border: 0; border-radius: 999px; padding: 7px 16px; cursor: pointer; }
#stop:hover { filter: brightness(1.1); }
#stop[hidden] { display: none; }
</style>
</head>
<body>
<div class="card">
<img class="mark" src="${escapeHtml(page.iconDataUrl)}" alt="" draggable="false">
<div class="text"><p id="title"></p><p id="body"></p><p id="hint"></p></div>
<button type="button" id="stop" hidden>Stop</button>
</div>
<script>
let count = 0
const byId = (id) => document.getElementById(id)
byId('stop').addEventListener('click', () => { document.title = 'pray-screen:' + (++count) + ':stop' })
function show(view) {
  byId('title').textContent = view.title
  byId('body').textContent = view.body
  byId('hint').textContent = view.hint
  byId('stop').hidden = !view.hasStop
  const { x, y, width, height } = byId('stop').getBoundingClientRect()
  return { height: Math.ceil(document.body.getBoundingClientRect().height), stop: view.hasStop ? { x, y, width, height } : null }
}
</script>
</body>
</html>`
}
