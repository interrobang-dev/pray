/**
 * Pray 토스트: 트레이가 직접 그리는 알림 창 (알림 설정 toastStyle 'pray'). 규칙은 toastPlan.ts, HTML 은 toastHtml.ts.
 * 카드 한 장 = 테두리 없는 작은 창 하나. focusable false(WS_EX_NOACTIVATE) + showInactive 로 띄워 사용자가 치던 창의 포커스를 빼앗지 않고,
 * skipTaskbar(도구 창)라 작업 표시줄·Alt+Tab 에 없고, 늘 위라 Pray 창이 숨어 있어도 보인다.
 * 창·타이머 실패는 로그만 남기고 그 알림을 버린다 (트레이 프로세스가 죽으면 호스트·서버가 같이 내려간다)
 */
import { BrowserWindow, screen } from 'electron'
import type { DialogTheme } from './confirmHtml'
import type { ToastPosition, ToastSize } from './notificationSettings'
import type { SnoozeChoice } from './reminderNotice'
import { toastActionOf, toastHtml, type ToastCard } from './toastHtml'
import {
  expiredToastKeys,
  layoutToasts,
  newToastItem,
  nextExpiryMs,
  pauseToasts,
  planToasts,
  resumeToasts,
  ringKindOf,
  TOAST_WIDTHS,
  upsertToast,
  urgentRingKind,
  type ToastItem,
  type ToastSource,
} from './toastPlan'
import type { NoticeRingKind } from './icon'

/** 한 알림의 내용 */
export interface PrayToastInput {
  source: ToastSource
  title: string
  body: string
  attribution: string
  /** 인물 머리·Pray 마크 (data:image/png) */
  iconDataUrl: string
  /** 묶음 카드의 한 줄 */
  line: string
  /** 남는 시간(ms). null = 처리할 때까지 */
  durationMs: number | null
  /** 본문을 누르면 */
  onOpen: () => void
  /** Reminders 버튼 (있으면 Snooze·Done) */
  onReminder?: (answer: { kind: 'done' } | { kind: 'snooze'; choice: SnoozeChoice }) => void
}

export interface PrayToastLook {
  position: ToastPosition
  size: ToastSize
  /** 띄울 때 소리 (file:// wav). null 이면 무음 */
  soundUrl: string | null
}

export interface PrayToastDeps {
  /** 트레이 창 화면의 지금 색 (못 읽으면 null) */
  readTheme: () => Promise<DialogTheme | null>
  /** Pretendard @font-face 와 data URL 기준 주소(file://, 소리·글꼴 파일을 읽으려면 file 출처여야 한다) */
  page: () => { fontCss: string; baseUrl: string }
  /** 묶음 카드 그림 (가장 급한 종류의 테두리 + Pray 마크) */
  bundleIcon: (kind: NoticeRingKind | null) => string
  /** 묶음 카드를 누르면 (창만 연다) */
  openWindow: () => void
  /** Windows 가 버린 클릭을 대신 눌렀을 때 (기록용) */
  onSwallowedClick: () => void
}

interface Card {
  /** 'more' 또는 그 알림 키 */
  key: string
  win: BrowserWindow
  /** 지금 보이는 내용 (바뀌면 다시 그린다) */
  signature: string
  itemKeys: string[]
  height: number | null
  isShown: boolean
  /** 다시 그릴 때마다 늘린다 (늦게 끝난 옛 그리기의 높이를 버린다) */
  render: number
}

const MORE_KEY = 'more'

const WM_MOUSEACTIVATE = 0x0021
const WM_LBUTTONDOWN = 0x0201

export class PrayToasts {
  private items: ToastItem[] = []
  private readonly inputs = new Map<string, PrayToastInput>()
  private readonly cards = new Map<string, Card>()
  private timer: NodeJS.Timeout | null = null
  /** 마우스가 올라가 있는 카드 키. 그동안 커서 자리를 확인한다 (카드가 커서 밑에서 옮겨지면 mouseleave 가 안 온다) */
  private readonly hovered = new Map<string, Set<string>>()
  private hoverTimer: NodeJS.Timeout | null = null
  private look: PrayToastLook = { position: 'bottom-right', size: 'standard', soundUrl: null }
  private theme: DialogTheme | null = null
  /** 이번 sync 에서 소리를 낼 알림 키 (새로 띄운 것) */
  private soundKey: string | null = null

  constructor(private readonly deps: PrayToastDeps) {}

  /** 알림 하나를 띄운다. 같은 키(같은 세션·Reminder·예약)가 떠 있으면 그 자리에서 바꾼다. 소리는 알림마다 한 번 */
  async show(input: PrayToastInput, look: PrayToastLook): Promise<void> {
    this.theme = await this.deps.readTheme().catch(() => null)
    this.look = look
    const item = newToastItem(input.source, input.line, input.durationMs, Date.now())
    this.inputs.set(item.key, input)
    this.items = upsertToast(this.items, item)
    this.soundKey = look.soundUrl ? item.key : null
    // 같은 키로 바꾼 것도 새 알림이라 다시 그린다 (내용이 같아도 소리·시간이 새로)
    const card = this.cards.get(item.key)
    if (card) card.signature = ''
    this.sync()
  }

  has(predicate: (item: ToastItem) => boolean): boolean {
    return this.items.some(predicate)
  }

  dismiss(key: string): void {
    this.dismissWhere((item) => item.key === key)
  }

  /** 원인이 풀린 알림 등 조건에 맞는 것을 닫는다 */
  dismissWhere(predicate: (item: ToastItem) => boolean): void {
    const before = this.items.length
    this.items = this.items.filter((item) => !predicate(item))
    if (this.items.length === before) return
    for (const key of [...this.inputs.keys()]) if (!this.items.some((item) => item.key === key)) this.inputs.delete(key)
    this.sync()
  }

  /** Quit 때: 창·타이머를 모두 없앤다 */
  closeAll(): void {
    this.items = []
    this.inputs.clear()
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.hovered.clear()
    this.watchHover()
    for (const card of this.cards.values()) destroy(card.win)
    this.cards.clear()
  }

  /** 지금 알림 목록에 맞게 카드 창을 만들고·다시 그리고·없애고 자리를 잡는다 */
  private sync(): void {
    try {
      this.syncCards()
      this.place()
    } catch (error) {
      console.error('Pray 토스트를 그리지 못했다', error)
    }
    this.soundKey = null
    this.schedule()
  }

  private syncCards(): void {
    const { singles, more } = planToasts(this.items)
    const wanted = new Map<string, { itemKeys: string[]; card: ToastCard; onOpen: () => void }>()
    for (const item of singles) {
      const input = this.inputs.get(item.key)
      if (!input) continue
      wanted.set(item.key, {
        itemKeys: [item.key],
        card: { title: input.title, body: input.body, attribution: input.attribution, iconDataUrl: input.iconDataUrl, hasReminderActions: input.onReminder !== undefined },
        onOpen: input.onOpen,
      })
    }
    if (more.length > 0) {
      wanted.set(MORE_KEY, {
        itemKeys: more.map((item) => item.key),
        card: {
          title: `Pray · ${more.length} more`,
          body: '',
          attribution: '',
          iconDataUrl: this.deps.bundleIcon(urgentRingKind(more.map((item) => ringKindOf(item.source)))),
          lines: more.map((item) => item.line),
        },
        onOpen: this.deps.openWindow,
      })
    }
    for (const [key, card] of this.cards) {
      if (wanted.has(key)) continue
      destroy(card.win)
      this.cards.delete(key)
    }
    const order = [...singles.map((item) => item.key), ...(more.length > 0 ? [MORE_KEY] : [])]
    for (const key of order) {
      const want = wanted.get(key)
      if (!want) continue
      const hasSound = this.soundKey !== null && want.itemKeys.includes(this.soundKey)
      const signature = JSON.stringify([want.card, this.look.size, this.theme])
      let card = this.cards.get(key)
      if (card && !card.win.isDestroyed() && card.signature === signature && !hasSound) {
        card.itemKeys = want.itemKeys
        continue
      }
      if (card && card.win.isDestroyed()) {
        this.cards.delete(key)
        card = undefined
      }
      if (!card) {
        card = { key, win: this.createWindow(key), signature, itemKeys: want.itemKeys, height: null, isShown: false, render: 0 }
        this.cards.set(key, card)
      } else {
        card.signature = signature
        card.itemKeys = want.itemKeys
        // 다시 그리면 마우스 올림이 끊긴다 — 멈춘 시간을 다시 흐르게 둔다
        this.items = resumeToasts(this.items, new Set(want.itemKeys), Date.now())
      }
      this.render(card, want.card, hasSound)
    }
  }

  private createWindow(key: string): BrowserWindow {
    const width = TOAST_WIDTHS[this.look.size]
    const win = new BrowserWindow({
      width,
      height: 80,
      useContentSize: true,
      frame: false,
      // 확인 창과 같이: resizable 을 끄면 Windows 11 둥근 모서리·그림자가 없어진다. 크기는 place 가 묶는다
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      // 누르거나 띄워도 활성 창이 되지 않는다 (Windows 는 skipTaskbar 도 따라온다 — 도구 창이라 Alt+Tab 에 없다)
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      title: 'Pray',
      backgroundColor: this.theme?.panel ?? undefined,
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
      if (lParam.readUInt16LE(2) === WM_LBUTTONDOWN) this.clickAtCursor(win)
    })
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('page-title-updated', (event, title) => {
      const action = toastActionOf(title)
      if (!action) return
      event.preventDefault()
      this.handle(key, action)
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      console.warn(`Pray 토스트 화면이 끝나 그 알림을 닫는다: ${details.reason}`)
      this.dropCard(key)
    })
    return win
  }

  /** 커서 아래의 것을 페이지 안에서 누른다 (Windows 가 버린 클릭 대신) */
  private clickAtCursor(win: BrowserWindow): void {
    const point = screen.getCursorScreenPoint()
    const bounds = win.getContentBounds()
    win.webContents
      .executeJavaScript(`document.elementFromPoint(${point.x - bounds.x}, ${point.y - bounds.y})?.click()`)
      .catch((error: unknown) => console.warn(`토스트의 버려진 클릭을 못 전했다: ${String(error)}`))
    this.deps.onSwallowedClick()
  }

  private render(card: Card, content: ToastCard, hasSound: boolean): void {
    const render = ++card.render
    card.height = card.isShown ? card.height : null
    const { fontCss, baseUrl } = this.deps.page()
    const html = toastHtml({ card: content, size: this.look.size, theme: this.theme, fontCss, soundUrl: hasSound ? this.look.soundUrl : null })
    const win = card.win
    if (this.theme) win.setBackgroundColor(this.theme.panel)
    win.webContents.once('did-finish-load', async () => {
      let height: number | null = null
      try {
        // 글꼴을 읽은 뒤의 내용 높이
        height = Number(await win.webContents.executeJavaScript('document.fonts.ready.then(() => document.body.getBoundingClientRect().height)'))
      } catch {
        height = null
      }
      if (win.isDestroyed() || card.render !== render || this.cards.get(card.key) !== card) return
      card.height = Number.isFinite(height) && height! > 0 ? Math.ceil(height!) : 80
      this.place()
    })
    win
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { baseURLForDataURL: baseUrl })
      .catch((error: unknown) => {
        // 다시 그리기로 앞 읽기가 끊기거나(ERR_ABORTED) 카드가 묶음으로 들어가 창을 닫은 것(ERR_FAILED)은 실패가 아니다.
        // 같은 키의 새 카드를 버리지 않게 이 카드가 아직 그 키의 카드인지 본다
        if (card.render !== render || win.isDestroyed() || this.cards.get(card.key) !== card) return
        console.warn(`Pray 토스트를 못 읽었다: ${String(error)}`)
        this.dropCard(card.key)
      })
  }

  /** 높이를 아는 카드만 순서대로 쌓는다 (모르는 카드는 자리를 비우지 않고 다음 place 때 들어온다) */
  private place(): void {
    const width = TOAST_WIDTHS[this.look.size]
    const area = screen.getPrimaryDisplay().workArea
    const { singles, more } = planToasts(this.items)
    const order = [...singles.map((item) => item.key), ...(more.length > 0 ? [MORE_KEY] : [])]
    const ready = order.map((key) => this.cards.get(key)).filter((card): card is Card => card !== undefined && card.height !== null && !card.win.isDestroyed())
    const rects = layoutToasts(
      ready.map((card) => card.height!),
      area,
      this.look.position,
      width,
    )
    ready.forEach((card, index) => {
      const rect = rects[index]
      // resizable 창이라 최소·최대 크기로 묶어 둔다 — 바꾸기 전에 풀고 다시 묶는다
      card.win.setMinimumSize(1, 1)
      card.win.setMaximumSize(10_000, 10_000)
      card.win.setBounds(rect)
      card.win.setMinimumSize(rect.width, rect.height)
      card.win.setMaximumSize(rect.width, rect.height)
      if (!card.isShown) {
        card.isShown = true
        card.win.showInactive()
      }
    })
  }

  private handle(key: string, action: NonNullable<ReturnType<typeof toastActionOf>>): void {
    const card = this.cards.get(key)
    if (!card) return
    const keys = new Set(card.itemKeys)
    if (action.kind === 'hover') {
      this.setHover(key, action.isOver)
      return
    }
    const input = key === MORE_KEY ? undefined : this.inputs.get(key)
    if (action.kind === 'open') {
      try {
        if (input) input.onOpen()
        else this.deps.openWindow()
      } catch (error) {
        console.warn(`토스트 대상을 못 열었다: ${String(error)}`)
      }
      this.dismissWhere((item) => keys.has(item.key))
      return
    }
    if (action.kind === 'close') {
      this.dismissWhere((item) => keys.has(item.key))
      return
    }
    // Reminders 버튼: 서버에 보낸다. 성공하면 부른 쪽이 dismiss 한다 (실패면 남아 다음 회차에 다시 울린다)
    if (input?.onReminder) input.onReminder(action.kind === 'done' ? { kind: 'done' } : { kind: 'snooze', choice: action.choice })
  }

  private setHover(key: string, isOver: boolean): void {
    const card = this.cards.get(key)
    if (this.hovered.has(key) === isOver) return
    // 멈춘 알림 키는 올릴 때의 것으로 되살린다 (그 사이 카드가 없어지거나 내용이 바뀌어도 멈춘 채 남지 않게)
    const keys = isOver ? new Set(card?.itemKeys ?? []) : (this.hovered.get(key) ?? new Set<string>())
    if (isOver) {
      if (!card) return
      this.hovered.set(key, keys)
    } else this.hovered.delete(key)
    this.items = isOver ? pauseToasts(this.items, keys, Date.now()) : resumeToasts(this.items, keys, Date.now())
    this.watchHover()
    this.schedule()
  }

  /** 올라가 있는 카드가 있는 동안만 0.4초마다 커서가 아직 그 카드 위인지 본다 */
  private watchHover(): void {
    if (this.hovered.size === 0) {
      if (this.hoverTimer) clearInterval(this.hoverTimer)
      this.hoverTimer = null
      return
    }
    if (this.hoverTimer) return
    this.hoverTimer = setInterval(() => {
      try {
        const point = screen.getCursorScreenPoint()
        for (const key of [...this.hovered.keys()]) {
          const card = this.cards.get(key)
          const bounds = card && !card.win.isDestroyed() ? card.win.getBounds() : null
          const isInside = bounds !== null && point.x >= bounds.x && point.x < bounds.x + bounds.width && point.y >= bounds.y && point.y < bounds.y + bounds.height
          if (!isInside) this.setHover(key, false)
        }
      } catch (error) {
        console.warn(`토스트 커서 확인 실패: ${String(error)}`)
      }
    }, 400)
  }

  /** 카드 창이 깨졌을 때 그 알림들을 버린다 */
  private dropCard(key: string): void {
    const card = this.cards.get(key)
    if (!card) return
    this.cards.delete(key)
    destroy(card.win)
    const keys = new Set(card.itemKeys)
    this.dismissWhere((item) => keys.has(item.key))
  }

  /** 다음에 시간이 다 되는 알림에 맞춰 타이머 하나만 둔다 */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const wait = nextExpiryMs(this.items, Date.now())
    if (wait === null) return
    this.timer = setTimeout(() => {
      this.timer = null
      const expired = new Set(expiredToastKeys(this.items, Date.now()))
      if (expired.size > 0) this.dismissWhere((item) => expired.has(item.key))
      else this.schedule()
    }, wait + 20)
  }
}

function destroy(win: BrowserWindow): void {
  try {
    if (!win.isDestroyed()) win.destroy()
  } catch (error) {
    console.warn(`토스트 창을 못 닫았다: ${String(error)}`)
  }
}
