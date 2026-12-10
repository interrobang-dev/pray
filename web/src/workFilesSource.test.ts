import { describe, expect, it } from 'vitest'
import { treeContents, workFileDownloadUrl, workFileTextUrl, workFileUrl } from './workFilesSource'

const pad = { sessionId: 'abc', source: 'scratchpad' } as const
const cwd = { sessionId: 'abc', source: 'cwd' } as const

describe('work file urls', () => {
  it('scratchpad uses files/raw for everything', () => {
    expect(workFileUrl(pad, 'shots/a b.png', 'image')).toBe('/api/sessions/abc/files/raw?path=shots%2Fa+b.png')
    expect(workFileUrl(pad, 'a.md', 'markdown')).toBe('/api/sessions/abc/files/raw?path=a.md')
    expect(workFileDownloadUrl(pad, 'a.md')).toBe('/api/sessions/abc/files/raw?path=a.md&download=1')
    expect(workFileTextUrl(pad, 'a.md')).toBe('/api/sessions/abc/files/raw?path=a.md')
  })

  it('cwd: html by path, media by file/raw, text and other have no raw url', () => {
    expect(workFileUrl(cwd, 'site/index.html', 'html')).toBe('/api/sessions/abc/raw/site/index.html')
    expect(workFileUrl(cwd, 'docs/a.pdf', 'pdf')).toBe('/api/sessions/abc/file/raw?path=docs%2Fa.pdf')
    expect(workFileUrl(cwd, 'a.ts', 'code')).toBeNull()
    expect(workFileUrl(cwd, 'a.zip', 'other')).toBeNull()
    expect(workFileDownloadUrl(cwd, 'a.zip')).toBe('/api/sessions/abc/file/download?path=a.zip')
    expect(workFileTextUrl(cwd, 'src/a.ts')).toBe('/api/sessions/abc/file?path=src%2Fa.ts')
  })
})

describe('treeContents', () => {
  it('splits one folder level into folders and files with full paths', () => {
    const listing = {
      entries: [
        { name: 'src', kind: 'dir' as const, size: 0, mtime: '2026-12-01T00:00:00.000Z' },
        { name: 'a.md', kind: 'file' as const, size: 12, mtime: '2026-12-02T00:00:00.000Z' },
      ],
      hiddenCount: 0,
      isTruncated: false,
    }
    expect(treeContents(listing, 'web')).toEqual({
      folders: [{ name: 'src', path: 'web/src', fileCount: null, modifiedAt: '2026-12-01T00:00:00.000Z' }],
      files: [{ path: 'web/a.md', size: 12, modifiedAt: '2026-12-02T00:00:00.000Z' }],
    })
    expect(treeContents(listing, '').files[0].path).toBe('a.md')
  })
})
