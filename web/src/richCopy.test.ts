import { describe, expect, it } from 'vitest'
import { markdownToRich } from './richCopy'

const html = (markdown: string) => markdownToRich(markdown).html
const text = (markdown: string) => markdownToRich(markdown).text

describe('글 (text/plain)', () => {
  it('제목·굵게·기울임·취소선·인라인 코드는 기호 없이, 문단 사이는 빈 줄 하나', () => {
    expect(text('# 제목\n\n**굵게** *기울임* ~~취소~~ `code`\n\n\n\n다음')).toBe('제목\n\n굵게 기울임 취소 code\n\n다음')
  })
  it('문단 안 줄바꿈은 화면처럼 공백, 강제 줄바꿈은 줄바꿈', () => {
    expect(text('가\n나  \n다')).toBe('가 나\n다')
  })
  it('목록: 글머리표·번호·중첩 들여쓰기', () => {
    expect(text('앞\n\n- 가\n  - 나\n    - 다\n- 라\n\n뒤')).toBe('앞\n\n• 가\n  • 나\n    • 다\n• 라\n\n뒤')
    expect(text('3. 가\n   - 나\n4. 다')).toBe('3. 가\n   • 나\n4. 다')
  })
  it('목록 항목 안 문단은 항목 글에 맞춰 들여쓴다', () => {
    expect(text('1. 가\n\n   나\n\n2. 다')).toBe('1. 가\n\n   나\n2. 다')
  })
  it('목록 안 코드 블록은 들여쓰지 않고 글 그대로', () => {
    expect(text('- 가\n\n  ```ts\n  a\n    b\n  ```\n- 나')).toBe('• 가\n\na\n  b\n• 나')
    expect(text('- ```\n  a\n  ```')).toBe('•\na')
  })
  it('체크박스', () => {
    expect(text('- [x] 끝\n- [ ] 남음\n- 보통')).toBe('☑ 끝\n☐ 남음\n• 보통')
  })
  it('표는 칸을 탭으로', () => {
    expect(text('| 이름 | 값 |\n|---|--:|\n| **a** | 1 |\n| b | `2` |')).toBe('이름\t값\na\t1\nb\t2')
  })
  it('코드 블록은 안의 글 그대로', () => {
    expect(text('```js\nconst a = "<b>"\n\n  x * y * z\n```')).toBe('const a = "<b>"\n\n  x * y * z')
  })
  it('링크는 글 (URL), 글이 URL 이면 한 번', () => {
    expect(text('[문서](https://a.com/x)')).toBe('문서 (https://a.com/x)')
    expect(text('https://a.com/x 와 <https://b.com>')).toBe('https://a.com/x 와 https://b.com')
    expect(text('https://a.com/한글 www.b.com a@b.com')).toBe('https://a.com/한글 www.b.com a@b.com')
    expect(text('[메일](mailto:a@b.com)')).toBe('메일 (a@b.com)')
  })
  it('이 PC 경로·javascript 링크와 그림은 글만', () => {
    expect(text('[보고서](C:/a/b.html) [x](javascript:alert(1)) ![그림](C:/secret/a.png)')).toBe('보고서 x 그림')
  })
  it('인용은 글만, 구분선은 빈 줄', () => {
    expect(text('> 가\n>\n> 나\n\n---\n\n다')).toBe('가\n\n나\n\n다')
  })
  it('각주', () => {
    expect(text('가[^1]\n\n[^1]: 나')).toContain('가[1]')
    expect(text('가[^1]\n\n[^1]: 나')).not.toContain('↩')
  })
  it('빈 글', () => {
    expect(markdownToRich('')).toEqual({ html: '', text: '' })
  })
})

describe('서식 (text/html)', () => {
  it('~ 하나는 취소선이 아니다 (한국어 범위), ~~두 개~~ 만 취소선', () => {
    expect(html('3~4개가 5~10초')).toBe('<p>3~4개가 5~10초</p>')
    expect(html('~~취소~~')).toBe('<p><del>취소</del></p>')
  })
  it('의미 태그만, 클래스·하이라이트 없음', () => {
    expect(html('## 제목\n\n**굵게** *기울임* ~~취소~~ `a/b.ts` 123')).toBe(
      '<h2>제목</h2><p><strong>굵게</strong> <em>기울임</em> <del>취소</del> <code>a/b.ts</code> 123</p>',
    )
    expect(html('```ts\nconst a = 1\n```')).toBe('<pre><code>const a = 1</code></pre>')
    expect(html('> 가\n\n---')).toBe('<blockquote><p>가</p></blockquote><hr>')
    expect(html('가  \n나')).toBe('<p>가<br>\n나</p>')
  })
  it('목록과 체크박스', () => {
    expect(html('3. 가\n4. 나')).toBe('<ol start="3"><li>가</li><li>나</li></ol>')
    expect(html('- [x] 끝\n- [ ] 남음')).toBe('<ul><li>☑ 끝</li><li>☐ 남음</li></ul>')
  })
  it('표는 줄만 보이게, 색은 없음', () => {
    const table = html('| 이름 | 값 |\n|---|--:|\n| a | 1 |')
    expect(table).toBe(
      '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse"><thead><tr><th>이름</th><th align="right">값</th></tr></thead><tbody><tr><td>a</td><td align="right">1</td></tr></tbody></table>',
    )
    expect(table).not.toMatch(/color|background|class/)
  })
  it('링크는 http(s)·mailto 만', () => {
    expect(html('[가](https://a.com/?x=1&y=2)')).toBe('<p><a href="https://a.com/?x=1&amp;y=2">가</a></p>')
    expect(html('[가](mailto:a@b.com)')).toBe('<p><a href="mailto:a@b.com">가</a></p>')
    for (const url of ['C:/a/b.html', 'file:///C:/a.html', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '/api/x', '#x', './a.md', 'https:a']) {
      expect(html(`[가](${url})`)).toBe('<p>가</p>')
    }
  })
  it('그림은 alt 글자만', () => {
    expect(html('![그림 "1"](C:/secret/a.png)')).toBe('<p>그림 &quot;1&quot;</p>')
    expect(html('![](http://127.0.0.1:4710/api/x)')).toBe('<p></p>')
  })
  it('raw HTML 은 태그로 새지 않는다', () => {
    expect(html('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(html('가 <img src=x onerror=alert(1)> 나')).toBe('<p>가 &lt;img src=x onerror=alert(1)&gt; 나</p>')
    expect(html('- 가\n\n  <div onclick="x">나</div>')).not.toMatch(/<div|<[^>]*onclick/)
    expect(html('> <iframe src="x"></iframe>')).not.toContain('<iframe')
    expect(html('| a |\n|---|\n| <b>x</b> |')).toContain('<td>&lt;b&gt;x&lt;/b&gt;</td>')
    expect(html('[<b>x</b>](https://a.com/"><script>)')).not.toMatch(/<script|<b>/)
    expect(html('`<b>`\n\n```html\n</code></pre><script>\n```')).not.toMatch(/<script|<b>/)
    expect(html('![<img src=x>](a.png)')).not.toContain('<img')
    expect(html('&lt;b&gt;')).toBe('<p>&lt;b&gt;</p>')
  })
  it('raw HTML 은 글에서도 글자 그대로', () => {
    expect(text('가 <b>나</b>')).toBe('가 <b>나</b>')
  })
})
