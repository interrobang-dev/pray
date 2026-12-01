import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import hljs from './highlight'

describe('highlight', () => {
  // lib/common 을 import 하면 같은 인스턴스(lib/core)에 언어가 올라가 비교가 뜻이 없어져 글로 읽는다
  it('highlight.js/lib/common 과 같은 언어를 같은 순서로 올린다', () => {
    const source = readFileSync(new URL('../../node_modules/highlight.js/lib/common.js', import.meta.url), 'utf8')
    expect(hljs.listLanguages()).toEqual([...source.matchAll(/registerLanguage\('([^']+)'/g)].map((match) => match[1]))
  })
})
