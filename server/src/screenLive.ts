import { shotSizeOf, toScreenRatio, type Point, type Size } from './screenAction.js'
import type { LiveDriver } from './screenHelper.js'

/**
 * 연속 화면: PC 조작 카드가 떠 있는 동안 다른 기기가 끌어가는 이 PC 화면. 요청이 올 때만 찍는다 (보는 기기가 없으면 찍지 않는다).
 * 도우미를 조작의 것과 따로 두어 조작의 가라앉기·넘겨받기·시간을 건드리지 않고, 이 도우미가 죽어도 모드·조작은 그대로다.
 * 그림은 메모리에 마지막 한 장만. 디스크·로그에 쓰지 않는다. 규칙 → .claude/rules/screen-control.md "연속 화면"
 */

/** 비서가 받는 전체 그림(shotSizeOf)에 대한 크기. 비율이 같아 짚은 자리의 비율이 그대로 통한다 */
const LIVE_SCALE = 0.75
const LIVE_QUALITY = 60
/** 보는 요청이 이만큼 없으면 도우미를 닫는다 (느린 회선은 그림 하나 받는 데 몇 초가 걸린다) */
export const LIVE_IDLE_MS = 30_000
/** 도우미가 죽은 뒤 다시 띄우기까지 (못 뜨는 PC 에서 요청마다 프로세스를 만들지 않게) */
export const LIVE_RETRY_MS = 5000

export interface LiveFrame {
  /** 그림 내용의 해시. 화면이 그대로면 같다 */
  tag: string
  jpeg: Buffer
  /** 마우스 커서 자리 (전체 화면의 0~1 비율). 그림에는 찍히지 않고 tag 와도 상관없다. 주 모니터 밖이면 null */
  cursor: Point | null
}

/** 커서 자리를 싣는 응답 머리 `X-Screen-Cursor: 0.4312,0.2210`. 커서가 없으면 null (머리를 싣지 않는다) */
export function cursorHeader(cursor: Point | null): string | null {
  return cursor && `${cursor.x.toFixed(4)},${cursor.y.toFixed(4)}`
}

/** 연속 화면 그림 크기 */
export function liveSizeOf(screen: Size): Size {
  const { width, height } = shotSizeOf(screen)
  return { width: Math.max(1, Math.round(width * LIVE_SCALE)), height: Math.max(1, Math.round(height * LIVE_SCALE)) }
}

export interface ScreenLiveDeps {
  openDriver: () => LiveDriver
  now: () => number
  /** 카드가 떠 있는지 (모드 중이거나 조작 중) */
  isUp: () => boolean
}

export class ScreenLive {
  private driver: LiveDriver | null = null
  private last: Omit<LiveFrame, 'cursor'> | null = null
  /** 찍는 중인 것. 같이 온 요청은 하나를 나눠 받는다 */
  private pending: Promise<LiveFrame | null> | null = null
  private lastUsedAt = 0
  private retryAt = 0
  private lastScreen: Size | null = null

  constructor(private readonly deps: ScreenLiveDeps) {}

  /** 마지막으로 찍은 화면의 실제 크기. 카드가 내려가면 null */
  get screen(): Size | null {
    return this.lastScreen
  }

  /** 지금 화면. 카드가 떠 있지 않으면(찍는 사이 내려갔어도) null, 못 찍으면 던진다 */
  frame(): Promise<LiveFrame | null> {
    if (!this.deps.isUp()) return Promise.resolve(null)
    if (this.pending) return this.pending
    const pending = this.capture().finally(() => {
      if (this.pending === pending) this.pending = null
    })
    this.pending = pending
    return pending
  }

  private async capture(): Promise<LiveFrame | null> {
    const driver = this.open()
    try {
      let screen = this.lastScreen ?? (await driver.position()).screen
      let taken = await driver.live(liveSizeOf(screen), LIVE_QUALITY, this.last?.tag ?? null)
      if (taken.screen.width !== screen.width || taken.screen.height !== screen.height) {
        // 해상도가 바뀌었다: 비율이 틀린 그림을 버리고 새 크기로
        screen = taken.screen
        taken = await driver.live(liveSizeOf(screen), LIVE_QUALITY, null)
      }
      if (this.driver !== driver) return null
      this.lastScreen = screen
      if (taken.data !== null) this.last = { tag: taken.tag, jpeg: Buffer.from(taken.data, 'base64') }
      return this.last && { ...this.last, cursor: toScreenRatio(taken.cursor, screen) }
    } catch (error) {
      // 찍는 사이 카드가 내려가 닫은 것이다
      if (this.driver !== driver) return null
      if (driver.isGone()) {
        console.error(`PC 조작 연속 화면 도우미 멈춤: ${error instanceof Error ? error.message : error}`)
        this.driver = null
        this.last = null
        this.retryAt = this.deps.now() + LIVE_RETRY_MS
      }
      throw error
    } finally {
      this.lastUsedAt = this.deps.now()
    }
  }

  private open(): LiveDriver {
    if (this.driver) return this.driver
    if (this.deps.now() < this.retryAt) throw new Error('연속 화면 도우미를 곧 다시 띄운다')
    this.driver = this.deps.openDriver()
    return this.driver
  }

  /** 보는 요청이 한동안 없으면 도우미를 닫는다 (조작의 tick 과 같이 부른다) */
  tick(): void {
    if (this.driver && !this.pending && this.deps.now() - this.lastUsedAt > LIVE_IDLE_MS) this.closeDriver()
  }

  /** 카드가 내려갔다: 도우미를 닫고 그림을 버린다 */
  close(): void {
    this.closeDriver()
    this.lastScreen = null
    this.retryAt = 0
  }

  private closeDriver(): void {
    const { driver } = this
    this.driver = null
    this.last = null
    this.pending = null
    driver?.close()
  }
}
