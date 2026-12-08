/**
 * 트레이 확인·오류 창(Quit·Restart host·Restart Pray·Update, 오류 알림)의 HTML. 웹 확인 창(web/src/Dialog.tsx)과 같은 모양이다.
 * 트레이 창이 숨겨져 있거나 서버가 꺼져 있어도 떠야 해서 서버 페이지가 아니라 트레이가 만든 글을 data URL 로 넣는다.
 * 답은 document.title 을 `pray-confirm:yes|no` 로 바꿔 알린다 (preload·Node 권한 없이 받으려고. confirmDialog.ts 가 page-title-updated 로 읽는다)
 */

/**
 * 웹 style.css Default 팔레트의 값 사본 (confirmHtml.test.ts 가 같은지 본다 — 같이 고친다). 트레이 창 화면을 못 읽을 때만 쓴다.
 * 강조 hover 말고 강조·빨강은 다크에서도 같은 값이다
 */
export const CONFIRM_COLORS = {
  light: { panel: '#ffffff', text: '#2b2f3a', muted: '#7a7f8e', surface2: '#eceef3', surface3: '#e2e4eb', accentHover: '#388c43' },
  dark: { panel: '#1f2228', text: '#e3e5ea', muted: '#9aa0ad', surface2: '#2c3039', surface3: '#373c46', accentHover: '#47a854' },
  accent: '#3f9c4b',
  onAccent: '#ffffff',
  redFill: '#c84a3f',
  onRed: '#ffffff',
} as const

/** 웹 Dialog 모양 값 (style.css `.modal`·`.modal-title > b`·`.dialog-actions button`). 웹 Dialog 기본 모양을 바꾸면 여기를 맞춘다 */
export const DIALOG_LOOK = {
  /** 창 폭 (웹 .modal 360px 보다 넓다 — 경로·오류 글이 길어서) */
  width: 400,
  padding: 20,
  gap: 14,
  /** 본문 글자 (웹 :root 14px × 글자 크기) */
  fontSize: 14,
  /** 제목 글자 (웹 .modal-title > b 15px × 글자 크기) */
  titleSize: 15,
  buttonPadding: '7px 16px',
  /** 웹 본문 글꼴 (Pretendard 는 웹 빌드의 글꼴 파일을 찾았을 때만 — dialogFontCss) */
  fontFamily: "'Pretendard Variable', Pretendard, 'Segoe UI', 'Malgun Gothic', system-ui, sans-serif",
} as const

/** 트레이 창 화면에서 읽은 지금 색 (모두 #rrggbb) — 고른 팔레트·강조색·모드를 그대로 따른다. 웹 style.css 변수 이름 그대로 */
export interface DialogTheme {
  panel: string
  text: string
  muted: string
  surface2: string
  surface3: string
  accent: string
  accentHover: string
  onAccent: string
  redFill: string
  onRed: string
  /** 웹 본문 글자 크기 px (글자 크기 설정 Small 13·Default 14·Large 15) */
  fontSize: number
}

/** DialogTheme 키 → 웹 CSS 변수 이름 */
export const THEME_VARS: Record<Exclude<keyof DialogTheme, 'fontSize'>, string> = {
  panel: '--panel',
  text: '--text',
  muted: '--muted',
  surface2: '--surface-2',
  surface3: '--surface-3',
  accent: '--accent',
  accentHover: '--accent-hover',
  onAccent: '--on-accent',
  redFill: '--red-fill',
  onRed: '--on-red',
}

export const CONFIRM_TITLE_PREFIX = 'pray-confirm:'

export interface ConfirmContent {
  /** 굵은 제목 한 줄 ("Restart Pray?") */
  title: string
  /** 회색 설명 (줄바꿈 유지) */
  message: string
  /** 확인 버튼 글자 ("Restart"). 오류 창은 "OK" */
  confirmLabel: string
  /** 제목 왼쪽 Pray 마크 (data:image/png URL). 빈 글이면 그림 없음 */
  iconDataUrl: string
  /** true 면 오류·알림 창: [OK] 하나(강조색 기본 버튼), 처음 포커스 OK, Enter·Esc 로 닫는다. 아니면 [Cancel] [빨강 확인] */
  isAlert?: boolean
  /** 트레이 창에서 읽은 색. 없으면 CONFIRM_COLORS + Windows 라이트·다크(prefers-color-scheme) */
  theme?: DialogTheme | null
  /** 웹 본문 글꼴 @font-face 규칙 (dialogFontCss). 없으면 Segoe UI·맑은 고딕 */
  fontCss?: string
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** 창 제목 → 답. 확인 창이 정한 꼴이 아니면 null (처음 <title> 등) */
export function confirmAnswerOf(title: string): boolean | null {
  if (title === `${CONFIRM_TITLE_PREFIX}yes`) return true
  if (title === `${CONFIRM_TITLE_PREFIX}no`) return false
  return null
}

const isHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)

/** 트레이 창이 돌려준 값 → DialogTheme. 색이 하나라도 #rrggbb 가 아니거나 글자 크기가 이상하면 null (HTML 에 그대로 넣으므로 꼴만 받는다) */
export function parseDialogTheme(value: unknown): DialogTheme | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const theme: Partial<DialogTheme> = {}
  for (const key of Object.keys(THEME_VARS) as (keyof typeof THEME_VARS)[]) {
    const color = record[key]
    if (!isHex(color)) return null
    theme[key] = color
  }
  const fontSize = record.fontSize
  if (typeof fontSize !== 'number' || !Number.isFinite(fontSize) || fontSize < 10 || fontSize > 24) return null
  return { ...(theme as Omit<DialogTheme, 'fontSize'>), fontSize }
}

/**
 * 트레이 창에서 돌릴 스크립트: 웹 :root 변수의 지금 색을 #rrggbb 로, 본문 글자 크기를 px 로 돌려준다. Pray 화면이 아니면(--panel 없음) null.
 * 변수 값은 color-mix(…) 같은 꼴일 수 있어 칠해 본 계산 색을 canvas 픽셀로 읽는다 (titleBar.ts symbolColorScript 와 같은 방법)
 */
export function themeScript(): string {
  return `(() => {
  const root = document.documentElement
  if (!document.body || !getComputedStyle(root).getPropertyValue('--panel').trim()) return null
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const probe = document.createElement('span')
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const hex = (name) => {
    probe.style.color = '#000000'
    probe.style.color = 'var(' + name + ')'
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = '#000000'
    context.fillStyle = getComputedStyle(probe).color
    context.fillRect(0, 0, 1, 1)
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data
    return '#' + [r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')
  }
  const vars = ${JSON.stringify(THEME_VARS)}
  const theme = {}
  for (const key of Object.keys(vars)) theme[key] = hex(vars[key])
  probe.remove()
  theme.fontSize = parseFloat(getComputedStyle(root).fontSize)
  return theme
})()`
}

/**
 * 웹 빌드 CSS 에서 Pretendard Variable 의 @font-face 규칙만 꺼내 글꼴 파일 주소를 `assetsUrl`(웹 빌드 assets 폴더의 file:// URL, 끝 / 포함) 아래로 바꾼다.
 * 규칙이 없으면 빈 글 (dev 빌드·글꼴을 바꾼 빌드면 Segoe UI 로 그린다)
 */
export function fontFaceCss(css: string, assetsUrl: string): string {
  const rules = css.match(/@font-face\s*\{[^}]*\}/g) ?? []
  return rules
    .filter((rule) => /font-family:\s*["']?Pretendard Variable/.test(rule))
    .map((rule) => rule.replace(/url\(\s*["']?\/assets\/([^"')]+)["']?\s*\)/g, (_, file: string) => `url("${assetsUrl}${encodeURI(file)}")`))
    // 바꾸지 못한 /… 주소가 남은 규칙은 뺀다 (data URL 창에서는 못 읽는다)
    .filter((rule) => !/url\(\s*["']?\//.test(rule))
    .join('\n')
}

/**
 * 키: 확인 창은 처음 포커스 Cancel(위험한 동작이라 Enter 한 번에 실행되지 않게 — 웹 isDanger 와 같다), Esc = 취소,
 * Enter = 포커스한 버튼(브라우저 기본 동작), Tab·Shift+Tab 은 두 버튼 사이를 돈다.
 * 오류 창은 [OK] 하나에 처음 포커스, Enter·Esc 가 닫는다. 빈 곳을 끌면 창이 움직인다
 */
export function confirmHtml(content: ConfirmContent): string {
  const theme = content.theme ?? null
  const fontSize = theme?.fontSize ?? DIALOG_LOOK.fontSize
  const titleSize = Math.round(((DIALOG_LOOK.titleSize * fontSize) / DIALOG_LOOK.fontSize) * 100) / 100
  const colors = colorsCss(theme)
  const icon = content.iconDataUrl ? `<img class="mark" src="${escapeHtml(content.iconDataUrl)}" alt="" draggable="false">` : ''
  const isAlert = content.isAlert === true
  const buttons = isAlert
    ? `<button type="button" id="confirm" class="primary">${escapeHtml(content.confirmLabel)}</button>`
    : `<button type="button" id="cancel">Cancel</button>
<button type="button" id="confirm" class="danger">${escapeHtml(content.confirmLabel)}</button>`
  const keys = isAlert
    ? `confirm.addEventListener('click', () => answer(true))
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); answer(false) }
  else if (event.key === 'Tab') { event.preventDefault(); confirm.focus() }
})
confirm.focus()`
    : `const cancel = document.getElementById('cancel')
cancel.addEventListener('click', () => answer(false))
confirm.addEventListener('click', () => answer(true))
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { event.preventDefault(); answer(false) }
  else if (event.key === 'Tab') { event.preventDefault(); (document.activeElement === cancel ? confirm : cancel).focus() }
})
cancel.focus()`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Pray</title>
<style>
${content.fontCss ?? ''}
${colors}
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--panel); color: var(--text); }
body {
  font-family: ${DIALOG_LOOK.fontFamily};
  font-size: ${fontSize}px; line-height: 1.5;
  padding: ${DIALOG_LOOK.padding}px;
  display: flex; flex-direction: column; gap: ${DIALOG_LOOK.gap}px;
  user-select: none; -webkit-app-region: drag;
}
.head { display: flex; align-items: center; gap: 10px; }
.mark { width: 20px; height: 20px; flex: none; }
.title { margin: 0; font-size: ${titleSize}px; font-weight: 650; line-height: 1.4; }
.message { margin: 0; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; -webkit-app-region: no-drag; cursor: text; }
.actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px; }
button {
  -webkit-app-region: no-drag;
  font: inherit; color: var(--text); background: var(--surface-2);
  border: 1px solid transparent; border-radius: 999px; padding: ${DIALOG_LOOK.buttonPadding}; cursor: pointer;
  transition: background-color 0.12s;
}
button:hover { background: var(--surface-3); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
button.primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
button.primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
button.danger { background: var(--red-fill); color: var(--on-red); border-color: var(--red-fill); }
button.danger:focus-visible { outline-color: var(--red-fill); }
</style>
</head>
<body>
<div class="head">${icon}<h1 class="title">${escapeHtml(content.title)}</h1></div>
<p class="message">${escapeHtml(content.message)}</p>
<div class="actions">
${buttons}
</div>
<script>
const confirm = document.getElementById('confirm')
const answer = (isYes) => { document.title = '${CONFIRM_TITLE_PREFIX}' + (isYes ? 'yes' : 'no') }
${keys}
</script>
</body>
</html>`
}

/**
 * 창 페이지의 `:root` 색 변수 (웹 style.css 이름 그대로). 트레이 창에서 읽은 색이면 모드도 그 화면 것이라 Windows 라이트·다크를 따르지 않고,
 * 없으면 Default 팔레트 사본 + Windows 라이트·다크(prefers-color-scheme). 확인 창과 Pray 토스트가 같이 쓴다
 */
export function colorsCss(theme: DialogTheme | null): string {
  const { light, dark } = CONFIRM_COLORS
  return theme
    ? `:root {
  color-scheme: ${isDarkPanel(theme.panel) ? 'dark' : 'light'};
  ${varsOf(theme)}
}`
    : `:root {
  color-scheme: light dark;
  ${varsOf({ ...light, ...shared() })}
}
@media (prefers-color-scheme: dark) {
  :root { ${varsOf({ ...dark, ...shared() })} }
}`
}

function shared() {
  const { accent, onAccent, redFill, onRed } = CONFIRM_COLORS
  return { accent, onAccent, redFill, onRed }
}

function varsOf(colors: Omit<DialogTheme, 'fontSize'>): string {
  return (Object.keys(THEME_VARS) as (keyof typeof THEME_VARS)[]).map((key) => `${THEME_VARS[key]}: ${colors[key]};`).join(' ')
}

/** 면 색이 어두운지 (스크롤바·선택 색 같은 브라우저 기본 색을 맞추려고) */
function isDarkPanel(hex: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128
}
