import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { timeoutSignal } from './fetchTimeout'

describe('timeoutSignal', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('시간이 지나면 TimeoutError 로 끊긴다', () => {
    const { signal } = timeoutSignal(1_000)
    vi.advanceTimersByTime(999)
    expect(signal.aborted).toBe(false)
    vi.advanceTimersByTime(1)
    expect(signal.aborted).toBe(true)
    expect((signal.reason as DOMException).name).toBe('TimeoutError')
  })

  it('parent 가 끊으면 같이 끊긴다 (이미 끊긴 parent 도)', () => {
    const parent = new AbortController()
    const { signal } = timeoutSignal(1_000, parent.signal)
    parent.abort()
    expect(signal.aborted).toBe(true)
    const already = timeoutSignal(1_000, parent.signal)
    expect(already.signal.aborted).toBe(true)
  })

  it('clear 하면 시간이 지나도 parent 가 끊어도 그대로다', () => {
    const parent = new AbortController()
    const { signal, clear } = timeoutSignal(1_000, parent.signal)
    clear()
    vi.advanceTimersByTime(5_000)
    parent.abort()
    expect(signal.aborted).toBe(false)
  })
})
