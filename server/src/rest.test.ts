import { describe, expect, it } from 'vitest'
import { isResting, restConflict, type RestFacts } from './rest.js'
import { summarizeTranscript } from './transcript.js'

const RESTED_AT = '2026-11-30T10:00:00.000Z'
const BEFORE = '2026-11-30T09:59:59.000Z'
const AFTER = '2026-11-30T10:00:00.001Z'

const facts = (patch: Partial<RestFacts> = {}): RestFacts => ({
  restedAt: RESTED_AT,
  attendance: 'present',
  status: 'done',
  lastPromptAt: BEFORE,
  turnEndedAt: BEFORE,
  ...patch,
})

describe('isResting', () => {
  it('쉬게 한 적이 없거나 시각을 못 읽으면 아니다', () => {
    expect(isResting(facts({ restedAt: undefined }))).toBe(false)
    expect(isResting(facts({ restedAt: 'nope' }))).toBe(false)
    expect(isResting(facts({ restedAt: 3 as unknown as string }))).toBe(false)
  })

  it('근무 중이고 done·my-turn·idle·unknown 일 때만', () => {
    for (const status of ['done', 'my-turn', 'idle', 'unknown'] as const) expect(isResting(facts({ status }))).toBe(true)
    for (const status of ['working', 'waiting', 'needs-approval', 'ended'] as const) expect(isResting(facts({ status }))).toBe(false)
    expect(isResting(facts({ attendance: 'break' }))).toBe(false)
    expect(isResting(facts({ attendance: 'off' }))).toBe(false)
  })

  it('새 차례가 있으면 끝난 뒤에도 되살아나지 않는다 (훅 또는 jsonl 어느 쪽이든)', () => {
    expect(isResting(facts({ lastPromptAt: AFTER }))).toBe(false)
    expect(isResting(facts({ turnEndedAt: AFTER }))).toBe(false)
    // 서버 재시작으로 훅을 잃어도 jsonl 로 안다
    expect(isResting(facts({ lastPromptAt: null, turnEndedAt: AFTER }))).toBe(false)
  })

  it('쉬게 한 시각과 같으면 새 차례가 아니고, 모르는 시각은 새 차례로 보지 않는다', () => {
    expect(isResting(facts({ lastPromptAt: RESTED_AT, turnEndedAt: RESTED_AT }))).toBe(true)
    expect(isResting(facts({ lastPromptAt: null, turnEndedAt: null }))).toBe(true)
  })

  it('쉬게 한 뒤 대화가 아닌 jsonl 줄이 붙어도 풀리지 않고, 대화 줄이 붙으면 풀린다', () => {
    const line = (record: object) => JSON.stringify(record)
    const conversation = [
      line({ type: 'user', timestamp: BEFORE, message: { content: 'hi' } }),
      line({ type: 'assistant', timestamp: BEFORE, message: { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] } }),
    ]
    const noise = [
      line({ type: 'cost-state', timestamp: AFTER }),
      line({ type: 'ai-title', aiTitle: 't', timestamp: AFTER }),
      line({ type: 'system', subtype: 'compact_boundary', timestamp: AFTER }),
      line({ type: 'user', isMeta: true, timestamp: AFTER, message: { content: 'Continue from where you left off.' } }),
      line({ type: 'assistant', timestamp: AFTER, message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } }),
      line({ type: 'user', timestamp: AFTER, message: { content: '<command-name>/model</command-name>' } }),
      line({ type: 'assistant', isSidechain: true, timestamp: AFTER, message: { model: 'claude-opus-5-5', content: [] } }),
    ]
    const turnEndedAtOf = (lines: string[]) => summarizeTranscript(lines.join('\n')).turnEndedAt
    expect(summarizeTranscript([...conversation, ...noise].join('\n')).lastAt).toBe(AFTER)
    expect(isResting(facts({ turnEndedAt: turnEndedAtOf([...conversation, ...noise]) }))).toBe(true)
    const next = line({ type: 'user', timestamp: AFTER, message: { content: 'next' } })
    expect(isResting(facts({ turnEndedAt: turnEndedAtOf([...conversation, ...noise, next]) }))).toBe(false)
  })
})

describe('restConflict', () => {
  type Target = Parameters<typeof restConflict>[0]
  const session = (patch: Partial<Target> = {}): Target => ({ attendance: 'present', status: 'done', question: null, handover: null, ...patch })

  it('쉴 수 있으면 null', () => {
    for (const status of ['done', 'my-turn', 'idle', 'unknown'] as const) expect(restConflict(session({ status }), true)).toBeNull()
  })

  it('쉬게 할 수 없는 이유', () => {
    expect(restConflict(session({ attendance: 'break' }), true)).toBe('Not on duty')
    expect(restConflict(session({ attendance: 'off' }), true)).toBe('Not on duty')
    expect(restConflict(session({ status: 'working' }), true)).toBe("Can't rest while claude is working")
    expect(restConflict(session({ status: 'waiting' }), true)).toBe("Can't rest while background tasks are running")
    expect(restConflict(session({ status: 'needs-approval' }), true)).toBe("Can't rest while claude needs approval")
    expect(restConflict(session({ question: { questions: [] } }), true)).toBe("Can't rest while claude is asking a question")
    expect(restConflict(session({ status: 'needs-approval', question: { questions: [] } }), true)).toBe("Can't rest while claude is asking a question")
    expect(restConflict(session({ handover: { fromName: 'Park' } }), true)).toBe("Can't rest while handing over")
  })

  it('되돌리기는 근무 중이기만 하면 된다 (그 사이 새 차례가 시작됐어도 거절하지 않는다)', () => {
    expect(restConflict(session({ status: 'working' }), false)).toBeNull()
    expect(restConflict(session({ attendance: 'off' }), false)).toBe('Not on duty')
  })
})
