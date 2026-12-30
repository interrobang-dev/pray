import { describe, expect, it, vi } from 'vitest'
import { shotSizeOf, type Point, type Size } from './screenAction.js'
import { ScreenHelperGoneError, ScreenRequestError, type LiveDriver } from './screenHelper.js'
import { cursorHeader, LIVE_IDLE_MS, LIVE_RETRY_MS, liveSizeOf, ScreenLive } from './screenLive.js'

function setup() {
  const world = { now: 0, isUp: true, screen: { width: 1920, height: 1080 } as Size, cursor: { x: 0, y: 0 } as Point, tag: 'a', opened: 0, closed: 0, isGone: false, fail: null as Error | null, onLive: async () => {} }
  const calls: { size: Size; known: string | null }[] = []
  const live = new ScreenLive({
    openDriver: (): LiveDriver => {
      world.opened += 1
      world.isGone = false
      return {
        position: async () => ({ cursor: world.cursor, screen: world.screen, title: '' }),
        live: async (size, _quality, known) => {
          calls.push({ size, known })
          await world.onLive()
          if (world.fail) throw world.fail
          return { cursor: world.cursor, screen: world.screen, title: '', tag: world.tag, data: known === world.tag ? null : Buffer.from(world.tag).toString('base64') }
        },
        isGone: () => world.isGone,
        close: () => (world.closed += 1),
      }
    },
    now: () => world.now,
    isUp: () => world.isUp,
  })
  return { world, live, calls }
}

describe('liveSizeOf', () => {
  it('비서가 받는 전체 그림과 비율이 같다', () => {
    for (const screen of [{ width: 2560, height: 1440 }, { width: 1920, height: 1200 }, { width: 3440, height: 1440 }]) {
      const live = liveSizeOf(screen)
      const shot = shotSizeOf(screen)
      expect(live.width).toBeLessThan(shot.width)
      expect(Math.abs(live.width / live.height - shot.width / shot.height)).toBeLessThan(0.005)
    }
  })
})

describe('ScreenLive', () => {
  it('카드가 없으면 도우미를 띄우지 않는다', async () => {
    const { world, live } = setup()
    world.isUp = false
    expect(await live.frame()).toBeNull()
    expect(world.opened).toBe(0)
  })

  it('화면이 그대로면 같은 tag 와 그림을 준다', async () => {
    const { world, live, calls } = setup()
    const first = await live.frame()
    expect(first).toMatchObject({ tag: 'a', jpeg: Buffer.from('a') })
    expect(await live.frame()).toEqual(first)
    world.tag = 'b'
    expect((await live.frame())?.jpeg.toString()).toBe('b')
    expect(calls.map(({ known }) => known)).toEqual([null, 'a', 'a'])
    expect(world.opened).toBe(1)
  })

  it('커서만 움직이면 tag 와 그림은 그대로이고 커서 자리만 새것이다', async () => {
    const { world, live, calls } = setup()
    world.cursor = { x: 959, y: 539 }
    const first = await live.frame()
    expect(cursorHeader(first!.cursor)).toBe('0.4997,0.4995')
    world.cursor = { x: 1919, y: 0 }
    const second = await live.frame()
    expect(calls.at(-1)?.known).toBe('a')
    expect(second?.tag).toBe(first?.tag)
    expect(second?.jpeg).toBe(first?.jpeg)
    expect(cursorHeader(second!.cursor)).toBe('0.9997,0.0005')
  })

  it('커서가 주 모니터 밖이면 자리가 없다', async () => {
    const { world, live } = setup()
    for (const cursor of [{ x: -1, y: 5 }, { x: 1920, y: 5 }, { x: 5, y: -1 }, { x: 5, y: 1080 }]) {
      world.cursor = cursor
      const frame = await live.frame()
      expect(frame?.cursor).toBeNull()
      expect(cursorHeader(frame!.cursor)).toBeNull()
    }
  })

  it('같이 온 요청은 한 번 찍은 것을 나눠 받는다', async () => {
    const { live, calls } = setup()
    const [a, b] = await Promise.all([live.frame(), live.frame()])
    expect(a).toBe(b)
    expect(calls).toHaveLength(1)
  })

  it('해상도가 바뀌면 새 크기로 다시 찍는다', async () => {
    const { world, live, calls } = setup()
    await live.frame()
    world.screen = { width: 1024, height: 768 }
    await live.frame()
    expect(calls.at(-1)).toEqual({ size: liveSizeOf(world.screen), known: null })
    expect(live.screen).toEqual(world.screen)
  })

  it('보는 요청이 한동안 없으면 도우미만 닫고, 다시 보면 새로 띄운다', async () => {
    const { world, live } = setup()
    await live.frame()
    world.now = LIVE_IDLE_MS
    live.tick()
    expect(world.closed).toBe(0)
    world.now += 1
    live.tick()
    expect(world.closed).toBe(1)
    // 핀 좌표를 바꿀 화면 크기는 카드가 내려갈 때까지 둔다
    expect(live.screen).toEqual(world.screen)
    await live.frame()
    expect(world.opened).toBe(2)
  })

  it('찍는 사이 카드가 내려가면 그 그림을 주지 않는다', async () => {
    const { world, live } = setup()
    world.onLive = async () => live.close()
    expect(await live.frame()).toBeNull()
    expect(world.closed).toBe(1)
    expect(live.screen).toBeNull()
    world.onLive = async () => {
      live.close()
      throw new ScreenHelperGoneError('닫음')
    }
    expect(await live.frame()).toBeNull()
  })

  it('한 번 못 찍은 것은 도우미를 그대로 쓰고, 죽었으면 잠시 뒤에 새로 띄운다', async () => {
    const { world, live } = setup()
    world.fail = new ScreenRequestError('잠금 화면')
    await expect(live.frame()).rejects.toThrow('잠금 화면')
    world.fail = null
    await live.frame()
    expect(world.opened).toBe(1)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    world.fail = new ScreenHelperGoneError('끝남')
    world.isGone = true
    await expect(live.frame()).rejects.toThrow('끝남')
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
    world.fail = null
    await expect(live.frame()).rejects.toThrow()
    expect(world.opened).toBe(1)
    world.now += LIVE_RETRY_MS
    expect(await live.frame()).not.toBeNull()
    expect(world.opened).toBe(2)
  })
})
