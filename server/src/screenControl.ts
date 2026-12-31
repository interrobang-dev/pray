import { randomUUID } from 'node:crypto'
import {
  hasAppToOpen,
  inputStepsOf,
  isTakenOver,
  MAX_GOAL,
  MAX_NOTE,
  MAX_SUMMARY,
  parseLine,
  parseRegion,
  parseScreenActions,
  pointedPixel,
  RELEASE_INPUTS,
  resolveApps,
  shotSizeOf,
  toScreenPoint,
  toScreenRegion,
  toShotPoint,
  type OpenTarget,
  type Point,
  type Region,
  type ScreenAction,
  type Size,
  type StartApp,
} from './screenAction.js'
import { ScreenHelperGoneError, ScreenRequestError, type ScreenDriver, type ScreenPosition } from './screenHelper.js'
import type { ScreenLogEntry } from './screenLog.js'
import { talkText, type ScreenTalk } from './screenTalk.js'

/**
 * PC 조작(Screen control)의 상태와 진행. 사람이 확인한 지시 하나 = 조작 하나(run), 한 번에 하나만.
 * 비서가 보기·동작·끝을 부르고, 사람은 언제든 멈춘다: Stop(stop) 또는 마우스를 직접 움직이기(넘겨받기).
 * 모드(turnOnMode)를 켜 두면 켠 것이 승낙이라 조작마다 확인하지 않는다. 마우스는 하던 조작만, Stop 은 모드까지 끝낸다.
 * 서버 메모리에만 있다 — 서버를 재시작하면 조작도 끝난다
 */

/** 비서가 이만큼 아무 도구도 부르지 않으면 멈춘다 (끝 도구를 잊거나 사람이 답하지 않은 확인이 계속 살아 있지 않게) */
export const SCREEN_IDLE_MS = 5 * 60_000
/** 모드를 켜 둔 채 조작·도구 호출이 이만큼 없으면 끈다 (켜 둔 것을 잊어도 확인 없는 조작이 계속 열려 있지 않게) */
export const SCREEN_MODE_IDLE_MS = 30 * 60_000
/** 조작 중 커서를 보는 간격 (서버가 tick 을 이 간격으로 부른다) */
export const SCREEN_TICK_MS = 500
/** 동작 뒤 화면이 가라앉기를 기다렸다 찍는다: 이 간격으로 비교해 */
const SETTLE_INTERVAL_MS = 100
/** 연달아 이만큼 앞과 같으면 가라앉은 것이다 (깜박이는 커서는 약 0.5초마다 바뀌어 그 사이에 든다) */
const SETTLE_SAME_COUNT = 2
/** 아직 반응하지 않은 화면을 가라앉은 것으로 보지 않게 적어도 이만큼 기다린다 */
export const SETTLE_MIN_MS = 400
/** 동영상처럼 멈추지 않는 화면은 여기서 찍는다 */
export const SETTLE_MAX_MS = 3000
/** 묶음의 동작과 동작 사이 (누른 칸에 포커스가 가는 시간) */
const ACTION_GAP_MS = 200
/** open 뒤 창이 뜨기(활성 창이나 화면이 바뀌기)를 기다리는 상한. 처음 켜는 앱은 몇 초 걸리고, 이미 앞에 있는 앱이면 바뀌는 것이 없어 이만큼 다 기다린다 */
export const OPEN_MAX_MS = 5000
/** 활성 창은 그대로인데 화면만 바뀐 것은 이만큼 이어져야 창이 뜬 것으로 본다 (깜박이는 커서는 약 0.5초 안에 되돌아온다) */
export const OPEN_CHANGED_MS = 600
/** 사람이 짚은 자리(핀)는 이만큼 지나면 지운다 (오래된 핀이 엉뚱한 지시에 붙지 않게) */
export const POINT_TTL_MS = 3 * 60_000
/** 화면에 주는 단계 메모 (최근 것만) */
const MAX_NOTES = 50

/** 진행 중일 때의 단계: acting = 보기·동작 도구를 처리하는 동안, thinking = 그 사이 (비서가 다음을 생각한다) */
export type ScreenPhase = 'thinking' | 'acting'

export type ScreenStopReason = 'user' | 'mouse' | 'timeout' | 'assistant' | 'error'

/** user = Stop·단축키, assistant = 비서가 끔·비서 세션이 끝나거나 바뀜, timeout = SCREEN_MODE_IDLE_MS, error = 도우미가 죽음 */
export type ScreenModeEndReason = 'user' | 'assistant' | 'timeout' | 'error'

/** 화면·트레이가 받는 상태 (화면 그림·창 제목은 싣지 않는다). message 는 화면 글자라 영어, goal·notes·summary 는 비서가 쓴 글 그대로, heard·said 는 보여 줄 글로 다듬은 것 (screenTalk.ts) */
export interface ScreenControlState {
  id: string | null
  status: 'idle' | 'active' | 'finished' | 'stopped'
  /** 진행 중이 아니면 null */
  phase: ScreenPhase | null
  goal: string | null
  startedAt: string | null
  endedAt: string | null
  notes: { at: string; text: string }[]
  summary: string | null
  stopReason: ScreenStopReason | null
  message: string | null
  /** 모드가 켜져 있는지. 위 칸들은 모드 안의 조작에도 그대로 쓴다 */
  isMode: boolean
  /** 켤 때마다 새로 만들고, 끈 뒤에도 다음에 켤 때까지 남는다 */
  modeId: string | null
  modeStartedAt: string | null
  modeEndedAt: string | null
  modeEndReason: ScreenModeEndReason | null
  /** 사람이 비서에게 마지막으로 한 말. said 와 함께 카드가 떠 있을 때(isCardUp)만 채운다 */
  heard: ScreenTalk | null
  /** heard 뒤에 비서가 마지막으로 한 말 */
  said: ScreenTalk | null
  /** 사람이 다른 기기의 화면 그림에서 짚은 자리 (전체 화면의 0~1 비율). 비서에게 말하면 그 말과 함께 가고 비워진다 (takePoint) */
  point: ScreenPoint | null
}

export interface ScreenPoint extends Point {
  at: string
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
  assistant: `PC 조작 모드를 껐거나 비서 세션이 바뀌어 조작이 끝났다. ${RESTART_HINT}`,
  error: `화면 도우미가 멈춰 조작이 끝났다. 사람에게 알려라. ${RESTART_HINT}`,
}

const MODE_WAIT_HINT = 'PC 조작 모드는 켜져 있지만 스스로 다시 시작하지 마라. 사람이 다음 지시를 하면 assistant_prepare_screen_control 로 바로 시작해라.'
/** 조작은 멈췄고 모드는 남았을 때 */
const MODE_KEPT_TEXTS: Partial<Record<ScreenStopReason, string>> = {
  user: `사람이 네 일을 끊었다. 더 조작하지 말고 차례를 끝내라. ${MODE_WAIT_HINT}`,
  mouse: `사람이 멈췄다 (마우스를 직접 움직여 넘겨받았다). 더 조작하지 말고 어디까지 했는지 짧게 말한 뒤 차례를 끝내라. ${MODE_WAIT_HINT}`,
  timeout: `5분 동안 아무 동작이 없어 이 조작은 끝났다. ${MODE_WAIT_HINT}`,
}
const MODE_OFF_TEXT = 'PC 조작 모드도 꺼져 이제 지시마다 확인을 받아야 한다.'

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
  /** 확대해서 본 것이면 그 영역 (전체 그림 좌표) */
  region?: Region
  note?: string
}

/** 묶음이 도중에 막혔다 (문구는 비서가 읽는다) */
export interface ScreenPartial {
  doneCount: number
  totalCount: number
  reason: string
}

/** 짚은 자리를 비서에게 알리는 글 (비서가 읽는다). 숫자만 넣는다. 지침 없이 떠 있는 비서도 알아듣게 쓴다 */
export const pointedText = (at: Point, shot: Size) =>
  `[Pray] 사람이 이 말을 하면서 이 PC 화면의 한 곳을 손가락으로 짚었다. 짚은 자리: assistant_screen_look 이 주는 전체 화면 그림(${shot.width}×${shot.height}) 좌표로 (${at.x}, ${at.y}). 사람이 "이거"·"여기" 라고 하면 이 자리에 있는 것이다. 손가락이라 조금 빗나갔거나 그 사이 화면이 바뀌었을 수 있으니, 바로 누르지 말고 먼저 화면을 보고 그 자리에 무엇이 있는지 확인해라. 무엇을 할지는 사람의 말을 따르고, 말과 상관없으면 짚은 자리는 무시해라.`

const blockedText = (error: Error) => `화면을 찍거나 입력을 넣거나 열지 못했다 (${error.message}). 잠금 화면이나 관리자 확인 창이면 사람만 할 수 있으니 사람에게 알려라`

export interface ScreenControlDeps {
  openDriver: () => ScreenDriver
  now: () => number
  /** 멈추면(signal) 바로 깬다 */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  onChange: (state: ScreenControlState) => void
  /** 조작 로그 한 줄. 던져도 조작을 막지 않는다 */
  log: (id: string, at: string, entry: ScreenLogEntry) => void
}

interface Run {
  id: string
  driver: ScreenDriver
  abort: AbortController
  /** 우리가 커서를 둔 자리 (실제 픽셀). 첫 입력 전에는 null — 그때까지는 사람이 마우스를 움직여도 된다 */
  expected: Point | null
  /** 비서에게 마지막으로 준 그림의 크기와 그때 화면 크기 */
  shot: { size: Size; screen: Size } | null
  /** 시작 메뉴 앱 목록. 읽는 데 0.2~0.7초라 처음 쓸 때 한 번만 읽는다 */
  apps: StartApp[] | null
  isBusy: boolean
  isPolling: boolean
  /** 멈췄으면 그 사유 */
  stopReason: ScreenStopReason | null
  lastUsedAt: number
}

interface Mode {
  id: string
  /** 마지막으로 조작을 시작했거나 도구를 부른 때 */
  lastUsedAt: number
  /** 사람이 마우스로 멈추거나 비서를 끊은 뒤 아직 새로 말하지 않았다 — 비서가 스스로 다시 시작하지 못하게 한다 */
  isWaitingForHuman: boolean
}

const IDLE_STATE: ScreenControlState = {
  id: null,
  status: 'idle',
  phase: null,
  goal: null,
  startedAt: null,
  endedAt: null,
  notes: [],
  summary: null,
  stopReason: null,
  message: null,
  isMode: false,
  modeId: null,
  modeStartedAt: null,
  modeEndedAt: null,
  modeEndReason: null,
  heard: null,
  said: null,
  point: null,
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
  private mode: Mode | null = null
  /** 지금(또는 마지막) 조작을 모드 안에서 시작했는지 */
  private isRunInMode = false
  /** 이 뒤에 한 비서의 말만 said 다: 모드를 켠 때·모드 밖 조작을 시작한 때·사람의 마지막 말 */
  private talkSinceMs = 0

  constructor(private readonly deps: ScreenControlDeps) {}

  state(): ScreenControlState {
    return this.current
  }

  get isActive(): boolean {
    return this.run !== null
  }

  /** 화면에 카드가 떠 있는 동안 (모드 중이거나 조작 중) */
  get isCardUp(): boolean {
    return this.mode !== null || this.run !== null
  }

  get talkSince(): number {
    return this.talkSinceMs
  }

  /** 준비 때와 시작 때 같이 쓰는 지시 요약 검사 */
  checkStart(goal: unknown): string {
    const line = parseLine(goal, MAX_GOAL)
    if (!line) throw new ScreenRefusal(400, 'invalid', `goal 은 1~${MAX_GOAL}자 한 줄`)
    if (this.run) throw new ScreenRefusal(409, 'active', '이미 PC 를 조작하는 중이다. 그 조작을 assistant_screen_finish 로 끝낸 뒤 해라')
    if (this.mode?.isWaitingForHuman) throw new ScreenRefusal(409, 'stopped', `사람이 멈춘 뒤 아직 새로 말하지 않았다. ${MODE_WAIT_HINT}`)
    return line
  }

  /** 모드를 켠다 (켜는 것이 승낙이다 — 부르는 쪽이 사람의 버튼이나 확인을 받았다). 이미 켜져 있으면 그대로 */
  turnOnMode(): ScreenControlState {
    if (this.mode) return this.current
    if (this.run) throw new ScreenRefusal(409, 'active', '이미 PC 를 조작하는 중이다. 그 조작을 끝낸 뒤 켜라')
    const id = randomUUID().slice(0, 8)
    this.mode = { id, lastUsedAt: this.deps.now(), isWaitingForHuman: false }
    this.talkSinceMs = this.deps.now()
    this.log(id, { action: 'mode-on', result: 'ok' })
    this.update({ ...IDLE_STATE, isMode: true, modeId: id, modeStartedAt: this.timeText() })
    return this.current
  }

  /** 비서가 사람의 말대로 모드를 끈다 (하던 조작도 멈춘다). 꺼져 있으면 아무것도 하지 않고 false */
  turnOffMode(): boolean {
    return this.mode !== null && this.stop('assistant', 'Stopped: PC control mode was turned off')
  }

  /** 비서에게 사람의 새 말이 왔다 */
  noteHumanPrompt(): void {
    if (this.mode) this.mode.isWaitingForHuman = false
  }

  /** 이 조작·모드의 비서에게 사람이 한 말. 앞 말의 답(said)은 비운다 */
  hear(text: string): void {
    if (!this.isCardUp) return
    this.talkSinceMs = this.deps.now()
    const shown = talkText(text)
    this.update({ ...this.current, heard: shown === null ? null : { at: this.timeText(), text: shown }, said: null })
  }

  /** 이 조작·모드의 비서가 talkSince 뒤에 마지막으로 한 말 (lastSaidOf). 같은 글이면 알리지 않는다 */
  say({ at, text }: { at: string; text: string | null }): void {
    if (!this.isCardUp || !(Date.parse(at) > this.talkSinceMs) || text === (this.current.said?.text ?? null)) return
    this.update({ ...this.current, said: text === null ? null : { at, text } })
  }

  /** 사람이 화면에서 한 곳을 짚었다 (앞의 핀을 바꾼다). null 이면 지운다. 카드가 떠 있지 않으면 false */
  setPoint(point: Point | null): boolean {
    if (!this.isCardUp) return false
    if (point || this.current.point) this.update({ ...this.current, point: point && { x: point.x, y: point.y, at: this.timeText() } })
    return true
  }

  /** 사람이 비서에게 말했다: 짚은 자리를 비서에게 줄 글로 바꾸고 핀을 지운다. 핀이 없으면 null. screen = 짚은 화면의 실제 크기 */
  takePoint(screen: Size): string | null {
    this.expirePoint()
    const { point } = this.current
    if (!point) return null
    this.setPoint(null)
    const shot = shotSizeOf(screen)
    const at = pointedPixel(point, shot)
    this.log(this.run?.id ?? this.mode?.id ?? '', { action: 'point', at, result: 'ok' })
    return pointedText(at, shot)
  }

  private expirePoint(): void {
    const { point } = this.current
    if (point && this.deps.now() - Date.parse(point.at) >= POINT_TTL_MS) this.setPoint(null)
  }

  /** 사람이 확인한(또는 모드 중의) 지시 하나를 시작한다 */
  start(goal: string): ScreenControlState {
    const line = this.checkStart(goal)
    const id = randomUUID().slice(0, 8)
    this.run = { id, driver: this.deps.openDriver(), abort: new AbortController(), expected: null, shot: null, apps: null, isBusy: false, isPolling: false, stopReason: null, lastUsedAt: this.deps.now() }
    this.isRunInMode = this.mode !== null
    if (this.mode) this.mode.lastUsedAt = this.deps.now()
    const { isMode, modeId, modeStartedAt, modeEndedAt, modeEndReason } = this.current
    // 모드 중이면 대화가 이어지는 중이다 (이 지시를 한 말이 heard, 그 뒤에 짚은 자리가 point)
    const talk = this.mode ? { heard: this.current.heard, said: this.current.said, point: this.current.point } : {}
    if (!this.mode) this.talkSinceMs = this.deps.now()
    this.update({ ...IDLE_STATE, ...talk, isMode, modeId, modeStartedAt, modeEndedAt, modeEndReason, id, status: 'active', phase: 'thinking', goal: line, startedAt: this.timeText() })
    return this.current
  }

  /** 전체 화면. region(마지막 전체 그림 좌표)을 주면 그 부분만 원래 해상도에 가깝게 — 보기 전용이라 좌표 기준(run.shot)은 그대로 둔다 */
  look(region?: unknown): Promise<ScreenView> {
    return this.use((run) => {
      const entry: ScreenLogEntry = { action: region === undefined ? 'look' : 'zoom', result: 'ok' }
      return this.logged(run, () => entry, () => (region === undefined ? this.capture(run, entry) : this.zoom(run, region, entry)))
    })
  }

  /**
   * 동작 하나(action) 또는 묶음(actions)을 차례대로 하고, 화면이 가라앉은 뒤 한 번 찍는다. 화면만 못 찍었으면 view 가 null (동작은 했다).
   * 묶음 도중에 하나가 막히면 남은 것을 하지 않고 partial 과 지금 화면을 준다 (한 동작 꼴은 거절을 던진다)
   */
  act(input: Record<string, unknown>): Promise<{ view: ScreenView | null; partial?: ScreenPartial }> {
    let doneCount = 0
    let totalCount = 0
    const work = async (run: Run) => {
      let entry: ScreenLogEntry = { action: 'act', result: 'ok' }
      return this.logged(run, () => entry, async () => {
        const note = parseLine(input.note, MAX_NOTE)
        if (!note) throw new ScreenRefusal(400, 'invalid', `note 는 1~${MAX_NOTE}자 한 줄 (사람 화면에 보이는, 지금 하는 일)`)
        entry.note = note
        const parsed = parseScreenActions(input, run.shot?.size ?? null)
        if ('error' in parsed) throw new ScreenRefusal(400, 'invalid', parsed.error)
        const { isBatch } = parsed
        const actions = await this.withApps(run, parsed.actions, isBatch)
        if (isBatch) totalCount = actions.length
        this.update({ ...this.current, notes: [...this.current.notes, { at: this.timeText(), text: note }].slice(-MAX_NOTES) })

        let partial: ScreenPartial | undefined
        for (const [index, action] of actions.entries()) {
          // 마지막 동작의 줄은 찍기까지 끝난 뒤 남긴다 (logged)
          if (index > 0) this.log(run.id, entry)
          entry = { action: action.kind, note, result: 'ok' }
          if (isBatch) entry.step = `${index + 1}/${actions.length}`
          if ('at' in action) entry.at = action.at
          if ('to' in action) entry.to = action.to
          if (action.kind === 'type') entry.chars = [...action.text].length
          if (action.kind === 'open') {
            entry.target = action.target.kind
            if (action.target.kind === 'app') entry.app = action.target.name
          }
          try {
            if (index > 0) await this.pause(run, ACTION_GAP_MS)
            await this.perform(run, action, entry)
            doneCount += 1
          } catch (error) {
            const isBlocked = error instanceof ScreenRequestError || error instanceof ScreenRefusal
            if (!isBatch || this.run !== run || !isBlocked) throw error
            entry.result = this.resultOf(run, error)
            partial = { doneCount, totalCount, reason: error instanceof ScreenRequestError ? blockedText(error) : error.message }
            break
          }
        }
        if (partial || actions.at(-1)?.kind !== 'wait') await this.settle(run, entry)
        try {
          return { view: await this.capture(run, entry), partial }
        } catch (error) {
          if (!(error instanceof ScreenRequestError) || this.run !== run) throw error
          if (!partial) entry.result = 'ok (no image)'
          return { view: null, partial }
        }
      })
    }
    return this.use(work).catch((error) => {
      if (totalCount === 0 || !(error instanceof ScreenRefusal) || error.code !== 'stopped') throw error
      throw new ScreenRefusal(error.status, error.code, `${error.message} (이 묶음은 동작 ${totalCount}개 중 ${doneCount}개까지 했다)`)
    })
  }

  /** open 의 앱 이름을 시작 메뉴와 맞춘다. 못 정하는 이름이 있으면 거절한다 (아직 아무 동작도 하지 않았다) */
  private async withApps(run: Run, actions: ScreenAction[], isBatch: boolean): Promise<ScreenAction[]> {
    if (!hasAppToOpen(actions)) return actions
    if (!run.apps) {
      await this.checkpoint(run)
      run.apps = await run.driver.apps()
      this.assertActive(run)
    }
    const resolved = resolveApps(actions, isBatch, run.apps)
    if ('error' in resolved) throw new ScreenRefusal(400, 'invalid', resolved.error)
    return resolved.actions
  }

  /** 앱·주소를 열고 창이 뜰 때까지(활성 창이나 화면이 바뀔 때까지) 기다린다. 볼 때마다 멈춤·넘겨받기를 본다 */
  private async open(run: Run, target: OpenTarget, entry: ScreenLogEntry): Promise<void> {
    const before = await run.driver.probe()
    this.assertNotTaken(run, before)
    const after = await run.driver.open(target)
    run.expected ??= after.cursor
    const startedAt = this.deps.now()
    let changedAt: number | null = null
    try {
      // 횟수로도 막는다 (settle 과 같다)
      for (let count = 0; count < OPEN_MAX_MS / SETTLE_INTERVAL_MS && this.deps.now() - startedAt < OPEN_MAX_MS; count += 1) {
        await this.deps.sleep(SETTLE_INTERVAL_MS, run.abort.signal)
        this.assertActive(run)
        const probe = await run.driver.probe()
        this.assertNotTaken(run, probe)
        if (probe.title !== before.title) return
        if (probe.digest === before.digest) changedAt = null
        else changedAt ??= this.deps.now()
        if (changedAt !== null && this.deps.now() - changedAt >= OPEN_CHANGED_MS) return
      }
    } catch (error) {
      // 이미 열었으니 비교만 못 한 것은 실패가 아니다 (관리자 확인 창이 뜨면 화면을 못 찍는다)
      if (!(error instanceof ScreenRequestError)) throw error
    } finally {
      entry.openMs = this.deps.now() - startedAt
    }
  }

  /** 동작 하나의 입력을 넣는다 (wait 는 기다리고 open 은 연다) */
  private async perform(run: Run, action: ScreenAction, entry: ScreenLogEntry): Promise<void> {
    const startedAt = this.deps.now()
    try {
      const { screen } = await this.checkpoint(run)
      const shot = run.shot ?? { size: screen, screen }
      if ('at' in action) {
        this.assertSameScreen(run, screen)
        entry.screenAt = toScreenPoint(action.at, shot.size, screen)
        if ('to' in action) entry.screenTo = toScreenPoint(action.to, shot.size, screen)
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
      if (action.kind === 'wait') await this.pause(run, action.ms)
      if (action.kind === 'open') await this.open(run, action.target, entry)
    } finally {
      entry.inputMs = this.deps.now() - startedAt
    }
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

  /** 멈춘다. mouse·timeout 은 하던 조작만, 나머지는 모드도 끈다. 멈추거나 끈 것이 없으면 false */
  stop(reason: ScreenStopReason, message = STOP_MESSAGES[reason]): boolean {
    const { mode } = this
    const isModeEnding = mode !== null && reason !== 'mouse' && reason !== 'timeout'
    if (!this.run && !isModeEnding) return false
    if (mode && reason === 'mouse') mode.isWaitingForHuman = true
    // 조작과 모드가 함께 끝나면 화면에는 한 번에 알린다
    const modePatch = isModeEnding ? this.closeMode(reason) : {}
    if (this.run) this.end({ status: 'stopped', stopReason: reason, message, ...modePatch })
    else this.update({ ...this.current, ...modePatch })
    return true
  }

  /** 사람이 비서를 끊었는데 모드는 남긴다: 하던 조작만 멈춘다. 조작이 없었어도 사람이 새로 말할 때까지 다시 시작하지 못한다. 멈춘 조작이 없으면 false */
  stopKeepingMode(): boolean {
    if (this.mode) this.mode.isWaitingForHuman = true
    if (!this.run) return false
    this.end({ status: 'stopped', stopReason: 'user', message: STOP_MESSAGES.user })
    return true
  }

  private closeMode(reason: ScreenModeEndReason): Partial<ScreenControlState> {
    if (this.mode) this.log(this.mode.id, { action: 'mode-off', result: reason })
    this.mode = null
    return { isMode: false, modeEndedAt: this.timeText(), modeEndReason: reason }
  }

  /** SCREEN_TICK_MS 마다: 동작 사이에 사람이 마우스를 움직였는지, 너무 오래 조용한지 (조작이 없으면 모드가). 던지지 않는다 */
  async tick(): Promise<void> {
    const { run, mode } = this
    this.expirePoint()
    if (!run && mode && this.deps.now() - mode.lastUsedAt > SCREEN_MODE_IDLE_MS) this.update({ ...this.current, ...this.closeMode('timeout') })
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
        throw new ScreenRefusal(409, 'blocked', blockedText(error))
      }
      throw error
    } finally {
      run.isBusy = false
      run.lastUsedAt = this.deps.now()
      if (this.mode) this.mode.lastUsedAt = run.lastUsedAt
      if (this.run !== run) run.driver.close()
    }
  }

  /** 커서를 읽어 멈췄는지·넘겨받았는지 본다 */
  private async checkpoint(run: Run) {
    this.assertActive(run)
    const position = await run.driver.position()
    this.assertNotTaken(run, position)
    return position
  }

  private assertNotTaken(run: Run, { cursor }: ScreenPosition): void {
    this.assertActive(run)
    if (!isTakenOver(run.expected, cursor)) return
    this.stop('mouse')
    throw this.notActive()
  }

  /** 마지막 전체 그림의 좌표를 지금 화면에 써도 되는지 */
  private assertSameScreen(run: Run, screen: Size): void {
    if (!run.shot || (run.shot.screen.width === screen.width && run.shot.screen.height === screen.height)) return
    run.shot = null
    throw new ScreenRefusal(409, 'screen-changed', '화면 해상도가 바뀌어 좌표가 맞지 않는다. 새 그림의 좌표를 써라 (그림이 함께 오지 않았으면 assistant_screen_look 으로 다시 봐라)')
  }

  /** 기다리는 동안에도 멈춤·넘겨받기를 본다 */
  private async pause(run: Run, ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= SCREEN_TICK_MS) {
      await this.deps.sleep(Math.min(left, SCREEN_TICK_MS), run.abort.signal)
      await this.checkpoint(run)
    }
  }

  /** 화면 변화가 멈출 때까지. 비교할 때마다 멈춤·넘겨받기를 본다 */
  private async settle(run: Run, entry: ScreenLogEntry): Promise<void> {
    const startedAt = this.deps.now()
    let last: string | null = null
    let sameCount = 0
    try {
      // 횟수로도 막는다 (PC 시계가 뒤로 가도 끝나게)
      for (let count = 0; count < SETTLE_MAX_MS / SETTLE_INTERVAL_MS; count += 1) {
        await this.deps.sleep(SETTLE_INTERVAL_MS, run.abort.signal)
        this.assertActive(run)
        const probe = await run.driver.probe()
        this.assertNotTaken(run, probe)
        sameCount = probe.digest === last ? sameCount + 1 : 0
        last = probe.digest
        const waitedMs = this.deps.now() - startedAt
        if (waitedMs >= SETTLE_MAX_MS || (waitedMs >= SETTLE_MIN_MS && sameCount >= SETTLE_SAME_COUNT)) return
      }
    } catch (error) {
      // 비교만 못 한 것이면 바로 찍어 본다 (거기서도 막히면 그림 없이 답한다)
      if (!(error instanceof ScreenRequestError)) throw error
    } finally {
      entry.settleMs = this.deps.now() - startedAt
    }
  }

  private async capture(run: Run, entry: ScreenLogEntry): Promise<ScreenView> {
    const { screen } = await this.checkpoint(run)
    const size = shotSizeOf(screen)
    const startedAt = this.deps.now()
    const taken = await run.driver.shot(size)
    entry.shotMs = this.deps.now() - startedAt
    run.shot = { size, screen: taken.screen }
    return {
      image: { data: taken.data, mimeType: 'image/jpeg', ...size },
      cursor: toShotPoint(taken.cursor, size, taken.screen),
      activeWindow: taken.title,
    }
  }

  private async zoom(run: Run, input: unknown, entry: ScreenLogEntry): Promise<ScreenView> {
    const parsed = parseRegion(input, run.shot?.size ?? null)
    if ('error' in parsed) throw new ScreenRefusal(400, 'invalid', parsed.error)
    const { region } = parsed
    entry.region = region
    const full = run.shot!.size
    const { screen } = await this.checkpoint(run)
    this.assertSameScreen(run, screen)
    const area = toScreenRegion(region, full, screen)
    const size = shotSizeOf(area)
    const startedAt = this.deps.now()
    const taken = await run.driver.shot(size, area)
    entry.shotMs = this.deps.now() - startedAt
    this.assertSameScreen(run, taken.screen)
    return {
      image: { data: taken.data, mimeType: 'image/jpeg', ...size },
      cursor: toShotPoint(taken.cursor, full, taken.screen),
      activeWindow: taken.title,
      region,
      note: `확대한 그림은 보기 전용이다. 이 그림의 좌표로 누르지 마라 — 동작 좌표(와 여기 cursor·region)는 마지막에 받은 전체 그림(${full.width}×${full.height}) 기준이다`,
    }
  }

  /** 보기·동작 하나를 하고 (실패해도) 로그 한 줄을 남긴다. 하는 동안 단계는 acting */
  private async logged<T>(run: Run, entryOf: () => ScreenLogEntry, work: () => Promise<T>): Promise<T> {
    this.update({ ...this.current, phase: 'acting' })
    try {
      return await work()
    } catch (error) {
      entryOf().result = this.resultOf(run, error)
      throw error
    } finally {
      this.log(run.id, entryOf())
      if (this.run === run) this.update({ ...this.current, phase: 'thinking' })
    }
  }

  /** 거절 문구는 비서가 넣은 값(키 이름)을 담을 수 있어 코드만 적는다 */
  private resultOf(run: Run, error: unknown): string {
    if (this.run !== run) return `stopped ${run.stopReason ?? ''}`.trim()
    if (error instanceof ScreenRefusal) return `refused ${error.code}`
    if (error instanceof ScreenRequestError) return `failed ${error.message}`
    return error instanceof ScreenHelperGoneError ? 'failed (helper gone)' : 'failed'
  }

  private log(id: string, entry: ScreenLogEntry): void {
    try {
      this.deps.log(id, this.timeText(), entry)
    } catch (error) {
      console.error(`PC 조작 로그를 쓰지 못함: ${error}`)
    }
  }

  private assertActive(run: Run): void {
    if (this.run !== run) throw this.notActive()
  }

  private notActive(): ScreenRefusal {
    const { status, stopReason } = this.current
    if (status === 'stopped' && stopReason) {
      const text = (this.mode && MODE_KEPT_TEXTS[stopReason]) ?? STOPPED_TEXTS[stopReason]
      return new ScreenRefusal(409, 'stopped', this.isRunInMode && !this.mode ? `${text} ${MODE_OFF_TEXT}` : text)
    }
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
    run.stopReason = patch.stopReason ?? null
    run.abort.abort()
    this.log(run.id, { action: 'end', result: run.stopReason ? `stopped ${run.stopReason}` : 'finished' })
    // 동작 중이면 그 동작이 단추를 떼고 나서 닫는다 (use)
    if (!run.isBusy) run.driver.close()
    this.update({ ...this.current, ...patch, phase: null, endedAt: this.timeText() })
  }

  private update(state: ScreenControlState): void {
    // 카드가 내려가면 짚은 자리도 없다
    this.current = this.isCardUp || !state.point ? state : { ...state, point: null }
    this.deps.onChange(this.current)
  }

  private timeText(): string {
    return new Date(this.deps.now()).toISOString()
  }
}
