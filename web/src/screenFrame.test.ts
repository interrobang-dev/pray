import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FrameLoop, parseCursor, type FrameState, type LoadedFrame } from './screenFrame'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function setup() {
  const requests: { tag: string | null; resolve: (value: LoadedFrame<string>) => void; reject: (error: Error) => void }[] = []
  const states: FrameState<string>[] = []
  const discarded: string[] = []
  const loop = new FrameLoop<string>({
    load: (tag) => new Promise((resolve, reject) => requests.push({ tag, resolve, reject })),
    onState: (state) => states.push(state),
    discard: (value) => discarded.push(value),
    now: () => Date.now(),
  })
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
  const answer = async (fresh: LoadedFrame<string>['fresh'], cursor: LoadedFrame<string>['cursor'] = null) => {
    requests.at(-1)!.resolve({ fresh, cursor })
    await pass(0)
  }
  const fail = async () => {
    requests.at(-1)!.reject(new Error('503'))
    await pass(0)
  }
  return { loop, requests, states, discarded, pass, answer, fail }
}

describe('FrameLoop', () => {
  it('앞 요청이 끝나야 다음을 보내고, 간격은 시작에서 시작까지다', async () => {
    const { loop, requests, pass, answer } = setup()
    loop.setInterval(500)
    loop.start()
    await pass(3000)
    expect(requests).toHaveLength(1)
    await answer({ value: 'a', tag: '1' })
    expect(requests).toHaveLength(2)
    await pass(200)
    await answer({ value: 'b', tag: '2' })
    await pass(299)
    expect(requests).toHaveLength(2)
    await pass(1)
    expect(requests).toHaveLength(3)
    expect(requests.map(({ tag }) => tag)).toEqual([null, '1', '2'])
  })

  it('그대로면 다시 그리지 않고, 바뀌면 앞 그림을 버린다', async () => {
    const { loop, states, discarded, pass, answer } = setup()
    loop.setInterval(500)
    loop.start()
    await answer({ value: 'a', tag: '1' })
    await pass(500)
    await answer(null)
    expect(states).toEqual([{ frame: 'a', cursor: null, isPending: false, isStalled: false }])
    await pass(500)
    await answer({ value: 'b', tag: '2' })
    expect(discarded).toEqual(['a'])
    expect(states.at(-1)?.frame).toBe('b')
  })

  it('그림이 그대로여도 커서가 움직이면 알리고 그림은 버리지 않는다', async () => {
    const { loop, states, discarded, pass, answer, fail } = setup()
    loop.setInterval(500)
    loop.start()
    await answer({ value: 'a', tag: '1' }, { x: 0.1, y: 0.2 })
    await pass(500)
    await answer(null, { x: 0.1, y: 0.2 })
    expect(states).toHaveLength(1)
    await pass(500)
    await answer(null, { x: 0.3, y: 0.2 })
    expect(states.at(-1)).toEqual({ frame: 'a', cursor: { x: 0.3, y: 0.2 }, isPending: false, isStalled: false })
    await pass(500)
    await fail()
    expect(states).toHaveLength(2)
    await pass(2500)
    await answer(null, null)
    expect(states.at(-1)).toEqual({ frame: 'a', cursor: null, isPending: false, isStalled: false })
    expect(discarded).toEqual([])
  })

  it('크게 보기로 빨라지면 기다리지 않고 바로 받는다', async () => {
    const { loop, requests, pass, answer } = setup()
    loop.start()
    await answer({ value: 'a', tag: '1' })
    await pass(1000)
    expect(requests).toHaveLength(1)
    loop.setInterval(500)
    await pass(0)
    expect(requests).toHaveLength(2)
  })

  it('안 보이는 동안 요청을 멈추고 그림은 둔다. 다시 보이면 바로 받는다', async () => {
    const { loop, requests, states, pass, answer } = setup()
    loop.start()
    await answer({ value: 'a', tag: '1' })
    loop.setPaused(true)
    await pass(60_000)
    expect(requests).toHaveLength(1)
    expect(states.at(-1)?.frame).toBe('a')
    loop.setPaused(false)
    await pass(0)
    expect(requests).toHaveLength(2)
  })

  it('못 받으면 앞 그림을 두고 느리게 다시 하고, 세 번 이어지면 멈췄다고 알린다', async () => {
    const { loop, requests, states, pass, answer, fail } = setup()
    loop.setInterval(500)
    loop.start()
    await answer({ value: 'a', tag: '1' })
    await pass(500)
    await fail()
    await pass(2000)
    expect(requests).toHaveLength(2)
    await pass(500)
    await fail()
    expect(states.at(-1)?.isStalled).toBe(false)
    await pass(2500)
    await fail()
    expect(states.at(-1)).toEqual({ frame: 'a', cursor: null, isPending: false, isStalled: true })
    await pass(2500)
    await answer(null)
    expect(states.at(-1)?.isStalled).toBe(false)
  })

  it('끄면 비우고, 받던 그림은 다시 켰어도 버린 뒤 처음부터 받는다', async () => {
    const { loop, requests, states, discarded, pass, answer } = setup()
    loop.setInterval(500)
    loop.start()
    await answer({ value: 'a', tag: '1' })
    await pass(500)
    loop.stop()
    expect(states.at(-1)).toEqual({ frame: null, cursor: null, isPending: true, isStalled: false })
    loop.start()
    expect(requests).toHaveLength(2)
    await answer({ value: 'old', tag: '2' })
    expect(discarded).toEqual(['a', 'old'])
    expect(requests).toHaveLength(3)
    expect(requests[2].tag).toBeNull()
    loop.stop()
    await answer(null)
    await pass(60_000)
    expect(requests).toHaveLength(3)
  })
})

describe('parseCursor', () => {
  it('서버 머리를 읽고, 없거나 꼴이 틀리면 null', () => {
    expect(parseCursor('0.4312,0.2210')).toEqual({ x: 0.4312, y: 0.221 })
    expect(parseCursor('1.0000,0.0002')).toEqual({ x: 1, y: 0.0002 })
    for (const header of [null, '', '0.5', '-0.1000,0.5000', 'NaN,0.5000']) expect(parseCursor(header)).toBeNull()
  })
})
