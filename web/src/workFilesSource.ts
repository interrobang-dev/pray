import { downloadUrl } from './fileDownload'
import { rawPathUrl } from './filePreview'
import type { OtherWorkFiles } from './openPath'
import type { ScratchpadFile, ScratchpadListing, WorkspaceFolder } from './types'
import { apiUrl } from './workspaceApi'

/**
 * 작업 파일 창(Files.tsx)이 보이는 자리: 세션 하나의 scratchpad(`/files`·`/files/raw`) 또는 cwd(`/tree`·`/file`·`/file/raw`·`/raw/<경로>`).
 * 대화 속 경로가 다른 세션의 자리를 가리키면 그 세션 것을 보인다 (openPath.ts)
 */
export type WorkFilesView = OtherWorkFiles

/** 미리보기 종류 (Files.tsx 의 kindOf) */
export type WorkFileKind = 'image' | 'markdown' | 'json' | 'code' | 'html' | 'pdf' | 'video' | 'audio' | 'other'

const TEXT_KINDS = new Set<WorkFileKind>(['markdown', 'json', 'code'])

/**
 * 미리보기·새 탭 주소. scratchpad 는 무엇이든 `/files/raw`.
 * cwd 는 HTML 이 `/raw/<경로>`(CSP sandbox allow-same-origin — 창은 sandbox="" 그대로), 그림·PDF·소리·영상이 `/file/raw`, 글·그 밖은 내주는 raw 가 없어 null
 */
export function workFileUrl(view: WorkFilesView, path: string, kind: WorkFileKind): string | null {
  if (view.source === 'scratchpad') return apiUrl(encodeURIComponent(view.sessionId), 'files/raw', { path })
  if (kind === 'html') return rawPathUrl(view.sessionId, path)
  if (TEXT_KINDS.has(kind) || kind === 'other') return null
  return apiUrl(encodeURIComponent(view.sessionId), 'file/raw', { path })
}

/** 받기 주소 */
export function workFileDownloadUrl(view: WorkFilesView, path: string): string {
  return view.source === 'scratchpad'
    ? apiUrl(encodeURIComponent(view.sessionId), 'files/raw', { path, download: '1' })
    : downloadUrl(encodeURIComponent(view.sessionId), path)
}

/** 글 미리보기를 받는 주소: scratchpad 는 raw 바이트(Range 로 앞부분), cwd 는 `/file` JSON(1MB 까지 글) */
export function workFileTextUrl(view: WorkFilesView, path: string): string {
  return view.source === 'scratchpad' ? apiUrl(encodeURIComponent(view.sessionId), 'files/raw', { path }) : apiUrl(encodeURIComponent(view.sessionId), 'file', { path })
}

export interface WorkFolder {
  name: string
  path: string
  /** 안에 든 파일 수. cwd 한 단계 목록은 모른다 (null) */
  fileCount: number | null
  modifiedAt: string
}

/** cwd 한 단계 목록(`/tree`) → 폴더·파일 (path 는 cwd 기준 `/` 구분) */
export function treeContents(listing: WorkspaceFolder, folder: string): { folders: WorkFolder[]; files: ScratchpadFile[] } {
  const prefix = folder ? `${folder}/` : ''
  const folders: WorkFolder[] = []
  const files: ScratchpadFile[] = []
  for (const entry of listing.entries) {
    if (entry.kind === 'dir') folders.push({ name: entry.name, path: `${prefix}${entry.name}`, fileCount: null, modifiedAt: entry.mtime })
    else files.push({ path: `${prefix}${entry.name}`, size: entry.size, modifiedAt: entry.mtime })
  }
  return { folders, files }
}

/**
 * scratchpad 의 한 폴더를 따로 받아야 하는지. 전체 목록(`/files`)이 상한에서 잘렸으면 얕은 폴더부터 모아 깊은 폴더는 빠졌거나 일부만 있을 수 있어
 * 루트가 아닌 폴더는 그 폴더 아래 목록(`/files?folder=`)을 받는다. 루트의 바로 아래 파일은 전체 목록이 먼저 모은다
 */
export function needsFolderListing(listing: ScratchpadListing, folder: string): boolean {
  return listing.isTruncated && folder !== ''
}

/** scratchpad 한 폴더 아래 목록 주소 */
export function scratchpadFolderUrl(sessionId: string, folder: string): string {
  return apiUrl(encodeURIComponent(sessionId), 'files', { folder })
}

/** 목록이 잘렸을 때의 안내. 폴더 목록(folderListing)을 보이는 중이면 그 폴더 기준이고 다 받았으면 없다 */
export function truncatedNote(listing: ScratchpadListing, folderListing: ScratchpadListing | null): string | null {
  if (folderListing) return folderListing.isTruncated ? `Too many files: showing the first ${folderListing.files.length} in this folder (shallow folders first)` : null
  return listing.isTruncated ? `Too many files: showing the first ${listing.files.length} (shallow folders first)` : null
}

/**
 * scratchpad 목록(`/files`, 폴더 목록이면 `?folder=`)에서 한 폴더의 바로 아래 폴더·파일. 폴더의 fileCount·modifiedAt 은 안에 든 파일로 센다.
 * 목록이 잘렸으면 서버가 함께 준 folders 도 더한다 — 상한 전에 파일이 하나도 안 잡힌 폴더도 들어갈 수 있게 (그 폴더는 fileCount 를 몰라 null, 시각은 폴더 자신의 것).
 * 잘리지 않았으면 folders 는 쓰지 않는다 (지금처럼 파일이 든 폴더만). 옛 서버는 folders 가 없다
 */
export function scratchpadContents(listing: ScratchpadListing, folder: string): { folders: WorkFolder[]; files: ScratchpadFile[] } {
  const prefix = folder ? `${folder}/` : ''
  const folders = new Map<string, WorkFolder>()
  const direct: ScratchpadFile[] = []
  for (const file of listing.files) {
    if (!file.path.startsWith(prefix)) continue
    const rest = file.path.slice(prefix.length)
    const slash = rest.indexOf('/')
    if (slash < 0) {
      direct.push(file)
      continue
    }
    const name = rest.slice(0, slash)
    const existing = folders.get(name)
    if (existing) {
      existing.fileCount = (existing.fileCount ?? 0) + 1
      if (file.modifiedAt > existing.modifiedAt) existing.modifiedAt = file.modifiedAt
    } else {
      folders.set(name, { name, path: `${prefix}${name}`, fileCount: 1, modifiedAt: file.modifiedAt })
    }
  }
  if (listing.isTruncated) {
    for (const item of listing.folders ?? []) {
      if (!item.path.startsWith(prefix)) continue
      const name = item.path.slice(prefix.length).split('/')[0]
      if (name && !folders.has(name)) folders.set(name, { name, path: `${prefix}${name}`, fileCount: null, modifiedAt: item.modifiedAt })
    }
  }
  return { folders: [...folders.values()], files: direct }
}

/**
 * 목록에 없는 scratchpad 파일 하나의 크기·시각을 `/files/raw` 의 HEAD 응답 머리(Content-Length·Last-Modified)로.
 * 둘 중 하나라도 없거나 꼴이 틀리면 null (Last-Modified 는 초 단위라 시각의 밀리초는 0)
 */
export function fileInfoFromHead(path: string, contentLength: string | null, lastModified: string | null): ScratchpadFile | null {
  const size = contentLength !== null && /^\d+$/.test(contentLength) ? Number(contentLength) : NaN
  const time = lastModified === null ? NaN : Date.parse(lastModified)
  if (!Number.isSafeInteger(size) || Number.isNaN(time)) return null
  return { path, size, modifiedAt: new Date(time).toISOString() }
}
