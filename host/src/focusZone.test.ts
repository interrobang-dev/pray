import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createFocusFolder, focusDirOf, focusFolderName, isInFocusDir } from './focusZone.js'

describe('focusFolderName', () => {
  it('uses local time YYYY-MM-DD-HHmm and the tail', () => {
    expect(focusFolderName(new Date(2026, 11, 4, 15, 30, 59), 'a3f9')).toBe('2026-12-04-1530-a3f9')
    expect(focusFolderName(new Date(2026, 0, 2, 3, 4), '0000')).toBe('2026-01-02-0304-0000')
  })

  it('sorts by time as text', () => {
    const names = [new Date(2026, 9, 1, 9, 5), new Date(2026, 11, 4, 15, 30), new Date(2026, 11, 4, 9, 0)].map((d) => focusFolderName(d, 'ffff'))
    expect([...names].sort()).toEqual([names[0], names[2], names[1]])
  })
})

describe('isInFocusDir', () => {
  const focus = String.raw`C:\Users\me\.claude\pray\focus`

  it('is true for the focus folder itself and anything under it, ignoring case and separators', () => {
    expect(isInFocusDir(focus, focus)).toBe(true)
    expect(isInFocusDir('c:/users/ME/.claude/pray/focus/', focus)).toBe(true)
    expect(isInFocusDir(String.raw`C:\Users\me\.claude\pray\focus\2026-12-04-1530-a3f9`, focus)).toBe(true)
    expect(isInFocusDir('C:/Users/me/.claude/pray/focus/a/b', focus)).toBe(true)
  })

  it('is false for siblings, parents and empty cwd', () => {
    expect(isInFocusDir(String.raw`C:\Users\me\.claude\pray\focus-old`, focus)).toBe(false)
    expect(isInFocusDir(String.raw`C:\Users\me\.claude\pray`, focus)).toBe(false)
    expect(isInFocusDir(String.raw`C:\Users\me\.claude\pray\assistant`, focus)).toBe(false)
    expect(isInFocusDir('', focus)).toBe(false)
  })

  it('focusDirOf joins the data folder and focus', () => {
    expect(isInFocusDir(focusDirOf(String.raw`C:\Users\me\.claude\pray`), focus)).toBe(true)
  })
})

describe('createFocusFolder', () => {
  let root: string | null = null
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
    root = null
  })

  it('creates the focus folder if missing and a new subfolder', () => {
    root = mkdtempSync(join(tmpdir(), 'pray-focus-'))
    const focus = join(root, 'focus')
    const dir = createFocusFolder(focus, new Date(2026, 11, 4, 15, 30), () => 'a3f9')
    expect(dir).toBe(join(focus, '2026-12-04-1530-a3f9'))
    expect(existsSync(dir)).toBe(true)
  })

  it('picks another tail when the name already exists, and never reuses a folder', () => {
    root = mkdtempSync(join(tmpdir(), 'pray-focus-'))
    const focus = join(root, 'focus')
    mkdirSync(join(focus, '2026-12-04-1530-aaaa'), { recursive: true })
    const tails = ['aaaa', 'bbbb']
    const dir = createFocusFolder(focus, new Date(2026, 11, 4, 15, 30), () => tails.shift()!)
    expect(dir).toBe(join(focus, '2026-12-04-1530-bbbb'))
  })

  it('gives up after a few clashes', () => {
    root = mkdtempSync(join(tmpdir(), 'pray-focus-'))
    const focus = join(root, 'focus')
    mkdirSync(join(focus, '2026-12-04-1530-aaaa'), { recursive: true })
    expect(() => createFocusFolder(focus, new Date(2026, 11, 4, 15, 30), () => 'aaaa')).toThrow()
  })
})
