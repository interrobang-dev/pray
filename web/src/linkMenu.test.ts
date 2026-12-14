import { describe, expect, it } from 'vitest'
import { chatLinkMenuEntries, chatLinkMenuPoint, isWebUrl, withoutLineSuffix, workspacePathOf } from './linkMenu'

describe('workspacePathOf', () => {
  const cwd = 'C:\\workspace\\pray'

  it('turns an absolute path inside cwd into a cwd-relative path (case-insensitive, line suffix dropped)', () => {
    expect(workspacePathOf('C:\\workspace\\pray\\web\\src\\App.tsx:42', cwd)).toBe('web/src/App.tsx')
    expect(workspacePathOf('c:/Workspace/Pray/README.md', cwd)).toBe('README.md')
    expect(workspacePathOf('C:\\workspace\\pray\\docs\\', 'C:\\workspace\\pray\\')).toBe('docs')
  })

  it('keeps a relative path as cwd-relative', () => {
    expect(workspacePathOf('web\\src\\a.ts:3:1', cwd)).toBe('web/src/a.ts')
    expect(workspacePathOf('./docs/a.md', cwd)).toBe('docs/a.md')
  })

  it('is null outside cwd, for cwd itself, for .. and without cwd', () => {
    for (const path of ['C:\\workspace\\pray2\\a.ts', 'D:\\x\\a.ts', 'C:\\workspace\\pray', '../a.ts', 'a/../../b', '.']) {
      expect(workspacePathOf(path, cwd), path).toBe(null)
    }
    expect(workspacePathOf('a.ts', null)).toBe(null)
  })
})

describe('withoutLineSuffix', () => {
  it('drops :line and :line:col but not the drive', () => {
    expect(withoutLineSuffix('C:\\a.ts:12:3')).toBe('C:\\a.ts')
    expect(withoutLineSuffix('C:\\a.ts')).toBe('C:\\a.ts')
  })
})

describe('chatLinkMenuEntries', () => {
  const base = { kind: 'path' as const, click: 'open' as const, path: 'web/src/App.tsx:42', workspacePath: 'web/src/App.tsx', isLocal: true }

  it('a web link: open and copy', () => {
    expect(chatLinkMenuEntries({ kind: 'url', url: 'https://e.com' })).toEqual(['open-link', 'separator', 'copy-link'])
  })

  it('a cwd file on this PC: everything', () => {
    expect(chatLinkMenuEntries(base)).toEqual(['open', 'separator', 'copy-path', 'copy-full-path', 'copy-file', 'separator', 'download', 'reveal'])
  })

  it('an absolute cwd path has no separate full path', () => {
    expect(chatLinkMenuEntries({ ...base, path: 'C:\\w\\App.tsx' })).not.toContain('copy-full-path')
  })

  it('another PC: no clipboard file or Explorer, download stays', () => {
    expect(chatLinkMenuEntries({ ...base, isLocal: false })).toEqual(['open', 'separator', 'copy-path', 'copy-full-path', 'separator', 'download'])
  })

  it('outside cwd: open and copy path only', () => {
    expect(chatLinkMenuEntries({ ...base, path: 'D:\\x\\a.png', workspacePath: null })).toEqual(['open', 'separator', 'copy-path'])
  })

  it('a folder path gets no file actions', () => {
    expect(chatLinkMenuEntries({ ...base, path: 'docs/', workspacePath: 'docs' })).toEqual(['open', 'separator', 'copy-path', 'copy-full-path'])
  })

  it('.html on this PC opens in Chrome; a dim .html link on another PC has no open item', () => {
    expect(chatLinkMenuEntries({ ...base, click: 'chrome', path: 'r.html', workspacePath: 'r.html' })[0]).toBe('open-in-chrome')
    expect(chatLinkMenuEntries({ ...base, click: 'none', path: 'r.html', workspacePath: 'r.html', isLocal: false })).toEqual(['copy-path', 'copy-full-path', 'separator', 'download'])
  })
})

describe('isWebUrl', () => {
  it('only http and https', () => {
    expect(isWebUrl('https://e.com/a')).toBe(true)
    expect(isWebUrl('HTTP://e.com')).toBe(true)
    for (const url of ['mailto:a@b.com', '#x', 'javascript:alert(1)', '']) expect(isWebUrl(url), url).toBe(false)
  })
})

describe('chatLinkMenuPoint', () => {
  const rect = { left: 100, top: 50, right: 200, bottom: 70 }

  it('a mouse point inside the element stays', () => {
    expect(chatLinkMenuPoint({ x: 150, y: 60 }, rect)).toEqual({ x: 150, y: 60 })
  })

  it('a keyboard menu (0,0 or outside) opens under the element', () => {
    expect(chatLinkMenuPoint({ x: 0, y: 0 }, rect)).toEqual({ x: 100, y: 70 })
    expect(chatLinkMenuPoint({ x: 500, y: 500 }, rect)).toEqual({ x: 100, y: 70 })
  })
})
