/**
 * PC 조작 표시(screenControlCard.ts)의 순수 부분: 서버 상태 읽기, 무엇을 띄울지, 카드 글자·자리, 카드 HTML.
 * 상태 꼴은 서버 screenControl.ts 의 ScreenControlState 중 트레이가 쓰는 칸 (desktop 은 CommonJS 라 server 를 import 하지 못한다 — 같이 고친다)
 */
import { colorsCss, DIALOG_LOOK, escapeHtml, type DialogTheme } from './confirmHtml'
import { FIXED_TOAST_SECONDS, type ToastPosition } from './notificationSettings'
import { TOAST_MARGIN, type Rect } from './toastPlan'

/** 대화 한 마디. at 은 서버가 적은 ISO 시각 */
export interface ScreenTalk {
  at: string
  text: string
}

export interface ScreenControlStatus {
  id: string | null
  status: 'idle' | 'active' | 'finished' | 'stopped'
  /** 진행 중이고 비서가 다음을 생각하는 동안 (옛 서버는 단계를 보내지 않아 늘 false) */
  isThinking: boolean
  /** 비서가 쓴 마지막 메모. 아직 없으면 시킨 일(goal) */
  note: string
  /** 끝난 결과 한 줄: 비서의 요약 또는 멈춘 이유 */
  result: string
  /** 조작이 끝난 시각 (진행 중이면 null) */
  endedAt: string | null
  /** 사람이 비서에게 마지막으로 보낸 말과, 그 뒤 비서가 마지막으로 한 말 (옛 서버는 보내지 않아 늘 null). 끝난 뒤에도 남아 있을 수 있다 */
  heard: ScreenTalk | null
  said: ScreenTalk | null
  /** PC 조작 모드가 켜져 있는지 (옛 서버는 보내지 않아 늘 false) */
  isMode: boolean
  /** 모드를 켤 때마다 새 ID */
  modeId: string | null
}

/** 멈춤 전역 단축키. 비서가 누르는 조합에서는 서버가 거절한다 (server/src/screenAction.ts parseKeys — 같이 고친다) */
export const STOP_SHORTCUT = { accelerator: 'Control+Alt+Escape', label: 'Ctrl+Alt+Esc' } as const

const STATUSES: readonly unknown[] = ['idle', 'active', 'finished', 'stopped']
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

function talkOf(value: unknown): ScreenTalk | null {
  const { at, text } = (value ?? {}) as Record<string, unknown>
  return typeof at === 'string' && typeof text === 'string' && text.trim() ? { at, text: text.trim() } : null
}

/** GET /api/screen-control 응답(또는 Stop 응답의 state). 꼴이 다르면 null */
export function parseScreenControl(value: unknown): ScreenControlStatus | null {
  if (typeof value !== 'object' || value === null) return null
  const { id, status, phase, goal, notes, summary, message, endedAt, heard, said, isMode, modeId } = value as Record<string, unknown>
  if (!STATUSES.includes(status)) return null
  const last = Array.isArray(notes) ? (notes[notes.length - 1] as { text?: unknown } | undefined) : undefined
  return {
    id: typeof id === 'string' ? id : null,
    status: status as ScreenControlStatus['status'],
    isThinking: status === 'active' && phase === 'thinking',
    note: textOf(last?.text) || textOf(goal),
    result: textOf(summary) || textOf(message),
    endedAt: typeof endedAt === 'string' ? endedAt : null,
    heard: talkOf(heard),
    said: talkOf(said),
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
  /** 사람이 한 말. 빈 글이면 없음 (아래 둘도) */
  heard: string
  /** 하는 일 */
  body: string
  /** 비서의 대답 */
  said: string
  /** 회색 줄 (멈추는 법). 빈 글이면 없음 */
  hint: string
  hasStop: boolean
  isThinking: boolean
  /** 도는 움직임을 멈춘다: 끝난 결과, 그리고 오래 떠 있을 수 있는 모드 대기 */
  isStill: boolean
  /** 비서가 끝냈을 때만 얼굴 옆 체크 (멈춘 것에는 없다) */
  hasCheck: boolean
}

/** 모드 대기 중의 "하는 일": 직전 작업의 결과. 앞 지시의 결과가 새 말 아래에 남지 않게 이번 말 뒤에 끝난 것만 */
function standbyBodyOf({ result, endedAt, heard, said }: ScreenControlStatus): string {
  if (heard) return endedAt !== null && Date.parse(endedAt) >= Date.parse(heard.at) ? result : ''
  return result || (said ? '' : 'Ready. What should I do?')
}

export function cardViewOf(mode: Exclude<CardMode, { kind: 'hidden' }>, name: string, isShortcutOn: boolean, hasStopFailed: boolean): CardView {
  if (mode.kind === 'result') {
    return { name, status: 'stopped controlling this PC', heard: '', body: mode.control.result, said: '', hint: '', hasStop: false, isThinking: false, isStill: true, hasCheck: mode.control.status === 'finished' }
  }
  const heard = mode.control.heard?.text ?? ''
  const said = mode.control.said?.text ?? ''
  if (mode.kind === 'standby') {
    // 작업이 없을 때는 마우스를 움직여도 멈추지 않으니 그렇게 적지 않는다
    const hint = hasStopFailed ? "Couldn't stop. Try again" : isShortcutOn ? `Press ${STOP_SHORTCUT.label} to stop` : 'Click Stop to stop'
    return { name, status: 'has control of this PC', heard, body: standbyBodyOf(mode.control), said, hint, hasStop: true, isThinking: false, isStill: true, hasCheck: false }
  }
  const hint = hasStopFailed
    ? "Couldn't stop. Move the mouse to take over"
    : isShortcutOn
      ? `Press ${STOP_SHORTCUT.label} to stop`
      : 'Click Stop or move the mouse to stop'
  return { name, status: 'is controlling this PC', heard, body: mode.control.note, said, hint, hasStop: true, isThinking: mode.control.isThinking, isStill: false, hasCheck: false }
}

/** 카드 폭 (DIP. 얼굴 방울 포함). 글이 길면 cardStepsOf 대로 넓어진다 */
export const CARD_WIDTH = 420
/** 이 높이를 넘으면 더 넓은 폭을 쓴다 */
const COMFORT_HEIGHT = 180

/** 카드 폭의 한 단계: 높이가 upTo 이하면 이 폭을 쓴다 */
export interface CardStep {
  width: number
  upTo: number
}

/**
 * 좁은 것부터 맞춰 볼 폭. 720 까지는 읽기 좋은 높이를 넘을 때, 880 은 720 으로도 다 못 담을 때만 쓴다.
 * 마지막 단계의 upTo 가 카드의 최대 높이(작업 영역의 절반)다 — 그래도 넘치면 페이지가 글을 자른다
 */
export function cardStepsOf(area: Rect): CardStep[] {
  const maxHeight = Math.floor(area.height / 2)
  const comfort = Math.min(COMFORT_HEIGHT, maxHeight)
  const widths = [CARD_WIDTH, 560, 720, 880].filter((width) => width === CARD_WIDTH || width <= area.width - TOAST_MARGIN * 2)
  return widths.map((width, index) => ({ width, upTo: width < 720 && index < widths.length - 1 ? comfort : maxHeight }))
}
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
 * 비서·사람이 쓴 글은 HTML 에 넣지 않고 페이지의 `show(view, steps)` 가 textContent 로만 넣는다 — 메모가 바뀔 때마다 페이지를 다시 읽지 않아 깜빡이지 않는다.
 * show 는 글에 맞춰 카드 크기를 정하고(steps = cardStepsOf) 그 크기와 Stop 버튼 자리(크기를 맞춘 창 기준)를 돌려준다. 카드는 처음에 숨어 있고 창을 띄운 뒤 `appear()` 로 나타난다.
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
  /* 얼굴·Stop 의 세로 가운데: 큰 카드에서는 위쪽에 머문다 */
  --face-y: min(50%, 56px);
  /* 창 크기가 늦게 따라와도 옆으로 튀지 않게 창 가운데에 둔다 */
  position: relative; width: var(--width); margin-left: calc(50% - var(--width) / 2); transition: --amp 0.9s ease-in-out;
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
.head, .face { left: 0; top: calc(var(--face-y) - 28px); width: 56px; height: 56px; }
.head { border-radius: 50%; }
.liquid > .head { animation: morph 9s ease-in-out infinite; animation-play-state: var(--loop); }
.bubble { left: 62px; right: 0; top: 0; bottom: 0; border-radius: 26px; }
.neck { left: 44px; top: calc(var(--face-y) - 14px); width: 28px; height: 28px; border-radius: 50%; animation: neck 6s ease-in-out infinite; animation-play-state: var(--loop); }
@keyframes morph {
  0%, 100% { border-radius: 50% 50% 50% 50% / 50% 50% 50% 50%; }
  33% { border-radius: 53% 47% 49% 51% / 48% 52% 48% 52%; }
  66% { border-radius: 48% 52% 52% 48% / 52% 49% 51% 48%; }
}
@keyframes neck { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.14); } }
.bud { left: 28px; top: var(--face-y); border-radius: 50%; }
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
#status, #hint, #heard { color: var(--muted); font-size: ${px(12)}px; }
#heard, #say, #reply { overflow-wrap: anywhere; word-break: keep-all; }
#heard, #reply { white-space: pre-line; margin: 2px 0 3px; }
#heard b { font-weight: 650; margin-right: 5px; }
#say, #reply { font-size: ${px(14)}px; line-height: 1.4; transition: opacity 0.14s; }
#say { font-weight: 600; min-height: 20px; }
#say.out, #reply.out { opacity: 0; }
.cut, .done #say { overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; }
.done #say { font-weight: 400; -webkit-line-clamp: 2; }
.side { flex: none; align-self: stretch; max-height: 92px; display: grid; place-items: center; }
#stop {
  font: inherit; font-weight: 600; color: var(--on-red); background: var(--red-fill); border: 0; border-radius: 999px; padding: 7px 17px; cursor: pointer;
  transition: transform 0.35s cubic-bezier(0.34, 1.5, 0.64, 1), filter 0.2s;
}
#stop:hover { transform: scale(1.04); filter: brightness(1.08); }
#stop:active { transform: scale(0.94, 0.9); transition-duration: 0.08s; }
[hidden] { display: none !important; }
.word, .letter { display: inline-block; }
.letter { opacity: 0; animation: letter 0.4s ease-out forwards; animation-delay: calc(var(--index) * var(--step)); }
/* 긴 글은 낱말 묶음마다 흐려졌다 나타나기만 한다 (글자마다 움직이면 수천 개가 한꺼번에 돈다) */
.chunk { opacity: 0; animation: chunk 0.4s ease-out forwards; animation-delay: calc(var(--index) * var(--step)); }
@keyframes chunk { to { opacity: 1; } }
@keyframes letter { 0% { opacity: 0; transform: translateY(4px); filter: blur(4px); } 100% { opacity: 1; transform: none; filter: none; } }
.appear .face, .appear .shadow > .head { animation: head-in 0.6s var(--soft) both; }
.appear .liquid > .head { animation: head-in 0.6s var(--soft) both, morph 9s ease-in-out 0.6s infinite; animation-play-state: running, var(--loop); }
.appear .neck { animation: neck-in 0.5s ease-out 0.5s both, neck 6s ease-in-out 1s infinite; animation-play-state: running, var(--loop); }
.appear .bubble { animation: pour 0.8s var(--soft) 0.22s both; }
.appear .content { animation: content-in 0.45s ease-out 0.7s both; }
.appear .letter, .appear .chunk { animation-delay: calc(0.7s + var(--index) * var(--step)); }
@keyframes head-in { 0% { transform: scale(0.2); opacity: 0; } 55% { opacity: 1; } 100% { transform: none; opacity: 1; } }
@keyframes neck-in { 0% { opacity: 0; } 100% { opacity: 1; } }
@keyframes pour {
  0% { right: calc(100% - 100px); top: 24px; bottom: 24px; opacity: 0; }
  12% { opacity: 1; }
  55% { top: 0; bottom: 0; }
  100% { right: 0; top: 0; bottom: 0; opacity: 1; }
}
@keyframes content-in { 0% { opacity: 0; transform: translateY(3px); } 100% { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; transition: none !important; } .letter, .chunk { opacity: 1; } }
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
<div class="text"><div class="top"><span id="name"></span><span id="status"></span></div><div id="heard" hidden><b>You</b><span id="heard-text"></span></div><div id="say"></div><div id="reply" hidden></div><div id="hint"></div></div>
<div class="side"><button type="button" id="stop" hidden>Stop</button></div>
</div>
</div>
<script>
let count = 0
/** 지금 보이는 하는 일·대답. 아직 그린 적 없으면 null */
let shown = null
const byId = (id) => document.getElementById(id)
const card = byId('card')
byId('stop').addEventListener('click', () => { document.title = 'pray-screen:' + (++count) + ':stop' })
/** 글자마다 나눠 차례로 나타나게 한다 (낱말은 묶어 줄바꿈이 낱말 사이에서만 나게). 긴 글은 80묶음까지만. 어느 쪽이든 0.62초 안에 다 시작한다 */
function fill(target, text) {
  target.textContent = ''
  target.hidden = !text
  let index = 0
  if (text.length > 160) {
    const words = text.match(/\\S+\\s*/g)
    const size = Math.ceil(words.length / 80)
    target.style.setProperty('--step', 620 / 80 + 'ms')
    for (let start = 0; start < words.length; start += size) {
      const span = document.createElement('span')
      span.className = 'chunk'
      span.style.setProperty('--index', index++)
      span.textContent = words.slice(start, start + size).join('')
      target.append(span)
    }
    return
  }
  target.style.setProperty('--step', Math.min(24, 620 / Math.max(1, text.length)) + 'ms')
  text.split(/(\\s)/).forEach((word, wordIndex) => {
    if (wordIndex % 2 === 1) return target.append(word)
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
    target.append(box)
  })
}
/** 글을 height 안에 드는 줄까지만 남긴다 (끝은 …) */
function cut(target, height) {
  target.classList.add('cut')
  target.style.webkitLineClamp = Math.max(1, Math.floor(height / parseFloat(getComputedStyle(target).lineHeight)))
}
/** 글에 맞는 카드 폭을 고르고, 최대 높이를 넘으면 자른다: 최대 높이의 1/3 을 넘는 내 말 → 대답의 끝 → 하는 일 */
function fit(steps) {
  const texts = ['heard', 'reply', 'say'].map(byId)
  for (const text of texts) {
    text.classList.remove('cut')
    text.style.webkitLineClamp = ''
  }
  for (const step of steps) {
    card.style.setProperty('--width', step.width + 'px')
    if (card.offsetHeight <= step.upTo) return
  }
  const max = steps[steps.length - 1].upTo
  for (const text of texts) {
    const over = card.offsetHeight - max
    if (over <= 0) return
    const least = text.id === 'heard' ? max / 3 : 0
    if (text.offsetHeight > least) cut(text, Math.max(least, text.offsetHeight - over))
  }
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
async function show(view, steps) {
  card.classList.toggle('thinking', view.isThinking)
  card.classList.toggle('done', !view.hasStop)
  card.classList.toggle('still', view.isStill)
  byId('name').textContent = view.name
  byId('status').textContent = view.status
  byId('hint').textContent = view.hint
  byId('hint').hidden = !view.hint
  byId('stop').hidden = !view.hasStop
  byId('check').hidden = !view.hasCheck
  const next = { say: view.body, reply: view.said }
  const before = shown
  const changed = Object.keys(next).filter((id) => next[id] !== before?.[id])
  const fading = changed.filter((id) => before?.[id])
  shown = next
  if (fading.length > 0) {
    for (const id of fading) byId(id).classList.add('out')
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  byId('heard-text').textContent = view.heard
  byId('heard').hidden = !view.heard
  for (const id of changed) {
    fill(byId(id), next[id])
    byId(id).classList.remove('out')
  }
  if (before && changed.some((id) => next[id])) nod()
  fit(steps)
  // offset 값은 나타나는 움직임·hover 확대의 영향을 받지 않는다 (Stop 의 기준은 카드와 같은 자리의 .content)
  const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = byId('stop')
  return {
    width: card.offsetWidth,
    height: Math.ceil(card.getBoundingClientRect().height),
    stop: view.hasStop ? { x: offsetLeft + ${CARD_ROOM}, y: offsetTop + ${CARD_ROOM}, width: offsetWidth, height: offsetHeight } : null,
  }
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
