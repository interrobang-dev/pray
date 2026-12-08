/**
 * 설정 창 Test 버튼 → 이 PC 트레이로 시험 토스트 요청 넘기기. 트레이는 `GET /api/notification-settings/test/wait` 를
 * 붙잡아 두고(긴 폴링) 서버는 `POST /api/notification-settings/test` 가 오면 기다리는 트레이 하나에 바로 답한다.
 * 기다리는 트레이가 없으면 잠깐(pickupMs) 둬서 다음 기다리기가 가져가게 하고, 그래도 없으면 'no-tray'.
 * 요청에는 글이 없다 (시험 문구는 트레이에 고정이다). 시계는 주입한다 (테스트)
 */

export interface RelayTimers {
  setTimeout: (callback: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

const realTimers: RelayTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
}

interface Waiter {
  resolve: (test: { id: number } | null) => void
  timer: unknown
}

interface Pending {
  id: number
  resolve: (result: 'shown' | 'no-tray') => void
  timer: unknown
}

export class ToastTestRelay {
  private nextId = 1
  private readonly waiters = new Set<Waiter>()
  private readonly pending: Pending[] = []

  constructor(private readonly timers: RelayTimers = realTimers) {}

  /** 트레이의 기다리기: 요청이 오면 `{ id }`, waitMs 안에 없으면 null. 연결이 끊기면 cancel 을 부른다 */
  wait(waitMs: number): { result: Promise<{ id: number } | null>; cancel: () => void } {
    const queued = this.pending.shift()
    if (queued) {
      this.timers.clearTimeout(queued.timer)
      queued.resolve('shown')
      return { result: Promise.resolve({ id: queued.id }), cancel: () => undefined }
    }
    let waiter!: Waiter
    const result = new Promise<{ id: number } | null>((resolve) => {
      waiter = {
        resolve: (test) => {
          this.waiters.delete(waiter)
          this.timers.clearTimeout(waiter.timer)
          resolve(test)
        },
        timer: null,
      }
      waiter.timer = this.timers.setTimeout(() => waiter.resolve(null), waitMs)
    })
    this.waiters.add(waiter)
    return { result, cancel: () => this.waiters.has(waiter) && waiter.resolve(null) }
  }

  /** 화면의 Test: 기다리는 트레이가 받으면 'shown', pickupMs 안에 아무도 안 받으면 'no-tray' */
  request(pickupMs: number): Promise<'shown' | 'no-tray'> {
    const id = this.nextId++
    const [waiter] = this.waiters
    if (waiter) {
      waiter.resolve({ id })
      return Promise.resolve('shown')
    }
    return new Promise((resolve) => {
      const entry: Pending = { id, resolve, timer: null }
      entry.timer = this.timers.setTimeout(() => {
        const index = this.pending.indexOf(entry)
        if (index >= 0) this.pending.splice(index, 1)
        resolve('no-tray')
      }, pickupMs)
      this.pending.push(entry)
    })
  }
}
