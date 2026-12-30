import { useEffect, useState } from 'react'
import { FETCH_TIMEOUT_MS, timeoutSignal } from './fetchTimeout'
import type { ScreenPoint } from './screenControl'

/**
 * PC 조작 카드의 연속 화면 받기 (다른 기기의 카드·크게 보기). 규칙 → .claude/rules/screen-control.md "연속 화면"
 */

/** 받은 그림 하나. url 은 이 페이지 메모리의 blob 주소다 */
export interface ScreenFrame {
  url: string
  width: number
  height: number
}

/** 요청을 시작하는 간격: 크게 보는 동안과 카드의 작은 그림 */
const VIEWER_INTERVAL_MS = 500
const CARD_INTERVAL_MS = 2500
/** 실패가 이만큼 이어지면 멈춘 화면이라고 알린다 */
const STALLED_FAILURES = 3

export interface LoadedFrame<T> {
  /** 새 그림. 화면이 그대로면 null */
  fresh: { value: T; tag: string | null } | null
  /** 마우스 커서 자리. 그림에는 없어 따로 온다. 주 모니터 밖이거나 옛 서버면 null */
  cursor: ScreenPoint | null
}

/** 화면에 보일 것. isPending = 아직 한 번도 답을 못 받음 (자리를 잡아 둔다), isStalled = 이어서 실패해 앞 그림이 남아 있다 */
export interface FrameState<T> {
  frame: T | null
  cursor: ScreenPoint | null
  isPending: boolean
  isStalled: boolean
}

export const NO_FRAME = { frame: null, cursor: null, isPending: true, isStalled: false }

interface FrameLoopDeps<T> {
  /** 앞 그림의 tag 를 주고 새 그림과 커서 자리를 받는다 */
  load: (tag: string | null) => Promise<LoadedFrame<T>>
  onState: (state: FrameState<T>) => void
  /** 쓰지 않게 된 그림 */
  discard: (value: T) => void
  now: () => number
}

/**
 * 켜져 있는 동안 되풀이해 받는다. 앞 요청이 끝난 뒤에만 다음을 보내 느린 회선에서 쌓이지 않고, 간격은 시작에서 시작까지다.
 * 못 받으면 앞 그림을 두고 느린 간격으로 다시 해 본다. 끄면 그림을 비우고 받던 것은 버린다. 쉬게 하면(setPaused) 그림은 두고 요청만 멈춘다
 */
export class FrameLoop<T> {
  private isOn = false
  private isPaused = false
  private isRunning = false
  private intervalMs = CARD_INTERVAL_MS
  private state: FrameState<T> = NO_FRAME
  private tag: string | null = null
  private failures = 0
  /** 끌 때마다 늘어난다 */
  private generation = 0
  private wake: (() => void) | null = null

  constructor(private readonly deps: FrameLoopDeps<T>) {}

  start(): void {
    this.isOn = true
    this.kick()
  }

  stop(): void {
    if (!this.isOn) return
    this.isOn = false
    this.generation += 1
    this.tag = null
    this.failures = 0
    this.show(NO_FRAME)
    this.wake?.()
  }

  setPaused(isPaused: boolean): void {
    this.isPaused = isPaused
    this.kick()
  }

  /** 빨라지면 기다리던 것을 깨워 바로 받는다 */
  setInterval(ms: number): void {
    const isFaster = ms < this.intervalMs
    this.intervalMs = ms
    if (isFaster) this.wake?.()
  }

  private kick(): void {
    if (this.isRunning) this.wake?.()
    else if (this.isOn && !this.isPaused) void this.run()
  }

  private async run(): Promise<void> {
    this.isRunning = true
    while (this.isOn && !this.isPaused) {
      const { generation } = this
      const startedAt = this.deps.now()
      let loaded: LoadedFrame<T> | null = null
      let isFailed = false
      try {
        loaded = await this.deps.load(this.tag)
      } catch {
        isFailed = true
      }
      if (generation !== this.generation) {
        if (loaded?.fresh) this.deps.discard(loaded.fresh.value)
        continue
      }
      this.failures = isFailed ? this.failures + 1 : 0
      if (loaded?.fresh) this.tag = loaded.fresh.tag
      this.show({ frame: loaded?.fresh ? loaded.fresh.value : this.state.frame, cursor: loaded ? loaded.cursor : this.state.cursor, isPending: false, isStalled: this.failures >= STALLED_FAILURES })
      const interval = isFailed ? Math.max(this.intervalMs, CARD_INTERVAL_MS) : this.intervalMs
      await this.nap(interval - (this.deps.now() - startedAt))
    }
    this.isRunning = false
  }

  private show(state: FrameState<T>): void {
    const { frame, cursor, isPending, isStalled } = this.state
    const isSameCursor = cursor?.x === state.cursor?.x && cursor?.y === state.cursor?.y
    if (frame === state.frame && isSameCursor && isPending === state.isPending && isStalled === state.isStalled) return
    this.state = state
    this.deps.onState(state)
    if (frame !== null && frame !== state.frame) this.deps.discard(frame)
  }

  private nap(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer)
        this.wake = null
        resolve()
      }
      const timer = setTimeout(finish, Math.max(0, ms))
      this.wake = finish
    })
  }
}

/** 서버의 `X-Screen-Cursor: 0.4312,0.2210` (전체 화면의 0~1 비율). 없거나 꼴이 틀리면 null */
export function parseCursor(header: string | null): ScreenPoint | null {
  const match = /^([01]\.\d+),([01]\.\d+)$/.exec(header ?? '')
  return match && { x: Number(match[1]), y: Number(match[2]) }
}

async function loadFrame(tag: string | null): Promise<LoadedFrame<ScreenFrame>> {
  const { signal, clear } = timeoutSignal(FETCH_TIMEOUT_MS)
  let blob: Blob
  let nextTag: string | null
  let cursor: ScreenPoint | null
  try {
    // If-None-Match 를 직접 주면 브라우저 캐시를 거치지 않고 304 가 그대로 온다
    const response = await fetch('/api/screen-control/frame', { signal, headers: tag ? { 'If-None-Match': tag } : {} })
    cursor = parseCursor(response.headers.get('X-Screen-Cursor'))
    if (response.status === 304) return { fresh: null, cursor }
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    nextTag = response.headers.get('ETag')
    blob = await response.blob()
  } finally {
    clear()
  }
  const url = URL.createObjectURL(blob)
  try {
    // 다 푼 뒤 바꿔 끼워 바뀔 때 깜박이지 않는다
    const image = new Image()
    image.src = url
    await image.decode()
    return { fresh: { value: { url, width: image.naturalWidth, height: image.naturalHeight }, tag: nextTag }, cursor }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

/** 이 PC 의 지금 화면. isWanted 가 false 면(이 PC 화면·카드 없음) 받지 않는다. 페이지가 안 보이는 동안(폰 화면 꺼짐·앱이 뒤로 감) 쉰다 */
export function useScreenFrame(isWanted: boolean, isViewing: boolean): FrameState<ScreenFrame> {
  const [state, setState] = useState<FrameState<ScreenFrame>>(NO_FRAME)
  const [loop] = useState(
    () =>
      new FrameLoop<ScreenFrame>({
        load: loadFrame,
        onState: setState,
        // 화면이 새 그림으로 다시 그려진 뒤 앞 그림을 메모리에서 놓는다
        discard: ({ url }) => setTimeout(() => URL.revokeObjectURL(url), 1000),
        now: () => performance.now(),
      }),
  )
  useEffect(() => loop.setInterval(isViewing ? VIEWER_INTERVAL_MS : CARD_INTERVAL_MS), [loop, isViewing])
  useEffect(() => {
    if (!isWanted) return
    const onVisibility = () => loop.setPaused(document.visibilityState === 'hidden')
    onVisibility()
    loop.start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      loop.stop()
    }
  }, [loop, isWanted])
  return state
}
