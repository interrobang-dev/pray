import { useContext, useEffect, useMemo, useState } from 'react'
import { IsLocalPage } from './ChatPath'
import { alertDialog } from './Dialog'
import { MarkdownText } from './Markdown'
import { Modal, Segmented } from './Modal'
import type { OtherWorkFiles, WorkFilesOpenRequest } from './openPath'
import { PositionChip } from './PositionChip'
import { formatDateTime, type ScratchpadFile, type ScratchpadListing, type WorkspaceFile, type WorkspaceFolder } from './types'
import {
  fileInfoFromHead,
  needsFolderListing,
  scratchpadContents,
  scratchpadFolderUrl,
  treeContents,
  truncatedNote,
  workFileDownloadUrl,
  workFileTextUrl,
  workFileUrl,
  type WorkFileKind,
  type WorkFilesView,
  type WorkFolder,
} from './workFilesSource'
import { IMAGE_ZOOM_STEPS } from './zoomPan'
import { ZoomStage } from './ZoomStage'

/** 글자 미리보기는 앞부분만 받는다 (Range). 이보다 큰 파일은 "앞부분만" 으로 표시 */
const TEXT_PREVIEW_BYTES = 256 * 1024
const EMPTY_LISTING: ScratchpadListing = { files: [], isTruncated: false }

type Kind = WorkFileKind

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'svg'])
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'mov'])
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus'])
/** 글자로 보이되 문법 강조는 하지 않는 것 (highlight.js common 에 없는 언어 포함) */
const PLAIN_TEXT_EXTENSIONS = new Set(['txt', 'log', 'csv', 'tsv', 'jsonl', 'ndjson', 'ps1', 'psm1', 'bat', 'cmd', 'vbs', 'env'])
/** 확장자 → 문법 강조 언어 (rehype-highlight 가 기본으로 싣는 highlight.js common 안에서) */
const LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  sh: 'bash',
  bash: 'bash',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  sql: 'sql',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  lua: 'lua',
  diff: 'diff',
  patch: 'diff',
  css: 'css',
  scss: 'scss',
  less: 'less',
  xml: 'xml',
  xsl: 'xml',
  xhtml: 'xml',
}
const KIND_ICONS: Record<Kind | 'folder', string> = {
  folder: '📁',
  image: '🖼️',
  markdown: '📝',
  json: '🧾',
  code: '📄',
  html: '🌐',
  pdf: '📕',
  video: '🎬',
  audio: '🎵',
  other: '📦',
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function extensionOf(path: string): string {
  const name = nameOf(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

function kindOf(path: string): Kind {
  const extension = extensionOf(path)
  if (IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (extension === 'md' || extension === 'markdown') return 'markdown'
  if (extension === 'json') return 'json'
  if (extension === 'html' || extension === 'htm') return 'html'
  if (extension === 'pdf') return 'pdf'
  if (VIDEO_EXTENSIONS.has(extension)) return 'video'
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio'
  if (extension in LANGUAGES || PLAIN_TEXT_EXTENSIONS.has(extension)) return 'code'
  return 'other'
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

/** "10-21 18:30" */
function formatTime(iso: string): string {
  const date = new Date(iso)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 코드 블록 마크다운. 글 안의 가장 긴 백틱 줄보다 긴 울타리를 써서 글이 블록을 닫지 못하게 */
function fenced(text: string, language: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longestRun + 1))
  return `${fence}${language}\n${text}\n${fence}`
}

async function fetchListing(sessionId: string): Promise<ScratchpadListing> {
  try {
    const response = await fetch(`/api/sessions/${sessionId}/files`)
    return response.ok ? ((await response.json()) as ScratchpadListing) : EMPTY_LISTING
  } catch {
    return EMPTY_LISTING
  }
}

type SortOrder = 'recent' | 'name'
const compareName = (a: string, b: string) => a.localeCompare(b, 'ko', { numeric: true })

/**
 * 대화 버튼 묶음(Chat.tsx paneButtons)의 폴더 버튼. 세션 작업 폴더(scratchpad)에 파일이 있을 때만 보인다.
 * 세션을 열 때와 대화가 갱신될 때 확인하고, 파일이 있는 것을 본 뒤로는 모달을 열 때·새로고침 때만 다시 받는다 (일하는 동안 갱신이 잦아서).
 * 세션이 바뀌면 Chat 이 key 로 새로 만든다
 */
export function FilesButton({
  sessionId,
  version,
  request,
  onRequestHandled,
  ownerOf,
}: {
  sessionId: string
  version: number
  /**
   * 대화 속 경로로 연 요청 (Chat). 그 폴더(파일이면 든 폴더 + 미리보기)로 창을 열고 onRequestHandled 로 비운다. 파일이 있는 것을 아직 못 봤어도 연다.
   * other 가 있으면 다른 세션의 scratchpad·cwd 를 이 창에 보인다 (세션은 옮기지 않는다)
   */
  request: (WorkFilesOpenRequest & { id: number }) | null
  onRequestHandled: () => void
  /** 다른 세션의 이름·역할 (창 머리) */
  ownerOf: (sessionId: string) => { name: string; position: string | null }
}) {
  const [listing, setListing] = useState<ScratchpadListing>(EMPTY_LISTING)
  const [isOpen, setIsOpen] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  /** 창을 열 때의 폴더·고른 파일. id 가 바뀌면 창을 새로 만든다 (열려 있어도 그 자리로) */
  const [opened, setOpened] = useState<{ id: number; folder: string; selectedPath: string | null; other: OtherWorkFiles | null }>({
    id: 0,
    folder: '',
    selectedPath: null,
    other: null,
  })
  const hasFiles = listing.files.length > 0

  useEffect(() => {
    if (hasFiles) return
    let isCancelled = false
    void fetchListing(sessionId).then((data) => {
      if (!isCancelled) setListing(data)
    })
    return () => {
      isCancelled = true
    }
  }, [sessionId, version, hasFiles])

  async function refresh() {
    setIsRefreshing(true)
    setListing(await fetchListing(sessionId))
    setIsRefreshing(false)
  }

  function open() {
    setOpened((previous) => ({ id: previous.id + 1, folder: '', selectedPath: null, other: null }))
    setIsOpen(true)
    void refresh()
  }

  useEffect(() => {
    if (!request) return
    onRequestHandled()
    const parent = request.path.includes('/') ? request.path.slice(0, request.path.lastIndexOf('/')) : ''
    setOpened((previous) => ({
      id: previous.id + 1,
      folder: request.isDirectory ? request.path : parent,
      selectedPath: request.isDirectory ? null : request.path,
      other: request.other ?? null,
    }))
    setIsOpen(true)
    if (!request.other) void refresh()
  }, [request, onRequestHandled])

  if (!hasFiles && !isOpen) return null
  return (
    <>
      {hasFiles && (
        <button type="button" className="files-button" onClick={open} title="Work files" aria-label="Work files">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
          </svg>
          <span className="pane-button-label">Work files</span>
        </button>
      )}
      {isOpen && (
        <FilesModal
          key={opened.id}
          sessionId={sessionId}
          listing={listing}
          initialFolder={opened.folder}
          initialSelectedPath={opened.selectedPath}
          isRefreshing={isRefreshing}
          onRefresh={() => void refresh()}
          onClose={() => setIsOpen(false)}
          other={opened.other}
          owner={opened.other ? ownerOf(opened.other.sessionId) : null}
          onShowOwn={open}
        />
      )}
    </>
  )
}

interface FilesModalProps {
  sessionId: string
  listing: ScratchpadListing
  /** 처음 보일 폴더('' 은 scratchpad)와 고른 파일 (대화 속 경로로 열 때) */
  initialFolder: string
  initialSelectedPath: string | null
  isRefreshing: boolean
  onRefresh: () => void
  onClose: () => void
  /** 다른 세션의 자리를 보일 때 (없으면 이 세션 scratchpad = listing) */
  other: OtherWorkFiles | null
  owner: { name: string; position: string | null } | null
  /** 이 세션 작업 파일로 돌아가기 */
  onShowOwn: () => void
}

/** 다른 세션 자리의 목록: scratchpad 는 전체 목록 한 번, cwd 는 지금 폴더 한 단계 (`/tree`). 못 받으면 error */
function useOtherListing(other: OtherWorkFiles | null, folder: string, reloadId: number) {
  const [state, setState] = useState<{ key: string; listing: ScratchpadListing | null; tree: WorkspaceFolder | null; error: string | null } | null>(null)
  const key = other ? `${other.sessionId}:${other.source}:${other.source === 'cwd' ? folder : ''}:${reloadId}` : ''
  useEffect(() => {
    if (!other) return
    let isCancelled = false
    const url =
      other.source === 'scratchpad'
        ? `/api/sessions/${encodeURIComponent(other.sessionId)}/files`
        : `/api/sessions/${encodeURIComponent(other.sessionId)}/tree?${new URLSearchParams(folder ? { path: folder } : {})}`
    fetch(url, { cache: 'no-store' })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as { message?: string } | null
        if (!response.ok) throw new Error(body?.message ?? `HTTP ${response.status}`)
        return body
      })
      .then(
        (body) => {
          if (isCancelled) return
          if (other.source === 'scratchpad') setState({ key, listing: body as unknown as ScratchpadListing, tree: null, error: null })
          else setState({ key, listing: null, tree: body as unknown as WorkspaceFolder, error: null })
        },
        (reason: Error) => !isCancelled && setState({ key, listing: null, tree: null, error: reason.message }),
      )
    return () => {
      isCancelled = true
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- key 가 other·folder·reloadId 를 다 담는다
  return state?.key === key ? state : null
}

/**
 * scratchpad 전체 목록이 잘렸을 때 지금 폴더 아래 목록 (`/files?folder=`, needsFolderListing). 필요 없으면 null.
 * 받는 동안·못 받으면 listing 이 null 이고 화면은 전체 목록으로 보인다
 */
function useScratchpadFolder(sessionId: string, folder: string, isNeeded: boolean, reloadId: number) {
  const [state, setState] = useState<{ key: string; listing: ScratchpadListing | null; error: string | null } | null>(null)
  const key = isNeeded ? `${sessionId}:${folder}:${reloadId}` : ''
  useEffect(() => {
    if (!isNeeded) return
    let isCancelled = false
    fetch(scratchpadFolderUrl(sessionId, folder), { cache: 'no-store' })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as (ScratchpadListing & { message?: string }) | null
        if (!response.ok || !body) throw new Error(body?.message ?? `HTTP ${response.status}`)
        return body
      })
      .then(
        (listing) => !isCancelled && setState({ key, listing, error: null }),
        (reason: Error) => !isCancelled && setState({ key, listing: null, error: reason.message }),
      )
    return () => {
      isCancelled = true
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- key 가 sessionId·folder·reloadId 를 다 담는다
  return state?.key === key ? state : null
}

/**
 * 목록에 없는 scratchpad 파일 하나의 크기·시각: `/files/raw` 를 HEAD 로 불러 머리에서 읽는다 (fileInfoFromHead). 필요 없거나 못 받으면 null.
 * 한 폴더에 바로 든 파일이 상한(1000개)을 넘으면 폴더 목록에도 없을 수 있어서다
 */
function useScratchpadFileInfo(sessionId: string, path: string | null, isNeeded: boolean) {
  const [state, setState] = useState<{ key: string; file: ScratchpadFile | null } | null>(null)
  const key = isNeeded && path !== null ? `${sessionId}:${path}` : ''
  useEffect(() => {
    if (!key || path === null) return
    let isCancelled = false
    fetch(workFileUrl({ sessionId, source: 'scratchpad' }, path, 'other') as string, { method: 'HEAD', cache: 'no-store' })
      .then(
        (response) => (response.ok ? fileInfoFromHead(path, response.headers.get('Content-Length'), response.headers.get('Last-Modified')) : null),
        () => null,
      )
      .then((file) => !isCancelled && setState({ key, file }))
    return () => {
      isCancelled = true
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- key 가 sessionId·path 를 담는다
  return state?.key === key ? state.file : null
}

/** 폴더 탐색기 느낌의 모달: 왼쪽 목록(경로 표시줄·폴더·파일), 오른쪽 미리보기. 폰은 화면 전체를 쓰고 목록 → 미리보기 → ← 로 오간다 */
function FilesModal({ sessionId, listing, initialFolder, initialSelectedPath, isRefreshing, onRefresh, onClose, other, owner, onShowOwn }: FilesModalProps) {
  const [folder, setFolder] = useState(initialFolder)
  const [sortOrder, setSortOrder] = useState<SortOrder>('recent')
  const [selectedPath, setSelectedPath] = useState<string | null>(initialSelectedPath)
  const [reloadId, setReloadId] = useState(0)
  const otherListing = useOtherListing(other, folder, reloadId)
  const view: WorkFilesView = other ?? { sessionId, source: 'scratchpad' }
  const isCwd = view.source === 'cwd'
  const shownListing = other ? (otherListing?.listing ?? EMPTY_LISTING) : listing
  /** scratchpad 전체 목록이 잘렸으면 지금 폴더는 따로 받은 목록으로 본다 (↻ 때 다시 받는다) */
  const [folderReloadId, setFolderReloadId] = useState(0)
  const isFolderNeeded = !isCwd && needsFolderListing(shownListing, folder)
  const folderListing = useScratchpadFolder(view.sessionId, folder, isFolderNeeded, folderReloadId)
  /** 지금 폴더 목록에 없는 파일도 고른 채 둔다 (다른 폴더로 가도 미리보기가 남게. scratchpad 도 잘린 전체 목록에 없을 수 있다) */
  const [keptSelected, setKeptSelected] = useState<ScratchpadFile | null>(null)
  const isLocal = useContext(IsLocalPage)

  /** 경로 표시줄의 지금 폴더를 이 PC 의 탐색기로 연다 (서버가 연다. 이 PC 에서 연 화면에만 버튼이 있다) */
  async function openFolder() {
    try {
      const response = await fetch(`/api/sessions/${encodeURIComponent(view.sessionId)}/files/open-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: folder }),
      })
      if (response.ok) return
      const { message } = (await response.json().catch(() => ({}))) as { message?: string }
      void alertDialog(`Couldn't open folder: ${message ?? `HTTP ${response.status}`}`)
    } catch {
      void alertDialog("Couldn't open folder: Network error")
    }
  }

  const contents = useMemo(() => {
    const { folders, files } = isCwd
      ? otherListing?.tree
        ? treeContents(otherListing.tree, folder)
        : { folders: [] as WorkFolder[], files: [] as ScratchpadFile[] }
      : scratchpadContents(folderListing?.listing ?? shownListing, folder)
    if (sortOrder === 'name') {
      folders.sort((a, b) => compareName(a.name, b.name))
      files.sort((a, b) => compareName(nameOf(a.path), nameOf(b.path)))
    } else {
      folders.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
      files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    }
    return { folders, files }
  }, [isCwd, otherListing, shownListing, folderListing, folder, sortOrder])

  const fromFolder = contents.files.find((file) => file.path === selectedPath) ?? null
  const fromListing = isCwd ? null : (shownListing.files.find((file) => file.path === selectedPath) ?? null)
  const found = fromFolder ?? fromListing
  const kept = keptSelected?.path === selectedPath ? keptSelected : null
  const isLoading = (other !== null && otherListing === null) || (isFolderNeeded && folderListing === null)
  /** 목록을 다 받았는데도 고른 scratchpad 파일이 없으면(한 폴더에 1000개 넘음) 그 파일 하나의 크기·시각을 따로 받는다 */
  const fileInfo = useScratchpadFileInfo(view.sessionId, selectedPath, !isCwd && selectedPath !== null && !found && !kept && !isLoading && !isRefreshing)
  const selected = found ?? kept ?? (fileInfo?.path === selectedPath ? fileInfo : null)
  // 고른 파일의 크기·시각은 목록에서 온다 (대화 속 경로로 열면 목록이 온 뒤)
  useEffect(() => {
    if (selected && selected !== keptSelected) setKeptSelected(selected)
  }, [selected, keptSelected])
  const note = isCwd ? null : truncatedNote(shownListing, folderListing?.listing ?? null)

  const crumbs = folder ? folder.split('/') : []

  function refresh() {
    setFolderReloadId((id) => id + 1)
    if (other) setReloadId((id) => id + 1)
    else onRefresh()
  }

  return (
    <Modal title={isCwd ? 'Session folder' : 'Work files'} onClose={onClose} className={`files-modal${selected ? ' has-preview' : ''}`} hasCloseButton={false}>
      {owner && (
        <div className="files-owner">
          <span className="files-owner-name">
            From <PositionChip position={owner.position} /> {owner.name}
          </span>
          <button type="button" className="files-owner-back" onClick={onShowOwn} title="Show this session's work files">
            Back to this session
          </button>
        </div>
      )}
      <div className="files-toolbar">
        <nav className="files-crumbs" aria-label="Path">
          <button type="button" onClick={() => setFolder('')} className={crumbs.length === 0 ? 'on' : ''}>
            {isCwd ? 'cwd' : 'scratchpad'}
          </button>
          {crumbs.map((name, i) => (
            <span key={i} className="files-crumb">
              <span aria-hidden="true">/</span>
              <button type="button" onClick={() => setFolder(crumbs.slice(0, i + 1).join('/'))} className={i === crumbs.length - 1 ? 'on' : ''}>
                {name}
              </button>
            </span>
          ))}
        </nav>
        <Segmented
          value={sortOrder}
          onChange={setSortOrder}
          options={[
            { value: 'recent', label: 'Recent' },
            { value: 'name', label: 'Name' },
          ]}
        />
        {isLocal && !isCwd && (
          <button type="button" className="files-icon-button" onClick={() => void openFolder()} title="Open folder" aria-label="Open folder">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <button type="button" className="files-icon-button" onClick={refresh} disabled={other ? isLoading : isRefreshing} title="Reload" aria-label="Reload">
          ↻
        </button>
        <button type="button" className="files-icon-button" onClick={onClose} title="Close (Esc)" aria-label="Close">
          ×
        </button>
      </div>
      <div className="files-body">
        <div className="files-list">
          {contents.folders.map((item) => (
            <button key={item.path} type="button" className="files-item" onClick={() => setFolder(item.path)}>
              <span className="files-item-icon" aria-hidden="true">
                {KIND_ICONS.folder}
              </span>
              <span className="files-item-name">{item.name}</span>
              <span className="files-item-meta" title={formatDateTime(item.modifiedAt)}>
                {item.fileCount !== null && `${item.fileCount} ${item.fileCount === 1 ? 'file' : 'files'} · `}
                {formatTime(item.modifiedAt)}
              </span>
            </button>
          ))}
          {contents.files.map((file) => (
            <button
              key={file.path}
              type="button"
              className={`files-item${file.path === selectedPath ? ' selected' : ''}`}
              onClick={() => {
                setSelectedPath(file.path)
                setKeptSelected(file)
              }}
            >
              <span className="files-item-icon" aria-hidden="true">
                {KIND_ICONS[kindOf(file.path)]}
              </span>
              <span className="files-item-name">{nameOf(file.path)}</span>
              <span className="files-item-meta" title={formatDateTime(file.modifiedAt)}>
                {formatSize(file.size)} · {formatTime(file.modifiedAt)}
              </span>
            </button>
          ))}
          {otherListing?.error ? (
            <p className="hint">Couldn't read the files ({otherListing.error})</p>
          ) : isLoading ? (
            <p className="hint">Loading…</p>
          ) : (
            contents.folders.length === 0 && contents.files.length === 0 && <p className="hint">No files</p>
          )}
          {note && <p className="files-note">{note}</p>}
          {folderListing?.error && <p className="files-note">Couldn't read this folder ({folderListing.error})</p>}
          {isCwd && otherListing?.tree?.isTruncated && <p className="files-note">Too many files: showing the first {otherListing.tree.entries.length}</p>}
        </div>
        <div className="files-preview">
          {selected ? (
            <FilePreview key={`${view.sessionId}:${view.source}:${selected.path}:${selected.modifiedAt}:${reloadId}`} view={view} file={selected} onBack={() => setSelectedPath(null)} />
          ) : (
            <p className="hint">Select a file to preview it</p>
          )}
        </div>
      </div>
    </Modal>
  )
}

function FilePreview({ view, file, onBack }: { view: WorkFilesView; file: ScratchpadFile; onBack: () => void }) {
  const kind = kindOf(file.path)
  const url = workFileUrl(view, file.path, kind)
  const downloadHref = workFileDownloadUrl(view, file.path)
  const name = nameOf(file.path)
  return (
    <>
      <div className="files-preview-head">
        <button type="button" className="files-back" onClick={onBack} title="Back to list" aria-label="Back to list">
          ←
        </button>
        <div className="files-preview-title">
          <b title={file.path}>{name}</b>
          <span className="files-item-meta">
            {formatSize(file.size)} · {formatDateTime(file.modifiedAt)}
          </span>
        </div>
        {url && (
          <a className="files-action" href={url} target="_blank" rel="noreferrer">
            Open in new tab
          </a>
        )}
        <a className="files-action" href={downloadHref}>
          Download
        </a>
      </div>
      <div className={`files-preview-body ${kind}`}>
        {kind === 'image' && url && (
          <ZoomStage steps={IMAGE_ZOOM_STEPS} resetKey={url} className="ws-image">
            {() => <img src={url} alt={name} draggable={false} />}
          </ZoomStage>
        )}
        {/* allow-scripts 를 넣지 않는다 (서버도 CSP sandbox 로 내보낸다). 로컬 접속은 무인증이라 스크립트가 API 를 부를 수 있게 되면 안 된다 */}
        {kind === 'html' && url && <iframe src={url} sandbox="" title={name} />}
        {kind === 'pdf' && url && <iframe src={url} title={name} />}
        {kind === 'video' && url && <video src={url} controls />}
        {kind === 'audio' && url && <audio src={url} controls />}
        {(kind === 'markdown' || kind === 'json' || kind === 'code') && <TextPreview view={view} file={file} kind={kind} />}
        {kind === 'other' && (
          <div className="files-other">
            <p className="hint">No preview for this file type</p>
            <a className="files-action primary" href={downloadHref}>
              Download
            </a>
          </div>
        )}
      </div>
    </>
  )
}

/**
 * 마크다운은 대화와 같은 렌더러로, JSON 은 정리해서, 코드·텍스트는 문법 강조 코드 블록으로. 큰 파일은 앞부분만 받는다.
 * cwd 파일은 `/file` JSON 으로 받는다 (1MB 넘음·바이너리는 글이 없어 그 안내)
 */
function TextPreview({ view, file, kind }: { view: WorkFilesView; file: ScratchpadFile; kind: 'markdown' | 'json' | 'code' }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const isCwd = view.source === 'cwd'
  const isCut = !isCwd && file.size > TEXT_PREVIEW_BYTES
  const url = workFileTextUrl(view, file.path)

  useEffect(() => {
    let isCancelled = false
    // 빈 파일에 Range 를 보내면 416 이라 넘칠 때만 보낸다. no-store: 일하는 중 바뀌는 파일이고,
    // Range 요청이 HTTP 캐시에 남은 항목과 엮이면 다시 열 때 ERR_CACHE_OPERATION_NOT_SUPPORTED 로 실패했다
    fetch(url, { cache: 'no-store', headers: isCut ? { Range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` } : undefined })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        if (!isCwd) return new TextDecoder().decode(await response.arrayBuffer())
        const body = (await response.json()) as WorkspaceFile
        if (body.kind === 'text') return body.text
        throw new Error(body.kind === 'too-large' ? `too large to show, ${formatSize(body.size)}` : 'binary file')
      })
      .then(
        (decoded) => !isCancelled && setText(decoded),
        (reason: Error) => !isCancelled && setError(reason.message),
      )
    return () => {
      isCancelled = true
    }
  }, [url, isCut, isCwd])

  const markdown = useMemo(() => {
    if (text === null) return null
    if (kind === 'markdown') return text
    if (kind === 'json' && !isCut) {
      try {
        return fenced(JSON.stringify(JSON.parse(text), null, 2), 'json')
      } catch {
        // 해석이 안 되면 받은 그대로
      }
    }
    return fenced(text, kind === 'json' ? 'json' : (LANGUAGES[extensionOf(file.path)] ?? ''))
  }, [text, kind, isCut, file.path])

  if (error) return <p className="hint">Couldn't read the file ({error})</p>
  if (markdown === null) return <p className="hint">Loading…</p>
  return (
    <>
      {isCut && <p className="files-note">Large file: showing the first {formatSize(TEXT_PREVIEW_BYTES)}. Open in a new tab or download for the rest</p>}
      <MarkdownText text={markdown} />
    </>
  )
}
