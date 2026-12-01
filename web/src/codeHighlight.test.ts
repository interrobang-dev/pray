import { describe, expect, it } from 'vitest'
import { hasCodeLanguage } from './codeHighlight'

describe('hasCodeLanguage', () => {
  it('언어가 표시된 코드 블록이 있으면 true (들여쓴 것·목록·인용 안·~~~·백틱 네 개도)', () => {
    for (const text of ['```ts\nlet a\n```', 'a\n  ``` js\nb\n  ```', '- ```sh\n  ls\n  ```', '> ```c++\n> x\n> ```', '~~~py\nx\n~~~', '````md\n```\n````']) {
      expect(hasCodeLanguage(text)).toBe(true)
    }
  })

  it('코드 블록이 없거나 언어가 없으면 false', () => {
    for (const text of ['글만', '`code`', '```\nplain\n```', '~~~\nplain\n~~~', '']) expect(hasCodeLanguage(text)).toBe(false)
  })
})
