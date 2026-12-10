import { downloadUrl } from './fileDownload'
import { rawPathUrl } from './filePreview'
import type { OtherWorkFiles } from './openPath'
import type { ScratchpadFile, WorkspaceFolder } from './types'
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
