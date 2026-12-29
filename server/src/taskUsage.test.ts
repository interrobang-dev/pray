import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TranscriptCache } from './sessions.js'
import { readTaskEnd, taskUsageOf, type TaskEndReader } from './taskUsage.js'

const SINCE = '2026-11-01T10:00:00.000Z'

const assistant = (timestamp: string, message: Record<string, unknown>, fields: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', ...message }, ...fields })

const usage = (input: number, output: number, cacheCreation = 0, cacheRead = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_creation_input_tokens: cacheCreation,
  cache_read_input_tokens: cacheRead,
})

const user = (timestamp: string) => JSON.stringify({ type: 'user', timestamp, message: { role: 'user', content: '지시' } })

describe('taskUsageOf', () => {
  it('sums responses after the task started, counting a streamed message id once with its last line', () => {
    const text = [
      assistant('2026-11-01T09:59:00Z', { id: 'before', model: 'claude-sonnet-5-5', usage: usage(1000, 1000) }),
      user('2026-11-01T10:00:01Z'),
      assistant('2026-11-01T10:00:05Z', { id: 'm1', model: 'claude-sonnet-5-5', usage: usage(10, 1, 500, 0) }),
      assistant('2026-11-01T10:00:06Z', { id: 'm1', model: 'claude-sonnet-5-5', usage: usage(10, 40, 500, 0) }),
      assistant('2026-11-01T10:00:09Z', { id: 'm2', model: 'claude-opus-5-5', usage: usage(3, 200, 100, 20_000) }),
      '',
    ].join('\n')
    expect(taskUsageOf(text, SINCE)).toEqual({
      usage: { inputTokens: 13, outputTokens: 240, cacheCreationTokens: 600, cacheReadTokens: 20_000, turns: 2 },
      model: 'claude-opus-5-5',
    })
  })

  it('skips sidechain, synthetic, usage-less and broken lines', () => {
    const text = [
      assistant('2026-11-01T10:00:05Z', { id: 'a', model: 'claude-opus-5-5', usage: usage(1, 2) }),
      assistant('2026-11-01T10:00:06Z', { id: 'side', model: 'claude-haiku-5-5', usage: usage(100, 100) }, { isSidechain: true }),
      assistant('2026-11-01T10:00:07Z', { id: 'syn', model: '<synthetic>', usage: usage(0, 0) }),
      assistant('2026-11-01T10:00:08Z', { id: 'nousage', model: 'claude-opus-5-5' }),
      '{"type":"assistant", broken',
    ].join('\n')
    expect(taskUsageOf(text, SINCE)).toEqual({
      usage: { inputTokens: 1, outputTokens: 2, cacheCreationTokens: 0, cacheReadTokens: 0, turns: 1 },
      model: 'claude-opus-5-5',
    })
  })

  it('gives null when no response came after the task started', () => {
    const text = [assistant('2026-11-01T09:00:00Z', { id: 'a', model: 'claude-opus-5-5', usage: usage(1, 2) }), user(SINCE)].join('\n')
    expect(taskUsageOf(text, SINCE)).toEqual({ usage: null, model: null })
    expect(taskUsageOf('', SINCE)).toEqual({ usage: null, model: null })
  })
})

describe('readTaskEnd', () => {
  const task = { memberSessionId: 'm1', createdAt: SINCE }
  /** 글의 줄을 끝에서부터 준다 */
  const backwardOf = (text: string, isRead = true): TaskEndReader['readBackward'] => async (_id, onLine) => {
    for (const line of text.split('\n').reverse()) if (onLine(Buffer.from(line))) break
    return isRead
  }

  it('combines the summary context size with the usage of the transcript text', async () => {
    const text = assistant('2026-11-01T10:00:05Z', { id: 'a', model: 'claude-opus-5-5', usage: usage(5, 6, 7, 8) })
    const reads: string[] = []
    const end = await readTaskEnd(task, {
      summary: async (id) => (reads.push(`summary ${id}`), { contextTokens: 4200 }),
      readBackward: (id, onLine) => (reads.push(`lines ${id}`), backwardOf(text)(id, onLine)),
    })
    expect(end).toEqual({
      contextTokens: 4200,
      usage: { inputTokens: 5, outputTokens: 6, cacheCreationTokens: 7, cacheReadTokens: 8, turns: 1 },
      model: 'claude-opus-5-5',
    })
    expect(reads.sort()).toEqual(['lines m1', 'summary m1'])
  })

  it('gives nulls rather than a partial sum when the read failed midway', async () => {
    const text = assistant('2026-11-01T10:00:05Z', { id: 'a', model: 'claude-opus-5-5', usage: usage(5, 6, 7, 8) })
    expect(await readTaskEnd(task, { summary: async () => null, readBackward: backwardOf(text, false) })).toEqual({
      contextTokens: null,
      usage: null,
      model: null,
    })
  })

  it('gives nulls when the transcript is missing', async () => {
    expect(await readTaskEnd(task, { summary: async () => null, readBackward: async () => false })).toEqual({
      contextTokens: null,
      usage: null,
      model: null,
    })
  })
})

describe('readTaskEnd reading a jsonl backwards in chunks', () => {
  let projects: string

  beforeEach(() => {
    projects = mkdtempSync(join(tmpdir(), 'pray-task-usage-'))
    mkdirSync(join(projects, 'p'))
  })
  afterEach(() => rmSync(projects, { recursive: true, force: true }))

  const at = (second: number) => new Date(Date.parse(SINCE) + second * 1000).toISOString()
  const reply = (second: number, id: string, text: string, output = second + 100) =>
    assistant(at(second), { id, model: `claude-${id}-한글🙂`, content: [{ type: 'text', text }], usage: usage(1, output, 10, 1000) })

  const lines = [
    reply(-20, 'older', '앞선 응답'),
    reply(-10, 'before', '시작 전 🙂'),
    user(at(0)),
    reply(1, 'm1', '한글과 이모지 🙂🚀 섞임'),
    reply(2, 'm1', '같은 응답의 마지막 줄 —'),
    assistant(at(3), { id: 'side', model: 'x', usage: usage(9, 9) }, { isSidechain: true }),
    user(at(4)),
    reply(5, 'long', '긴 줄 🙂'.repeat(60)),
    '',
    reply(6, 'last', '끝 ✓'),
  ]

  /** 조각 크기마다 파일을 읽은 결과가 통째로 읽은 글의 결과와 같은지 본다. 읽은 줄 수를 준다 */
  async function expectSameAsWhole(text: string, chunkSizes: number[], createdAt = SINCE): Promise<number> {
    writeFileSync(join(projects, 'p', 'm1.jsonl'), text)
    const whole = taskUsageOf(text, createdAt)
    let lineCount = 0
    for (const chunkBytes of chunkSizes) {
      const cache = new TranscriptCache(projects)
      lineCount = 0
      const end = await readTaskEnd(
        { memberSessionId: 'm1', createdAt },
        { summary: async () => null, readBackward: (id, onLine) => cache.readBackward(id, (line) => (lineCount++, onLine(line)), chunkBytes) },
      )
      expect(end, `chunk ${chunkBytes}`).toEqual({ contextTokens: null, ...whole })
    }
    return lineCount
  }
  const upTo = (max: number) => Array.from({ length: max }, (_, index) => index + 1)

  it('matches a whole read whatever the chunk edge cuts: lines, characters, line ends, lines longer than a chunk', async () => {
    const text = `${lines.join('\n')}\n`
    // 끝에서 n 바이트째가 첫 경계라 모든 바이트 자리(글자 중간·줄 끝 포함)를 지난다
    await expectSameAsWhole(text, upTo(Buffer.byteLength(text) + 1))
  }, 30_000)

  it('matches without a final newline and with a half-written last line', async () => {
    await expectSameAsWhole(lines.join('\n'), upTo(300))
    await expectSameAsWhole(`${lines.join('\n')}\n${reply(7, 'half', '쓰는 중 🙂').slice(0, -20)}`, upTo(300))
  }, 30_000)

  it('stops at the response before the task start and does not read the lines before it', async () => {
    // 끝 줄바꿈 뒤 빈 줄 + 시작 뒤 8줄 + 시작 전 응답 1줄
    expect(await expectSameAsWhole(`${lines.join('\n')}\n`, [100_000, 64])).toBe(10)
  })

  it('sums the whole file when the task start is not in it', async () => {
    const after = lines.slice(3).join('\n')
    expect(taskUsageOf(after, SINCE).usage?.turns).toBe(3)
    await expectSameAsWhole(after, [1, 7, 64, 100_000])
  })

  it('gives nulls for an empty file, only line breaks and a missing file', async () => {
    await expectSameAsWhole('', [1, 64])
    await expectSameAsWhole('\n\n', [1, 2, 64])
    expect(await new TranscriptCache(projects).readBackward('none', () => false)).toBe(false)
  })
})
