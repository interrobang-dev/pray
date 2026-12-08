/**
 * Pray 토스트 카드 한 장의 HTML (트레이 확인 창 confirmHtml.ts 와 같은 계열: 웹 팔레트 변수·Pretendard·data URL).
 * 세션 제목·본문은 claude·사람이 쓴 글이라 모두 escapeHtml 하고, CSP 로 스크립트는 이 페이지 안 글만·그림은 data: 만 읽는다.
 * 페이지는 document.title 을 `pray-toast:<번호>:<동작>` 으로 바꿔 알린다 (preload·Node 권한 없이. prayToast.ts 가 page-title-updated 로 읽는다)
 */
import { colorsCss, DIALOG_LOOK, escapeHtml, type DialogTheme } from './confirmHtml'
import type { SnoozeChoice } from './reminderNotice'
import type { ToastSize } from './notificationSettings'

export const TOAST_TITLE_PREFIX = 'pray-toast:'

export type ToastAction =
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'hover'; isOver: boolean }
  | { kind: 'done' }
  | { kind: 'snooze'; choice: SnoozeChoice }

const SNOOZE_CHOICES: { id: SnoozeChoice; label: string }[] = [
  { id: '10m', label: '10 min' },
  { id: '1h', label: '1 hour' },
  { id: 'tomorrow', label: 'Tomorrow 9:00' },
]

/** 창 제목 → 동작. 토스트가 정한 꼴이 아니면(처음 <title> 등) null */
export function toastActionOf(title: string): ToastAction | null {
  const match = /^pray-toast:\d+:([a-z0-9-]+)$/.exec(title)
  if (!match) return null
  const action = match[1]
  if (action === 'open' || action === 'close' || action === 'done') return { kind: action }
  if (action === 'hover-on' || action === 'hover-off') return { kind: 'hover', isOver: action === 'hover-on' }
  const choice = SNOOZE_CHOICES.find((each) => action === `snooze-${each.id}`)
  return choice ? { kind: 'snooze', choice: choice.id } : null
}

export interface ToastCard {
  title: string
  /** 본문 한 줄 (넘치면 … ). 묶음 카드는 lines 를 쓴다 */
  body: string
  /** 회색 줄 "팀 › 파트" (Standard 만). 빈 글이면 없음 */
  attribution: string
  /** 왼쪽 원 그림 (인물 머리·Pray 마크, data:image/png) */
  iconDataUrl: string
  /** 묶음 카드의 줄 (알림마다 한 줄) */
  lines?: string[]
  /** Reminders 버튼 (Snooze·Done) */
  hasReminderActions?: boolean
}

export interface ToastPage {
  card: ToastCard
  size: ToastSize
  /** 트레이 창에서 읽은 색. 없으면 Default 사본 + Windows 라이트·다크 */
  theme: DialogTheme | null
  /** Pretendard @font-face (없으면 Segoe UI) */
  fontCss: string
  /** 띄울 때 한 번 낼 소리 (file:// wav). null 이면 무음 */
  soundUrl: string | null
}

/** 묶음 카드에 줄로 보이는 상한. 넘으면 "+N more" */
export const MORE_LINES = 4

const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src file:; media-src file:"

function px(base: number, fontSize: number): number {
  return Math.round(((base * fontSize) / DIALOG_LOOK.fontSize) * 100) / 100
}

export function toastHtml(page: ToastPage): string {
  const { card, size, theme } = page
  const isCompact = size === 'compact'
  const fontSize = theme?.fontSize ?? DIALOG_LOOK.fontSize
  const icon = isCompact ? 32 : 44
  const lines = card.lines ?? null
  const shownLines = lines ? lines.slice(0, MORE_LINES) : []
  const hiddenCount = lines ? lines.length - shownLines.length : 0
  const body = lines
    ? `<ul class="lines">${shownLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}${hiddenCount > 0 ? `<li class="extra">+${hiddenCount} more</li>` : ''}</ul>`
    : card.body
      ? `<p class="body">${escapeHtml(card.body)}</p>`
      : ''
  const attribution = !isCompact && card.attribution ? `<p class="place">${escapeHtml(card.attribution)}</p>` : ''
  const actions = card.hasReminderActions
    ? `<div class="actions" id="actions">
<button type="button" data-send="done" class="primary">Done</button>
<button type="button" id="snooze">Snooze</button>
</div>
<div class="actions choices" id="choices">
${SNOOZE_CHOICES.map((choice) => `<button type="button" data-send="snooze-${choice.id}">${choice.label}</button>`).join('\n')}
<button type="button" id="back" aria-label="Back">←</button>
</div>`
    : ''
  const sound = page.soundUrl ? `<audio src="${escapeHtml(page.soundUrl)}" autoplay></audio>` : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>Pray</title>
<style>
${page.fontCss}
${colorsCss(theme)}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--panel); color: var(--text); overflow: hidden; }
body {
  font-family: ${DIALOG_LOOK.fontFamily};
  font-size: ${px(13, fontSize)}px; line-height: 1.4;
  user-select: none; cursor: pointer;
  border: 1px solid var(--surface-3);
}
.card { position: relative; display: flex; gap: ${isCompact ? 10 : 12}px; align-items: ${isCompact ? 'center' : 'flex-start'}; padding: ${isCompact ? '10px 12px' : '14px 14px 12px'}; }
.face { width: ${icon}px; height: ${icon}px; flex: none; border-radius: 50%; image-rendering: auto; }
.text { min-width: 0; flex: 1; padding-right: 18px; display: flex; flex-direction: column; gap: 2px; }
.title, .body, .place, .lines li { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.title { font-size: ${px(14, fontSize)}px; font-weight: 650; }
.body { color: var(--text); }
.place { color: var(--muted); font-size: ${px(12, fontSize)}px; margin-top: 2px; }
.lines { list-style: none; margin: 2px 0 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }
.lines .extra { color: var(--muted); }
.close {
  position: absolute; top: 6px; right: 6px; width: 22px; height: 22px; padding: 0;
  display: grid; place-items: center; border: 0; border-radius: 50%;
  font: inherit; font-size: 15px; line-height: 1; color: var(--muted); background: transparent; cursor: pointer;
}
.close:hover { background: var(--surface-2); color: var(--text); }
.actions { display: flex; gap: 6px; justify-content: flex-end; padding: 0 12px 12px; }
.choices { display: none; }
body.is-snoozing #actions { display: none; }
body.is-snoozing #choices { display: flex; }
.actions button {
  font: inherit; font-size: ${px(12, fontSize)}px; color: var(--text); background: var(--surface-2);
  border: 1px solid transparent; border-radius: 999px; padding: 4px 12px; cursor: pointer;
}
.actions button:hover { background: var(--surface-3); }
.actions button.primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.actions button.primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
</style>
</head>
<body>
<div class="card" id="card">
<img class="face" src="${escapeHtml(card.iconDataUrl)}" alt="" draggable="false">
<div class="text">
<p class="title">${escapeHtml(card.title)}</p>
${body}
${attribution}
</div>
<button type="button" class="close" data-send="close" aria-label="Close" title="Close">×</button>
</div>
${actions}
${sound}
<script>
let count = 0
const send = (action) => { document.title = '${TOAST_TITLE_PREFIX}' + (++count) + ':' + action }
document.documentElement.addEventListener('mouseenter', () => send('hover-on'))
document.documentElement.addEventListener('mouseleave', () => send('hover-off'))
document.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (!button) { send('open'); return }
  if (button.dataset.send) send(button.dataset.send)
  else if (button.id === 'snooze') document.body.classList.add('is-snoozing')
  else if (button.id === 'back') document.body.classList.remove('is-snoozing')
})
</script>
</body>
</html>`
}
