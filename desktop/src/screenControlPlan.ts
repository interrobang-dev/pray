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
  /** 진행 중이고 비서가 다음을 생각하는 동안 (옛 서버는 단계를 보내지 않아 늘 false) */
  isThinking: boolean
  /** 비서가 쓴 마지막 메모. 아직 없으면 시킨 일(goal) */
  note: string
  /** 끝난 결과 한 줄: 비서의 요약 또는 멈춘 이유 */
  result: string
  /** PC 조작 모드가 켜져 있는지 (옛 서버는 보내지 않아 늘 false) */
  isMode: boolean
  /** 모드를 켤 때마다 새 ID */
  modeId: string | null
}

/** 멈춤 전역 단축키. 비서가 누르는 조합에서는 서버가 거절한다 (server/src/screenAction.ts parseKeys — 같이 고친다) */
export const STOP_SHORTCUT = { accelerator: 'Control+Alt+Escape', label: 'Ctrl+Alt+Esc' } as const

const STATUSES: readonly unknown[] = ['idle', 'active', 'finished', 'stopped']
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** GET /api/screen-control 응답(또는 Stop 응답의 state). 꼴이 다르면 null */
export function parseScreenControl(value: unknown): ScreenControlStatus | null {
  if (typeof value !== 'object' || value === null) return null
  const { id, status, phase, goal, notes, summary, message, isMode, modeId } = value as Record<string, unknown>
  if (!STATUSES.includes(status)) return null
  const last = Array.isArray(notes) ? (notes[notes.length - 1] as { text?: unknown } | undefined) : undefined
  return {
    id: typeof id === 'string' ? id : null,
    status: status as ScreenControlStatus['status'],
    isThinking: status === 'active' && phase === 'thinking',
    note: textOf(last?.text) || textOf(goal),
    result: textOf(summary) || textOf(message),
    isMode: isMode === true,
    modeId: typeof modeId === 'string' ? modeId : null,
  }
}

/** 지금 띄울 것 */
export type CardMode =
  | { kind: 'hidden' }
  | { kind: 'active'; control: ScreenControlStatus }
  /** 조작 모드가 켜져 있고 하는 작업은 없다 */
  | { kind: 'standby'; control: ScreenControlStatus }
  | { kind: 'result'; control: ScreenControlStatus; until: number }

const HIDDEN: CardMode = { kind: 'hidden' }

/** 사람이 멈출 것이 있는 카드 (작업 중이거나 모드가 켜져 있음) */
export function isStoppable(mode: CardMode): mode is Extract<CardMode, { kind: 'active' | 'standby' }> {
  return mode.kind === 'active' || mode.kind === 'standby'
}

/** 서버 상태를 받았을 때. 끝난 상태는 다음 조작까지 서버에 남으므로 진행 중인 것을 본 뒤에만 결과를 띄운다. 모드가 꺼졌으면 결과 없이 치운다 */
export function nextMode(previous: CardMode, control: ScreenControlStatus, now: number): CardMode {
  if (control.status === 'active') return { kind: 'active', control }
  if (control.isMode) return { kind: 'standby', control }
  // idle = 서버가 다시 떴다 (조작도 사라졌다)
  if (previous.kind === 'active' && !previous.control.isMode && control.status !== 'idle') return { kind: 'result', control, until: now + FIXED_TOAST_SECONDS * 1000 }
  return previous.kind === 'result' && now < previous.until ? previous : HIDDEN
}

/** 서버에 이만큼 연달아 못 닿으면 조작도 끝난 것이다 (입력을 넣는 도우미는 서버의 자식이다) */
export const MAX_FAILURES = 3

export function modeAfterFailure(previous: CardMode, failures: number, now: number): CardMode {
  if (isStoppable(previous)) return failures >= MAX_FAILURES ? HIDDEN : previous
  return previous.kind === 'result' && now < previous.until ? previous : HIDDEN
}

/** 다음 확인까지 (ms). 떠 있지 않아도 자주 본다 (켜기 효과가 늦지 않게). 떠 있지 않고 서버에 못 닿으면 드물게 */
export function pollDelay(mode: CardMode, failures: number): number {
  return mode.kind === 'hidden' && failures > 0 ? 5000 : 500
}

/**
 * 켜지거나 꺼지는 것을 봤는지 = 전환 효과를 낼지. seen 은 앞서 본 모드 ID (꺼짐 null, 아직 서버 상태를 본 적 없으면 undefined).
 * 트레이가 뜰 때 이미 켜져 있던 모드는 켜지는 것을 본 것이 아니다
 */
export function modeChangeOf(seen: string | null | undefined, control: ScreenControlStatus): 'enter' | 'exit' | null {
  if (control.isMode) return seen !== undefined && seen !== control.modeId ? 'enter' : null
  return typeof seen === 'string' ? 'exit' : null
}

export interface CardView {
  /** 비서 이름 (굵게)과 그 뒤 회색 글 */
  name: string
  status: string
  body: string
  /** 회색 줄 (멈추는 법). 빈 글이면 없음 */
  hint: string
  hasStop: boolean
  isThinking: boolean
  /** 도는 움직임을 멈춘다: 끝난 결과, 그리고 오래 떠 있을 수 있는 모드 대기 */
  isStill: boolean
  /** 비서가 끝냈을 때만 얼굴 옆 체크 (멈춘 것에는 없다) */
  hasCheck: boolean
}

export function cardViewOf(mode: Exclude<CardMode, { kind: 'hidden' }>, name: string, isShortcutOn: boolean, hasStopFailed: boolean): CardView {
  if (mode.kind === 'result') {
    return { name, status: 'stopped controlling this PC', body: mode.control.result, hint: '', hasStop: false, isThinking: false, isStill: true, hasCheck: mode.control.status === 'finished' }
  }
  if (mode.kind === 'standby') {
    // 작업이 없을 때는 마우스를 움직여도 멈추지 않으니 그렇게 적지 않는다
    const hint = hasStopFailed ? "Couldn't stop. Try again" : isShortcutOn ? `Press ${STOP_SHORTCUT.label} to stop` : 'Click Stop to stop'
    return { name, status: 'has control of this PC', body: mode.control.result || 'Ready. What should I do?', hint, hasStop: true, isThinking: false, isStill: true, hasCheck: false }
  }
  const hint = hasStopFailed
    ? "Couldn't stop. Move the mouse to take over"
    : isShortcutOn
      ? `Press ${STOP_SHORTCUT.label} to stop`
      : 'Click Stop or move the mouse to stop'
  return { name, status: 'is controlling this PC', body: mode.control.note, hint, hasStop: true, isThinking: mode.control.isThinking, isStill: false, hasCheck: false }
}

/** 카드 폭 (DIP. 얼굴 방울 포함) */
export const CARD_WIDTH = 420
/** 투명 창이 카드 둘레에 두는 여백: 작은 방울·구름 빛·그림자가 잘리지 않게 */
export const CARD_ROOM = 36

/** 카드 자리 → 창 자리 */
export function windowRectOf(card: Rect): Rect {
  return { x: card.x - CARD_ROOM, y: card.y - CARD_ROOM, width: card.width + CARD_ROOM * 2, height: card.height + CARD_ROOM * 2 }
}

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

/** 강조색에서 색조만 돌린 빛 색 (카드·전체 화면 효과) */
export const GLOW_VARS = `--g2: oklch(from var(--accent) calc(l + 0.06) c calc(h + 85));
  --g3: oklch(from var(--accent) calc(l + 0.04) c calc(h + 155));`

export const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src file:"

/**
 * 카드 페이지. 모양·움직임은 웹 카드(web/src/style.css `.screen-control`)와 같은 시안이다: 얼굴 방울과 말풍선을 SVG 필터로 녹여 붙이고, 빛 색은 강조색에서 색조만 돌린다.
 * 비서가 쓴 글은 HTML 에 넣지 않고 페이지의 `show(view)` 가 textContent 로만 넣는다 — 메모가 바뀔 때마다 페이지를 다시 읽지 않아 깜빡이지 않는다.
 * show 는 카드 높이와 Stop 버튼 자리(페이지 기준)를 돌려준다. 카드는 처음에 숨어 있고 창을 띄운 뒤 `appear()` 로 나타난다.
 * 모드가 꺼지면 `leave()` 로 사라진다 (다 사라지면 끝나는 Promise)
 */
export function cardHtml(page: { theme: DialogTheme | null; fontCss: string; faceDataUrl: string }): string {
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
@property --angle { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
@property --amp { syntax: '<number>'; inherits: true; initial-value: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; background: transparent; color: var(--text); overflow: hidden; }
body { font-family: ${DIALOG_LOOK.fontFamily}; font-size: ${px(13)}px; line-height: 1.5; user-select: none; padding: ${CARD_ROOM}px; }
.card {
  ${GLOW_VARS}
  --ring: color-mix(in srgb, var(--accent) 70%, transparent);
  --shade: oklch(from var(--panel) 0.15 c h);
  --soft: cubic-bezier(0.22, 0.9, 0.28, 1.06);
  --loop: running; --amp: 0;
  position: relative; width: ${CARD_WIDTH}px; transition: --amp 0.9s ease-in-out;
}
.card.before { visibility: hidden; }
.card.thinking { --amp: 1; }
.card.still { --loop: paused; }
.card.leave { animation: card-out 0.35s ease-in both; }
@keyframes card-out { 0% { opacity: 1; transform: none; } 100% { opacity: 0; transform: scale(1.08); } }
svg.filter { position: absolute; }
feFlood { flood-color: var(--ring); }
.liquid, .shadow { position: absolute; inset: 0; }
.liquid { filter: url(#liquid); }
.liquid > i, .shadow > i { position: absolute; }
.liquid > i { background: var(--panel); }
.shadow > i { box-shadow: 0 2px 3px color-mix(in srgb, var(--shade) 14%, transparent), 0 8px 22px color-mix(in srgb, var(--shade) 28%, transparent); }
.head, .face { left: 0; top: calc(50% - 28px); width: 56px; height: 56px; }
.head { border-radius: 50%; }
.liquid > .head { animation: morph 9s ease-in-out infinite; animation-play-state: var(--loop); }
.bubble { left: 62px; right: 0; top: 0; bottom: 0; border-radius: 26px; }
.neck { left: 44px; top: calc(50% - 14px); width: 28px; height: 28px; border-radius: 50%; animation: neck 6s ease-in-out infinite; animation-play-state: var(--loop); }
@keyframes morph {
  0%, 100% { border-radius: 50% 50% 50% 50% / 50% 50% 50% 50%; }
  33% { border-radius: 53% 47% 49% 51% / 48% 52% 48% 52%; }
  66% { border-radius: 48% 52% 52% 48% / 52% 49% 51% 48%; }
}
@keyframes neck { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.14); } }
.bud { left: 28px; top: 50%; border-radius: 50%; }
.bud.a { width: 14px; height: 14px; margin: -7px 0 0 -7px; animation: bud-a 4.2s ease-in-out infinite; animation-play-state: var(--loop); }
.bud.b { width: 11px; height: 11px; margin: -5.5px 0 0 -5.5px; animation: bud-b 5.4s ease-in-out -1.6s infinite; animation-play-state: var(--loop); }
.bud.c { width: 9px; height: 9px; margin: -4.5px 0 0 -4.5px; animation: bud-c 6.3s ease-in-out -3.1s infinite; animation-play-state: var(--loop); }
@keyframes bud-a {
  0%, 100% { transform: rotate(150deg) translateX(calc(var(--amp) * 20px)) scale(0.9); }
  50% { transform: rotate(176deg) translateX(calc(14px + var(--amp) * 26px)) scale(1); }
}
@keyframes bud-b {
  0%, 100% { transform: rotate(235deg) translateX(calc(var(--amp) * 19px)) scale(0.9); }
  50% { transform: rotate(205deg) translateX(calc(14px + var(--amp) * 24px)) scale(1); }
}
@keyframes bud-c {
  0%, 100% { transform: rotate(100deg) translateX(calc(var(--amp) * 18px)) scale(0.9); }
  50% { transform: rotate(134deg) translateX(calc(14px + var(--amp) * 27px)) scale(1); }
}
.face { position: absolute; z-index: 2; display: grid; place-items: center; }
.face::before {
  content: ''; position: absolute; inset: -5px; z-index: -1; border-radius: 50%;
  background: conic-gradient(from var(--angle), var(--accent), var(--g2), var(--g3), var(--g2), var(--accent));
  filter: blur(9px); opacity: calc(var(--amp) * 0.75); animation: spin 5s linear infinite; animation-play-state: var(--loop);
}
@keyframes spin { to { --angle: 360deg; } }
.disc {
  position: relative; width: 46px; height: 46px; border-radius: 50%; overflow: hidden; display: grid; place-items: center;
  background: linear-gradient(160deg, color-mix(in srgb, var(--g2) 34%, var(--panel)), color-mix(in srgb, var(--accent) 30%, var(--panel)));
}
.disc::before {
  content: ''; position: absolute; inset: -40%;
  background:
    radial-gradient(circle at 30% 38%, color-mix(in srgb, var(--g2) 80%, transparent), transparent 52%),
    radial-gradient(circle at 72% 64%, color-mix(in srgb, var(--g3) 75%, transparent), transparent 50%),
    radial-gradient(circle at 58% 24%, color-mix(in srgb, var(--accent) 70%, transparent), transparent 46%);
  filter: blur(4px); opacity: calc(0.25 + var(--amp) * 0.75); animation: swirl 7s linear infinite; animation-play-state: var(--loop);
}
@keyframes swirl { to { transform: rotate(360deg); } }
.art { position: relative; width: 44px; height: 44px; object-fit: contain; image-rendering: pixelated; transform: translateY(2px); }
#check {
  position: absolute; right: 1px; bottom: 1px; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center;
  background: var(--accent); color: var(--on-accent); box-shadow: 0 0 0 2px var(--panel); animation: pop 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}
@keyframes pop { 0% { transform: scale(0.2); opacity: 0; } 100% { transform: none; opacity: 1; } }
.content { position: relative; z-index: 1; display: flex; align-items: center; gap: 12px; min-height: 78px; padding: 10px 14px 10px 80px; }
.text { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 1px; }
.top { display: flex; gap: 6px; align-items: baseline; }
#name { font-weight: 650; }
#status, #hint { color: var(--muted); font-size: ${px(12)}px; }
#say {
  font-size: ${px(14)}px; font-weight: 600; line-height: 1.4; min-height: 20px; overflow-wrap: anywhere; transition: opacity 0.14s;
  overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
}
#say.out { opacity: 0; }
.done #say { font-weight: 400; }
#stop {
  flex: none; font: inherit; font-weight: 600; color: var(--on-red); background: var(--red-fill); border: 0; border-radius: 999px; padding: 7px 17px; cursor: pointer;
  transition: transform 0.35s cubic-bezier(0.34, 1.5, 0.64, 1), filter 0.2s;
}
#stop:hover { transform: scale(1.04); filter: brightness(1.08); }
#stop:active { transform: scale(0.94, 0.9); transition-duration: 0.08s; }
[hidden] { display: none !important; }
.word, .letter { display: inline-block; }
.letter { opacity: 0; animation: letter 0.4s ease-out forwards; animation-delay: calc(var(--index) * var(--step)); }
@keyframes letter { 0% { opacity: 0; transform: translateY(4px); filter: blur(4px); } 100% { opacity: 1; transform: none; filter: none; } }
.appear .face, .appear .shadow > .head { animation: head-in 0.6s var(--soft) both; }
.appear .liquid > .head { animation: head-in 0.6s var(--soft) both, morph 9s ease-in-out 0.6s infinite; animation-play-state: running, var(--loop); }
.appear .neck { animation: neck-in 0.5s ease-out 0.5s both, neck 6s ease-in-out 1s infinite; animation-play-state: running, var(--loop); }
.appear .bubble { animation: pour 0.8s var(--soft) 0.22s both; }
.appear .content { animation: content-in 0.45s ease-out 0.7s both; }
.appear .letter { animation-delay: calc(0.7s + var(--index) * var(--step)); }
@keyframes head-in { 0% { transform: scale(0.2); opacity: 0; } 55% { opacity: 1; } 100% { transform: none; opacity: 1; } }
@keyframes neck-in { 0% { opacity: 0; } 100% { opacity: 1; } }
@keyframes pour {
  0% { right: calc(100% - 100px); top: 24px; bottom: 24px; opacity: 0; }
  12% { opacity: 1; }
  55% { top: 0; bottom: 0; }
  100% { right: 0; top: 0; bottom: 0; opacity: 1; }
}
@keyframes content-in { 0% { opacity: 0; transform: translateY(3px); } 100% { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; transition: none !important; } .letter { opacity: 1; } }
</style>
</head>
<body>
<div class="card before" id="card">
<svg class="filter" width="0" height="0" aria-hidden="true"><filter id="liquid" x="-15%" y="-80%" width="130%" height="260%" color-interpolation-filters="sRGB">
<feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur"/>
<feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11" result="shape"/>
<feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -8.2" result="fat"/>
<feFlood result="ink"/>
<feComposite in="ink" in2="fat" operator="in" result="ring"/>
<feMerge><feMergeNode in="ring"/><feMergeNode in="shape"/></feMerge>
</filter></svg>
<div class="shadow"><i class="head"></i><i class="bubble"></i></div>
<div class="liquid"><i class="bubble"></i><i class="neck"></i><i class="bud a"></i><i class="bud b"></i><i class="bud c"></i><i class="head" id="head"></i></div>
<div class="face" id="face"><div class="disc"><img class="art" src="${escapeHtml(page.faceDataUrl)}" alt="" draggable="false"></div>
<span id="check" hidden><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span></div>
<div class="content">
<div class="text"><div class="top"><span id="name"></span><span id="status"></span></div><div id="say"></div><div id="hint"></div></div>
<button type="button" id="stop" hidden>Stop</button>
</div>
</div>
<script>
let count = 0
let said = null
const byId = (id) => document.getElementById(id)
const card = byId('card')
byId('stop').addEventListener('click', () => { document.title = 'pray-screen:' + (++count) + ':stop' })
/** 글자마다 나눠 차례로 나타나게 한다 (낱말은 묶어 줄바꿈이 낱말 사이에서만 나게) */
function fill(text) {
  const say = byId('say')
  say.textContent = ''
  say.style.setProperty('--step', Math.min(24, 620 / Math.max(1, text.length)) + 'ms')
  let index = 0
  text.split(' ').forEach((word, wordIndex) => {
    if (wordIndex > 0) say.append(' ')
    const box = document.createElement('span')
    box.className = 'word'
    for (const letter of word) {
      const span = document.createElement('span')
      span.className = 'letter'
      span.style.setProperty('--index', index++)
      span.textContent = letter
      box.append(span)
    }
    index++
    say.append(box)
  })
}
/** 말할 때 얼굴 방울이 살짝 눌렸다 돌아온다 */
function nod() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const easing = 'cubic-bezier(0.22, 0.9, 0.28, 1.06)'
  const frames = [
    { transform: 'none', easing },
    { transform: 'scale(1.06, 0.95) translateY(1px)', offset: 0.35, easing },
    { transform: 'scale(0.99, 1.02)', offset: 0.7, easing },
    { transform: 'none' },
  ]
  for (const id of ['face', 'head']) byId(id).animate(frames, 600)
}
async function show(view) {
  card.classList.toggle('thinking', view.isThinking)
  card.classList.toggle('done', !view.hasStop)
  card.classList.toggle('still', view.isStill)
  byId('name').textContent = view.name
  byId('status').textContent = view.status
  byId('hint').textContent = view.hint
  byId('hint').hidden = !view.hint
  byId('stop').hidden = !view.hasStop
  byId('check').hidden = !view.hasCheck
  if (view.body !== said) {
    const isFirst = said === null
    said = view.body
    if (!isFirst) {
      byId('say').classList.add('out')
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    fill(view.body)
    byId('say').classList.remove('out')
    if (!isFirst) nod()
  }
  const { x, y, width, height } = byId('stop').getBoundingClientRect()
  return { height: Math.ceil(card.getBoundingClientRect().height), stop: view.hasStop ? { x, y, width, height } : null }
}
function appear() {
  card.classList.replace('before', 'appear')
  setTimeout(() => card.classList.remove('appear'), 1800)
}
function leave() {
  card.classList.add('leave')
  return new Promise((resolve) => setTimeout(resolve, 350))
}
</script>
</body>
</html>`
}
