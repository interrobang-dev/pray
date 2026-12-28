import { describe, expect, it } from 'vitest'
import { inputStepsOf, isTakenOver, parseKeys, parseLine, parseRegion, parseScreenAction, parseScreenActions, shotSizeOf, toScreenPoint, toScreenRegion, toShotPoint, type ScreenAction } from './screenAction.js'

const screen = { width: 1920, height: 1080 }
const shot = { width: 1456, height: 819 }
const actionOf = (input: Record<string, unknown>): ScreenAction => {
  const parsed = parseScreenAction(input, shot)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed.action
}

describe('shotSizeOf', () => {
  it('Claude 가 다시 줄이지 않는 가장 큰 크기로 (문서의 값과 같다)', () => {
    expect(shotSizeOf(screen)).toEqual(shot)
    expect(shotSizeOf({ width: 1075, height: 1520 })).toEqual({ width: 924, height: 1307 })
  })
  it('어떤 화면이든 상한 안이고 작은 화면은 그대로', () => {
    for (const size of [{ width: 2560, height: 1440 }, { width: 3840, height: 2160 }, { width: 3440, height: 1440 }, { width: 1080, height: 1920 }, { width: 5120, height: 1440 }]) {
      const result = shotSizeOf(size)
      expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(1568)
      expect(Math.ceil(result.width / 28) * Math.ceil(result.height / 28)).toBeLessThanOrEqual(1568)
      expect(result.width / result.height).toBeCloseTo(size.width / size.height, 1)
    }
    expect(shotSizeOf({ width: 1024, height: 768 })).toEqual({ width: 1024, height: 768 })
  })
})

describe('확대 영역', () => {
  it('넘치면 그림 끝까지로 자르고, 너무 작거나 꼴이 틀리면 거절', () => {
    expect(parseRegion({ x: 1400, y: 800, width: 500, height: 500 }, shot)).toEqual({ region: { x: 1400, y: 800, width: 56, height: 19 } })
    for (const value of [null, {}, { x: 0, y: 0, width: 9, height: 50 }, { x: -1, y: 0, width: 50, height: 50 }, { x: 2000, y: 0, width: 50, height: 50 }, { x: '1', y: 0, width: 50, height: 50 }]) {
      expect(parseRegion(value, shot)).toHaveProperty('error')
    }
    expect(parseRegion({ x: 0, y: 0, width: 50, height: 50 }, null)).toHaveProperty('error')
  })
  it('실제 픽셀 영역은 화면을 넘지 않는다', () => {
    expect(toScreenRegion({ x: 0, y: 0, ...shot }, shot, screen)).toEqual({ x: 0, y: 0, ...screen })
    expect(toScreenRegion({ x: 1400, y: 800, width: 56, height: 19 }, shot, screen)).toEqual({ x: 1846, y: 1054, width: 74, height: 26 })
  })
})

describe('parseScreenActions', () => {
  it('한 동작 꼴과 묶음 꼴', () => {
    expect(parseScreenActions({ action: 'wait', ms: 1 }, null)).toEqual({ actions: [{ kind: 'wait', ms: 1 }], isBatch: false })
    expect(parseScreenActions({ actions: [{ action: 'wait', ms: 1 }] }, null)).toEqual({ actions: [{ kind: 'wait', ms: 1 }], isBatch: true })
  })
  it('비었거나 다섯을 넘거나 둘을 섞으면 거절', () => {
    const wait = { action: 'wait', ms: 1 }
    expect(parseScreenActions({ actions: Array(5).fill(wait) }, null)).toHaveProperty('actions')
    for (const input of [{ actions: [] }, { actions: Array(6).fill(wait) }, { actions: 'x' }, { actions: [null] }, { ...wait, actions: [wait] }, {}]) expect(parseScreenActions(input, null)).toHaveProperty('error')
  })
})

describe('좌표 환산', () => {
  it('그림 픽셀이 덮는 자리의 가운데로 가고 되돌리면 같은 그림 픽셀이다', () => {
    expect(toScreenPoint({ x: 0, y: 0 }, shot, screen)).toEqual({ x: 0, y: 0 })
    expect(toScreenPoint({ x: 728, y: 409 }, shot, screen)).toEqual({ x: 960, y: 540 })
    for (const point of [{ x: 0, y: 0 }, { x: 17, y: 803 }, { x: 1000, y: 333 }, { x: 1455, y: 818 }]) {
      expect(toShotPoint(toScreenPoint(point, shot, screen), shot, screen)).toEqual(point)
    }
  })
  it('화면 밖으로 나가지 않고, 다른 모니터의 커서는 null', () => {
    expect(toScreenPoint({ x: 1455.9, y: 818.9 }, shot, screen)).toEqual({ x: 1919, y: 1079 })
    expect(toShotPoint({ x: -5, y: 10 }, shot, screen)).toBeNull()
    expect(toShotPoint({ x: 1920, y: 10 }, shot, screen)).toBeNull()
  })
})

describe('isTakenOver', () => {
  it('둔 자리가 없거나 떨림 안이면 아니고, 넘으면 넘겨받은 것', () => {
    expect(isTakenOver(null, { x: 500, y: 500 })).toBe(false)
    expect(isTakenOver({ x: 100, y: 100 }, { x: 104, y: 96 })).toBe(false)
    expect(isTakenOver({ x: 100, y: 100 }, { x: 105, y: 100 })).toBe(true)
    expect(isTakenOver({ x: 100, y: 100 }, { x: 100, y: 95 })).toBe(true)
  })
})

describe('parseKeys', () => {
  it('수식 키를 앞에 둔 조합과 키 하나', () => {
    expect(parseKeys('Ctrl+Shift+S')).toEqual({ codes: [0x11, 0x10, 0x53] })
    expect(parseKeys('enter')).toEqual({ codes: [0x0d] })
    expect(parseKeys('win')).toEqual({ codes: [0x5b] })
    expect(parseKeys('alt+f4')).toEqual({ codes: [0x12, 0x73] })
    expect(parseKeys('ctrl+-')).toEqual({ codes: [0x11, 0xbd] })
  })
  it('모르는 키·틀린 순서·겹친 키·잠금은 거절', () => {
    for (const keys of ['', 'foo', 's+ctrl', 'a+b', 'ctrl+ctrl', 'ctrl+', 'win+l', 'ctrl+alt+delete', 'ctrl+alt+esc', 'alt+ctrl+shift+escape', 3, undefined]) expect(parseKeys(keys), String(keys)).toHaveProperty('error')
  })
})

describe('parseScreenAction', () => {
  it('좌표는 마지막 그림 안이어야 하고, 그림을 본 적이 없으면 좌표를 쓸 수 없다', () => {
    expect(actionOf({ action: 'click', x: 10, y: 20 })).toEqual({ kind: 'click', at: { x: 10, y: 20 } })
    for (const bad of [{ x: 1456, y: 0 }, { x: -1, y: 0 }, { x: 5 }, { x: '5', y: 5 }, { x: NaN, y: 5 }]) expect(parseScreenAction({ action: 'click', ...bad }, shot)).toHaveProperty('error')
    expect(parseScreenAction({ action: 'click', x: 1, y: 1 }, null)).toHaveProperty('error')
    expect(parseScreenAction({ action: 'key', keys: 'enter' }, null)).toHaveProperty('action')
  })
  it('동작마다 필요한 칸을 본다', () => {
    expect(actionOf({ action: 'scroll', x: 1, y: 1, direction: 'down' })).toMatchObject({ amount: 3 })
    for (const bad of [
      { action: 'fly' },
      {},
      { action: 'drag', x: 1, y: 1 },
      { action: 'scroll', x: 1, y: 1 },
      { action: 'scroll', x: 1, y: 1, direction: 'down', amount: 21 },
      { action: 'type', text: '' },
      { action: 'type', text: 'a'.repeat(2001) },
      { action: 'type', text: 'a\u001bb' },
      { action: 'wait', ms: 10_001 },
      { action: 'wait' },
    ])
      expect(parseScreenAction(bad, shot), JSON.stringify(bad)).toHaveProperty('error')
  })
  it('메모는 한 줄로 만들고 비었거나 길면 null', () => {
    expect(parseLine('  메모장\n열기 ', 120)).toBe('메모장 열기')
    expect(parseLine('  ', 120)).toBeNull()
    expect(parseLine('a'.repeat(121), 120)).toBeNull()
    expect(parseLine(undefined, 120)).toBeNull()
  })
})

describe('inputStepsOf', () => {
  const steps = (input: Record<string, unknown>) => inputStepsOf(actionOf(input), shot, screen)

  it('누르기는 먼저 옮기고 그다음 누름·뗌을 한 묶음으로', () => {
    const [move, press] = steps({ action: 'click', x: 728, y: 409 })
    expect(move).toMatchObject({ inputs: [{ type: 'move', x: 960, y: 540 }], cursor: { x: 960, y: 540 } })
    expect(press.inputs.map((input) => input.type === 'mouse' && input.flags)).toEqual([2, 4])
    expect(steps({ action: 'double_click', x: 1, y: 1 })[1].inputs).toHaveLength(4)
    expect(steps({ action: 'right_click', x: 1, y: 1 })[1].inputs).toMatchObject([{ flags: 8 }, { flags: 16 }])
  })
  it('끌기는 누른 동안만 isHolding 이고 끝 자리에서 뗀다', () => {
    const all = steps({ action: 'drag', x: 0, y: 0, toX: 728, toY: 409 })
    expect(all[0].isHolding).toBeFalsy()
    expect(all.slice(1, -1).every((step) => step.isHolding)).toBe(true)
    expect(all.at(-2)?.cursor).toEqual({ x: 960, y: 540 })
    expect(all.at(-1)).toMatchObject({ inputs: [{ flags: 4 }] })
    expect(all.at(-1)?.isHolding).toBeFalsy()
  })
  it('스크롤 방향', () => {
    expect(steps({ action: 'scroll', x: 1, y: 1, direction: 'down', amount: 2 })[1].inputs).toEqual([
      { type: 'mouse', flags: 0x800, data: -120 },
      { type: 'mouse', flags: 0x800, data: -120 },
    ])
    expect(steps({ action: 'scroll', x: 1, y: 1, direction: 'right', amount: 1 })[1].inputs).toEqual([{ type: 'mouse', flags: 0x1000, data: 120 }])
  })
  it('글은 스무 자씩, 한글·이모지는 유니코드 입력, 줄바꿈은 Enter', () => {
    const text = `${'가'.repeat(19)}😀\n끝`
    const all = steps({ action: 'type', text })
    expect(all).toHaveLength(2)
    // 이모지는 UTF-16 두 단위라 누름·뗌 네 개이고 묶음 사이에서 갈리지 않는다
    expect(all[0].inputs).toHaveLength(19 * 2 + 4)
    expect(all[0].inputs[0]).toEqual({ type: 'key', vk: 0, scan: '가'.charCodeAt(0), flags: 4 })
    expect(all[1].inputs.slice(0, 2)).toEqual([
      { type: 'key', vk: 0x0d, scan: 0, flags: 0 },
      { type: 'key', vk: 0x0d, scan: 0, flags: 2 },
    ])
  })
  it('키 조합은 누른 반대 순서로 떼고 한 묶음이다. 화살표는 확장 키', () => {
    const [step, ...rest] = steps({ action: 'key', keys: 'ctrl+left' })
    expect(rest).toEqual([])
    expect(step.inputs).toEqual([
      { type: 'key', vk: 0x11, scan: 0, flags: 0 },
      { type: 'key', vk: 0x25, scan: 0, flags: 1 },
      { type: 'key', vk: 0x25, scan: 0, flags: 3 },
      { type: 'key', vk: 0x11, scan: 0, flags: 2 },
    ])
    expect(steps({ action: 'wait', ms: 100 })).toEqual([])
  })
})
