import { describe, expect, it } from 'vitest'
import { placeTooltip, restoreTitle, retakeTitle, takeTitle, TITLE_DATA, type TitledElement } from './tooltipLogic'

function fake(attrs: Record<string, string>, text = '', tagName = 'BUTTON'): TitledElement & { attrs: Map<string, string> } {
  const map = new Map(Object.entries(attrs))
  return {
    attrs: map,
    tagName,
    textContent: text,
    getAttribute: (n) => map.get(n) ?? null,
    setAttribute: (n, v) => void map.set(n, v),
    removeAttribute: (n) => void map.delete(n),
    hasAttribute: (n) => map.has(n),
  }
}

describe('title move', () => {
  it('moves the title and names an icon-only button with aria-label', () => {
    const el = fake({ title: 'Settings' })
    expect(takeTitle(el, 'tip')).toBe('Settings')
    expect(el.attrs.get('title')).toBeUndefined()
    expect(el.attrs.get(TITLE_DATA)).toBe('Settings')
    expect(el.attrs.get('aria-label')).toBe('Settings')
    expect(el.attrs.has('aria-describedby')).toBe(false)
    restoreTitle(el, 'tip')
    expect(Object.fromEntries(el.attrs)).toEqual({ title: 'Settings' })
  })

  it('describes an element that has its own name', () => {
    const labelled = fake({ title: 'Open settings', 'aria-label': 'Settings', 'aria-describedby': 'x' })
    takeTitle(labelled, 'tip')
    expect(labelled.attrs.get('aria-label')).toBe('Settings')
    expect(labelled.attrs.get('aria-describedby')).toBe('x tip')
    restoreTitle(labelled, 'tip')
    expect(Object.fromEntries(labelled.attrs)).toEqual({ title: 'Open settings', 'aria-label': 'Settings', 'aria-describedby': 'x' })

    const withText = fake({ title: 'Show shells' }, 'Shells 3')
    takeTitle(withText, 'tip')
    expect(withText.attrs.has('aria-label')).toBe(false)
    expect(withText.attrs.get('aria-describedby')).toBe('tip')
    restoreTitle(withText, 'tip')
    expect(Object.fromEntries(withText.attrs)).toEqual({ title: 'Show shells' })

    const img = fake({ title: 'Logo', alt: 'Pray' }, '', 'IMG')
    takeTitle(img, 'tip')
    expect(img.attrs.has('aria-label')).toBe(false)
  })

  it('keeps a title React rewrote while it was moved', () => {
    const el = fake({ title: 'Hide office' })
    takeTitle(el, 'tip')
    el.setAttribute('title', 'Show office')
    expect(retakeTitle(el)).toBe('Show office')
    expect(el.attrs.get('aria-label')).toBe('Show office')
    expect(el.attrs.has('title')).toBe(false)
    expect(retakeTitle(el)).toBeNull()
    // 되돌리기 직전에 또 바뀌면 그 값을 두고 옛 값으로 덮지 않는다
    el.setAttribute('title', 'Office')
    restoreTitle(el, 'tip')
    expect(Object.fromEntries(el.attrs)).toEqual({ title: 'Office' })
  })

  it('reads the moved title when taken again', () => {
    const el = fake({ [TITLE_DATA]: 'Copy' })
    expect(takeTitle(el, 'tip')).toBe('Copy')
  })
})

describe('placeTooltip', () => {
  const view = { width: 1000, height: 800, minTop: 0 }
  const tip = { width: 100, height: 30 }

  it('centers below the element', () => {
    expect(placeTooltip({ left: 200, top: 100, width: 40, height: 20 }, tip, view)).toEqual({ left: 170, top: 126, above: false })
  })

  it('flips above near the bottom', () => {
    expect(placeTooltip({ left: 200, top: 760, width: 40, height: 20 }, tip, view)).toEqual({ left: 170, top: 724, above: true })
  })

  it('pulls into the screen at the sides', () => {
    expect(placeTooltip({ left: 970, top: 100, width: 30, height: 20 }, tip, view).left).toBe(892)
    expect(placeTooltip({ left: 0, top: 100, width: 20, height: 20 }, tip, view).left).toBe(8)
  })

  it('stays below the tray title bar', () => {
    // 아래가 모자라도 위가 띠 밑이면 넓은 쪽
    const tall = { width: 100, height: 300 }
    const p = placeTooltip({ left: 200, top: 400, width: 40, height: 20 }, tall, { width: 1000, height: 700, minTop: 32 })
    expect(p.above).toBe(true)
    expect(p.top).toBeGreaterThanOrEqual(40)
    const q = placeTooltip({ left: 200, top: 34, width: 40, height: 20 }, tip, { width: 1000, height: 70, minTop: 32 })
    expect(q.top).toBeGreaterThanOrEqual(40)
  })
})
