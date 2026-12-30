import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  attachInstructions,
  parseInstructionLog,
  parseMessages,
  queuedPrompts,
  restoredPromptId,
  withoutQueued,
  type ChatMessage,
  type InstructionRecord,
} from './messages.js'

const line = (record: unknown) => JSON.stringify(record)

describe('parseMessages', () => {
  it('keeps the update summary of a thinking block as an isUpdate text, never plain thinking', () => {
    const assistant = (id: string, content: unknown[], extra: object = {}) => line({ type: 'assistant', uuid: `${id}-${content.length}`, timestamp: 't', message: { id, content }, ...extra })
    const thinking = (text: string) => ({ type: 'thinking', thinking: text })
    const tool = (id: string) => ({ type: 'tool_use', id, name: 'Bash', input: {} })
    const updates = { thinkingDisplay: 'updates' }
    const messages = parseMessages(
      [
        assistant('m1', [thinking('이제 고칩니다\n\n')], updates),
        assistant('m1', [tool('t1')]),
        assistant('m2', [thinking('속생각'), tool('t2')]),
        assistant('m3', [thinking(''), tool('t3')], updates),
        assistant('m4', [thinking('요약')], updates),
        assistant('m4', [{ type: 'text', text: '원문' }]),
      ].join('\n'),
    )
    expect(messages.map((m) => [m.text, m.isUpdate, m.toolUses.length])).toEqual([
      ['이제 고칩니다', true, 1],
      ['', undefined, 1],
      ['', undefined, 1],
      ['원문', undefined, 0],
    ])
  })

  it('builds user/assistant turns, merges assistant blocks by message id, attaches tool results', () => {
    const jsonl = [
      line({ type: 'user', uuid: 'u1', timestamp: 't1', message: { role: 'user', content: '안녕' } }),
      line({
        type: 'assistant',
        uuid: 'a1',
        timestamp: 't2',
        message: { id: 'm1', content: [{ type: 'thinking', thinking: '...' }, { type: 'text', text: '확인할게요' }] },
      }),
      line({
        type: 'assistant',
        uuid: 'a2',
        timestamp: 't3',
        message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }] },
      }),
      line({
        type: 'user',
        uuid: 'u2',
        timestamp: 't4',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'a.txt' }] },
      }),
      line({ type: 'user', uuid: 'u3', timestamp: 't5', isMeta: true, message: { role: 'user', content: 'meta' } }),
      line({ type: 'user', uuid: 'u4', timestamp: 't6', isSidechain: true, message: { role: 'user', content: 'side' } }),
      line({ type: 'user', uuid: 'u5', timestamp: 't7', message: { role: 'user', content: '<local-command-caveat>x' } }),
    ].join('\n')

    const messages = parseMessages(jsonl)
    expect(messages.map((m) => [m.role, m.text])).toEqual([
      ['user', '안녕'],
      ['assistant', '확인할게요'],
      ['system', '<local-command-caveat>x'],
    ])
    expect(messages[1].toolUses).toEqual([{ id: 'tu1', name: 'Bash', input: { command: 'ls' }, result: 'a.txt' }])
  })

  it('keeps long team MCP results whole (new pray and old jk-corp server keys) and cuts other long results at 2000 chars', () => {
    const longText = 'x'.repeat(5000)
    const jsonl = [
      line({
        type: 'assistant',
        uuid: 'a1',
        message: {
          id: 'm1',
          content: [
            { type: 'tool_use', id: 'jk', name: 'mcp__jk-corp__jk_wait', input: {} },
            { type: 'tool_use', id: 'pray', name: 'mcp__pray__team_wait', input: {} },
            { type: 'tool_use', id: 'bash', name: 'Bash', input: {} },
          ],
        },
      }),
      line({
        type: 'user',
        uuid: 'u1',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'jk', content: [{ type: 'text', text: longText }] },
            { type: 'tool_result', tool_use_id: 'pray', content: [{ type: 'text', text: longText }] },
            { type: 'tool_result', tool_use_id: 'bash', content: longText },
          ],
        },
      }),
    ].join('\n')

    const [message] = parseMessages(jsonl)
    expect(message.toolUses.map((t) => t.result?.length)).toEqual([5000, 5000, 2000])
  })

  it('keeps the claude.ai artifact link found past the 2000 char cut as artifactUrl', () => {
    const url = 'https://claude.ai/artifact/Dpb46hR8bjS7L6jPH5Xmty'
    const jsonl = [
      line({
        type: 'assistant',
        uuid: 'a1',
        message: {
          id: 'm1',
          content: [
            { type: 'tool_use', id: 'doc', name: 'mcp__claude_ai_Claude_Docs__read', input: {} },
            { type: 'tool_use', id: 'bash', name: 'Bash', input: {} },
          ],
        },
      }),
      line({
        type: 'user',
        uuid: 'u1',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'doc', content: [{ type: 'text', text: `${'x'.repeat(3000)}"frame":{"url":"${url}"}` }] },
            { type: 'tool_result', tool_use_id: 'bash', content: 'ok' },
          ],
        },
      }),
    ].join('\n')

    const [message] = parseMessages(jsonl)
    expect(message.toolUses[0].result).toHaveLength(2000)
    expect(message.toolUses[0].artifactUrl).toBe(url)
    expect(message.toolUses[1]).not.toHaveProperty('artifactUrl')
  })

  it('marks results that came back as is_error (refused or failed)', () => {
    const jsonl = [
      line({
        type: 'assistant',
        uuid: 'a1',
        message: {
          id: 'm1',
          content: [
            { type: 'tool_use', id: 'denied', name: 'Artifact', input: { action: 'delete', url: 'https://claude.ai/artifact/x' } },
            { type: 'tool_use', id: 'ok', name: 'Bash', input: {} },
          ],
        },
      }),
      line({
        type: 'user',
        uuid: 'u1',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'denied', is_error: true, content: 'The user declined.' },
            { type: 'tool_result', tool_use_id: 'ok', is_error: false, content: 'ok' },
          ],
        },
      }),
    ].join('\n')

    const [message] = parseMessages(jsonl)
    expect(message.toolUses[0].isError).toBe(true)
    expect(message.toolUses[1]).not.toHaveProperty('isError')
  })

  it('turns a dropped unknown slash command into a system message holding the dropped text', () => {
    const informational = (uuid: string, content: string) =>
      line({ type: 'system', subtype: 'informational', uuid, timestamp: 't1', content, level: 'warning', isMeta: false })
    const jsonl = [
      informational('s1', 'Unknown command: /tracking'),
      informational('s2', 'Args from unknown skill: 페이지 구현 안 된거지 아직?'),
      informational('s3', 'Unknown command: /nope'),
      informational('s4', 'Some other notice'),
      line({ type: 'system', subtype: 'turn_duration', uuid: 's5', timestamp: 't1', durationMs: 10 }),
    ].join('\n')

    expect(parseMessages(jsonl)).toEqual([
      { id: 's1', role: 'system', timestamp: 't1', text: '/tracking 페이지 구현 안 된거지 아직?', toolUses: [], unknownCommand: { command: '/tracking' } },
      { id: 's3', role: 'system', timestamp: 't1', text: '/nope', toolUses: [], unknownCommand: { command: '/nope' } },
    ])
  })

  describe('typed slash commands', () => {
    const command = (uuid: string, content: string, extra: object = {}) => line({ type: 'user', uuid, timestamp: 't1', message: { role: 'user', content }, ...extra })
    const skill = (name: string, args: string) => `<command-message>${name.slice(1)}</command-message>\n<command-name>${name}</command-name>\n<command-args>${args}</command-args>`

    it('shows a skill command as my message on one line and keeps the recorded name', () => {
      const jsonl = [
        command('u1', skill('/impeccable:impeccable', 'init')),
        command('m1', 'Base directory for this skill', { isMeta: true }),
        command('u2', skill('/tools:review', 'a <b>\nc')),
      ].join('\n')
      expect(parseMessages(jsonl)).toEqual([
        { id: 'u1', role: 'user', timestamp: 't1', text: '/impeccable init', toolUses: [], command: { name: '/impeccable:impeccable', args: 'init' } },
        { id: 'u2', role: 'user', timestamp: 't1', text: '/tools:review a <b>\nc', toolUses: [], command: { name: '/tools:review', args: 'a <b>\nc' } },
      ])
    })

    it('reads a built-in command (name first, indented, no args) and leaves its output a system message', () => {
      const jsonl = [
        command('u1', '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>'),
        command('u2', '<local-command-stdout>Compacted</local-command-stdout>'),
      ].join('\n')
      expect(parseMessages(jsonl)).toEqual([
        { id: 'u1', role: 'user', timestamp: 't1', text: '/compact', toolUses: [], command: { name: '/compact', args: '' } },
        { id: 'u2', role: 'system', timestamp: 't1', text: '<local-command-stdout>Compacted</local-command-stdout>', toolUses: [] },
      ])
    })

    it('shows /compact once: the typed line comes first and the record follows the summary', () => {
      const record = '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>'
      const jsonl = [
        command('u1', '/compact'),
        command('s1', '요약', { isCompactSummary: true }),
        command('u2', record),
        line({ type: 'assistant', uuid: 'a1', timestamp: 't2', message: { id: 'a1', content: [{ type: 'text', text: '네' }] } }),
        command('u3', record),
        command('u4', record),
      ].join('\n')
      expect(parseMessages(jsonl).map((m) => m.id)).toEqual(['u1', 's1', 'a1', 'u3', 'u4'])
    })

    it('unwraps pasted chunks in the args', () => {
      const [message] = parseMessages(command('u1', skill('/x', '\n\n<pasted_content id="ab12">\nlong\n</pasted_content id="ab12">\n\n')))
      expect(message.text).toBe('/x long')
    })

    it('keeps a record whose name has no slash, and a person quoting the tags, as they were', () => {
      const messages = parseMessages([command('u1', skill('pdf', '')), command('u2', 'what is <command-name>/x</command-name>?')].join('\n'))
      expect(messages.map(({ role, command: value }) => [role, value])).toEqual([
        ['system', undefined],
        ['user', undefined],
      ])
    })
  })

  it('marks the API error reply left when the login ran out, and only that one', () => {
    const errorReply = (uuid: string, error: string, text: string) =>
      line({ type: 'assistant', uuid, timestamp: 't1', error, isApiErrorMessage: true, message: { id: uuid, content: [{ type: 'text', text }] } })
    const jsonl = [
      errorReply('a1', 'authentication_failed', 'Login reached its time limit · Please run /login'),
      errorReply('a2', 'server_error', 'API Error: Connection lost mid-response. The response above may be incomplete.'),
    ].join('\n')

    expect(parseMessages(jsonl)).toEqual([
      { id: 'a1', role: 'assistant', timestamp: 't1', text: 'Login reached its time limit · Please run /login', toolUses: [], isLoginNeeded: true },
      { id: 'a2', role: 'assistant', timestamp: 't1', text: 'API Error: Connection lost mid-response. The response above may be incomplete.', toolUses: [] },
    ])
  })

  it('puts toolUseResult.answers on AskUserQuestion tool uses only', () => {
    const questions = [{ question: '어디서?', header: 'H', options: [{ label: 'main', description: '' }], multiSelect: false }]
    const jsonl = [
      line({
        type: 'assistant',
        uuid: 'a1',
        message: {
          id: 'm1',
          content: [
            { type: 'tool_use', id: 'ask', name: 'AskUserQuestion', input: { questions } },
            { type: 'tool_use', id: 'ask2', name: 'AskUserQuestion', input: { questions } },
            { type: 'tool_use', id: 'bash', name: 'Bash', input: {} },
          ],
        },
      }),
      line({
        type: 'user',
        uuid: 'u1',
        message: { content: [{ type: 'tool_result', tool_use_id: 'ask', content: 'Your questions have been answered: ...' }] },
        toolUseResult: { questions, answers: { '어디서?': 'main', 깨진: 3 }, annotations: {} },
      }),
      line({
        type: 'user',
        uuid: 'u2',
        message: { content: [{ type: 'tool_result', tool_use_id: 'ask2', content: 'User declined', is_error: true }] },
        toolUseResult: 'Error: User declined',
      }),
      line({
        type: 'user',
        uuid: 'u3',
        message: { content: [{ type: 'tool_result', tool_use_id: 'bash', content: 'ok' }] },
        toolUseResult: { answers: { x: 'y' } },
      }),
    ].join('\n')

    const [message] = parseMessages(jsonl)
    expect(message.toolUses.map((t) => t.answers)).toEqual([{ '어디서?': 'main' }, undefined, undefined])
  })

  it('turns the compact summary (a user line) into a system message with the text as is, outside instructions and the queue', () => {
    // 실제 jsonl 의 꼴: compact_boundary system 줄 다음에 isCompactSummary user 줄. 요약 안의 붙여넣기 태그도 풀지 않는다
    const summary = 'This session is being continued from a previous conversation that ran out of context.\n\n<pasted_content id="ab12">\n인용\n</pasted_content id="ab12">\n'
    const jsonl = [
      line({ type: 'user', uuid: 'u1', timestamp: 't1', message: { role: 'user', content: '일 해 줘' } }),
      line({ type: 'queue-operation', operation: 'enqueue', timestamp: 't2', content: '이것도 해 줘' }),
      line({ type: 'system', subtype: 'compact_boundary', uuid: 'b1', timestamp: 't3', compactMetadata: { trigger: 'auto' } }),
      line({ type: 'user', uuid: 'c1', timestamp: 't4', isCompactSummary: true, isVisibleInTranscriptOnly: true, message: { role: 'user', content: summary } }),
    ].join('\n')

    const messages = parseMessages(jsonl)
    expect(messages.map((m) => [m.role, m.text, m.isCompactSummary ?? false, m.isQueued ?? false])).toEqual([
      ['user', '일 해 줘', false, false],
      ['system', summary, true, false],
      ['user', '이것도 해 줘', false, true],
    ])
    expect(messages[1]).toMatchObject({ id: 'c1', timestamp: 't4' })
    const record: InstructionRecord = { sessionId: 'member', fromSessionId: 'lead-1', text: summary, at: '' }
    expect(attachInstructions(messages, [record], () => '팀장')[1].from).toBeUndefined()
  })

  it('turns the interrupt lines (Esc) into system messages, and keeps a person quoting one as a person', () => {
    // 실측 꼴: 도구 실행 중 Esc 면 거부된 도구 결과 다음 "… for tool use]", 글을 쓰던 중이면 "[Request interrupted by user]". 둘 다 interruptedMessageId 가 붙는다
    const interrupt = (uuid: string, text: string) =>
      line({ type: 'user', uuid, timestamp: uuid, interruptedMessageId: 'msg_1', message: { role: 'user', content: [{ type: 'text', text }] } })
    const jsonl = [
      line({ type: 'user', uuid: 'u1', timestamp: 'u1', message: { role: 'user', content: '일 해 줘' } }),
      line({ type: 'assistant', uuid: 'a1', timestamp: 'a1', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: {} }] } }),
      line({
        type: 'user',
        uuid: 'r1',
        timestamp: 'r1',
        toolUseResult: 'User rejected tool use',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: "The user doesn't want to proceed with this tool use." }] },
      }),
      interrupt('i1', '[Request interrupted by user for tool use]'),
      line({ type: 'user', uuid: 'u2', timestamp: 'u2', message: { role: 'user', content: '왜 [Request interrupted by user] 가 떴지?' } }),
      interrupt('i2', '[Request interrupted by user]'),
    ].join('\n')

    const messages = parseMessages(jsonl)
    expect(messages.map((m) => [m.id, m.role, m.text, m.isInterrupt ?? false])).toEqual([
      ['u1', 'user', '일 해 줘', false],
      ['a1', 'assistant', '', false],
      ['i1', 'system', '[Request interrupted by user for tool use]', true],
      ['u2', 'user', '왜 [Request interrupted by user] 가 떴지?', false],
      ['i2', 'system', '[Request interrupted by user]', true],
    ])
    expect(messages[1].toolUses[0].result).toBe("The user doesn't want to proceed with this tool use.")
  })
})

describe('parseMessages: prompts put back in the input box by a stop before any response', () => {
  /** parentUuid 가 있는 줄 (되돌린 글 가리기는 사슬로 본다) */
  const node = (type: string, uuid: string, parentUuid: string | null, extra: Record<string, unknown> = {}) =>
    line({ type, uuid, parentUuid, timestamp: uuid, ...extra })
  const prompt = (uuid: string, parentUuid: string | null, text: string) => node('user', uuid, parentUuid, { message: { role: 'user', content: text } })
  const attachment = (uuid: string, parentUuid: string) => node('attachment', uuid, parentUuid, { attachment: { type: 'total_tokens_reminder' } })
  const reply = (uuid: string, parentUuid: string, text: string, model = 'claude-haiku-5-5') =>
    node('assistant', uuid, parentUuid, { message: { id: `m-${uuid}`, model, stop_reason: 'end_turn', content: [{ type: 'text', text }] } })
  const users = (jsonl: string) => parseMessages(jsonl).filter((m) => m.role === 'user').map((m) => m.text)

  it('drops exactly the prompts that never reached claude in a real session (Claude Code 2.1.312, trimmed copy)', () => {
    // 실측: 하나 → ALPHA7 되돌림 → 목록 질문 → BRAVO3 되돌림 → 같은 글 다시 보냄 → 목록 질문 → CHARLIE5·DELTA9 되돌림 → /compact → 목록 질문
    // → ECHO4 되돌림 → 끄고 resume ("No response requested." 가 ECHO4 아래에 붙어 문맥에 들어감) → 목록 질문.
    // 마지막 목록 질문에 claude 가 답한 것이 하나·BRAVO3·ECHO4 였다 — 화면도 그 셋(과 질문·명령)만 사람 글로 보인다
    const jsonl = readFileSync(new URL('./testdata/restored-prompts.jsonl', import.meta.url), 'utf8')
    const labels = users(jsonl).map((text) => text.match(/"하나"|[A-Z]+\d|지금까지|\/compact/)?.[0] ?? text)
    expect(labels).toEqual(['"하나"', '지금까지', 'BRAVO3', '지금까지', '/compact', '지금까지', 'ECHO4', '지금까지'])
    expect(jsonl).toContain('ALPHA7')
  })

  it('drops a put-back prompt once the next line from the person hangs from the same parent, even at the very start', () => {
    const start = [prompt('r1', null, '되돌린 첫 글'), attachment('t1', 'r1'), prompt('u1', null, '새 글'), attachment('t2', 'u1'), reply('a1', 't2', '네')]
    expect(users(start.join('\n'))).toEqual(['새 글'])
    const middle = [prompt('u0', null, '처음'), reply('a0', 'u0', '응'), prompt('r1', 'a0', '되돌린 글'), attachment('t1', 'r1'), prompt('r2', 'a0', '또 되돌린 글'), prompt('u1', 'a0', '보낸 글')]
    expect(users(middle.join('\n'))).toEqual(['처음', '보낸 글'])
  })

  it('keeps it until the next line comes: nothing is written when the prompt goes back (unknowable from jsonl)', () => {
    expect(users([prompt('u0', null, '처음'), reply('a0', 'u0', '응'), prompt('r1', 'a0', '되돌린 글'), attachment('t1', 'r1')].join('\n'))).toEqual(['처음', '되돌린 글'])
  })

  it('keeps it when a reply comes first: resumed after the stop, or a turn rewound after claude answered', () => {
    // resume 뒤 Claude Code 가 되돌린 글 아래에 붙이는 자체 응답 — 그 글은 문맥에 들어간다 (실측)
    const resumed = [prompt('u0', null, '처음'), reply('a0', 'u0', '응'), prompt('r1', 'a0', '되돌린 글'), attachment('t1', 'r1'), reply('s1', 't1', 'No response requested.', '<synthetic>'), prompt('u1', 's1', '다음')]
    expect(users(resumed.join('\n'))).toEqual(['처음', '되돌린 글', '다음'])
    const rewound = [prompt('u0', null, '처음'), reply('a0', 'u0', '응'), prompt('u1', 'a0', '답을 받은 글'), reply('a1', 'u1', '답'), prompt('u2', 'a0', '되감고 보낸 글')]
    expect(users(rewound.join('\n'))).toEqual(['처음', '답을 받은 글', '되감고 보낸 글'])
  })

  it('looks only at prompts: tool results, interrupt lines and lines without parentUuid are never dropped', () => {
    const interrupt = node('user', 'i1', 'a0', { message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } })
    expect(parseMessages([prompt('u0', null, '처음'), reply('a0', 'u0', '응'), interrupt, prompt('u1', 'a0', '보낸 글')].join('\n')).map((m) => m.text)).toEqual([
      '처음',
      '응',
      '[Request interrupted by user]',
      '보낸 글',
    ])
    const old = [line({ type: 'user', uuid: 'o1', timestamp: 'o1', message: { role: 'user', content: '옛 줄' } }), line({ type: 'user', uuid: 'o2', timestamp: 'o2', message: { role: 'user', content: '옛 줄 2' } })]
    expect(users(old.join('\n'))).toEqual(['옛 줄', '옛 줄 2'])
  })
})

describe('restoredPromptId', () => {
  const node = (type: string, uuid: string, parentUuid: string | null, extra: Record<string, unknown> = {}) =>
    line({ type, uuid, parentUuid, timestamp: uuid, ...extra })
  const prompt = (uuid: string, parentUuid: string | null, content: unknown) => node('user', uuid, parentUuid, { message: { role: 'user', content } })
  const attachment = (uuid: string, parentUuid: string) => node('attachment', uuid, parentUuid, { attachment: { type: 'total_tokens_reminder' } })
  const reply = (uuid: string, parentUuid: string, text: string) =>
    node('assistant', uuid, parentUuid, { message: { id: `m-${uuid}`, model: 'claude-haiku-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text }] } })
  const base = [prompt('u0', null, '처음'), reply('a0', 'u0', '응')]

  it('finds the last prompt with no reply after it when its text is the one that came back', () => {
    const jsonl = [...base, prompt('r1', 'a0', '되돌린 글'), attachment('t1', 'r1'), line({ type: 'file-history-snapshot' }), ''].join('\n')
    expect(restoredPromptId(jsonl, '되돌린 글')).toBe('r1')
  })

  it('compares like instructionKey: paste tags and whitespace do not matter, other text does', () => {
    const wrapped = '앞\n\n<pasted_content id="a1b2">\n긴 글\n</pasted_content id="a1b2">\n\n'
    const jsonl = [...base, prompt('r1', 'a0', [{ type: 'text', text: wrapped }, { type: 'image', source: {} }])].join('\n')
    expect(restoredPromptId(jsonl, '앞\n긴 글')).toBe('r1')
    expect(restoredPromptId(jsonl, '앞 긴 글 더')).toBeNull()
  })

  it('is null when anything that is not a plain prompt comes last: a reply, an interrupt line, a tool result, a command, a queue record', () => {
    expect(restoredPromptId(base.join('\n'), '응')).toBeNull()
    expect(restoredPromptId([...base, prompt('r1', 'a0', '글'), reply('s1', 'r1', 'No response requested.')].join('\n'), '글')).toBeNull()
    expect(restoredPromptId([...base, prompt('i1', 'a0', [{ type: 'text', text: '[Request interrupted by user]' }])].join('\n'), '[Request interrupted by user]')).toBeNull()
    expect(restoredPromptId([...base, prompt('x1', 'a0', [{ type: 'tool_result', tool_use_id: 'tu', content: '글' }, { type: 'text', text: '글' }])].join('\n'), '글')).toBeNull()
    expect(restoredPromptId([...base, prompt('c1', 'a0', '<command-name>/model</command-name>')].join('\n'), '<command-name>/model</command-name>')).toBeNull()
    expect(restoredPromptId([...base, prompt('r1', 'a0', '글'), line({ type: 'queue-operation', operation: 'enqueue', content: '다음' })].join('\n'), '글')).toBeNull()
  })

  it('finds the put-back prompt in a real session cut right after the stop (Claude Code 2.1.312, trimmed copy)', () => {
    const lines = readFileSync(new URL('./testdata/restored-prompts.jsonl', import.meta.url), 'utf8').split('\n')
    const index = lines.findIndex((text) => text.includes('ALPHA7'))
    const uuid = (JSON.parse(lines[index]) as { uuid: string }).uuid
    const text = '코드 ALPHA7 을 기억하고 "둘" 이라고만 답해. 도구는 쓰지 마.'
    // 되돌린 줄과 그 아래 첨부까지 (Esc 때는 아무것도 안 붙는다)
    expect(restoredPromptId(lines.slice(0, index + 2).join('\n'), text)).toBe(uuid)
    // 다음 글을 보낸 뒤에는 마지막 줄이 그 글이라 찾지 않는다 (그때는 restoredPromptLines 가 뺀다)
    expect(restoredPromptId(lines.slice(0, index + 4).join('\n'), text)).toBeNull()
  })

  it('cannot tell a resent copy from the put-back line: with the same text resent, it picks the resent one', () => {
    // 그래서 중지 라우트는 다시 보낸 것(working)이 보이면 찾기를 그만둔다
    expect(restoredPromptId([...base, prompt('r1', 'a0', '같은 글'), prompt('u1', 'a0', '같은 글')].join('\n'), '같은 글')).toBe('u1')
  })

  it('looks only at the last prompt: an earlier prompt with the same text is not picked', () => {
    expect(restoredPromptId([...base, prompt('r1', 'a0', '같은 글'), prompt('u1', 'a0', '다른 글')].join('\n'), '같은 글')).toBeNull()
  })

  it('skips sidechain and meta lines and is null for an empty transcript', () => {
    const jsonl = [...base, prompt('r1', 'a0', '글'), line({ type: 'assistant', isSidechain: true, uuid: 's', message: { content: [{ type: 'text', text: 'x' }] } }), line({ type: 'user', isMeta: true, uuid: 'm', message: { content: 'meta' } })]
    expect(restoredPromptId(jsonl.join('\n'), '글')).toBe('r1')
    expect(restoredPromptId('', '글')).toBeNull()
  })
})

describe('parseMessages: messages sent while claude is working', () => {
  // 실제 jsonl 의 꼴: 보낼 때 enqueue (uuid 없음), 받아들일 때 remove + queued_command 첨부 (첨부의 timestamp 는 보낸 시각)
  const enqueue = (content: string | undefined, timestamp = 't-enq') =>
    line({ type: 'queue-operation', operation: 'enqueue', timestamp, sessionId: 's', ...(content !== undefined && { content }) })
  const remove = (content: string, reason = 'absorbed_mid_turn') =>
    line({ type: 'queue-operation', operation: 'remove', timestamp: 't-rm', sessionId: 's', content, reason, commandUuid: 'c', deliveryId: 'd' })
  const dequeue = () => line({ type: 'queue-operation', operation: 'dequeue', timestamp: 't-deq', sessionId: 's' })
  const queuedCommand = (uuid: string, prompt: unknown, commandMode = 'prompt') =>
    line({
      parentUuid: 'p',
      isSidechain: false,
      type: 'attachment',
      uuid,
      timestamp: 't-sent',
      attachment: { type: 'queued_command', prompt, source_uuid: 'c', commandMode, origin: { kind: 'human' }, timestamp: 't-sent', humanTurn: true },
    })
  const assistant = (uuid: string, text: string) =>
    line({ type: 'assistant', uuid, timestamp: 't', message: { id: `m-${uuid}`, content: [{ type: 'text', text }] } })
  const user = (uuid: string, content: string) => line({ type: 'user', uuid, timestamp: 't', message: { role: 'user', content } })
  const view = (messages: ChatMessage[]) => messages.map((m) => [m.role, m.text, m.isQueued ?? false])

  it('puts an absorbed message where its queued_command attachment is, as user (task notifications as system)', () => {
    const jsonl = [
      user('u1', '일 해 줘'),
      enqueue('스크롤 고쳐 줘'),
      assistant('a1', '작업 중'),
      remove('스크롤 고쳐 줘'),
      queuedCommand('q1', '스크롤 고쳐 줘'),
      enqueue('<task-notification>\n<task-id>b1</task-id>'),
      remove('<task-notification>\n<task-id>b1</task-id>'),
      queuedCommand('q2', '<task-notification>\n<task-id>b1</task-id>', 'task-notification'),
      queuedCommand('q3', [{ type: 'image' }, { type: 'text', text: '그림 보고 고쳐' }]),
      assistant('a2', '반영함'),
    ].join('\n')

    const messages = parseMessages(jsonl)
    expect(view(messages)).toEqual([
      ['user', '일 해 줘', false],
      ['assistant', '작업 중', false],
      ['user', '스크롤 고쳐 줘', false],
      ['system', '<task-notification>\n<task-id>b1</task-id>', false],
      ['user', '그림 보고 고쳐', false],
      ['assistant', '반영함', false],
    ])
    expect(messages[2]).toMatchObject({ id: 'q1', timestamp: 't-sent' })
  })

  it('appends messages still in the queue at the end with isQueued and a line-based id', () => {
    const jsonl = [user('u1', '일 해 줘'), enqueue('이것도 해 줘', 't-queued'), enqueue(undefined), assistant('a1', '작업 중')].join('\n')

    const messages = parseMessages(jsonl)
    expect(view(messages)).toEqual([
      ['user', '일 해 줘', false],
      ['assistant', '작업 중', false],
      ['user', '이것도 해 줘', true],
    ])
    expect(messages[2]).toMatchObject({ id: 'queued-1', timestamp: 't-queued' })
  })

  it('shows nothing for a message removed without an attachment (cancelled)', () => {
    const jsonl = [user('u1', '일 해 줘'), enqueue('취소할 말'), remove('취소할 말', 'cleared_on_cancel'), assistant('a1', '중단함')].join('\n')

    expect(view(parseMessages(jsonl))).toEqual([
      ['user', '일 해 줘', false],
      ['assistant', '중단함', false],
    ])
  })

  it('pairs the same text sent twice in order: one absorbed, one still queued', () => {
    const jsonl = [enqueue('진행'), enqueue('진행'), remove('진행'), queuedCommand('q1', '진행'), assistant('a1', '진행 중')].join('\n')

    const messages = parseMessages(jsonl)
    expect(view(messages)).toEqual([
      ['user', '진행', false],
      ['assistant', '진행 중', false],
      ['user', '진행', true],
    ])
    expect(messages[2].id).toBe('queued-1')
    expect(view(parseMessages([enqueue('진행'), enqueue('진행')].join('\n')))).toEqual([
      ['user', '진행', true],
      ['user', '진행', true],
    ])
    expect(parseMessages([enqueue('진행'), enqueue('진행')].join('\n')).map((m) => m.id)).toEqual(['queued-0', 'queued-1'])
  })

  it('takes popAll (↑ pulled them into the prompt box) out of the queue, and shows the ones entered again at the end', () => {
    // 실제 jsonl 의 꼴 (Claude Code 2.1.306): 꺼낸 것마다 popAll 한 줄 (reason 없음), 다시 넣으면 새 enqueue
    const popAll = (content: string) => line({ type: 'queue-operation', operation: 'popAll', timestamp: 't-pop', sessionId: 's', content })
    const jsonl = [
      user('u1', '일 해 줘'),
      enqueue('대기1', 't1'),
      enqueue('대기2', 't2'),
      enqueue('대기3', 't3'),
      popAll('대기1'),
      popAll('대기2'),
      popAll('대기3'),
      enqueue('대기1', 't4'),
      enqueue('대기2', 't5'),
    ].join('\n')

    const messages = parseMessages(jsonl)
    expect(view(messages)).toEqual([
      ['user', '일 해 줘', false],
      ['user', '대기1', true],
      ['user', '대기2', true],
    ])
    expect(messages.slice(1).map((m) => [m.id, m.timestamp])).toEqual([
      ['queued-7', 't4'],
      ['queued-8', 't5'],
    ])
  })

  it('takes popOne like remove: the first queued message with the same text', () => {
    const popOne = (content: string) => line({ type: 'queue-operation', operation: 'popOne', timestamp: 't-pop', sessionId: 's', content })
    const jsonl = [enqueue('같은 말', 't1'), enqueue('다른 말', 't2'), enqueue('같은 말', 't3'), popOne('같은 말')].join('\n')

    const messages = parseMessages(jsonl)
    expect(view(messages)).toEqual([
      ['user', '다른 말', true],
      ['user', '같은 말', true],
    ])
    expect(messages.map((m) => m.id)).toEqual(['queued-1', 'queued-2'])
  })

  it('takes a dequeue (delivered after the turn, no content) from the front of the queue', () => {
    // 차례가 끝난 뒤 전달되면 remove 가 아니라 글 없는 dequeue 와 일반 user 줄이 남는다
    const jsonl = [enqueue(undefined), enqueue('<task-notification>\n<task-id>b2</task-id>'), enqueue('다음 일'), dequeue(), dequeue(), user('u1', '<task-notification>\n<task-id>b2</task-id>')].join('\n')

    expect(view(parseMessages(jsonl))).toEqual([
      ['system', '<task-notification>\n<task-id>b2</task-id>', false],
      ['user', '다음 일', true],
    ])
  })

  it('starts the queue over where a claude process left the session (cost-state): what it left queued is not queued', () => {
    // 실제 jsonl 의 꼴 (Claude Code 2.1.306 → 2.1.307, 호스트 재시작): 죽기 직전에 넣은 알림·말은 dequeue 가 없고,
    // 나가며 cost-state · last-prompt · cost-state 를 남긴다. 다시 뜬 프로세스는 못 받은 알림을 stopped 알림으로 새로 넣고 꺼낸다
    const costState = line({ type: 'cost-state', sessionId: 's', totalCostUSD: 1 })
    const completed = '<task-notification>\n<task-id>b4</task-id>\n<status>completed</status>\n</task-notification>'
    const stopped = '<task-notification>\n<task-id>b4</task-id>\n<status>stopped</status>\n</task-notification>'
    const jsonl = [
      user('u1', '재시작 진행'),
      enqueue(completed),
      enqueue('못 받은 말'),
      costState,
      line({ type: 'last-prompt', lastPrompt: '재시작 진행', sessionId: 's' }),
      costState,
      enqueue(stopped),
      dequeue(),
      assistant('a1', 'No response requested.'),
      user('u2', stopped),
      enqueue('다음 일'),
      dequeue(),
      user('u3', '다음 일'),
    ].join('\n')

    expect(view(parseMessages(jsonl))).toEqual([
      ['user', '재시작 진행', false],
      ['assistant', 'No response requested.', false],
      ['system', stopped, false],
      ['user', '다음 일', false],
    ])
    expect(queuedPrompts(jsonl)).toEqual([])
  })

  it('takes a dequeue by the text claude received right after it, so a leftover without cost-state does not shift later ones', () => {
    // 강제 종료로 cost-state 없이 남은 것은 알 수 없어 그대로 남지만, 그 뒤 dequeue 가 한 칸씩 밀려 받은 말이 대기 중으로 보이지는 않는다
    const jsonl = [
      enqueue('남은 말', 't1'),
      enqueue('다음 일', 't2'),
      dequeue(),
      user('u1', '다음 일'),
      enqueue('또 다른 일', 't3'),
      dequeue(),
      user('u2', '또 다른 일'),
      enqueue('대기 중인 말', 't4'),
    ].join('\n')

    expect(view(parseMessages(jsonl))).toEqual([
      ['user', '다음 일', false],
      ['user', '또 다른 일', false],
      ['user', '남은 말', true],
      ['user', '대기 중인 말', true],
    ])
    expect(queuedPrompts(jsonl).map((prompt) => prompt.text)).toEqual(['남은 말', '대기 중인 말'])
    // 뒤에 같은 글이 없으면(슬래시 명령·글 없는 enqueue) 맨 앞을 뺀다
    const command = [enqueue(undefined), enqueue('대기 중인 말'), dequeue(), user('u1', '<command-name>/ledger</command-name>')].join('\n')
    expect(queuedPrompts(command)).toEqual([{ raw: '대기 중인 말', text: '대기 중인 말' }])
  })

  it('withoutQueued: drops the queued messages of a session that is not present, keeping the rest in order', () => {
    // 실제 jsonl 의 꼴 (퇴근 세션): 끝나는 프로세스가 cost-state 를 남긴 뒤 알림·말을 enqueue 하고 다시 뜨지 않았다
    const costState = line({ type: 'cost-state', sessionId: 's', totalCostUSD: 1 })
    const notification = '<task-notification>\n<task-id>b5</task-id>\n<status>completed</status>\n</task-notification>'
    const jsonl = [user('u1', '일 해 줘'), assistant('a1', '끝남'), costState, costState, enqueue(notification), enqueue('못 받은 말')].join('\n')

    const messages = parseMessages(jsonl)
    expect(view(messages)).toEqual([
      ['user', '일 해 줘', false],
      ['assistant', '끝남', false],
      ['system', notification, true],
      ['user', '못 받은 말', true],
    ])
    expect(view(withoutQueued(messages))).toEqual([
      ['user', '일 해 줘', false],
      ['assistant', '끝남', false],
    ])
    expect(withoutQueued([])).toEqual([])
  })

  it('shows the killed notices an ending process queued after cost-state once in place, not queued at the end', () => {
    // 실제 jsonl 의 꼴 (2.1.317, 트레이 Quit): 끝나는 프로세스가 cost-state 뒤에 같이 끈 shell 의 killed 알림을 넣고 꺼내지 못한다.
    // 다시 뜬 프로세스는 stopped 알림을 넣고 꺼낸다. 그 뒤 대화가 이어져도 killed 알림이 맨 끝에 대기 중으로 붙지 않아야 한다
    const costState = line({ type: 'cost-state', sessionId: 's', totalCostUSD: 1 })
    const killed = (id: string) =>
      `<task-notification>\n<task-id>${id}</task-id>\n<status>killed</status>\n<summary>Background command "Start ${id}" was stopped</summary>\n</task-notification>`
    const stopped = '<task-notification>\n<task-id>b9</task-id>\n<status>stopped</status>\n</task-notification>'
    const jsonl = [
      user('u1', '서버 띄워 줘'),
      assistant('a1', '띄움'),
      costState,
      line({ type: 'last-prompt', lastPrompt: '서버 띄워 줘', sessionId: 's' }),
      costState,
      enqueue(killed('front'), 't-k1'),
      enqueue(killed('back'), 't-k2'),
      enqueue(stopped),
      dequeue(),
      user('u2', stopped),
      user('u3', '다음 지시'),
      assistant('a2', '함'),
    ].join('\n')

    const messages = parseMessages(jsonl)
    expect(view(messages)).toEqual([
      ['user', '서버 띄워 줘', false],
      ['assistant', '띄움', false],
      ['system', killed('front'), false],
      ['system', killed('back'), false],
      ['system', stopped, false],
      ['user', '다음 지시', false],
      ['assistant', '함', false],
    ])
    expect(messages[2]).toMatchObject({ id: 'queued-5', timestamp: 't-k1' })
    expect(queuedPrompts(jsonl)).toEqual([])
  })

  it('drops a queued finish notice when the same task is notified again (process ended without cost-state, resumed one re-notifies)', () => {
    // 실제 jsonl 의 꼴 (EMT 리드 세션): failed 알림을 넣은 프로세스가 cost-state 없이 끝나고, 다시 뜬 프로세스가 같은 task 를 stopped 로 넣고 꺼낸다
    const failed = '<task-notification>\n<task-id>b7</task-id>\n<status>failed</status>\n<summary>Background command "Start" failed with exit code 4</summary>\n</task-notification>'
    const stopped = '<task-notification>\n<task-id>b7</task-id>\n<status>stopped</status>\n</task-notification>'
    const monitor = (event: string) => `<task-notification>\n<task-id>m2</task-id>\n<event>${event}</event>\n</task-notification>`
    const jsonl = [
      user('u1', '서버 띄워 줘'),
      assistant('a1', '띄움'),
      enqueue(monitor('one')),
      enqueue(monitor('two')),
      enqueue(failed),
      assistant('a2', '확인 중'),
      enqueue(stopped),
      dequeue(),
      user('u2', stopped),
    ].join('\n')
    expect(view(parseMessages(jsonl))).toEqual([
      ['user', '서버 띄워 줘', false],
      ['assistant', '띄움', false],
      ['assistant', '확인 중', false],
      ['system', stopped, false],
      // 상태 없는 모니터 이벤트는 같은 task 여도 따로 대기 중이다
      ['system', monitor('one'), true],
      ['system', monitor('two'), true],
    ])
  })

  it('keeps a killed notice queued when it comes in a running process (not right after cost-state)', () => {
    // 메모리 부족 정리 등: 살아 있는 프로세스가 넣은 killed 알림은 그 프로세스가 꺼낼 때까지 대기 중이다
    const notice = '<task-notification>\n<task-id>m1</task-id>\n<status>killed</status>\n</task-notification>'
    const costState = line({ type: 'cost-state', sessionId: 's', totalCostUSD: 1 })
    const jsonl = [costState, user('u1', '일 해 줘'), assistant('a1', '작업 중'), enqueue(notice)].join('\n')
    expect(view(parseMessages(jsonl))).toEqual([
      ['user', '일 해 줘', false],
      ['assistant', '작업 중', false],
      ['system', notice, true],
    ])
  })

  it('queuedPrompts: the queued user messages in order, raw content and unwrapped text, without content-less or system ones', () => {
    const pasted = '\n\n<pasted_content id="ab12">\n긴 지시\n</pasted_content id="ab12">\n'
    const jsonl = [
      enqueue('먼저 온 말'),
      enqueue(undefined),
      enqueue('<task-notification>\n<task-id>b3</task-id>'),
      enqueue(pasted),
      enqueue('받아들여진 말'),
      remove('받아들여진 말'),
      line({ type: 'queue-operation', operation: 'popAll', sessionId: 's', content: '먼저 온 말' }),
      enqueue('먼저 온 말'),
    ].join('\n')

    expect(queuedPrompts(jsonl)).toEqual([
      { raw: pasted, text: '긴 지시' },
      { raw: '먼저 온 말', text: '먼저 온 말' },
    ])
    expect(queuedPrompts('')).toEqual([])
  })
})

describe('parseMessages: pasted input', () => {
  const open = (id: string) => `<pasted_content id="${id}">`
  const close = (id: string) => `</pasted_content id="${id}">`
  const textOf = (content: string) => parseMessages(line({ type: 'user', uuid: 'u1', message: { role: 'user', content } }))[0]

  it('restores the sent text exactly, dropping only the newlines added around the tags', () => {
    // 한 조각을 통째로 감싼 꼴 (실제 jsonl: 앞 "\n\n", 태그 안쪽 "\n", 끝 "\n")
    expect(textOf(`\n\n${open('8184')}\n첫 문단.\n\n둘째 문단.\n${close('8184')}\n`).text).toBe('첫 문단.\n\n둘째 문단.')
    // 4096바이트 조각 경계가 낱말 중간("열거|나")이고 나머지는 태그 밖에 남은 꼴
    expect(textOf(`\n\n${open('d70d')}\n금지: 설정 파일은 열거\n${close('d70d')}\n\n나 출력하지 마라.`).text).toBe('금지: 설정 파일은 열거나 출력하지 마라.')
    // 태그 앞에 직접 친 글이 있는 꼴, 조각 둘이 각각 감싸진 꼴
    expect(textOf(`아래를 보고 해 줘. \n\n${open('f63e')}\n붙인 글\n${close('f63e')}\n`).text).toBe('아래를 보고 해 줘. 붙인 글')
    expect(textOf(`\n\n${open('8989')}\n앞 조각\n${close('8989')}\n\n\n${open('8989')}\n뒤 조각\n${close('8989')}\n`).text).toBe('앞 조각뒤 조각')
  })

  it('keeps newlines that belong to the text next to the tags', () => {
    // 글이 빈 줄로 시작·끝나고 태그 뒤 글도 줄바꿈으로 시작 → 감싼 줄바꿈 바깥은 남는다
    expect(textOf(`\n\n\n${open('ab12')}\n\n가운데\n\n${close('ab12')}\n\n\n끝`).text).toBe('\n\n가운데\n\n끝')
  })

  it('decides system by the stored text and leaves look-alike tags alone', () => {
    expect(textOf(`\n\n${open('ab12')}\n<div>붙인 HTML</div>\n${close('ab12')}\n`)).toMatchObject({ role: 'user', text: '<div>붙인 HTML</div>' })
    const lookAlike = `${open('not-hex')}\n글\n${close('not-hex')}`
    expect(textOf(`설명: ${lookAlike}`).text).toBe(`설명: ${lookAlike}`)
    expect(textOf(`설명: ${open('ab12')}\n닫는 태그 없음`).text).toBe(`설명: ${open('ab12')}\n닫는 태그 없음`)
  })

  it('unwraps absorbed and queued messages too, and attachInstructions still matches the unwrapped text', () => {
    const stored = `\n\n${open('ab12')}\n지시 앞부분\n${close('ab12')}\n\n이어진 뒷부분`
    const jsonl = [
      line({ type: 'attachment', uuid: 'q1', attachment: { type: 'queued_command', prompt: stored, commandMode: 'prompt' } }),
      line({ type: 'queue-operation', operation: 'enqueue', timestamp: 't', content: stored }),
    ].join('\n')

    const messages = parseMessages(jsonl)
    expect(messages.map((m) => m.text)).toEqual(['지시 앞부분이어진 뒷부분', '지시 앞부분이어진 뒷부분'])
    const record: InstructionRecord = { sessionId: 'member', fromSessionId: 'lead-1', text: '지시 앞부분이어진 뒷부분', at: '' }
    expect(attachInstructions(messages, [record], () => '팀장')[0].from).toEqual({ sessionId: 'lead-1', name: '팀장' })
  })
})

describe('parseInstructionLog', () => {
  it('keeps only well-formed records of the session and skips broken lines', () => {
    const log = [
      line({ sessionId: 's1', fromSessionId: 'lead', text: '지시 A', at: 't1' }),
      '{깨진 줄',
      'null',
      line({ sessionId: 's2', fromSessionId: 'lead', text: '다른 팀원', at: 't2' }),
      line({ sessionId: 's1', fromSessionId: null, at: 't3' }),
      line({ sessionId: 's1', fromSessionId: null, text: '지시자 없음', at: 't4' }),
      '',
    ].join('\n')

    expect(parseInstructionLog(log, 's1')).toEqual([
      { sessionId: 's1', fromSessionId: 'lead', text: '지시 A', at: 't1' },
      { sessionId: 's1', fromSessionId: null, text: '지시자 없음', at: 't4' },
    ])
  })
})

describe('attachInstructions', () => {
  const message = (id: string, role: ChatMessage['role'], text: string): ChatMessage => ({
    id,
    role,
    timestamp: '',
    text,
    toolUses: [],
  })
  const record = (text: string, fromSessionId: string | null = 'lead-1'): InstructionRecord => ({
    sessionId: 'member',
    fromSessionId,
    text,
    at: '',
  })
  const nameOf = (sessionId: string | null) => (sessionId ? `이름:${sessionId}` : '지시자 없음')

  it('matches the stored paste form (tags, 4096-byte chunk breaks inside a word) and restores the sent text', () => {
    const sent = '배경: 첫 문단.\n\n금지: 설정 파일은 열거나 출력하지 마라.'
    // Claude Code 가 jsonl 에 남기는 꼴: 붙여넣기 조각을 태그로 감싸고 조각 경계("열거|나")에 줄바꿈을 넣는다
    const stored = '\n\n<pasted_content id="d70d">\n배경: 첫 문단.\n\n금지: 설정 파일은 열거\n</pasted_content id="d70d">\n\n나 출력하지 마라.'
    const [attached] = attachInstructions([message('u1', 'user', stored)], [record(sent)], nameOf)

    expect(attached.text).toBe(sent)
    expect(attached.from).toEqual({ sessionId: 'lead-1', name: '이름:lead-1' })
  })

  it('ignores CRLF and surrounding whitespace differences', () => {
    const [attached] = attachInstructions([message('u1', 'user', '  첫 줄\n둘째 줄\n')], [record('첫 줄\r\n둘째 줄')], nameOf)
    expect(attached.from?.name).toBe('이름:lead-1')
  })

  it('leaves human and assistant messages alone and uses each record once', () => {
    const messages = [
      message('u1', 'user', '사람이 쓴 말'),
      message('a1', 'assistant', '같은 지시'),
      message('u2', 'user', '같은 지시'),
      message('u3', 'user', '같은 지시'),
    ]
    const attached = attachInstructions(messages, [record('같은 지시', null)], nameOf)

    expect(attached.map((m) => m.from ?? null)).toEqual([null, null, { sessionId: null, name: '지시자 없음' }, null])
    expect(attached[0]).toBe(messages[0])
  })
})
