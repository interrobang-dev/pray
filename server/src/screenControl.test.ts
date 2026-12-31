import { describe, expect, it } from 'vitest'
import type { OpenTarget, Point, RawInput, Region, Size } from './screenAction.js'
import { OPEN_CHANGED_MS, OPEN_MAX_MS, POINT_TTL_MS, ScreenControl, SCREEN_IDLE_MS, SCREEN_MODE_IDLE_MS, SETTLE_MAX_MS, SETTLE_MIN_MS, type ScreenControlState, type ScreenRefusal } from './screenControl.js'
import { ScreenHelperGoneError, ScreenRequestError, type ScreenDriver } from './screenHelper.js'
import type { ScreenLogEntry } from './screenLog.js'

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
    failInput: null as Error | null,
    /** 화면 해시 (부를 때마다) */
    digest: () => 'same',
    probes: 0,
    shots: [] as { size: Size; region?: Region }[],
    onShot: () => {},
    log: [] as (ScreenLogEntry & { id: string })[],
    failLog: false,
    failShot: null as Error | null,
    failPosition: null as Error | null,
    title: '메모장',
    opened: [] as OpenTarget[],
    onOpen: () => {},
    failOpen: null as Error | null,
    appReads: 0,
  }
  const states: ScreenControlState[] = []
  const position = () => ({ cursor: world.cursor, screen: world.screen, title: world.title })
  const driver: ScreenDriver = {
    position: async () => {
      if (world.failPosition) throw world.failPosition
      return position()
    },
    probe: async () => {
      world.probes += 1
      return { ...position(), digest: world.digest() }
    },
    shot: async (size, region) => {
      if (world.failShot) throw world.failShot
      world.shots.push({ size, region })
      world.onShot()
      return { ...position(), data: 'QUJD' }
    },
    input: async (inputs) => {
      if (world.isClosed) throw new ScreenHelperGoneError('닫힘')
      if (world.failInput) throw world.failInput
      world.inputs.push(inputs)
      const move = inputs.find((input) => input.type === 'move')
      if (move) world.cursor = { x: move.x, y: move.y }
      world.onInput(world.inputs.length)
      return position()
    },
    apps: async () => {
      world.appReads += 1
      return ['메모장', 'Google Chrome', 'Chrome Remote Desktop'].map((name) => ({ name, id: `id:${name}` }))
    },
    open: async (target) => {
      if (world.failOpen) throw world.failOpen
      world.opened.push(target)
      world.onOpen()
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
    sleep: async (ms) => {
      world.now += ms
      world.onSleep()
    },
    onChange: (state) => states.push(state),
    log: (id, _at, entry) => {
      if (world.failLog) throw new Error('디스크가 찼다')
      world.log.push({ id, ...entry })
    },
  })
  return { world, control, states }
}

const refusal = async (work: Promise<unknown>): Promise<ScreenRefusal> => work.then(() => Promise.reject(new Error('거절되지 않음')), (error) => error as ScreenRefusal)
const click = { action: 'click', x: 100, y: 100, note: '누르기' }

describe('짚은 자리 (point)', () => {
  const screen = { width: 2560, height: 1440 }
  const middle = { x: 0.5, y: 0.5 }

  it('카드가 떠 있을 때만 놓이고, 하나뿐이고, 지울 수 있다', () => {
    const { control, states } = setup()
    expect(control.setPoint(middle)).toBe(false)
    expect(states).toEqual([])
    control.turnOnMode()
    expect(control.setPoint(middle)).toBe(true)
    control.setPoint({ x: 0, y: 1 })
    expect(states.at(-1)?.point).toMatchObject({ x: 0, y: 1 })
    control.setPoint(null)
    expect(states.at(-1)?.point).toBeNull()
  })

  it('비서에게는 전체 그림 픽셀로 한 번만 간다', () => {
    const { control, world } = setup()
    control.turnOnMode()
    expect(control.takePoint(screen)).toBeNull()
    control.setPoint(middle)
    expect(control.takePoint(screen)).toContain('전체 화면 그림(1456×819) 좌표로 (728, 409)')
    expect(control.state().point).toBeNull()
    expect(control.takePoint(screen)).toBeNull()
    expect(world.log.at(-1)).toMatchObject({ id: control.state().modeId, action: 'point', at: { x: 728, y: 409 } })
    control.setPoint({ x: 1, y: 1 })
    expect(control.takePoint(screen)).toContain('(1455, 818)')
  })

  it('3분이 지나면 저절로 지운다', async () => {
    const { control, world } = setup()
    control.turnOnMode()
    control.setPoint(middle)
    world.now = POINT_TTL_MS - 1
    await control.tick()
    expect(control.state().point).not.toBeNull()
    world.now = POINT_TTL_MS
    expect(control.takePoint(screen)).toBeNull()
    control.setPoint(middle)
    world.now += POINT_TTL_MS
    await control.tick()
    expect(control.state().point).toBeNull()
  })

  it('모드 안에서 조작이 시작·끝나도 남고, 모드가 꺼지거나 카드가 내려가면 지운다', async () => {
    const { control, world } = setup()
    control.turnOnMode()
    control.setPoint(middle)
    control.start('첫 일')
    expect(control.state().point).toMatchObject(middle)
    await control.finish('했다')
    expect(control.state().point).toMatchObject(middle)
    control.stop('user')
    expect(control.state().point).toBeNull()

    control.start('모드 밖')
    control.setPoint(middle)
    await control.finish('했다')
    expect(control.state().point).toBeNull()

    control.turnOnMode()
    control.setPoint(middle)
    world.now += POINT_TTL_MS - 1
    control.turnOffMode()
    expect(control.state().point).toBeNull()
  })
})

describe('카드의 대화 (heard·said)', () => {
  const at = (ms: number) => new Date(ms).toISOString()

  it('카드가 없으면 채우지 않고, 모드를 켜면 비우고 시작한다', () => {
    const { control, world, states } = setup()
    control.hear('안녕')
    control.say({ at: at(5), text: '네' })
    expect(states).toEqual([])
    world.now = 1000
    control.turnOnMode()
    expect(control.state()).toMatchObject({ heard: null, said: null })
    control.say({ at: at(900), text: '켜기 전의 말' })
    expect(control.state().said).toBeNull()
    control.say({ at: at(1100), text: '켰어요' })
    expect(control.state().said).toEqual({ at: at(1100), text: '켰어요' })
  })

  it('새 말이 오면 앞 답을 비우고, 앞 답을 다시 읽어도 싣지 않는다', () => {
    const { control, world } = setup()
    control.turnOnMode()
    control.say({ at: at(10), text: '앞 답' })
    world.now = 20
    control.hear('**메모장** 열어 줘')
    expect(control.state()).toMatchObject({ heard: { at: at(20), text: '메모장 열어 줘' }, said: null })
    control.say({ at: at(10), text: '앞 답' })
    expect(control.state().said).toBeNull()
  })

  it('같은 글이면 다시 알리지 않고, 보일 것이 없는 말이면 비운다', () => {
    const { control, states } = setup()
    control.turnOnMode()
    control.say({ at: at(10), text: '네' })
    const count = states.length
    control.say({ at: at(10), text: '네' })
    control.say({ at: at(11), text: '네' })
    expect(states).toHaveLength(count)
    control.say({ at: at(12), text: null })
    expect(control.state().said).toBeNull()
  })

  it('모드 안의 조작은 대화를 잇고, 모드 밖의 새 조작은 비운다', async () => {
    const { control, world } = setup()
    control.turnOnMode()
    control.hear('메모장 열어 줘')
    control.say({ at: at(10), text: '열게요' })
    control.start('메모장 열기')
    expect(control.state()).toMatchObject({ heard: { text: '메모장 열어 줘' }, said: { text: '열게요' } })
    control.stop('user')
    control.hear('꺼진 뒤의 말')
    expect(control.state()).toMatchObject({ heard: { text: '메모장 열어 줘' }, said: { text: '열게요' } })
    world.now = 50
    control.start('다른 일')
    expect(control.state()).toMatchObject({ heard: null, said: null })
    control.say({ at: at(40), text: '시작 전의 말' })
    expect(control.state().said).toBeNull()
    control.hear('더 크게')
    expect(control.state().heard?.text).toBe('더 크게')
  })

  it('조작 로그에는 적지 않는다', () => {
    const { control, world } = setup()
    control.turnOnMode()
    control.hear('비밀 말')
    control.say({ at: at(10), text: '비밀 답' })
    expect(JSON.stringify(world.log)).not.toContain('비밀')
  })
})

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
    // 시작 → 보기 → 동작(메모) → 끝. 도구를 처리하는 동안만 acting
    expect(states.map((state) => state.phase)).toEqual(['thinking', 'acting', 'thinking', 'acting', 'acting', 'thinking', null])
    expect(states.map((state) => state.status)).toEqual([...Array(6).fill('active'), 'finished'])
    expect(JSON.stringify(states)).not.toContain('QUJD')
    expect(await refusal(control.look())).toMatchObject({ code: 'not-started' })
  })

  it('거절된 동작 뒤에는 thinking 으로 돌아오고, 동작 중에 멈추면 단계가 없다', async () => {
    const { control, world, states } = setup()
    expect(control.state().phase).toBeNull()
    control.start('일')
    await refusal(control.act({ ...click, note: '' }))
    expect(control.state().phase).toBe('thinking')
    await control.look()
    world.onInput = () => control.stop('user')
    await refusal(control.act(click))
    expect(control.state()).toMatchObject({ status: 'stopped', phase: null })
    expect(states.at(-1)?.status).toBe('stopped')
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

describe('모드', () => {
  const MODE_ON = { isMode: true, modeEndedAt: null, modeEndReason: null }

  it('켜면 조작 없이 idle, 조작을 여러 번 해도 켜져 있고 ID 가 같다', async () => {
    const { control, world } = setup()
    expect(control.state()).toMatchObject({ isMode: false, modeId: null, modeStartedAt: null, modeEndedAt: null, modeEndReason: null })
    const { modeId } = control.turnOnMode()
    expect(control.state()).toMatchObject({ ...MODE_ON, status: 'idle', modeStartedAt: new Date(0).toISOString() })
    expect(control.turnOnMode().modeId).toBe(modeId)
    control.start('하나')
    expect(control.state()).toMatchObject({ ...MODE_ON, modeId, status: 'active', goal: '하나' })
    await control.finish('끝')
    expect(control.state()).toMatchObject({ ...MODE_ON, modeId, status: 'finished', summary: '끝' })
    control.start('둘')
    expect(control.state()).toMatchObject({ ...MODE_ON, modeId, status: 'active', summary: null })
    control.stop('user')
    expect(control.turnOnMode().modeId).not.toBe(modeId)
    expect(world.log.map(({ action, result }) => `${action} ${result}`)).toEqual(['mode-on ok', 'end finished', 'mode-off user', 'end stopped user', 'mode-on ok'])
  })

  it('확인받은 조작이 진행 중이면 켜지 못한다', () => {
    const { control } = setup()
    control.start('일')
    expect(() => control.turnOnMode()).toThrow('조작하는 중')
    expect(control.state()).toMatchObject({ status: 'active', isMode: false })
  })

  it('마우스는 하던 조작만 멈추고, 사람이 새로 말해야 다시 시작한다', async () => {
    const { control, world } = setup()
    control.turnOnMode()
    control.start('일')
    await control.look()
    await control.act(click)
    world.cursor = { x: 900, y: 10 }
    await control.tick()
    expect(control.state()).toMatchObject({ ...MODE_ON, status: 'stopped', stopReason: 'mouse' })
    expect((await refusal(control.look())).message).toContain('모드는 켜져 있지만')
    expect(() => control.start('다시')).toThrow('아직 새로 말하지 않았다')
    control.noteHumanPrompt()
    expect(control.start('다시')).toMatchObject({ ...MODE_ON, status: 'active' })
  })

  it('모드를 남기고 끊으면 하던 조작만 멈추고, 사람이 새로 말해야 다시 시작한다', async () => {
    const { control, world } = setup()
    const { modeId } = control.turnOnMode()
    control.start('일')
    await control.look()
    expect(control.stopKeepingMode()).toBe(true)
    expect(control.state()).toMatchObject({ ...MODE_ON, modeId, status: 'stopped', stopReason: 'user', message: 'Stopped' })
    expect(world.isClosed).toBe(true)
    expect(control.isCardUp).toBe(true)
    expect((await refusal(control.look())).message).toContain('모드는 켜져 있지만')
    expect(() => control.checkStart('다시')).toThrow('아직 새로 말하지 않았다')
    control.noteHumanPrompt()
    expect(control.start('다시')).toMatchObject({ ...MODE_ON, status: 'active' })
    expect(control.stop('user')).toBe(true)
    expect(control.state()).toMatchObject({ isMode: false, modeEndReason: 'user' })
  })

  it('조작이 없을 때 모드를 남기고 끊어도 새로 말하기 전에는 시작하지 못한다', () => {
    const { control } = setup()
    control.turnOnMode()
    expect(control.stopKeepingMode()).toBe(false)
    expect(control.state()).toMatchObject({ ...MODE_ON, status: 'idle' })
    expect(() => control.start('일')).toThrow('아직 새로 말하지 않았다')
    control.noteHumanPrompt()
    expect(control.start('일').status).toBe('active')
  })

  it('모드 밖의 조작은 모드를 남기고 끊어도 그냥 끝난다', () => {
    const { control } = setup()
    control.start('일')
    expect(control.stopKeepingMode()).toBe(true)
    expect(control.state()).toMatchObject({ status: 'stopped', stopReason: 'user', isMode: false })
    expect(control.isCardUp).toBe(false)
  })

  it.each(['user', 'assistant', 'error'] as const)('%s 로 멈추면 조작과 모드가 한 번에 끝난다', async (reason) => {
    const { control, world, states } = setup()
    const { modeId } = control.turnOnMode()
    control.start('일')
    const count = states.length
    expect(control.stop(reason)).toBe(true)
    expect(states).toHaveLength(count + 1)
    expect(control.state()).toMatchObject({ status: 'stopped', stopReason: reason, isMode: false, modeId, modeEndReason: reason, modeEndedAt: new Date(0).toISOString() })
    expect(world.isClosed).toBe(true)
    expect((await refusal(control.look())).message).toContain('모드도 꺼져')
    expect(control.stop(reason)).toBe(false)
  })

  it('조작이 없어도 Stop 이 모드를 끄고 마지막 결과는 남긴다', async () => {
    const { control } = setup()
    control.turnOnMode()
    control.start('일')
    await control.finish('끝')
    expect(control.stop('user')).toBe(true)
    expect(control.state()).toMatchObject({ status: 'finished', summary: '끝', isMode: false, modeEndReason: 'user' })
  })

  it('비서가 끄면 하던 조작도 멈춘다. 모드가 아니면 조작을 건드리지 않는다', () => {
    const { control } = setup()
    control.start('일')
    expect(control.turnOffMode()).toBe(false)
    expect(control.isActive).toBe(true)
    control.stop('user')
    control.turnOnMode()
    control.start('일')
    expect(control.turnOffMode()).toBe(true)
    expect(control.state()).toMatchObject({ status: 'stopped', stopReason: 'assistant', message: 'Stopped: PC control mode was turned off', isMode: false, modeEndReason: 'assistant' })
  })

  it('5분 조용하면 조작만, 마지막 도구 호출 뒤 30분이면 모드도 끝난다', async () => {
    const { control, world } = setup()
    control.turnOnMode()
    world.now = SCREEN_MODE_IDLE_MS
    await control.tick()
    expect(control.state().isMode).toBe(true)
    control.start('일')
    await control.look()
    const usedAt = world.now
    world.now = usedAt + SCREEN_IDLE_MS + 1
    await control.tick()
    expect(control.state()).toMatchObject({ ...MODE_ON, status: 'stopped', stopReason: 'timeout' })
    world.now = usedAt + SCREEN_MODE_IDLE_MS
    await control.tick()
    expect(control.state().isMode).toBe(true)
    world.now += 1
    await control.tick()
    expect(control.state()).toMatchObject({ isMode: false, modeEndReason: 'timeout', status: 'stopped' })
  })

  it('도우미가 죽으면 모드도 꺼진다', async () => {
    const { control, world } = setup()
    control.turnOnMode()
    control.start('일')
    world.failPosition = new ScreenHelperGoneError('죽음')
    await refusal(control.look())
    expect(control.state()).toMatchObject({ status: 'stopped', stopReason: 'error', isMode: false, modeEndReason: 'error' })
  })
})

describe('동작 묶음', () => {
  const batch = {
    note: '찾기',
    actions: [
      { action: 'click', x: 100, y: 100 },
      { action: 'type', text: '비밀번호1' },
      { action: 'key', keys: 'enter' },
    ],
  }

  it('차례대로 하고 메모와 그림은 한 번', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    const { view, partial } = await control.act(batch)
    expect(view).not.toBeNull()
    expect(partial).toBeUndefined()
    // 옮기기·누르기·글·Enter
    expect(world.inputs).toHaveLength(4)
    expect(world.shots).toHaveLength(2)
    expect(control.state().notes.map((note) => note.text)).toEqual(['찾기'])
  })

  it('하나라도 틀리면 아무것도 하지 않는다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    const error = await refusal(control.act({ note: '찾기', actions: [batch.actions[0], { action: 'key', keys: '없는키' }] }))
    expect(error).toMatchObject({ status: 400, code: 'invalid' })
    expect(error.message).toContain('2번째')
    expect(world.inputs).toEqual([])
  })

  it('도중에 막히면 거기서 멈추고 몇 개까지 했는지와 지금 화면을 준다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    world.onInput = (count) => {
      if (count === 2) world.failInput = new ScreenRequestError('blocked')
    }
    const { view, partial } = await control.act(batch)
    expect(view?.image.data).toBe('QUJD')
    expect(partial).toMatchObject({ doneCount: 1, totalCount: 3 })
    expect(partial?.reason).toContain('blocked')
    expect(world.inputs).toHaveLength(2)
    expect(world.log.slice(1).map((entry) => [entry.step, entry.result])).toEqual([['1/3', 'ok'], ['2/3', 'failed blocked']])
    expect(control.isActive).toBe(true)
  })

  it('도중에 해상도가 바뀌면 남은 좌표 동작을 하지 않고, 함께 준 새 그림이 기준이 된다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    world.onInput = () => (world.screen = { width: 1280, height: 720 })
    const { view, partial } = await control.act({ note: '일', actions: [{ action: 'key', keys: 'enter' }, { action: 'click', x: 1, y: 1 }] })
    expect(partial).toMatchObject({ doneCount: 1, totalCount: 2 })
    expect(view?.image).toMatchObject({ width: 1280, height: 720 })
    expect((await control.act(click)).view).not.toBeNull()
  })

  it('동작 사이에 사람이 마우스를 움직이거나 멈추면 남은 것을 하지 않고 찍지도 않는다', async () => {
    for (const reason of ['mouse', 'user'] as const) {
      const { control, world } = setup()
      control.start('일')
      await control.look()
      world.onInput = (count) => {
        if (count !== 2) return
        if (reason === 'user') control.stop('user')
        else world.cursor = { x: 1500, y: 900 }
      }
      const error = await refusal(control.act(batch))
      expect(error.code).toBe('stopped')
      expect(error.message).toMatch(/^사람이 멈췄다/)
      expect(error.message).toContain('3개 중 1개까지')
      expect(control.state().stopReason).toBe(reason)
      expect(world.inputs).toHaveLength(2)
      expect(world.shots).toHaveLength(1)
      expect(world.isClosed).toBe(true)
    }
  })
})

describe('open', () => {
  const openApp = { action: 'open', app: 'google chrome', note: '브라우저 열기' }
  const secret = 'https://a.com/?token=hunter2'

  it('시작 전과 멈춘 뒤에는 거절하고 목록도 읽지 않는다', async () => {
    const { control, world } = setup()
    expect(await refusal(control.act(openApp))).toMatchObject({ status: 409, code: 'not-started' })
    control.start('일')
    control.stop('user')
    expect(await refusal(control.act(openApp))).toMatchObject({ status: 409, code: 'stopped' })
    expect([world.opened, world.appReads]).toEqual([[], 0])
  })

  it('맞춘 앱을 열고 활성 창이 바뀐 뒤 가라앉혀 찍는다. 목록은 조작 하나에 한 번만 읽는다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.onOpen = () => {
      const openedAt = world.now
      world.onSleep = () => {
        if (world.now - openedAt >= 1500) world.title = 'Chrome'
      }
    }
    expect((await control.act(openApp)).view?.activeWindow).toBe('Chrome')
    expect(world.opened).toEqual([{ kind: 'app', name: 'Google Chrome', id: 'id:Google Chrome' }])
    expect(world.log.at(-1)).toMatchObject({ action: 'open', target: 'app', app: 'Google Chrome', openMs: 1500, settleMs: SETTLE_MIN_MS, result: 'ok' })
    await control.act({ ...openApp, app: '메모장' })
    expect(world.appReads).toBe(1)
    await control.finish('끝')
    control.start('다음')
    await control.act(openApp)
    expect(world.appReads).toBe(2)
  })

  it('못 고르는 이름은 열지 않고 후보를 알리고, 조작은 이어진다', async () => {
    const { control, world } = setup()
    control.start('일')
    const error = await refusal(control.act({ ...openApp, app: 'chrome' }))
    expect(error).toMatchObject({ status: 400, code: 'invalid' })
    expect(error.message).toContain('"Google Chrome", "Chrome Remote Desktop"')
    expect(await refusal(control.act({ action: 'open', url: 'file:///C:/a.txt', note: '열기' }))).toMatchObject({ status: 400, code: 'invalid' })
    expect(world.opened).toEqual([])
    expect(control.isActive).toBe(true)
  })

  it('바뀌는 것이 없으면 상한까지, 화면만 바뀌면 그것이 이어질 때까지 기다린다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.act(openApp)
    expect(world.log.at(-1)?.openMs).toBe(OPEN_MAX_MS)
    world.digest = () => `opened${world.opened.length}`
    await control.act(openApp)
    expect(world.log.at(-1)?.openMs).toBe(OPEN_CHANGED_MS + 100)
  })

  it('깜박이는 커서를 창이 뜬 것으로 보지 않는다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.digest = () => String(Math.floor(world.now / 500) % 2)
    await control.act(openApp)
    expect(world.log.at(-1)?.openMs).toBe(OPEN_MAX_MS)
  })

  it('창을 기다리는 동안 Stop·마우스가 바로 듣는다', async () => {
    for (const reason of ['user', 'mouse'] as const) {
      const { control, world } = setup()
      control.start('일')
      world.onOpen = () => {
        const openedAt = world.now
        world.onSleep = () => {
          if (world.now - openedAt < 300) return
          if (reason === 'user') control.stop('user')
          else world.cursor = { x: 1, y: 1 }
        }
      }
      expect(await refusal(control.act(openApp))).toMatchObject({ code: 'stopped' })
      expect(control.state().stopReason).toBe(reason)
      expect(world.now).toBeLessThan(1000)
      expect(world.shots).toEqual([])
      expect(world.isClosed).toBe(true)
    }
  })

  it('연 뒤 화면을 못 보면 (관리자 확인 창) 열었다고 답한다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.onOpen = () => {
      world.digest = () => {
        throw new ScreenRequestError('secure screen')
      }
      world.failShot = new ScreenRequestError('secure screen')
    }
    expect(await control.act(openApp)).toEqual({ view: null })
    expect(control.isActive).toBe(true)
  })

  it('묶음: 틀린 이름이 있으면 앞 동작도 하지 않고, 여는 데 막히면 partial', async () => {
    const { control, world } = setup()
    control.start('일')
    const key = { action: 'key', keys: 'esc' }
    const error = await refusal(control.act({ note: '열기', actions: [key, { action: 'open', app: '없는앱' }] }))
    expect(error).toMatchObject({ status: 400, code: 'invalid' })
    expect(error.message).toContain('2번째')
    expect(world.inputs).toEqual([])
    world.failOpen = new ScreenRequestError('open failed (Windows error 1155)')
    const { view, partial } = await control.act({ note: '열기', actions: [key, { action: 'open', url: secret }, key] })
    expect(view).not.toBeNull()
    expect(partial).toMatchObject({ doneCount: 1, totalCount: 3 })
    expect(partial?.reason).toContain('1155')
    expect(await refusal(control.act({ action: 'open', url: secret, note: '열기' }))).toMatchObject({ status: 409, code: 'blocked' })
    world.failOpen = null
    expect((await control.act({ note: '열기', actions: [key, { action: 'open', url: secret }] })).partial).toBeUndefined()
    expect(world.opened).toEqual([{ kind: 'url', url: secret }])
    expect(world.log.at(-1)).toMatchObject({ action: 'open', step: '2/2', target: 'url', result: 'ok' })
    expect(world.log.at(-1)).not.toHaveProperty('app')
    expect(JSON.stringify([world.log, control.state()])).not.toMatch(/hunter2|a\.com/)
  })
})

describe('화면이 가라앉을 때까지 기다리기', () => {
  const key = { action: 'key', keys: 'enter', note: 'Enter' }
  const settleOf = (log: ScreenLogEntry[]) => log.at(-1)?.settleMs

  it('그대로인 화면은 최소 시간, 안 멈추는 화면은 최대 시간에 찍는다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.act(key)
    expect(settleOf(world.log)).toBe(SETTLE_MIN_MS)
    world.digest = () => String(world.probes)
    expect((await control.act(key)).view).not.toBeNull()
    expect(settleOf(world.log)).toBe(SETTLE_MAX_MS)
  })

  it('바뀌다 멈추면 연달아 같아진 뒤에 찍는다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.digest = () => String(Math.min(world.probes, 10))
    await control.act(key)
    expect(world.probes).toBe(12)
    expect(settleOf(world.log)).toBe(1200)
  })

  it('0.5초마다 깜박이는 커서는 가라앉은 것으로 본다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.digest = () => String(Math.floor(world.now / 500) % 2)
    await control.act(key)
    expect(settleOf(world.log)).toBeLessThanOrEqual(1000)
  })

  it('기다리는 동안 Stop·마우스가 바로 듣는다', async () => {
    for (const reason of ['user', 'mouse'] as const) {
      const { control, world } = setup()
      control.start('일')
      world.digest = () => {
        if (world.probes === 3) {
          if (reason === 'user') control.stop('user')
          else world.cursor = { x: 1, y: 1 }
        }
        return String(world.probes)
      }
      expect(await refusal(control.act(key))).toMatchObject({ code: 'stopped' })
      expect(control.state().stopReason).toBe(reason)
      expect(world.probes).toBeLessThanOrEqual(4)
      expect(world.shots).toEqual([])
    }
  })

  it('비교를 못 하면 바로 찍어 본다', async () => {
    const { control, world } = setup()
    control.start('일')
    world.digest = () => {
      throw new ScreenRequestError('못 찍음')
    }
    expect((await control.act(key)).view).not.toBeNull()
    expect(world.probes).toBe(1)
  })
})

describe('확대해서 보기', () => {
  const region = { x: 364, y: 273, width: 364, height: 273 }

  it('그 부분을 실제 픽셀 크기로 주고, 좌표 기준은 전체 그림 그대로다', async () => {
    const { control, world } = setup()
    control.start('일')
    await control.look()
    const view = await control.look(region)
    expect(world.shots[1]).toEqual({ size: { width: 480, height: 360 }, region: { x: 480, y: 360, width: 480, height: 360 } })
    expect(view).toMatchObject({ image: { width: 480, height: 360 }, region, cursor: { x: 379, y: 379 } })
    expect(view.note).toContain('1456×819')
    // 확대 그림(480×360) 밖이지만 전체 그림 안인 자리
    await control.act({ ...click, x: 1000, y: 700 })
    expect(world.inputs[0]).toEqual([{ type: 'move', x: 1319, y: 923 }])
  })

  it('전체를 보기 전이나 그림 밖은 거절, 해상도가 바뀌면 다시 보게 한다', async () => {
    const { control, world } = setup()
    control.start('일')
    expect(await refusal(control.look(region))).toMatchObject({ status: 400 })
    await control.look()
    expect(await refusal(control.look({ ...region, x: 1450 }))).toMatchObject({ status: 400 })
    world.screen = { width: 1280, height: 720 }
    expect(await refusal(control.look(region))).toMatchObject({ code: 'screen-changed' })
    expect(await refusal(control.act(click))).toMatchObject({ status: 400 })
    expect(world.shots).toHaveLength(1)
  })
})

describe('조작 로그', () => {
  it('동작마다 한 줄: 좌표·걸린 시간, 친 글은 글자 수만', async () => {
    const { control, world } = setup()
    const { id } = control.start('일')
    await control.look()
    await control.act({ note: '로그인', actions: [{ action: 'click', x: 100, y: 100 }, { action: 'type', text: 'hunter2' }] })
    await refusal(control.act({ action: 'key', keys: 'hunter2', note: '키' }))
    control.stop('user')
    expect(world.log).toEqual([
      { id, action: 'look', shotMs: 0, result: 'ok' },
      { id, action: 'click', note: '로그인', step: '1/2', at: { x: 100, y: 100 }, screenAt: { x: 132, y: 132 }, inputMs: 60, result: 'ok' },
      { id, action: 'type', note: '로그인', step: '2/2', chars: 7, inputMs: 30, settleMs: SETTLE_MIN_MS, shotMs: 0, result: 'ok' },
      { id, action: 'act', note: '키', result: 'refused invalid' },
      { id, action: 'end', result: 'stopped user' },
    ])
    expect(JSON.stringify(world.log)).not.toContain('hunter2')
  })

  it('쓰기가 실패해도 조작은 된다', async () => {
    const { control, world } = setup()
    world.failLog = true
    control.start('일')
    expect((await control.act({ action: 'key', keys: 'enter', note: 'Enter' })).view).not.toBeNull()
    await control.finish('끝')
    expect(control.state().status).toBe('finished')
  })
})
