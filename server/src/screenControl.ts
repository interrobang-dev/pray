import { randomUUID } from 'node:crypto'
import {
  inputStepsOf,
  isTakenOver,
  MAX_GOAL,
  MAX_NOTE,
  MAX_SUMMARY,
  parseLine,
  parseScreenAction,
  RELEASE_INPUTS,
  shotSizeOf,
  toShotPoint,
  type Point,
  type Size,
} from './screenAction.js'
import { ScreenHelperGoneError, ScreenRequestError, type ScreenDriver } from './screenHelper.js'

/**
 * PC 조작(Screen control)의 상태와 진행. 사람이 확인한 지시 하나 = 조작 하나(run), 한 번에 하나만.
 * 비서가 보기·동작·끝을 부르고, 사람은 언제든 멈춘다: Stop(stop) 또는 마우스를 직접 움직이기(넘겨받기).
 * 서버 메모리에만 있다 — 서버를 재시작하면 조작도 끝난다
 */

/** 비서가 이만큼 아무 도구도 부르지 않으면 멈춘다 (끝 도구를 잊거나 사람이 답하지 않은 확인이 계속 살아 있지 않게) */
export const SCREEN_IDLE_MS = 5 * 60_000
/** 조작 중 커서를 보는 간격 (서버가 tick 을 이 간격으로 부른다) */
export const SCREEN_TICK_MS = 500
/** 동작 뒤 화면이 바뀌기를 기다렸다 찍는다 */
const SETTLE_MS = 500
/** 화면에 주는 단계 메모 (최근 것만) */
const MAX_NOTES = 50

export type ScreenStopReason = 'user' | 'mouse' | 'timeout' | 'assistant' | 'error'

/** 화면·트레이가 받는 상태 (그림·창 제목은 싣지 않는다 — 폰에는 요약만). message 는 화면 글자라 영어, goal·notes·summary 는 비서가 쓴 글 그대로 */
export interface ScreenControlState {
  id: string | null
  status: 'idle' | 'active' | 'finished' | 'stopped'
  goal: string | null
  startedAt: string | null
  endedAt: string | null
  notes: { at: string; text: string }[]
  summary: string | null
  stopReason: ScreenStopReason | null
  message: string | null
}

const STOP_MESSAGES: Record<ScreenStopReason, string> = {
  user: 'Stopped',
  mouse: 'Stopped: the mouse was moved',
  timeout: 'Stopped: no activity for 5 minutes',
  assistant: 'Stopped: the assistant session ended',
  error: 'Stopped: screen control failed',
}

const RESTART_HINT = '이어서 하려면 사람이 원할 때 assistant_prepare_screen_control 부터 다시 해라.'
/** 멈춘 뒤의 도구 호출이 받는 글 (비서가 읽는다) */
const STOPPED_TEXTS: Record<ScreenStopReason, string> = {
  user: `사람이 멈췄다. 더 조작하지 말고 어디까지 했는지 짧게 말한 뒤 어떻게 할지 물어라. ${RESTART_HINT}`,
  mouse: `사람이 멈췄다 (마우스를 직접 움직여 넘겨받았다). 더 조작하지 말고 어디까지 했는지 짧게 말한 뒤 어떻게 할지 물어라. ${RESTART_HINT}`,
  timeout: `5분 동안 아무 동작이 없어 조작이 끝났다. ${RESTART_HINT}`,
  assistant: `비서 세션이 바뀌어 조작이 끝났다. ${RESTART_HINT}`,
  error: `화면 도우미가 멈춰 조작이 끝났다. 사람에게 알려라. ${RESTART_HINT}`,
}

/** 도구 호출 거절 (문구는 비서가 읽는다) */
export class ScreenRefusal extends Error {
  constructor(
    readonly status: 400 | 409 | 500,
    readonly code: 'invalid' | 'not-started' | 'stopped' | 'busy' | 'active' | 'screen-changed' | 'blocked',
    message: string,
  ) {
    super(message)
  }
}

export interface ScreenView {
  image: { data: string; mimeType: 'image/jpeg'; width: number; height: number }
  /** 그림 좌표. 주 모니터 밖이면 null */
  cursor: Point | null
  activeWindow: string
}

export interface ScreenControlDeps {
  openDriver: () => ScreenDriver
  now: () => number
  /** 멈추면(signal) 바로 깬다 */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  onChange: (state: ScreenControlState) => void
}

interface Run {
  driver: ScreenDriver
  abort: AbortController
  /** 우리가 커서를 둔 자리 (실제 픽셀). 첫 입력 전에는 null — 그때까지는 사람이 마우스를 움직여도 된다 */
  expected: Point | null
  /** 비서에게 마지막으로 준 그림의 크기와 그때 화면 크기 */
  shot: { size: Size; screen: Size } | null
  isBusy: boolean
  isPolling: boolean
  lastUsedAt: number
}

const IDLE_STATE: ScreenControlState = {
  id: null,
  status: 'idle',
  goal: null,
  startedAt: null,
  endedAt: null,
  notes: [],
  summary: null,
  stopReason: null,
  message: null,
}

/** 멈추면 바로 깨는 잠자기 */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish)
  })
}

export class ScreenControl {
  private current: ScreenControlState = IDLE_STATE
  private run: Run | null = null

  constructor(private readonly deps: ScreenControlDeps) {}

  state(): ScreenControlState {
    return this.current
  }

  get isActive(): boolean {
    return this.run !== null
  }

  /** 준비 때와 시작 때 같이 쓰는 지시 요약 검사 */
  checkStart(goal: unknown): string {
    const line = parseLine(goal, MAX_GOAL)
    if (!line) throw new ScreenRefusal(400, 'invalid', `goal 은 1~${MAX_GOAL}자 한 줄`)
    if (this.run) throw new ScreenRefusal(409, 'active', '이미 PC 를 조작하는 중이다. 그 조작을 assistant_screen_finish 로 끝낸 뒤 해라')
    return line
  }

  /** 사람이 확인한 지시 하나를 시작한다 */
  start(goal: string): ScreenControlState {
    const line = this.checkStart(goal)
    this.run = { driver: this.deps.openDriver(), abort: new AbortController(), expected: null, shot: null, isBusy: false, isPolling: false, lastUsedAt: this.deps.now() }
    this.update({ ...IDLE_STATE, id: randomUUID().slice(0, 8), status: 'active', goal: line, startedAt: this.timeText() })
    return this.current
  }

  look(): Promise<ScreenView> {
    return this.use((run) => this.capture(run))
  }

  /** 동작 하나 + 그 뒤 화면. 화면만 못 찍었으면 view 가 null (동작은 했다) */
  act(input: Record<string, unknown>): Promise<{ view: ScreenView | null }> {
    return this.use(async (run) => {
      const note = parseLine(input.note, MAX_NOTE)
      if (!note) throw new ScreenRefusal(400, 'invalid', `note 는 1~${MAX_NOTE}자 한 줄 (사람 화면에 보이는, 지금 하는 일)`)
      const parsed = parseScreenAction(input, run.shot?.size ?? null)
      if ('error' in parsed) throw new ScreenRefusal(400, 'invalid', parsed.error)
      const { action } = parsed
      this.update({ ...this.current, notes: [...this.current.notes, { at: this.timeText(), text: note }].slice(-MAX_NOTES) })

      const { screen } = await this.checkpoint(run)
      const shot = run.shot ?? { size: screen, screen }
      if ('at' in action && (shot.screen.width !== screen.width || shot.screen.height !== screen.height)) {
        run.shot = null
        throw new ScreenRefusal(409, 'screen-changed', '화면 해상도가 바뀌어 좌표가 맞지 않는다. assistant_screen_look 으로 다시 봐라')
      }
      let isHolding = false
      try {
        for (const [index, step] of inputStepsOf(action, shot.size, screen).entries()) {
          if (index > 0) await this.checkpoint(run)
          isHolding = step.isHolding ?? false
          const after = await run.driver.input(step.inputs, screen)
          // 넣은 바로 뒤 읽은 커서는 아직 옛 자리일 수 있어 옮긴 묶음은 옮기려던 자리를 기준으로 삼는다
          run.expected = step.cursor ?? run.expected ?? after.cursor
          await this.deps.sleep(step.delayMs, run.abort.signal)
        }
      } finally {
        if (isHolding) await run.driver.input(RELEASE_INPUTS, screen).catch((error) => console.error(`PC 조작: 마우스 단추를 떼지 못함: ${error}`))
      }
      await this.pause(run, action.kind === 'wait' ? action.ms : SETTLE_MS)
      try {
        return { view: await this.capture(run) }
      } catch (error) {
        if (error instanceof ScreenRequestError) return { view: null }
        throw error
      }
    })
  }

  /** 비서가 끝냈다 */
  finish(summary: unknown): Promise<ScreenControlState> {
    return this.use(async () => {
      const line = parseLine(summary, MAX_SUMMARY)
      if (!line) throw new ScreenRefusal(400, 'invalid', `summary 는 1~${MAX_SUMMARY}자`)
      return line
    }).then((line) => {
      // use 가 끝난 뒤라 여기까지 멈추지 않았으면 아직 이 조작이다
      if (!this.run) throw this.notActive()
      this.end({ status: 'finished', summary: line })
      return this.current
    })
  }

  /** 멈춘다. 진행 중이 아니면 false */
  stop(reason: ScreenStopReason): boolean {
    if (!this.run) return false
    this.end({ status: 'stopped', stopReason: reason, message: STOP_MESSAGES[reason] })
    return true
  }

  /** SCREEN_TICK_MS 마다: 동작 사이에 사람이 마우스를 움직였는지, 너무 오래 조용한지. 던지지 않는다 */
  async tick(): Promise<void> {
    const { run } = this
    if (!run || run.isBusy || run.isPolling) return
    if (this.deps.now() - run.lastUsedAt > SCREEN_IDLE_MS) {
      this.stop('timeout')
      return
    }
    if (!run.expected) return
    run.isPolling = true
    try {
      const { cursor } = await run.driver.position()
      // 읽는 사이 동작이 시작됐으면 기준 자리가 바뀌는 중이다 — 동작이 스스로 본다
      if (this.run === run && !run.isBusy && isTakenOver(run.expected, cursor)) this.stop('mouse')
    } catch (error) {
      if (this.run === run && error instanceof ScreenHelperGoneError) this.fail(error)
    } finally {
      run.isPolling = false
    }
  }

  /** 진행 중인 조작에서 일 하나. 멈췄으면 무엇이 실패했든 "멈췄다" 로 답한다 */
  private async use<T>(work: (run: Run) => Promise<T>): Promise<T> {
    const { run } = this
    if (!run) throw this.notActive()
    if (run.isBusy) throw new ScreenRefusal(409, 'busy', '앞 동작이 아직 끝나지 않았다. 한 번에 하나씩 불러라')
    run.isBusy = true
    try {
      const result = await work(run)
      this.assertActive(run)
      return result
    } catch (error) {
      this.assertActive(run)
      if (error instanceof ScreenHelperGoneError) {
        this.fail(error)
        throw this.notActive()
      }
      if (error instanceof ScreenRequestError) {
        throw new ScreenRefusal(409, 'blocked', `화면을 찍거나 입력을 넣지 못했다 (${error.message}). 잠금 화면이나 관리자 확인 창이면 사람만 할 수 있으니 사람에게 알려라`)
      }
      throw error
    } finally {
      run.isBusy = false
      run.lastUsedAt = this.deps.now()
      if (this.run !== run) run.driver.close()
    }
  }

  /** 커서를 읽어 멈췄는지·넘겨받았는지 본다 */
  private async checkpoint(run: Run) {
    this.assertActive(run)
    const position = await run.driver.position()
    this.assertActive(run)
    if (isTakenOver(run.expected, position.cursor)) {
      this.stop('mouse')
      throw this.notActive()
    }
    return position
  }

  /** 기다리는 동안에도 멈춤·넘겨받기를 본다 */
  private async pause(run: Run, ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= SCREEN_TICK_MS) {
      await this.deps.sleep(Math.min(left, SCREEN_TICK_MS), run.abort.signal)
      await this.checkpoint(run)
    }
  }

  private async capture(run: Run): Promise<ScreenView> {
    const { screen } = await this.checkpoint(run)
    const size = shotSizeOf(screen)
    const taken = await run.driver.shot(size)
    run.shot = { size, screen: taken.screen }
    return {
      image: { data: taken.data, mimeType: 'image/jpeg', ...size },
      cursor: toShotPoint(taken.cursor, size, taken.screen),
      activeWindow: taken.title,
    }
  }

  private assertActive(run: Run): void {
    if (this.run !== run) throw this.notActive()
  }

  private notActive(): ScreenRefusal {
    const { status, stopReason } = this.current
    if (status === 'stopped' && stopReason) return new ScreenRefusal(409, 'stopped', STOPPED_TEXTS[stopReason])
    return new ScreenRefusal(409, 'not-started', '시작한 PC 조작이 없다. assistant_prepare_screen_control 로 준비하고 사람의 확인을 받아라')
  }

  private fail(error: Error): void {
    console.error(`PC 조작 도우미 멈춤: ${error.message}`)
    this.stop('error')
  }

  private end(patch: Partial<ScreenControlState>): void {
    const { run } = this
    if (!run) return
    this.run = null
    run.abort.abort()
    // 동작 중이면 그 동작이 단추를 떼고 나서 닫는다 (use)
    if (!run.isBusy) run.driver.close()
    this.update({ ...this.current, ...patch, endedAt: this.timeText() })
  }

  private update(state: ScreenControlState): void {
    this.current = state
    this.deps.onChange(state)
  }

  private timeText(): string {
    return new Date(this.deps.now()).toISOString()
  }
}
