/**
 * 비서가 이 PC 를 조작하는 동안(server/src/screenControl.ts) 화면 위에 늘 떠 있는 표시와 멈춤 전역 단축키. 규칙·글자는 screenControlPlan.ts.
 * - 서버 상태는 GET 폴링으로 받는다. 전역 SSE `/api/events` 를 구독하면 서버가 트레이를 "열려 있는 화면" 으로 세어 비서의 세션 열기가 늘 성공으로 답한다
 * - 창은 화면 찍기에서 빠진다(setContentProtection = WDA_EXCLUDEFROMCAPTURE). 비서에게는 안 보이는 창이라 비서가 그 자리를 누르면 카드가 대신 눌린다 —
 *   그래서 Stop 버튼 위가 아니면 클릭이 뒤 창으로 지나가게 둔다
 * 실패는 로그만 남긴다 (트레이 프로세스가 죽으면 호스트·서버가 같이 내려간다)
 */
import { globalShortcut, screen, type BrowserWindow } from 'electron'
import { createCardWindow, destroyCard, setCardBounds } from './cardWindow'
import type { DialogTheme } from './confirmHtml'
import type { ToastPosition } from './notificationSettings'
import {
  CARD_WIDTH,
  cardHtml,
  cardPosition,
  cardViewOf,
  isInside,
  isStopTitle,
  modeAfterFailure,
  nextMode,
  parseScreenControl,
  pollDelay,
  STOP_SHORTCUT,
  windowRectOf,
  type CardMode,
} from './screenControlPlan'
import { layoutToasts, type Rect } from './toastPlan'

export interface ScreenControlCardDeps {
  serverUrl: string
  readTheme: () => Promise<DialogTheme | null>
  /** Pretendard @font-face 와 data URL 기준 주소 */
  page: () => { fontCss: string; baseUrl: string }
  /** 비서의 이름과 머리 그림 (설정에서 고른 인물). 던지지 않는다 */
  assistant: () => Promise<{ name: string; faceDataUrl: string }>
  toastPosition: () => ToastPosition
  onSwallowedClick: () => void
}

const REQUEST_TIMEOUT_MS = 3000
/** 커서가 Stop 버튼 위인지 보는 간격 */
const HOVER_CHECK_MS = 50

export class ScreenControlCard {
  private mode: CardMode = { kind: 'hidden' }
  private win: BrowserWindow | null = null
  private isShown = false
  private name = ''
  private cardHeight = 0
  private shownView = ''
  private shownBounds = ''
  /** Stop 버튼 자리 (페이지 기준). 없으면 null */
  private stopRect: Rect | null = null
  private isClickThrough = true
  private hoverTimer: NodeJS.Timeout | null = null
  private isClosed = false
  private isShortcutOn = false
  private isStopping = false
  private hasStopFailed = false
  /** Stop 답을 받을 때마다 늘린다 (그 전에 보낸 폴링의 늦은 답을 버린다) */
  private epoch = 0
  private drawing: Promise<void> = Promise.resolve()

  constructor(private readonly deps: ScreenControlCardDeps) {}

  /** 트레이가 떠 있는 동안 서버 상태를 따라간다 */
  async watch(): Promise<void> {
    let failures = 0
    while (!this.isClosed) {
      const { epoch } = this
      try {
        const response = await fetch(`${this.deps.serverUrl}/api/screen-control`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
        const control = response.ok ? parseScreenControl(await response.json()) : null
        if (!control) throw new Error(`HTTP ${response.status}`)
        failures = 0
        if (epoch === this.epoch) await this.setMode(nextMode(this.mode, control, Date.now()))
      } catch {
        failures += 1
        await this.setMode(modeAfterFailure(this.mode, failures, Date.now()))
      }
      await new Promise((resolve) => setTimeout(resolve, pollDelay(this.mode, failures)))
    }
  }

  /** Stop 버튼·단축키 */
  async stop(): Promise<void> {
    if (this.isStopping || this.mode.kind !== 'active') return
    this.isStopping = true
    try {
      const response = await fetch(`${this.deps.serverUrl}/api/screen-control/stop`, { method: 'POST', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      const control = response.ok ? parseScreenControl(((await response.json()) as { state?: unknown }).state) : null
      if (!control) throw new Error(`HTTP ${response.status}`)
      this.epoch += 1
      await this.setMode(nextMode(this.mode, control, Date.now()))
    } catch (error) {
      console.warn(`PC 조작을 멈추지 못했다: ${String(error)}`)
      this.hasStopFailed = true
      await this.setMode(this.mode)
    } finally {
      this.isStopping = false
    }
  }

  /** Quit 때 */
  close(): void {
    this.isClosed = true
    this.mode = { kind: 'hidden' }
    this.setShortcut(false)
    this.closeWindow()
  }

  private setMode(mode: CardMode): Promise<void> {
    if (this.isClosed) return Promise.resolve()
    if (mode.kind !== 'active' || this.mode.kind !== 'active' || mode.control.id !== this.mode.control.id) this.hasStopFailed = false
    this.mode = mode
    this.setShortcut(mode.kind === 'active')
    // 창을 만들고 읽는 동안 Stop 이 와도 하나씩 그린다
    this.drawing = this.drawing.then(() => this.draw()).catch((error: unknown) => {
      console.error('PC 조작 표시를 그리지 못했다', error)
      this.closeWindow()
    })
    return this.drawing
  }

  /** 진행 중일 때만 등록한다. 다른 프로그램이 이미 쓰면 false 로 남고 카드가 단축키를 알리지 않는다 */
  private setShortcut(isOn: boolean): void {
    if (isOn === this.isShortcutOn) return
    try {
      if (isOn) this.isShortcutOn = globalShortcut.register(STOP_SHORTCUT.accelerator, () => void this.stop())
      else {
        globalShortcut.unregister(STOP_SHORTCUT.accelerator)
        this.isShortcutOn = false
      }
    } catch (error) {
      console.warn(`멈춤 단축키를 바꾸지 못했다: ${String(error)}`)
    }
  }

  private async draw(): Promise<void> {
    if (this.mode.kind === 'hidden') return this.closeWindow()
    const win = this.win && !this.win.isDestroyed() ? this.win : await this.openWindow()
    // 읽는 사이 끝났을 수 있다 (바뀐 mode 의 draw 가 뒤에 또 온다)
    const mode = this.mode as CardMode
    if (win.isDestroyed() || mode.kind === 'hidden') return
    const view = JSON.stringify(cardViewOf(mode, this.name, this.isShortcutOn, this.hasStopFailed))
    if (view !== this.shownView) {
      const layout = (await win.webContents.executeJavaScript(`document.fonts.ready.then(() => show(${view}))`)) as { height: number; stop: Rect | null }
      if (win.isDestroyed()) return
      this.shownView = view
      this.stopRect = layout.stop
      this.cardHeight = layout.height
    }
    this.place(win)
    if (!this.isShown) {
      this.isShown = true
      win.showInactive()
      await win.webContents.executeJavaScript('appear()')
    }
    this.updateClickThrough()
  }

  /** 화면 크기·토스트 자리 설정이 바뀌어도 따라간다 */
  private place(win: BrowserWindow): void {
    const [rect] = layoutToasts([this.cardHeight], screen.getPrimaryDisplay().workArea, cardPosition(this.deps.toastPosition()), CARD_WIDTH)
    const bounds = JSON.stringify(rect)
    if (bounds === this.shownBounds) return
    this.shownBounds = bounds
    setCardBounds(win, windowRectOf(rect))
  }

  private async openWindow(): Promise<BrowserWindow> {
    this.closeWindow()
    const [theme, assistant] = await Promise.all([this.deps.readTheme().catch(() => null), this.deps.assistant()])
    this.name = assistant.name
    const win = createCardWindow({ width: CARD_WIDTH, isTransparent: true, onSwallowedClick: this.deps.onSwallowedClick })
    this.win = win
    win.setContentProtection(true)
    win.setIgnoreMouseEvents(true)
    win.webContents.on('page-title-updated', (event, title) => {
      if (!isStopTitle(title)) return
      event.preventDefault()
      void this.stop()
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      console.warn(`PC 조작 표시 화면이 끝나 다시 만든다: ${details.reason}`)
      destroyCard(win)
    })
    const { fontCss, baseUrl } = this.deps.page()
    const html = cardHtml({ theme, fontCss, faceDataUrl: assistant.faceDataUrl })
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { baseURLForDataURL: baseUrl })
    this.hoverTimer = setInterval(() => this.updateClickThrough(), HOVER_CHECK_MS)
    return win
  }

  private updateClickThrough(): void {
    const { win, stopRect } = this
    if (!win || win.isDestroyed()) return
    try {
      const bounds = win.getContentBounds()
      const isOverStop = stopRect !== null && isInside(screen.getCursorScreenPoint(), { ...stopRect, x: bounds.x + stopRect.x, y: bounds.y + stopRect.y })
      if (isOverStop !== this.isClickThrough) return
      this.isClickThrough = !isOverStop
      win.setIgnoreMouseEvents(this.isClickThrough)
    } catch (error) {
      console.warn(`PC 조작 표시의 커서 확인 실패: ${String(error)}`)
    }
  }

  private closeWindow(): void {
    if (this.hoverTimer) clearInterval(this.hoverTimer)
    this.hoverTimer = null
    if (this.win) destroyCard(this.win)
    this.win = null
    this.isShown = false
    this.isClickThrough = true
    this.shownView = ''
    this.shownBounds = ''
    this.stopRect = null
  }
}
