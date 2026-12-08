import { describe, expect, it } from 'vitest'
import { judgeSendNow, SEND_NOW_KEYS } from './sendNow.js'

const line = (record: Record<string, unknown>) => JSON.stringify(record)
const enqueue = line({ type: 'queue-operation', operation: 'enqueue', content: 'Say BANANA' })
const assistantTool = line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } })

describe('SEND_NOW_KEYS', () => {
  it('Ctrl+X Ctrl+S 다', () => {
    expect(SEND_NOW_KEYS).toBe('\x18\x13')
  })
})

describe('judgeSendNow', () => {
  it('도구 실행 중: remove absorbed_mid_turn 이면 sent (실측 2.1.339 꼴)', () => {
    const before = [assistantTool, enqueue].join('\n') + '\n'
    const after = [
      line({ type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', content: 'Say BANANA' }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'Command was moved to the background' }] } }),
      line({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'Say BANANA' } }),
    ].join('\n')
    const fromLine = before.split('\n').length - 1
    expect(judgeSendNow(before + after, fromLine)).toBe('sent')
  })

  it('글 생성 중: dequeue 면 sent', () => {
    const before = [enqueue].join('\n') + '\n'
    const after = [
      line({ type: 'queue-operation', operation: 'dequeue' }),
      line({ type: 'user', message: { content: 'Say BANANA' }, promptSource: 'queued' }),
    ].join('\n')
    expect(judgeSendNow(before + after, 1)).toBe('sent')
  })

  it('fromLine 앞의 받아들임은 보지 않는다', () => {
    const jsonl = [line({ type: 'queue-operation', operation: 'dequeue' }), enqueue, ''].join('\n')
    expect(judgeSendNow(jsonl, 2)).toBe('unknown')
  })

  it('취소(popAll·다른 remove)·enqueue 만이면 unknown', () => {
    const jsonl = [
      enqueue,
      line({ type: 'queue-operation', operation: 'popAll', content: 'Say BANANA' }),
      line({ type: 'queue-operation', operation: 'remove', content: 'x' }),
      'not json',
    ].join('\n')
    expect(judgeSendNow(jsonl, 0)).toBe('unknown')
  })

  it('쓰다 만 마지막 줄은 건너뛴다', () => {
    expect(judgeSendNow('{"type":"queue-operation","operation":"deq', 0)).toBe('unknown')
  })
})
