import { describe, expect, it } from 'vitest'
import { fileInfoFromHead, needsFolderListing, scratchpadContents, scratchpadFolderUrl, treeContents, truncatedNote, workFileDownloadUrl, workFileTextUrl, workFileUrl } from './workFilesSource'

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

describe('scratchpad folder listing', () => {
  const file = { path: 'a.md', size: 1, modifiedAt: '2026-12-15T00:00:00.000Z' }
  const full = { files: [file, file], isTruncated: false }
  const cut = { files: [file, file], isTruncated: true }

  it('asks for a folder listing only when the full listing is cut and the folder is not the root', () => {
    expect(needsFolderListing(full, 'shots/deep')).toBe(false)
    expect(needsFolderListing(cut, '')).toBe(false)
    expect(needsFolderListing(cut, 'shots/deep')).toBe(true)
  })

  it('folder url', () => {
    expect(scratchpadFolderUrl('abc', 'shots/a b')).toBe('/api/sessions/abc/files?folder=shots%2Fa+b')
  })

  it('note follows the listing shown', () => {
    expect(truncatedNote(full, null)).toBeNull()
    expect(truncatedNote(cut, null)).toBe('Too many files: showing the first 2 (shallow folders first)')
    expect(truncatedNote(cut, full)).toBeNull()
    expect(truncatedNote(cut, cut)).toBe('Too many files: showing the first 2 in this folder (shallow folders first)')
  })
})

describe('scratchpad folder contents', () => {
  const at = (minute: number) => `2026-12-15T00:${String(minute).padStart(2, '0')}:00.000Z`
  const files = [
    { path: 'a.md', size: 1, modifiedAt: at(1) },
    { path: 'bulk/f1.txt', size: 1, modifiedAt: at(2) },
    { path: 'bulk/f2.txt', size: 1, modifiedAt: at(5) },
    { path: 'bulk/sub/x.txt', size: 1, modifiedAt: at(3) },
  ]
  const folders = [
    { path: 'bulk', modifiedAt: at(9) },
    { path: 'deep', modifiedAt: at(4) },
    { path: 'bulk/sub', modifiedAt: at(8) },
    { path: 'deep/a', modifiedAt: at(7) },
  ]

  it('builds folders from files and counts them', () => {
    const contents = scratchpadContents({ files, isTruncated: false }, '')
    expect(contents.files.map((f) => f.path)).toEqual(['a.md'])
    expect(contents.folders).toEqual([{ name: 'bulk', path: 'bulk', fileCount: 3, modifiedAt: at(5) }])
    expect(scratchpadContents({ files, isTruncated: false }, 'bulk').folders).toEqual([{ name: 'sub', path: 'bulk/sub', fileCount: 1, modifiedAt: at(3) }])
  })

  it('adds folders with no listed files only when the listing is cut', () => {
    expect(scratchpadContents({ files, folders, isTruncated: false }, '').folders.map((f) => f.name)).toEqual(['bulk'])
    const cut = scratchpadContents({ files, folders, isTruncated: true }, '')
    expect(cut.folders).toEqual([
      { name: 'bulk', path: 'bulk', fileCount: 3, modifiedAt: at(5) },
      { name: 'deep', path: 'deep', fileCount: null, modifiedAt: at(4) },
    ])
    expect(scratchpadContents({ files, folders, isTruncated: true }, 'deep').folders).toEqual([{ name: 'a', path: 'deep/a', fileCount: null, modifiedAt: at(7) }])
  })

  it('old servers without folders behave as before', () => {
    expect(scratchpadContents({ files, isTruncated: true }, '').folders.map((f) => f.name)).toEqual(['bulk'])
  })
})

describe('file info from a HEAD response', () => {
  it('reads size and time', () => {
    expect(fileInfoFromHead('deep/r.md', '49', 'Tue, 15 Dec 2026 06:45:59 GMT')).toEqual({ path: 'deep/r.md', size: 49, modifiedAt: '2026-12-15T06:45:59.000Z' })
    expect(fileInfoFromHead('e.txt', '0', 'Tue, 15 Dec 2026 06:45:59 GMT')?.size).toBe(0)
  })

  it('gives null when a header is missing or malformed', () => {
    expect(fileInfoFromHead('a', null, 'Tue, 15 Dec 2026 06:45:59 GMT')).toBeNull()
    expect(fileInfoFromHead('a', '-1', 'Tue, 15 Dec 2026 06:45:59 GMT')).toBeNull()
    expect(fileInfoFromHead('a', '12', null)).toBeNull()
    expect(fileInfoFromHead('a', '12', 'yesterday')).toBeNull()
  })
})
