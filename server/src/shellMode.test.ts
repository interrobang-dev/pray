import { describe, expect, it } from 'vitest'
import { parseMessages, queuedPrompts } from './messages.js'
import { ShellCommands, shellCommandOf } from './shellMode.js'

/** 실제 jsonl 처럼 앞 줄(u1 → u2 …)을 parentUuid 로 잇는다 */
const user = (uuid: string, content: string) =>
  JSON.stringify({ type: 'user', uuid, parentUuid: `u${Number(uuid.slice(1)) - 1}`, timestamp: `t-${uuid}`, message: { role: 'user', content } })
const queue = (operation: string, content?: string) => JSON.stringify({ type: 'queue-operation', operation, timestamp: 't', content })

describe('shellCommandOf', () => {
  it('takes the text after "!" and rejects a bare "!", a leading space and plain text', () => {
    expect(shellCommandOf('!echo hi')).toBe('echo hi')
    expect(shellCommandOf('! echo a\necho b')).toBe(' echo a\necho b')
    expect(shellCommandOf('!  ')).toBeNull()
    expect(shellCommandOf(' !echo hi')).toBeNull()
    expect(shellCommandOf('hi!')).toBeNull()
  })
})

describe('ShellCommands', () => {
  it('remembers a command only when Enter follows it, and gives "!" back to its text', () => {
    const commands = new ShellCommands()
    expect(commands.onInput('s1', '!echo hi')).toBe(false)
    expect(commands.restore('s1', 'echo hi')).toBe('echo hi')
    expect(commands.onInput('s1', '\r')).toBe(true)
    expect(commands.restore('s1', 'echo hi')).toBe('!echo hi')
    expect(commands.restore('s1', 'echo other')).toBe('echo other')
    expect(commands.restore('s2', 'echo hi')).toBe('echo hi')
    expect(commands.onInput('s1', '\r')).toBe(false)
    commands.delete('s1')
    expect(commands.restore('s1', 'echo hi')).toBe('echo hi')
  })

  it('does not take the Enter of a plain message sent after an unfinished command', () => {
    const commands = new ShellCommands()
    commands.onInput('s1', '!echo hi')
    commands.onInput('s1', 'hello')
    expect(commands.onInput('s1', '\r')).toBe(false)
  })
})

describe('parseMessages: shell mode', () => {
  it('joins the command and its output into one user message (stdout entities, raw command)', () => {
    const messages = parseMessages(
      [user('u1', "<bash-input>echo '<b>&amp;</b>'</bash-input>"), user('u2', '<bash-stdout>&lt;b&gt;&amp;amp;&lt;/b&gt;\r\nx\n</bash-stdout><bash-stderr></bash-stderr>')].join('\n'),
    )
    expect(messages).toEqual([
      {
        id: 'u1',
        role: 'user',
        timestamp: 't-u1',
        text: "!echo '<b>&amp;</b>'",
        toolUses: [],
        shell: { command: "echo '<b>&amp;</b>'", output: '<b>&amp;</b>\nx' },
      },
    ])
  })

  it('marks stderr output as failed and unwraps an output Claude Code saved to a file', () => {
    const messages = parseMessages(
      [
        user('u1', '<bash-input>nosuchcmd</bash-input>'),
        user('u2', '<bash-stdout></bash-stdout><bash-stderr>command not found\n</bash-stderr>'),
        user('u3', '<bash-input>seq 1 20000</bash-input>'),
        user('u4', '<bash-stdout><persisted-output>\nOutput too large (106.3KB).\n1\n...\n</persisted-output></bash-stdout><bash-stderr></bash-stderr>'),
        user('u5', '<bash-input>true</bash-input>'),
        user('u6', '<bash-stdout></bash-stdout><bash-stderr></bash-stderr>'),
        user('u7', '<bash-input>still</bash-input>'),
      ].join('\n'),
    )
    expect(messages.map((m) => m.shell)).toEqual([
      { command: 'nosuchcmd', output: 'command not found', isError: true },
      { command: 'seq 1 20000', output: 'Output too large (106.3KB).\n1\n...' },
      { command: 'true', output: '' },
      { command: 'still', output: null },
    ])
  })

  it('leaves an output line without a command as system text', () => {
    expect(parseMessages(user('u1', '<bash-stdout>a</bash-stdout><bash-stderr></bash-stderr>'))[0]).toMatchObject({ role: 'system' })
  })

  it('takes a dequeued command out of the queue by its text even when it is not the first', () => {
    const jsonl = [queue('enqueue', 'say ok'), queue('enqueue', 'echo q'), queue('dequeue'), user('u1', '<bash-input>echo q</bash-input>')].join('\n')
    expect(queuedPrompts(jsonl).map((item) => item.text)).toEqual(['say ok'])
  })
})
