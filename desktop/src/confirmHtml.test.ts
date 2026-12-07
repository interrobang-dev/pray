import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONFIRM_COLORS, CONFIRM_TITLE_PREFIX, confirmAnswerOf, confirmHtml, escapeHtml, fontFaceCss, parseDialogTheme, themeScript } from './confirmHtml'

const styleCss = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'style.css'), 'utf8')

/** style.css 의 한 선택자 블록 안 변수 값 */
function cssVar(selector: string, name: string): string | undefined {
  const start = styleCss.indexOf(`${selector} {`)
  const body = styleCss.slice(start, styleCss.indexOf('\n}', start))
  return body.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm'))?.[1].trim()
}

const content = { title: 'Restart Pray?', message: 'Line 1\nLine 2', confirmLabel: 'Restart', iconDataUrl: 'data:image/png;base64,AAAA' }

describe('confirmHtml', () => {
  it('색은 style.css Default 팔레트와 같다', () => {
    const names = { panel: 'panel', text: 'text', muted: 'muted', surface2: 'surface-2', surface3: 'surface-3', accentHover: 'accent-hover' } as const
    for (const [key, name] of Object.entries(names) as [keyof typeof names, string][]) {
      expect(CONFIRM_COLORS.light[key]).toBe(cssVar(':root', name))
      expect(CONFIRM_COLORS.dark[key]).toBe(cssVar(":root[data-theme='dark']", name))
    }
    expect(CONFIRM_COLORS.accent).toBe(cssVar(':root', 'accent'))
    expect(CONFIRM_COLORS.redFill).toBe(cssVar(':root', 'red-fill'))
    expect(CONFIRM_COLORS.onRed).toBe(cssVar(':root', 'on-red'))
    expect(CONFIRM_COLORS.onAccent).toBe(cssVar(':root', 'on-accent'))
    // 다크 블록이 강조·빨강을 따로 정하면 사본도 모드별로 나눠야 한다
    for (const name of ['accent', 'on-accent', 'red-fill', 'on-red']) expect(cssVar(":root[data-theme='dark']", name)).toBeUndefined()
  })

  it('글자를 이스케이프한다', () => {
    expect(escapeHtml(`<b>"a" & 'b'</b>`)).toBe('&lt;b&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/b&gt;')
    const html = confirmHtml({ ...content, title: '<script>x</script>', confirmLabel: 'A & B' })
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;')
    expect(html).toContain('>A &amp; B</button>')
    expect(html).not.toContain('<script>x</script>')
  })

  it('제목·설명·버튼·그림을 넣고 처음 포커스는 Cancel', () => {
    const html = confirmHtml(content)
    expect(html).toContain('<h1 class="title">Restart Pray?</h1>')
    expect(html).toContain('<p class="message">Line 1\nLine 2</p>')
    expect(html).toContain('id="confirm" class="danger">Restart</button>')
    expect(html).toContain('src="data:image/png;base64,AAAA"')
    expect(html).toContain('cancel.focus()')
    expect(confirmHtml({ ...content, iconDataUrl: '' })).not.toContain('<img')
  })

  it('페이지 스크립트는 JS 로 읽힌다', () => {
    const script = confirmHtml(content).match(/<script>([\s\S]*)<\/script>/)?.[1] ?? ''
    expect(script).toContain(CONFIRM_TITLE_PREFIX)
    expect(() => new Function(script)).not.toThrow()
  })

  it('제목으로 답을 읽는다', () => {
    expect(confirmAnswerOf('pray-confirm:yes')).toBe(true)
    expect(confirmAnswerOf('pray-confirm:no')).toBe(false)
    expect(confirmAnswerOf('Pray')).toBeNull()
  })

  it('오류 창은 [OK] 하나(강조색 기본 버튼)에 처음 포커스', () => {
    const html = confirmHtml({ ...content, confirmLabel: 'OK', isAlert: true })
    expect(html).toContain('id="confirm" class="primary">OK</button>')
    expect(html).not.toContain('id="cancel"')
    expect(html).not.toContain('class="danger"')
    expect(html).toContain('confirm.focus()')
    const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1] ?? ''
    expect(() => new Function(script)).not.toThrow()
  })

  const theme = {
    panel: '#101010', text: '#eeeeee', muted: '#999999', surface2: '#202020', surface3: '#303030',
    accent: '#3366ff', accentHover: '#2255ee', onAccent: '#ffffff', redFill: '#cc3333', onRed: '#ffffff', fontSize: 15,
  }

  it('트레이 창에서 읽은 색이 있으면 그 색·모드·글자 크기로 그린다', () => {
    const html = confirmHtml({ ...content, theme })
    expect(html).toContain('--panel: #101010;')
    expect(html).toContain('--accent: #3366ff;')
    expect(html).toContain('color-scheme: dark;')
    expect(html).not.toContain('prefers-color-scheme')
    expect(html).toContain('font-size: 15px;')
    expect(html).toContain('font-size: 16.07px;')
    expect(confirmHtml({ ...content, theme: { ...theme, panel: '#fafafa' } })).toContain('color-scheme: light;')
    // 없으면 기본 사본 + Windows 라이트·다크
    const plain = confirmHtml(content)
    expect(plain).toContain(`--panel: ${CONFIRM_COLORS.light.panel};`)
    expect(plain).toContain('@media (prefers-color-scheme: dark)')
  })

  it('읽은 색은 #rrggbb 꼴만 받는다', () => {
    expect(parseDialogTheme(theme)).toEqual(theme)
    expect(parseDialogTheme({ ...theme, panel: 'red; } body { x' })).toBeNull()
    expect(parseDialogTheme({ ...theme, accent: undefined })).toBeNull()
    expect(parseDialogTheme({ ...theme, fontSize: Number.NaN })).toBeNull()
    expect(parseDialogTheme(null)).toBeNull()
    expect(() => new Function(`return ${themeScript()}`)).not.toThrow()
  })

  it('웹 빌드 CSS 에서 Pretendard @font-face 만 꺼내 주소를 assets 폴더로 바꾼다', () => {
    const css =
      '@font-face{font-family:Pretendard Variable;font-weight:45 920;src:url(/assets/PretendardVariable.subset.0-AB_c.woff2) format("woff2-variations");unicode-range:U+0041}' +
      '@font-face{font-family:Fraunces;src:url(/fonts/fraunces/a.woff2)}' +
      '@font-face{font-family:Pretendard Variable;src:url(/other/x.woff2)}' +
      'body{color:red}'
    const out = fontFaceCss(css, 'file:///C:/app/web/dist/assets/')
    expect(out).toBe(
      '@font-face{font-family:Pretendard Variable;font-weight:45 920;src:url("file:///C:/app/web/dist/assets/PretendardVariable.subset.0-AB_c.woff2") format("woff2-variations");unicode-range:U+0041}',
    )
    expect(fontFaceCss('body{}', 'file:///x/')).toBe('')
  })
})
