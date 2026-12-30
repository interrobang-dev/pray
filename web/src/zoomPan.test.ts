import { describe, expect, it } from 'vitest'
import { clampScale, clampView, FIT, pinch, snapScale, wheelFactor, zoomAt, type Point, type View, contentRatio } from './zoomPan'

/** 화면 점 아래 있는 내용의 자리 (배율 1 기준) */
const contentAt = (view: View, point: Point) => ({ x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale })

describe('zoomAt', () => {
  it('keeps the content under the point', () => {
    const view = { scale: 2, x: 30, y: -10 }
    const point = { x: 80, y: 40 }
    const next = zoomAt(view, point, 5)
    expect(next.scale).toBe(5)
    expect(contentAt(next, point).x).toBeCloseTo(contentAt(view, point).x)
    expect(contentAt(next, point).y).toBeCloseTo(contentAt(view, point).y)
  })
})

describe('pinch', () => {
  const from: [Point, Point] = [{ x: -50, y: 0 }, { x: 50, y: 20 }]

  it('zooms by the finger distance and follows the midpoint', () => {
    const to: [Point, Point] = [{ x: -80, y: 30 }, { x: 120, y: 70 }]
    const next = pinch(FIT, from, to, 16)
    expect(next.scale).toBeCloseTo(2)
    const before = contentAt(FIT, { x: 0, y: 10 })
    const after = contentAt(next, { x: 20, y: 50 })
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it('stays between 1 and the maximum', () => {
    expect(pinch(FIT, from, [{ x: -5000, y: 0 }, { x: 5000, y: 0 }], 5).scale).toBe(5)
    expect(pinch({ scale: 3, x: 0, y: 0 }, from, [{ x: 0, y: 0 }, { x: 0, y: 0 }], 5).scale).toBe(1)
  })
})

describe('clampView', () => {
  const stage = { width: 400, height: 300 }

  it('centers a direction smaller than the stage', () => {
    expect(clampView({ scale: 2, x: 90, y: -70 }, { width: 100, height: 100 }, stage)).toEqual({ scale: 2, x: 0, y: 0 })
  })

  it('keeps the edges outside the stage in a direction larger than it', () => {
    expect(clampView({ scale: 2, x: 999, y: -999 }, { width: 400, height: 100 }, stage)).toEqual({ scale: 2, x: 200, y: 0 })
    expect(clampView({ scale: 4, x: 10, y: -999 }, { width: 400, height: 100 }, stage)).toEqual({ scale: 4, x: 10, y: -50 })
  })
})

describe('scale', () => {
  it('clamps and snaps', () => {
    expect(clampScale(0.4, 16)).toBe(1)
    expect(clampScale(40, 16)).toBe(16)
    expect(snapScale(1.01)).toBe(1)
    expect(snapScale(1.1)).toBe(1.1)
  })

  it('zooms in on wheel up and limits one notch', () => {
    expect(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeCloseTo(1.221, 2)
    expect(wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: true })).toBeCloseTo(0.779, 2)
    expect(wheelFactor({ deltaY: -3, deltaMode: 1, ctrlKey: false })).toBeGreaterThan(1.2)
    expect(wheelFactor({ deltaY: 0, deltaMode: 0, ctrlKey: false })).toBe(1)
  })
})

describe('contentRatio', () => {
  const content = { width: 400, height: 200 }
  it('맞춤에서 가운데·모서리·밖', () => {
    expect(contentRatio({ x: 0, y: 0 }, FIT, content)).toEqual({ x: 0.5, y: 0.5 })
    expect(contentRatio({ x: -200, y: 100 }, FIT, content)).toEqual({ x: 0, y: 1 })
    expect(contentRatio({ x: 0, y: 101 }, FIT, content)).toBeNull()
  })
  it('확대·이동해도 같은 내용이면 같은 비율이다', () => {
    const point = { x: 120, y: -30 }
    const view = zoomAt(FIT, point, 4)
    expect(contentRatio(point, view, content)).toEqual(contentRatio(point, FIT, content))
  })
})
