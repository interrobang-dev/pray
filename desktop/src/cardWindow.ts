/**
 * 포커스를 빼앗지 않는 작은 카드 창 (Pray 토스트 prayToast.ts·PC 조작 표시 screenControlCard.ts 가 같이 쓴다).
 * focusable false(WS_EX_NOACTIVATE) + showInactive 로 띄우고, skipTaskbar(도구 창)라 작업 표시줄·Alt+Tab 에 없고, 늘 위다
 */
import { BrowserWindow, screen } from 'electron'
import type { Rect } from './toastPlan'

const WM_MOUSEACTIVATE = 0x0021
const WM_LBUTTONDOWN = 0x0201

/** isTransparent: 네모가 아닌 카드(PC 조작 표시)용 투명 창. Windows 가 그리는 모서리·그림자·테두리가 없다 */
export function createCardWindow(options: { width: number; backgroundColor?: string; isTransparent?: boolean; onSwallowedClick: () => void }): BrowserWindow {
  const win = new BrowserWindow({
    width: options.width,
    height: 80,
    useContentSize: true,
    frame: false,
    // 확인 창과 같이: resizable 을 끄면 Windows 11 둥근 모서리·그림자가 없어진다. 크기는 setCardBounds 가 묶는다
    resizable: !options.isTransparent,
    ...(options.isTransparent ? { transparent: true, hasShadow: false, thickFrame: false } : {}),
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // 누르거나 띄워도 활성 창이 되지 않는다 (Windows 는 skipTaskbar 도 따라온다 — 도구 창이라 Alt+Tab 에 없다)
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'Pray',
    backgroundColor: options.backgroundColor,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  win.setAlwaysOnTop(true, 'pop-up-menu')
  // 활성화하지 않는 창은 바깥 창(HWND)에 닿은 클릭을 Windows 에 "버려라"(MA_NOACTIVATEANDEAT)로 답한다. 평소에는 그 위의 웹 화면용 자식 창이
  // 먼저 받아 문제없지만, 자식 창이 빠지거나 가려진 동안은 본문도 × 도 안 눌린다. 이 메시지는 버려질 클릭에만 바깥 창으로 온다 — 대신 누른다
  win.hookWindowMessage(WM_MOUSEACTIVATE, (_wParam, lParam) => {
    if (lParam.readUInt16LE(2) !== WM_LBUTTONDOWN) return
    clickAtCursor(win)
    options.onSwallowedClick()
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return win
}

/** 커서 아래의 것을 페이지 안에서 누른다 (Windows 가 버린 클릭 대신) */
function clickAtCursor(win: BrowserWindow): void {
  const point = screen.getCursorScreenPoint()
  const bounds = win.getContentBounds()
  win.webContents
    .executeJavaScript(`document.elementFromPoint(${point.x - bounds.x}, ${point.y - bounds.y})?.click()`)
    .catch((error: unknown) => console.warn(`토스트의 버려진 클릭을 못 전했다: ${String(error)}`))
}

/** resizable 창이라 최소·최대 크기로 묶어 둔다 — 바꾸기 전에 풀고 다시 묶는다 */
export function setCardBounds(win: BrowserWindow, rect: Rect): void {
  win.setMinimumSize(1, 1)
  win.setMaximumSize(10_000, 10_000)
  win.setBounds(rect)
  win.setMinimumSize(rect.width, rect.height)
  win.setMaximumSize(rect.width, rect.height)
}

export function destroyCard(win: BrowserWindow): void {
  try {
    if (!win.isDestroyed()) win.destroy()
  } catch (error) {
    console.warn(`토스트 창을 못 닫았다: ${String(error)}`)
  }
}
