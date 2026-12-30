import { describe, expect, it } from 'vitest'
import { isSentCommand } from './slashCommand'

const command = (name: string, args = '') => ({ name, args })

describe('isSentCommand', () => {
  it('이름이 같거나 기록 이름이 :<친 이름> 으로 끝나고 인자가 같으면 맞는다', () => {
    expect(isSentCommand('/impeccable init', command('/impeccable:impeccable', 'init'))).toBe(true)
    expect(isSentCommand('/impeccable:impeccable init', command('/impeccable:impeccable', 'init'))).toBe(true)
    expect(isSentCommand('/compact', command('/compact'))).toBe(true)
    expect(isSentCommand('/review  a\n b', command('/tools:review', 'a b'))).toBe(true)
  })

  it('인자·이름이 다르거나 명령이 아닌 글이면 안 맞는다', () => {
    expect(isSentCommand('/impeccable audit', command('/impeccable:impeccable', 'init'))).toBe(false)
    expect(isSentCommand('/impeccable', command('/impeccable:impeccable', 'init'))).toBe(false)
    expect(isSentCommand('/view', command('/tools:review'))).toBe(false)
    expect(isSentCommand('impeccable init', command('/impeccable:impeccable', 'init'))).toBe(false)
  })
})
