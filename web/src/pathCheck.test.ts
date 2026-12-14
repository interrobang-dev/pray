import { describe, expect, it } from 'vitest'
import { createPathChecker, linkTargetOf, MAX_BATCH, parseCheckResponse, pathCandidateOf } from './pathCheck'

describe('pathCandidateOf', () => {
  it('sorts paths, bare names and the rest', () => {
    expect(pathCandidateOf('web/src/App.tsx')).toBe('path')
    expect(pathCandidateOf('C:\\a\\b.ts:12')).toBe('path')
    expect(pathCandidateOf('App.tsx')).toBe('name')
    expect(pathCandidateOf('Chat.tsx:422')).toBe('name')
    expect(pathCandidateOf('.gitignore')).toBe('name')
    for (const text of ['/api/sessions', '~/x.md', 'C:x', '', '..', 'a b ', '\\\\server\\a']) expect(pathCandidateOf(text), text).toBe(null)
  })
})

describe('linkTargetOf', () => {
  it('keeps the old look before a result', () => {
    expect(linkTargetOf('web/a.ts', 'path', undefined)).toBe('web/a.ts')
    expect(linkTargetOf('a.ts', 'name', undefined)).toBe(null)
    expect(linkTargetOf('web/a.ts', 'path', { state: 'unknown' })).toBe('web/a.ts')
    expect(linkTargetOf('a.ts', 'name', { state: 'unknown' })).toBe(null)
  })
  it('follows the result', () => {
    expect(linkTargetOf('web/a.ts', 'path', { state: 'missing' })).toBe(null)
    expect(linkTargetOf('a.ts:3', 'name', { state: 'found', open: 'web/a.ts:3' })).toBe('web/a.ts:3')
  })
})

describe('parseCheckResponse', () => {
  it('reads results in order', () => {
    const body = { results: [{ status: 'found', open: 'x/a.ts' }, { status: 'missing' }, { status: 'hidden' }, { status: 'found' }] }
    expect(parseCheckResponse(200, body, ['a', 'b', 'c', 'd'])).toEqual([{ state: 'found', open: 'x/a.ts' }, { state: 'missing' }, { state: 'unknown' }, { state: 'unknown' }])
  })
  it('is unknown on failure or a wrong shape', () => {
    expect(parseCheckResponse(404, { message: 'x' }, ['a'])).toEqual([{ state: 'unknown' }])
    expect(parseCheckResponse(200, {}, ['a'])).toEqual([{ state: 'unknown' }])
    expect(parseCheckResponse(200, { results: [] }, ['a'])).toEqual([{ state: 'unknown' }])
  })
})

describe('createPathChecker', () => {
  function setup(answer: (paths: string[]) => unknown = (paths) => ({ results: paths.map(() => ({ status: 'missing' })) })) {
    const posts: { sessionId: string; paths: string[] }[] = []
    const runs: (() => void)[] = []
    let time = 0
    const checker = createPathChecker({
      post: async (sessionId, paths) => {
        posts.push({ sessionId, paths })
        return { status: 200, body: answer(paths) }
      },
      now: () => time,
      schedule: (run) => runs.push(run),
    })
    const flush = async () => {
      while (runs.length > 0) {
        runs.shift()!()
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    return { checker, posts, flush, advance: (ms: number) => (time += ms) }
  }

  it('batches candidates and asks each once', async () => {
    const { checker, posts, flush } = setup()
    let notified = 0
    checker.subscribe(() => notified++)
    checker.request('s', 'a.ts')
    checker.request('s', 'web/b.ts')
    checker.request('s', 'a.ts')
    await flush()
    expect(posts).toEqual([{ sessionId: 's', paths: ['a.ts', 'web/b.ts'] }])
    expect(checker.get('s', 'a.ts')).toEqual({ state: 'missing' })
    expect(notified).toBe(1)
    checker.request('s', 'a.ts')
    await flush()
    expect(posts).toHaveLength(1)
  })

  it('splits into MAX_BATCH and keeps one request at a time', async () => {
    const { checker, posts, flush } = setup()
    for (let index = 0; index < MAX_BATCH + 5; index++) checker.request('s', `f${index}.ts`)
    await flush()
    expect(posts.map((post) => post.paths.length)).toEqual([MAX_BATCH, 5])
  })

  it('asks a missing result again only after a minute, keeping the old result meanwhile', async () => {
    const { checker, posts, flush, advance } = setup()
    checker.request('s', 'a.ts')
    await flush()
    advance(30_000)
    checker.request('s', 'a.ts')
    await flush()
    expect(posts).toHaveLength(1)
    advance(31_000)
    checker.request('s', 'a.ts')
    expect(checker.get('s', 'a.ts')).toEqual({ state: 'missing' })
    await flush()
    expect(posts).toHaveLength(2)
  })

  it('never asks a found path again and keeps sessions apart', async () => {
    const { checker, posts, flush, advance } = setup((paths) => ({ results: paths.map((path) => ({ status: 'found', open: path })) }))
    checker.request('s', 'a.ts')
    checker.request('t', 'a.ts')
    await flush()
    advance(120_000)
    checker.request('s', 'a.ts')
    await flush()
    expect(posts.map((post) => post.sessionId)).toEqual(['s', 't'])
  })

  it('marks everything unknown when the request fails', async () => {
    const { checker, flush } = setup(() => {
      throw new Error('x')
    })
    checker.request('s', 'web/a.ts')
    await flush()
    expect(checker.get('s', 'web/a.ts')).toEqual({ state: 'unknown' })
  })

  it('skips very long candidates', async () => {
    const { checker, posts, flush } = setup()
    checker.request('s', `${'a/'.repeat(300)}x.ts`)
    await flush()
    expect(posts).toHaveLength(0)
  })
})
