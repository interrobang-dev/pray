import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, nativeTheme } from 'electron'
import { appIconPng } from './icon'
import { CONFIRM_COLORS, DIALOG_LOOK, confirmAnswerOf, confirmHtml, fontFaceCss, parseDialogTheme, themeScript, type ConfirmContent, type DialogTheme } from './confirmHtml'

/** 트레이 창 화면에서 색을 읽는 데 기다리는 시간. 넘으면 기본 색으로 띄운다 (페이지가 멈춰 있어도 창은 떠야 한다) */
const THEME_TIMEOUT_MS = 500

let current: BrowserWindow | null = null
/** 오류 창은 하나씩 차례로 띄운다 (겹쳐 뜨지 않게, 하나도 버리지 않게) */
let errorQueue: Promise<void> = Promise.resolve()
/** 웹 빌드 폴더 (web/dist). 글꼴 파일을 여기서 읽는다 — main.ts 가 setDialogWebDist 로 정한다 */
let webDist: string | null = null
let fontCache: { dir: string; css: string } | null = null

export function setDialogWebDist(dir: string | null): void {
  webDist = dir
}

/**
 * 트레이 확인 창 (앱 모양. HTML·키 규칙은 confirmHtml.ts). 확인 = true, Cancel·Esc·창 닫기 = false.
 * 이미 하나가 떠 있으면 새로 띄우지 않고 그 창을 앞으로 가져온 뒤 이번 요청은 false (두 동작이 한 번의 확인으로 같이 실행되지 않게)
 */
export function confirmDialog(content: Pick<ConfirmContent, 'title' | 'message' | 'confirmLabel'>, parent: BrowserWindow | null): Promise<boolean> {
  if (current && !current.isDestroyed()) {
    current.show()
    current.focus()
    return Promise.resolve(false)
  }
  const opened = openDialog({ ...content, isAlert: false }, parent)
  current = opened.win
  return opened.answer.finally(() => {
    if (current === opened.win) current = null
  })
}

/**
 * 트레이 오류 창: 확인 창과 같은 모양에 [OK] 하나 (dialog.showErrorBox 대신). 닫히면(OK·Enter·Esc·창 닫기) 끝난다.
 * 앞 오류 창이 떠 있으면 닫힌 뒤에 뜬다. 앱 ready 전에는 BrowserWindow 를 못 만들어 쓸 수 없다 — 그때는 dialog.showErrorBox
 */
export function errorDialog(title: string, message: string, parent: BrowserWindow | null): Promise<void> {
  const shown = errorQueue.then(() => openDialog({ title, message, confirmLabel: 'OK', isAlert: true }, parent).answer).then(() => undefined)
  errorQueue = shown.catch(() => undefined)
  return shown
}

/**
 * 테두리 없는 작은 창을 늘 위·작업 표시줄 밖에 띄우고, 트레이 창이 보이면 그 가운데, 아니면 화면 가운데에 둔다. 높이는 내용에 맞춘다.
 * 색은 트레이 창 화면(parent)에서 읽은 지금 팔레트·모드, 못 읽으면 기본 사본 + Windows 라이트·다크
 */
function openDialog(content: Pick<ConfirmContent, 'title' | 'message' | 'confirmLabel' | 'isAlert'>, parent: BrowserWindow | null): { win: BrowserWindow; answer: Promise<boolean> } {
  const isDark = nativeTheme.shouldUseDarkColors
  const win = new BrowserWindow({
    width: DIALOG_LOOK.width,
    height: 180,
    useContentSize: true,
    frame: false,
    // resizable 을 끄면 Windows 가 창 테두리(WS_THICKFRAME)를 빼 Windows 11 둥근 모서리·그림자가 없어진다.
    // 그래서 켜 두고 최소·최대 크기로 크기를 묶는다 (setContentSize 뒤 다시 묶는다 — lockSize)
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'Pray',
    backgroundColor: isDark ? CONFIRM_COLORS.dark.panel : CONFIRM_COLORS.light.panel,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  const answer = new Promise<boolean>((resolve) => {
    let isDone = false
    const finish = (isYes: boolean) => {
      if (isDone) return
      isDone = true
      if (!win.isDestroyed()) win.destroy()
      resolve(isYes)
    }
    win.on('closed', () => finish(false))
    win.webContents.on('page-title-updated', (event, title) => {
      const answer = confirmAnswerOf(title)
      if (answer === null) return
      event.preventDefault()
      finish(answer)
    })
    // 이 창은 data URL 한 장만 보여 준다 — 다른 곳으로 가거나 새 창을 열지 않는다
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.once('did-finish-load', async () => {
      try {
        // body 는 내용 높이다 (documentElement.scrollHeight 는 창보다 작으면 창 높이를 준다)
        const height = Number(await win.webContents.executeJavaScript('document.body.getBoundingClientRect().height'))
        if (win.isDestroyed()) return
        if (Number.isFinite(height) && height > 0) win.setContentSize(DIALOG_LOOK.width, Math.ceil(height))
      } catch {
        // 높이를 못 재면 처음 크기 그대로 띄운다
      }
      if (win.isDestroyed()) return
      lockSize(win)
      placeOver(win, parent)
      win.show()
      win.focus()
    })
    void (async () => {
      const theme = await readTheme(parent)
      if (win.isDestroyed()) return
      if (theme) win.setBackgroundColor(theme.panel)
      const iconDataUrl = `data:image/png;base64,${appIconPng(40).toString('base64')}`
      const font = dialogFont()
      const html = confirmHtml({ ...content, iconDataUrl, theme, fontCss: font?.css ?? '' })
      // 글꼴 파일(file://)을 읽으려면 페이지가 file 출처여야 한다 — data URL 의 기준 주소를 웹 빌드 assets 폴더로 둔다
      await win
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, font ? { baseURLForDataURL: font.baseUrl } : {})
        .catch(() => undefined)
    })()
  })
  return { win, answer }
}

/** 트레이 창 화면의 지금 색·글자 크기. 창이 없거나 Pray 화면이 아니거나 늦으면 null (Pray 토스트도 쓴다) */
export async function readTheme(parent: BrowserWindow | null): Promise<DialogTheme | null> {
  if (!parent || parent.isDestroyed()) return null
  try {
    const value = await Promise.race([
      parent.webContents.executeJavaScript(themeScript()),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), THEME_TIMEOUT_MS)),
    ])
    return parseDialogTheme(value)
  } catch {
    return null
  }
}

/** 웹 빌드 CSS 의 Pretendard @font-face (글꼴 파일은 file:// 로). 웹 빌드가 없거나 규칙이 없으면 null — Segoe UI 로 그린다 (Pray 토스트도 쓴다) */
export function dialogFont(): { css: string; baseUrl: string } | null {
  if (!webDist) return null
  const assetsDir = join(webDist, 'assets')
  const baseUrl = `${pathToFileURL(assetsDir).href}/`
  if (fontCache?.dir !== webDist) {
    let css = ''
    try {
      for (const name of readdirSync(assetsDir)) {
        if (name.endsWith('.css')) css += fontFaceCss(readFileSync(join(assetsDir, name), 'utf8'), baseUrl)
      }
    } catch {
      css = ''
    }
    fontCache = { dir: webDist, css }
  }
  return fontCache.css ? { css: fontCache.css, baseUrl } : null
}

/** 내용 크기로 정한 창 크기를 묶는다 (resizable 이라 가장자리를 끌면 바뀌지 않게) */
function lockSize(win: BrowserWindow): void {
  const [width, height] = win.getSize()
  win.setMinimumSize(width, height)
  win.setMaximumSize(width, height)
}

/** 트레이 창이 보이면(최소화 아님) 그 가운데, 아니면 화면 가운데 */
function placeOver(win: BrowserWindow, parent: BrowserWindow | null): void {
  if (!parent || parent.isDestroyed() || !parent.isVisible() || parent.isMinimized()) {
    win.center()
    return
  }
  const outer = parent.getBounds()
  const [width, height] = win.getSize()
  win.setPosition(Math.round(outer.x + (outer.width - width) / 2), Math.round(outer.y + (outer.height - height) / 2))
}
