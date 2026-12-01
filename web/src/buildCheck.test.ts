import { describe, expect, it } from 'vitest'
import { entryScriptOf } from './buildCheck'

describe('entryScriptOf', () => {
  it('빌드한 index.html 의 첫 JS 주소를 준다 (인라인 스크립트·modulepreload 는 건너뛴다)', () => {
    const html =
      '<script>var a = 1</script><link rel="modulepreload" href="/assets/b-1.js"><script type="module" crossorigin src="/assets/index-Ab_1-2.js"></script>'
    expect(entryScriptOf(html)).toBe('/assets/index-Ab_1-2.js')
  })

  it('Vite 개발 화면의 src 없는 module script 는 건너뛴다', () => {
    expect(entryScriptOf('<script type="module">import "x"</script><script type="module" src="/src/main.tsx"></script>')).toBe('/src/main.tsx')
  })

  it('module script 가 없으면 null', () => {
    expect(entryScriptOf('<h1>502</h1>')).toBeNull()
  })
})
