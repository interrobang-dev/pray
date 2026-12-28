/**
 * PC 조작 모드를 켜고 끌 때의 전체 화면 전환 효과와, 모드 중 화면 가장자리의 빛. 페이지·자리 계산은 screenControlEffectPlan.ts, 언제 부를지는 screenControlCard.ts.
 * 주 모니터를 덮는 투명 창이라 모든 클릭이 뒤로 지나가고, 비서가 찍는 화면에서 빠진다. 실패는 로그만 남긴다 (카드와 멈춤 단축키는 효과 없이도 떠야 한다)
 */
import { screen, type BrowserWindow } from 'electron'
import { createCardWindow, destroyCard, setCardBounds } from './cardWindow'
import type { DialogTheme } from './confirmHtml'
import { CARD_DELAY_MS, effectHtml, effectLayoutOf, EXIT_MS } from './screenControlEffectPlan'
import type { Rect } from './toastPlan'

export class ScreenControlEffect {
  private win: BrowserWindow | null = null
  private closeTimer: NodeJS.Timeout | null = null
  private shownBounds = ''

  constructor(private readonly page: () => { fontCss: string; baseUrl: string }) {}

  get isOpen(): boolean {
    return this.win !== null && !this.win.isDestroyed()
  }

  /** 창을 띄운다. isEntering 이면 켜기 효과부터, 아니면 테두리 빛만. 카드를 띄우기까지 기다릴 시간(ms)을 돌려준다 */
  async open(look: { theme: DialogTheme | null; name: string }, card: Rect, isEntering: boolean): Promise<number> {
    this.close()
    try {
      const win = createCardWindow({ width: 100, isTransparent: true, onSwallowedClick: () => {} })
      this.win = win
      win.setContentProtection(true)
      win.setIgnoreMouseEvents(true)
      win.webContents.on('render-process-gone', (_event, details) => {
        console.warn(`PC 조작 효과 화면이 끝났다: ${details.reason}`)
        destroyCard(win)
      })
      const { fontCss, baseUrl } = this.page()
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(effectHtml({ ...look, fontCss }))}`, { baseURLForDataURL: baseUrl })
      this.place()
      await win.webContents.executeJavaScript('document.fonts.ready.then(() => {})')
      win.showInactive()
      if (!isEntering) {
        await win.webContents.executeJavaScript('glow()')
        return 0
      }
      return (await this.play(win, 'enter', card)) ? CARD_DELAY_MS : 0
    } catch (error) {
      console.warn(`PC 조작 효과를 띄우지 못했다: ${String(error)}`)
      this.close()
      return 0
    }
  }

  /** 끄기 효과를 내고 창을 닫는다 */
  async exit(card: Rect): Promise<void> {
    const { win } = this
    if (!win || win.isDestroyed()) return
    try {
      if (!(await this.play(win, 'exit', card))) return this.close()
      this.closeTimer = setTimeout(() => this.close(), EXIT_MS)
    } catch (error) {
      console.warn(`PC 조작 끄기 효과를 내지 못했다: ${String(error)}`)
      this.close()
    }
  }

  /** 주 모니터를 따라간다 */
  place(): void {
    if (!this.win || this.win.isDestroyed()) return
    const { bounds } = screen.getPrimaryDisplay()
    const key = JSON.stringify(bounds)
    if (key === this.shownBounds) return
    this.shownBounds = key
    setCardBounds(this.win, bounds)
  }

  close(): void {
    if (this.closeTimer) clearTimeout(this.closeTimer)
    this.closeTimer = null
    if (this.win) destroyCard(this.win)
    this.win = null
    this.shownBounds = ''
  }

  private play(win: BrowserWindow, name: 'enter' | 'exit', card: Rect): Promise<boolean> {
    const layout = effectLayoutOf(card, screen.getPrimaryDisplay().bounds)
    return win.webContents.executeJavaScript(`${name}(${JSON.stringify(layout)})`) as Promise<boolean>
  }
}
