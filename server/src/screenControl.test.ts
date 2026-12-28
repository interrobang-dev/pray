import { describe, expect, it } from 'vitest'
import type { Point, RawInput } from './screenAction.js'
import { ScreenControl, SCREEN_IDLE_MS, type ScreenControlState, type ScreenRefusal } from './screenControl.js'
import { ScreenHelperGoneError, ScreenRequestError, type ScreenDriver } from './screenHelper.js'

/** 가짜 화면·마우스 (실제 입력을 넣지 않는다). onInput 으로 그 사이 사람이 하는 일을 흉내 낸다 */
function setup() {
  const world = {
    now: 0,
    cursor: { x: 500, y: 500 } as Point,
    screen: { width: 1920, height: 1080 },
    inputs: [] as RawInput[][],
    isClosed: false,
    onInput: (_count: number) => {},
    onSleep: () => {},
    failShot: null as Error | null,
    failPosition: null as Error | null,
  }
  const states: ScreenControlState[] = []
  const position = () => ({ cursor: world.cursor, screen: world.screen, title: '메모장' })
  const driver: ScreenDriver = {
    position: async () => {
      if (world.failPosition) throw world.failPosition
      return position()
    },
    shot: async () => {
      if (world.failShot) throw world.failShot
      return { ...position(), data: 'QUJD' }
    },
    input: async (inputs) => {
      if (world.isClosed) throw new ScreenHelperGoneError('닫힘')
      world.inputs.push(inputs)
      const move = inputs.find((input) => input.type === 'move')
      if (move) world.cursor = { x: move.x, y: move.y }
      world.onInput(world.inputs.length)
      return position()
    },
    close: () => (world.isClosed = true),
  }
  const control = new ScreenControl({
    openDriver: () => {
      world.isClosed = false
      return driver
    },
    now: () => world.now,
    sleep: async () => world.onSleep(),
    onChange: (state) => states.push(state),
  })
  return { world, control, states }
}

const refusal = async (work: Promise<unknown>): Promise<ScreenRefusal> => work.then(() => Promise.reject(new Error('거절되지 않음')), (error) => error as ScreenRefusal)
const click = { action: 'click', x: 100, y: 100, note: '누르기' }

describe('ScreenControl', () => {
  it('시작하지 않으면 보기·동작·끝이 모두 거절된다', async () => {
    const { control, world } = setup()
    for (const work of [() => control.look(), () => control.act(click), () => control.finish('끝')]) expect(await refusal(work())).toMatchObject({ status: 409, code: 'not-started' })
    expect(world.inputs).toEqual([])
    expect(control.stop('user')).toBe(false)
    expect(control.state().status).toBe('idle')
  })

  it('시작 → 보기 → 동작(메모·그림) → 끝', async () => {
    const { control, world, states } = setup()
    control.start('메모장에 적기')
    expect(control.state()).toMatchObject({ status: 'active', goal: '메모장에 적기', notes: [] })
    const seen = await control.look()
    expect(seen).toMatchObject({ image: { width: 1456, height: 819, data: 'QUJD' }, activeWindow: '메모장', cursor: { x: 379, y: 379 } })
    expect((await control.act(click)).view?.image.data).toBe('QUJD')
    expect(world.inputs).toHaveLength(2)
    expect(control.state().notes.map((note) => note.text)).toEqual(['누르기'])
    await control.finish('다 적었다')
    expect(control.state()).toMatchObject({ status: 'finished', summary: '다 적었다', stopReason: null })
    expect(world.isClosed).toBe(true)
    expect(states.map((state) => state.status)).toEqual(['active', 'active', 'finished'])
    expect(JSON.stringify(states)).not.toContain('QUJD')
    expect(await refusal(control.look())).toMatchObject({ code: 'not-started' })
  })

  it('한 번에 한 조작만, 한 번에 한 동작만', async () => {
    const { control } = setup()
    control.start('하나')
    expect(() => control.start('둘')).toThrow('이미 PC 를 조작하는 중')
    const first = control.look()
    expect(await refusal(control.look())).toMatchObject({ code: 'busy' })
    await first
    control.stop('user')
    expect(control.start('둘').goal).toBe('둘')
  })

  it('메모가 없거나 그림을 안 보고 좌표를 쓰면 아무것도 넣지 않는다', async () => {
    const { control, world } = setup()
    control.start('일')
    expect(await refusal(control.act(click))).toMatchObject({ status: 400 })
    await control.look()
    expect(await refusal(control.act({ ...click, note: ' ' }))).toMatchObject({ status: 400 })
    expect(world.inputs).toEqual([])
    expect(control.isActive).toBe(true)
  })

  it('Stop 뒤 도구 호출은 사람이 멈췄다는 응답을 받는다', async () => {
    const { control, world } = setup()
    control.start('일')
    expect(control.stop('user')).toBe(true)
    expect(world.isClosed).toBe(true)
    expect(control.state()).toMatchObject({ status: 'stopped', stopReason: 'user', message: 'Stopped' })
    for (const work of [() => control.look(), () => control.act(click), () => control.finish('끝')]) {
      const error = await refusal(work())
      expect(error.code).toBe('stopped')
      expect(error.message).toContain('사람이 멈췄다')
    }
  })

  it('글을 치는 중 Stop 이면 남은 글을 넣지 않는다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.onInput = (count) => {
      if (count === 2) control.stop('user')
    }
    expect(await refusal(control.act({ action: 'type', text: 'a'.repeat(200), note: '적기' }))).toMatchObject({ code: 'stopped' })
    expect(world.inputs).toHaveLength(2)
    expect(world.isClosed).toBe(true)
  })

  it('끌다가 멈추면 왼쪽 단추를 떼고 나서 닫는다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    world.onInput = (count) => {
      if (count === 4) control.stop('user')
    }
    expect(await refusal(control.act({ action: 'drag', x: 1, y: 1, toX: 500, toY: 500, note: '끌기' }))).toMatchObject({ code: 'stopped' })
    expect(world.inputs).toHaveLength(5)
    expect(world.inputs.at(-1)).toEqual([{ type: 'mouse', flags: 4, data: 0 }])
    expect(world.isClosed).toBe(true)
  })

  it('첫 입력 전에는 마우스를 움직여도 되고, 우리가 둔 뒤에 움직이면 넘겨받은 것', async () => {
    const { control, world } = setup()
    control.start('일')
    world.cursor = { x: 10, y: 10 }
    await control.tick()
    await control.look()
    expect(control.isActive).toBe(true)
    await control.act(click)
    await control.tick()
    expect(control.isActive).toBe(true)
    world.cursor = { x: 900, y: 10 }
    await control.tick()
    expect(control.state()).toMatchObject({ status: 'stopped', stopReason: 'mouse', message: 'Stopped: the mouse was moved' })
    expect((await refusal(control.act(click))).message).toContain('사람이 멈췄다')
  })

  it('옮긴 뒤 누르기 전에 사람이 움직이면 누르지 않는다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    world.onSleep = () => (world.cursor = { x: 1500, y: 900 })
    expect(await refusal(control.act(click))).toMatchObject({ code: 'stopped' })
    expect(world.inputs).toHaveLength(1)
    expect(control.state().stopReason).toBe('mouse')
  })

  it('해상도가 바뀌면 옛 좌표로 누르지 않고 다시 보게 한다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    world.screen = { width: 1280, height: 720 }
    expect(await refusal(control.act(click))).toMatchObject({ code: 'screen-changed' })
    expect(world.inputs).toEqual([])
    await control.look()
    expect((await control.act(click)).view).not.toBeNull()
  })

  it('동작은 했는데 화면만 못 찍으면 그림 없이 성공, 도우미가 죽으면 끝', async () => {
    const { control, world } = setup()
    control.start('일')
    world.failShot = new ScreenRequestError('잠금')
    expect(await control.act({ action: 'key', keys: 'enter', note: 'Enter' })).toEqual({ view: null })
    expect(await refusal(control.look())).toMatchObject({ code: 'blocked' })
    expect(control.isActive).toBe(true)
    world.failPosition = new ScreenHelperGoneError('죽음')
    expect(await refusal(control.look())).toMatchObject({ code: 'stopped' })
    expect(control.state().stopReason).toBe('error')
  })

  it('5분 동안 도구를 부르지 않으면 멈춘다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.now = SCREEN_IDLE_MS
    await control.tick()
    expect(control.isActive).toBe(true)
    world.now += 1
    await control.tick()
    expect(control.state().stopReason).toBe('timeout')
  })
})
