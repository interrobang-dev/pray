import { describe, expect, it } from 'vitest'
import { ToastTestRelay, type RelayTimers } from './toastTestRelay.js'

/** 손으로 돌리는 시계 */
function fakeTimers(): RelayTimers & { advance: (ms: number) => void } {
  let now = 0
  let tasks: { at: number; callback: () => void; id: number }[] = []
  let nextId = 1
  return {
    setTimeout: (callback, ms) => {
      const id = nextId++
      tasks.push({ at: now + ms, callback, id })
      return id
    },
    clearTimeout: (handle) => {
      tasks = tasks.filter((task) => task.id !== handle)
    },
    advance: (ms) => {
      now += ms
      const due = tasks.filter((task) => task.at <= now)
      tasks = tasks.filter((task) => task.at > now)
      for (const task of due) task.callback()
    },
  }
}

describe('ToastTestRelay', () => {
  it('기다리는 트레이가 있으면 요청이 바로 닿는다', async () => {
    const relay = new ToastTestRelay(fakeTimers())
    const { result } = relay.wait(25_000)
    expect(await relay.request(3000)).toBe('shown')
    expect(await result).toEqual({ id: 1 })
  })

  it('기다리기는 시간이 지나면 null', async () => {
    const timers = fakeTimers()
    const relay = new ToastTestRelay(timers)
    const { result } = relay.wait(25_000)
    timers.advance(25_000)
    expect(await result).toBeNull()
  })

  it('기다리는 트레이가 없으면 잠깐 두었다가 다음 기다리기가 가져간다', async () => {
    const timers = fakeTimers()
    const relay = new ToastTestRelay(timers)
    const asked = relay.request(3000)
    timers.advance(1000)
    expect(await relay.wait(25_000).result).toEqual({ id: 1 })
    expect(await asked).toBe('shown')
  })

  it('아무도 안 가져가면 no-tray 이고 뒤에 온 기다리기는 받지 않는다', async () => {
    const timers = fakeTimers()
    const relay = new ToastTestRelay(timers)
    const asked = relay.request(3000)
    timers.advance(3000)
    expect(await asked).toBe('no-tray')
    const { result } = relay.wait(25_000)
    timers.advance(25_000)
    expect(await result).toBeNull()
  })

  it('연결이 끊긴 기다리기는 요청을 받지 않는다', async () => {
    const timers = fakeTimers()
    const relay = new ToastTestRelay(timers)
    const first = relay.wait(25_000)
    first.cancel()
    expect(await first.result).toBeNull()
    const asked = relay.request(3000)
    timers.advance(3000)
    expect(await asked).toBe('no-tray')
  })
})
