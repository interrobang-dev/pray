import { describe, expect, it } from 'vitest'
import { effectHtml, effectLayoutOf } from './screenControlEffectPlan'

describe('effectLayoutOf', () => {
  it('조준 틀이 카드를 10px 밖에서 두른다', () => {
    const layout = effectLayoutOf({ x: 1070, y: 12, width: 420, height: 80 }, { x: 0, y: 0, width: 2560, height: 1440 })
    expect(layout).toEqual({ lock: '2px 1060px 1338px 1060px', corner: 38, titleShift: -668 })
  })
  it('아래 가운데 카드면 글자가 아래로 간다. 화면 원점이 0 이 아니어도 된다', () => {
    const layout = effectLayoutOf({ x: 390, y: 700, width: 420, height: 80 }, { x: 100, y: 50, width: 1000, height: 800 })
    expect(layout.lock).toBe('640px 280px 60px 280px')
    expect(layout.titleShift).toBe(290)
  })
})

describe('effectHtml', () => {
  it('비서 이름을 이스케이프해 넣고 외부 망을 막는다', () => {
    const html = effectHtml({ theme: null, fontCss: '', name: '<b>amy' })
    expect(html).toContain('&lt;B&gt;AMY · PC CONTROL')
    expect(html).toContain(`content="default-src 'none'; img-src data:;`)
  })
  it('글자를 한 자씩 나눈다', () => {
    const html = effectHtml({ theme: null, fontCss: '', name: 'Amy' })
    expect(html.match(/class="l"/g)).toHaveLength('I HAVE CONTROL'.length + 'YOU HAVE CONTROL'.length)
  })
})
