import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { clearedFromIds, followClears, latestClearedId, pidRecordSessionId, type ClearEdges } from './sessionSwitch.js'

const A = '927aed28-16bd-420f-8831-75ab693845a0'
const B = 'df295fc5-751a-4bb8-b237-9568c1c7b07b'
const C = 'e3374fc3-921b-4187-a450-3b930905d264'

/** 실측(2.1.335) 새 jsonl 앞부분의 꼴 */
function clearedHead(sessionId: string, from: string, via = 'clear'): string {
  return [
    JSON.stringify({ type: 'mode', mode: 'normal', sessionId }),
    JSON.stringify({ type: 'session-owner', via: 'login', sessionId }),
    JSON.stringify({ type: 'derived-from', v: 1, sessionId, sessions: [{ type: 'claude_code_session', id: from, via }] }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name>' }, sessionId }),
  ].join('\n')
}

const root = mkdtempSync(join(tmpdir(), 'pray-switch-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('clearedFromIds', () => {
  it('reads the old IDs of a derived-from line via clear only', () => {
    expect(clearedFromIds(clearedHead(B, A))).toEqual([A])
    // compact·resume 은 같은 ID 를 잇는다
    expect(clearedFromIds(clearedHead(B, A, 'compact'))).toEqual([])
    expect(clearedFromIds(clearedHead(B, A, 'resume'))).toEqual([])
  })

  it('ignores broken lines, a half-written last line and IDs that are not UUIDs', () => {
    const head = clearedHead(B, A)
    expect(clearedFromIds(head.slice(0, head.indexOf('"via"') + 3))).toEqual([])
    expect(clearedFromIds(clearedHead(B, 'not-a-uuid'))).toEqual([])
    expect(clearedFromIds('{"derived-from"\n')).toEqual([])
  })
})

describe('followClears', () => {
  it('follows the chain to the end, choosing the most recently written one when there are several', () => {
    const edges: ClearEdges = new Map([
      [A, [{ sessionId: B, mtimeMs: 1 }]],
      [B, [{ sessionId: C, mtimeMs: 2 }]],
    ])
    expect(followClears(A, edges)).toBe(C)
    expect(followClears(C, edges)).toBe(C)
    const forked: ClearEdges = new Map([[A, [{ sessionId: B, mtimeMs: 1 }, { sessionId: C, mtimeMs: 5 }]]])
    expect(followClears(A, forked)).toBe(C)
  })

  it('stops on a loop', () => {
    const loop: ClearEdges = new Map([
      [A, [{ sessionId: B, mtimeMs: 1 }]],
      [B, [{ sessionId: A, mtimeMs: 1 }]],
    ])
    expect(followClears(A, loop)).toBe(B)
  })
})

describe('latestClearedId', () => {
  it('finds the project folder of the session and follows /clear across its jsonl files', () => {
    const projects = join(root, 'projects')
    const project = join(projects, 'C--Users-user--claude-pray-assistant')
    mkdirSync(project, { recursive: true })
    mkdirSync(join(projects, 'other'), { recursive: true })
    writeFileSync(join(project, `${A}.jsonl`), JSON.stringify({ type: 'user', sessionId: A }) + '\n')
    writeFileSync(join(project, `${B}.jsonl`), clearedHead(B, A) + '\n')
    writeFileSync(join(project, `${C}.jsonl`), clearedHead(C, B) + '\n')
    writeFileSync(join(project, 'notes.txt'), clearedHead(A, C))
    utimesSync(join(project, `${C}.jsonl`), new Date(), new Date())

    const cache = new Map<string, ClearEdges>()
    expect(latestClearedId(A, projects, cache)).toBe(C)
    expect(latestClearedId(B, projects, cache)).toBe(C)
    expect(cache.size).toBe(1)
    // 이어받은 것이 없거나 jsonl 이 없으면 그대로
    expect(latestClearedId(C, projects)).toBe(C)
    const unknown = '11111111-1111-1111-1111-111111111111'
    expect(latestClearedId(unknown, projects)).toBe(unknown)
    expect(latestClearedId(A, join(root, 'missing'))).toBe(A)
  })
})

describe('pidRecordSessionId', () => {
  it('reads the session ID of the pid record, null when missing, broken or not a UUID', () => {
    const sessions = join(root, 'sessions')
    mkdirSync(sessions, { recursive: true })
    writeFileSync(join(sessions, '10772.json'), JSON.stringify({ pid: 10772, sessionId: C, cwd: 'C:\\x' }))
    writeFileSync(join(sessions, '1.json'), '{"pid":1,')
    writeFileSync(join(sessions, '2.json'), JSON.stringify({ pid: 2, sessionId: 'x' }))
    expect(pidRecordSessionId(10772, sessions)).toBe(C)
    expect(pidRecordSessionId(1, sessions)).toBeNull()
    expect(pidRecordSessionId(2, sessions)).toBeNull()
    expect(pidRecordSessionId(3, sessions)).toBeNull()
  })
})
