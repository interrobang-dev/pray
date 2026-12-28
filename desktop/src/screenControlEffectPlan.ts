/**
 * PC 조작 모드의 전체 화면 효과(screenControlEffect.ts)의 순수 부분: 조준 틀이 모일 자리, 페이지 HTML.
 * 켜기 2.1초: 가운데 선 → 기울어진 띠 → "I HAVE CONTROL" → 네 모서리 조준 틀이 카드 자리로 모임. 끄기 1.5초: 틀이 풀려 나가며 "YOU HAVE CONTROL".
 * 모드 중에는 화면 가장자리에 움직이지 않는 옅은 빛만 남는다 (오래 떠 있는 전체 화면 창이라 계속 그리지 않게)
 */
import { colorsCss, DIALOG_LOOK, escapeHtml, type DialogTheme } from './confirmHtml'
import { CSP, GLOW_VARS } from './screenControlPlan'
import type { Rect } from './toastPlan'

/** 켜기 효과가 시작한 뒤 카드가 뜨기까지 (ms) — 조준 틀이 카드 자리에 모이는 때 */
export const CARD_DELAY_MS = 1750
/** 끄기 효과가 다 끝나 창을 닫기까지 (ms) */
export const EXIT_MS = 1600

/** 조준 틀과 카드 사이 */
const LOCK_GAP = 10

export interface EffectLayout {
  /** 카드를 두른 조준 틀 (CSS inset) */
  lock: string
  /** 모였을 때 모서리 하나의 크기 (px). 위아래 모서리가 닿지 않게 틀 높이를 따른다 */
  corner: number
  /** 글자가 줄어들며 옮겨 가는 거리: 화면 가운데 → 카드 가운데 (px) */
  titleShift: number
}

/** 카드 자리(화면 좌표)와 효과 창 자리 → 페이지 안의 값 */
export function effectLayoutOf(card: Rect, screen: Rect): EffectLayout {
  const top = card.y - screen.y - LOCK_GAP
  const left = card.x - screen.x - LOCK_GAP
  const height = card.height + LOCK_GAP * 2
  const right = screen.width - left - (card.width + LOCK_GAP * 2)
  const bottom = screen.height - top - height
  return {
    lock: [top, right, bottom, left].map((value) => `${value}px`).join(' '),
    corner: Math.round(height * 0.38),
    titleShift: Math.round(top + height / 2 - screen.height / 2),
  }
}

const lettersOf = (text: string): string => [...text].map((letter, index) => `<span class="l" style="--i:${index}">${letter === ' ' ? '&nbsp;' : letter}</span>`).join('')

/**
 * 페이지. `enter(layout)`·`exit(layout)`·`glow()` 로 움직인다. enter·exit 는 움직임을 보였는지를 돌려준다 (움직임 줄이기 설정이면 false).
 * 시안(900px 화면)의 px 값은 화면 폭에 맞춰 늘린다 (`--u` = 시안의 1px)
 */
export function effectHtml(page: { theme: DialogTheme | null; fontCss: string; name: string }): string {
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
html, body { margin: 0; background: transparent; overflow: hidden; }
body { font-family: ${DIALOG_LOOK.fontFamily}; line-height: 1.5; user-select: none; }
#root { position: fixed; inset: 0; container-type: size; }
.fx {
  ${GLOW_VARS}
  --soft: cubic-bezier(0.22, 0.9, 0.28, 1.06);
  --u: calc(100cqw / 900); --fs: 5cqw; --bh: 25cqh; --size: 3.6cqw; --glow: 0.7;
  position: absolute; inset: 0;
}
.fx > * { opacity: 0; }
.dim { position: absolute; inset: 0; background: radial-gradient(ellipse at center, rgba(8, 10, 14, 0.4), rgba(8, 10, 14, 0.78)); }
.band {
  position: absolute; left: -5%; right: -5%; top: 50%; height: var(--bh); margin-top: calc(var(--bh) / -2); transform: skewY(-3deg);
  background: linear-gradient(90deg, rgba(10, 12, 16, 0.9), rgba(18, 22, 30, 0.8)); overflow: hidden;
}
.band::before, .band::after {
  content: ''; position: absolute; left: 0; right: 0; height: calc(var(--u) * 3); background: linear-gradient(90deg, var(--accent), var(--g2), var(--g3), var(--g2));
  box-shadow: 0 0 calc(var(--u) * 18) var(--g2);
}
.band::before { top: 0; } .band::after { bottom: 0; }
.streak {
  position: absolute; inset: 0 calc(var(--u) * -300) 0 0;
  background: repeating-linear-gradient(90deg, transparent 0 calc(var(--u) * 70), rgba(255, 255, 255, 0.045) calc(var(--u) * 70) calc(var(--u) * 150), transparent calc(var(--u) * 150) calc(var(--u) * 300));
}
.enter .streak, .exit .streak { animation: streak 0.5s linear infinite; }
@keyframes streak { from { transform: translateX(calc(var(--u) * -300)); } to { transform: none; } }
.titles { position: absolute; inset: 0; display: grid; place-items: center; text-align: center; opacity: 1; }
.titles > * { grid-area: 1 / 1; opacity: 0; }
.tilt { transform: rotate(-3deg); }
.sub { font-size: max(9px, calc(var(--fs) * 0.25)); letter-spacing: 0.5em; margin-right: -0.5em; font-weight: 600; color: color-mix(in srgb, var(--g2) 60%, #fff); margin-bottom: 0.9em; }
.title { font-size: var(--fs); font-weight: 800; font-style: italic; letter-spacing: 0.2em; margin-right: -0.2em; line-height: 1; white-space: nowrap; color: #fff; }
.t-in .title { filter: drop-shadow(0 0 calc(var(--u) * 14) color-mix(in srgb, var(--g2) 65%, transparent)); }
.t-in .l { background: linear-gradient(180deg, #fff 30%, color-mix(in srgb, var(--g2) 60%, #fff)); -webkit-background-clip: text; background-clip: text; color: transparent; }
.l { display: inline-block; }
.t-out .title { font-size: calc(var(--fs) * 0.86); }
.rule { height: calc(var(--u) * 2); width: 64%; margin: 0.9em auto 0; background: linear-gradient(90deg, transparent, var(--g2), transparent); transform: scaleX(0); }
.frame { position: absolute; inset: 4%; }
.frame i { position: absolute; width: var(--size); height: var(--size); border: calc(var(--u) * 3) solid color-mix(in srgb, var(--g2) 80%, #fff); filter: drop-shadow(0 0 8px var(--g2)); }
.frame i:nth-child(1) { left: 0; top: 0; border-right-style: none; border-bottom-style: none; }
.frame i:nth-child(2) { right: 0; top: 0; border-left-style: none; border-bottom-style: none; }
.frame i:nth-child(3) { left: 0; bottom: 0; border-right-style: none; border-top-style: none; }
.frame i:nth-child(4) { right: 0; bottom: 0; border-left-style: none; border-top-style: none; }
.edge { position: absolute; inset: 0; box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--g2) 75%, transparent), inset 0 0 calc(var(--u) * 30) color-mix(in srgb, var(--accent) 50%, transparent); }
.on .edge { opacity: var(--glow); }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes glow-in { from { opacity: 0; } to { opacity: var(--glow); } }

.enter .dim { animation: dim-in 2.1s ease both; }
@keyframes dim-in { 0% { opacity: 0; } 14% { opacity: 1; } 72% { opacity: 1; } 100% { opacity: 0; } }
.enter .band { animation: band-in 2.1s cubic-bezier(0.7, 0, 0.2, 1) both; }
@keyframes band-in {
  0% { opacity: 1; clip-path: inset(49% 100% 49% 0); }
  15% { clip-path: inset(49% 0 49% 0); }
  28% { clip-path: inset(0 0 0 0); }
  72% { clip-path: inset(0 0 0 0); }
  86% { clip-path: inset(49% 0 49% 0); }
  100% { opacity: 1; clip-path: inset(49% 0 49% 100%); }
}
.enter .t-in { animation: t-in 2.1s ease-in both; }
@keyframes t-in {
  0%, 20% { opacity: 0; transform: none; }
  24% { opacity: 1; }
  72% { opacity: 1; transform: none; }
  90%, 100% { opacity: 0; transform: translateY(var(--ty)) scale(0.3); }
}
.enter .t-in .l { animation: l-in 0.55s cubic-bezier(0.2, 0.9, 0.25, 1.1) both; animation-delay: calc(0.5s + var(--i) * 30ms); }
@keyframes l-in { 0% { opacity: 0; transform: translateX(1.2em) skewX(-20deg); } 100% { opacity: 1; transform: none; } }
.enter .t-in .sub { animation: fade 0.4s ease-out 0.55s both; }
.enter .t-in .rule { animation: rule 0.5s var(--soft) 0.85s both; }
@keyframes rule { to { transform: scaleX(1); } }
.enter .frame { animation: frame-in 2.1s cubic-bezier(0.2, 0.9, 0.25, 1) both; }
@keyframes frame-in {
  0%, 10% { inset: -8%; opacity: 0; }
  32% { inset: 4%; opacity: 1; }
  38% { inset: 5%; }
  44% { inset: 4%; }
  72% { inset: 4%; opacity: 1; }
  90% { inset: var(--lock); opacity: 1; }
  100% { inset: var(--lock); opacity: 0; }
}
.enter .frame i { animation: corner-in 2.1s cubic-bezier(0.2, 0.9, 0.25, 1) both; }
@keyframes corner-in {
  0%, 72% { width: var(--size); height: var(--size); border-width: calc(var(--u) * 3); }
  90%, 100% { width: var(--corner); height: var(--corner); border-width: 3px; }
}
.enter .edge { animation: glow-in 0.6s ease-out 1.7s both; }

.exit .dim { animation: dim-out 1.5s ease both; }
@keyframes dim-out { 0% { opacity: 0; } 20% { opacity: 0.75; } 68% { opacity: 0.75; } 100% { opacity: 0; } }
.exit .band { animation: band-out 1.5s cubic-bezier(0.7, 0, 0.2, 1) both; }
@keyframes band-out {
  0% { opacity: 1; clip-path: inset(49% 0 49% 100%); }
  14% { clip-path: inset(49% 0 49% 0); }
  26% { clip-path: inset(0 0 0 0); }
  70% { clip-path: inset(0 0 0 0); }
  84% { clip-path: inset(49% 0 49% 0); }
  100% { opacity: 1; clip-path: inset(49% 100% 49% 0); }
}
.exit .t-out { animation: t-out 1.5s ease both; }
@keyframes t-out { 0%, 20% { opacity: 0; } 26% { opacity: 1; transform: none; } 70% { opacity: 1; transform: none; } 84% { opacity: 0; transform: scale(1.06); } 100% { opacity: 0; } }
.exit .t-out .l { animation: l-out 0.45s cubic-bezier(0.2, 0.9, 0.25, 1.1) both; animation-delay: calc(0.36s + var(--i) * 22ms); }
@keyframes l-out { 0% { opacity: 0; transform: translateX(-1.2em) skewX(20deg); } 100% { opacity: 1; transform: none; } }
.exit .t-out .sub { animation: fade 0.3s ease-out 0.4s both; }
.exit .frame { animation: frame-out 1.5s cubic-bezier(0.2, 0.9, 0.25, 1) both; }
@keyframes frame-out {
  0% { inset: var(--lock); opacity: 1; }
  30% { inset: 4%; opacity: 1; }
  66% { inset: 4%; opacity: 1; }
  100% { inset: -8%; opacity: 0; }
}
.exit .frame i { animation: corner-out 1.5s cubic-bezier(0.2, 0.9, 0.25, 1) both; }
@keyframes corner-out {
  0% { width: var(--corner); height: var(--corner); border-width: 3px; }
  30%, 100% { width: var(--size); height: var(--size); border-width: calc(var(--u) * 3); }
}
.exit .edge { animation: glow-in 0.4s ease-in reverse both; }

@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; } }
</style>
</head>
<body>
<div id="root"><div class="fx" id="fx">
<div class="dim"></div>
<div class="band"><div class="streak"></div></div>
<div class="titles">
<div class="t-in"><div class="tilt"><div class="sub">${escapeHtml(page.name.toUpperCase())} · PC CONTROL</div><div class="title">${lettersOf('I HAVE CONTROL')}</div><div class="rule"></div></div></div>
<div class="t-out"><div class="tilt"><div class="sub">PC CONTROL OFF</div><div class="title">${lettersOf('YOU HAVE CONTROL')}</div></div></div>
</div>
<div class="frame"><i></i><i></i><i></i><i></i></div>
<div class="edge"></div>
</div></div>
<script>
const root = document.getElementById('root')
const fx = document.getElementById('fx')
let timer = 0
function play(name, layout) {
  clearTimeout(timer)
  fx.style.setProperty('--lock', layout.lock)
  fx.style.setProperty('--corner', layout.corner + 'px')
  fx.style.setProperty('--ty', layout.titleShift + 'px')
  root.className = name
  return !matchMedia('(prefers-reduced-motion: reduce)').matches
}
function glow() { root.className = 'on' }
function enter(layout) {
  const isMoving = play('enter', layout)
  if (isMoving) timer = setTimeout(glow, 2500)
  else glow()
  return isMoving
}
function exit(layout) { return play('exit', layout) }
</script>
</body>
</html>`
}
