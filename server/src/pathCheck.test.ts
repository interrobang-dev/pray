import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkChatPaths, checkOfDecision, isBareFileName, uniqueNameMatch, type PathCheckContext } from './pathCheck.js'

describe('isBareFileName', () => {
  it('is a name without separators or drive', () => {
    expect(isBareFileName('App.tsx')).toBe(true)
    expect(isBareFileName('.gitignore')).toBe(true)
    expect(isBareFileName('web/App.tsx')).toBe(false)
    expect(isBareFileName('a\\b.ts')).toBe(false)
    expect(isBareFileName('C:\\a.ts')).toBe(false)
    expect(isBareFileName('..')).toBe(false)
    expect(isBareFileName('a:b')).toBe(false)
    expect(isBareFileName('')).toBe(false)
  })
})

describe('uniqueNameMatch', () => {
  const paths = ['package.json', 'web/package.json', 'web/src/App.tsx', 'web/src/Chat.tsx', 'docs/readme.md']
  it('finds exactly one by file name', () => {
    expect(uniqueNameMatch(paths, 'App.tsx')).toBe('web/src/App.tsx')
    expect(uniqueNameMatch(paths, 'readme.md')).toBe('docs/readme.md')
  })
  it('is null for none, several or a different case', () => {
    expect(uniqueNameMatch(paths, 'package.json')).toBeNull()
    expect(uniqueNameMatch(paths, 'Nope.ts')).toBeNull()
    expect(uniqueNameMatch(paths, 'app.tsx')).toBeNull()
    expect(uniqueNameMatch(paths, 'src')).toBeNull()
  })
})

describe('checkOfDecision', () => {
  it('maps open-path decisions', () => {
    expect(checkOfDecision({ kind: 'open', body: { target: 'files', path: 'a', isDirectory: false, line: null } }, 'a')).toEqual({ status: 'found', open: 'a' })
    expect(checkOfDecision({ kind: 'explorer', real: 'C:\\x', isDirectory: true }, 'C:\\x')).toEqual({ status: 'found', open: 'C:\\x' })
    expect(checkOfDecision({ kind: 'rejected', status: 404, message: 'Path not found' }, 'a')).toEqual({ status: 'missing' })
    expect(checkOfDecision({ kind: 'rejected', status: 403, message: 'Opens only on this PC' }, 'a')).toEqual({ status: 'hidden' })
  })
})

describe('checkChatPaths', () => {
  let base: string
  let root: string
  let scratchpad: string
  let outside: string
  beforeAll(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'pray-pathcheck-')))
    root = join(base, 'root')
    scratchpad = join(base, 'pad')
    outside = join(base, 'outside')
    for (const dir of [join(root, 'src'), scratchpad, outside]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(root, 'src', 'App.tsx'), '')
    writeFileSync(join(scratchpad, 'shot.png'), '')
    writeFileSync(join(outside, 'x.txt'), '')
  })
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  function context(overrides: Partial<PathCheckContext> = {}): PathCheckContext {
    return {
      root,
      scratchpad,
      isLocal: true,
      listOthers: async () => [],
      fileIndex: async () => ({ paths: ['src/App.tsx', 'src/dup.ts', 'lib/dup.ts'], isPartial: false, elapsedMs: 1 }),
      ...overrides,
    }
  }

  it('checks paths like open-path, in order', async () => {
    const results = await checkChatPaths(
      ['src/App.tsx:12', 'src/Nope.tsx', join(scratchpad, 'shot.png'), join(outside, 'x.txt'), join(outside, 'none.txt'), 'C:x', '/api/x'],
      context(),
    )
    expect(results).toEqual([
      { status: 'found', open: 'src/App.tsx:12' },
      { status: 'missing' },
      { status: 'found', open: join(scratchpad, 'shot.png') },
      { status: 'found', open: join(outside, 'x.txt') },
      { status: 'missing' },
      { status: 'missing' },
      { status: 'missing' },
    ])
  })

  it('hides outside paths from another PC whether or not they exist', async () => {
    const results = await checkChatPaths([join(outside, 'x.txt'), join(outside, 'none.txt'), 'src/Nope.tsx'], context({ isLocal: false }))
    expect(results).toEqual([{ status: 'hidden' }, { status: 'hidden' }, { status: 'missing' }])
  })

  it('links a bare name only when the index has exactly one', async () => {
    const results = await checkChatPaths(['App.tsx', 'App.tsx:7', 'dup.ts', 'none.ts'], context())
    expect(results).toEqual([{ status: 'found', open: 'src/App.tsx' }, { status: 'found', open: 'src/App.tsx:7' }, { status: 'missing' }, { status: 'missing' }])
  })

  it('treats a partial index or no cwd as missing for names', async () => {
    const partial = context({ fileIndex: async () => ({ paths: ['src/App.tsx'], isPartial: true, elapsedMs: 3000 }) })
    expect(await checkChatPaths(['App.tsx'], partial)).toEqual([{ status: 'missing' }])
    expect(await checkChatPaths(['App.tsx'], context({ fileIndex: null }))).toEqual([{ status: 'missing' }])
  })

  it('builds the index and the other-session list at most once', async () => {
    let indexCalls = 0
    let otherCalls = 0
    await checkChatPaths(['App.tsx', 'dup.ts', join(outside, 'a'), join(outside, 'b')], context({
      fileIndex: async () => {
        indexCalls++
        return { paths: [], isPartial: false, elapsedMs: 0 }
      },
      listOthers: async () => {
        otherCalls++
        return []
      },
    }))
    expect(indexCalls).toBe(1)
    expect(otherCalls).toBe(1)
  })
})
