import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref } from 'react'
import { AddToChatIcon } from './AddToChatIcon'
import { diffLineRange, diffRowsOf, isOpenable, STATUS_LABELS, STATUS_LETTERS } from './changes'
import { CodeEditor, type CodeEditorHandle } from './CodeEditor'
import { CodeView, type CodeFindState } from './CodeView'
import { chatLocationText, clampLineRange, fullPathOf, lineCountOf, locationText, type LineRange } from './codeSelection'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { CopyMenu } from './CopyMenu'
import { copyText } from './copyText'
import { alertDialog, choiceDialog } from './Dialog'
import { DiffView } from './DiffView'
import { DocxPreview } from './DocxPreview'
import { absoluteDownloadUrl, downloadUrl, shareBridge, startDownload } from './fileDownload'
import { FileName } from './FileName'
import { hasSourceView, isRawOnlyKind, previewKindOf, rawPathUrl, type SourceViewKind } from './filePreview'
import { formatSize } from './Files'
import { MarkdownDocument, type DocLinks } from './Markdown'
import { docImageTarget, isMarkdownPath, resolveDocPath } from './markdownDoc'
import { CommitDiffView, EMPTY_HISTORY, HistoryPanel, type HistoryState } from './HistoryPanel'
import { HwpPreview } from './HwpPreview'
import { openInChrome, type FilesOpenRequest } from './openPath'
import {
  formatAgo,
  formatDateTime,
  type ChangedFile,
  type WorkspaceChanges,
  type WorkspaceDiff,
  type WorkspaceEntry,
  type WorkspaceFile,
  type WorkspaceFindResult,
  type WorkspaceFolder,
} from './types'
import { PdfPreview } from './PdfPreview'
import { SearchPanel, EMPTY_SEARCH, type SearchState } from './SearchPanel'
import { DelimitedTable } from './SheetTable'
import { delimiterOf } from './tableData'
import { setUnsavedEdit, whenLeavingAllowed } from './unsavedEdits'
import { VideoPreview } from './VideoPreview'
import { WorkbookPreview } from './WorkbookPreview'
import { apiUrl, fetchJson } from './workspaceApi'
import { selectionQuery } from './workspaceSearch'
import { treeMenuEntries, type TreeMenuEntry } from './treeMenu'
import { ancestorFolders, nameOf, treeRows, type FolderState } from './workspaceTree'
import { IMAGE_ZOOM_STEPS } from './zoomPan'
import { ZoomStage } from './ZoomStage'

const FIND_DEBOUNCE_MS = 150
/** 트리 줄 contextmenu 뒤 이만큼은 그 줄 click 을 무시한다 (폰 길게 누르기 뒤 이어지는 click 으로 파일이 열리지 않게) */
const LONG_PRESS_CLICK_GUARD_MS = 800
/** PDF 를 iframe 으로 못 그리는 화면: 폰 폭(App 의 NARROW_QUERY)·마우스 없는 기기(TOUCH_QUERY). 안드로이드 Chrome·WebView 는 내장 PDF 뷰어가 없어 pdf.js 로 그린다 (PdfPreview) */
const NO_PDF_FRAME_QUERY = '(max-width: 768px), (hover: none)'

/** 받은 파일. path 가 지금 고른 파일과 다르면 받는 중으로 본다 (고른 직후 한 번 그릴 때 앞 파일 내용이 보이지 않게) */
type FileState = { path: string } & ({ status: 'error'; message: string } | { status: 'ok'; file: WorkspaceFile })
/** 변경 목록 받기 */
type ChangesState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ok'; changes: WorkspaceChanges }
/** 받은 diff. FileState 처럼 path 가 지금 고른 변경 파일과 다르면 받는 중 */
type DiffState = { path: string } & ({ status: 'error'; message: string } | { status: 'ok'; diff: WorkspaceDiff })

/** 세션별로 기억하는 Files 탭 상태 (이 화면의 메모리. 탭·세션을 바꿔 다시 열어도 펼침·고른 파일이 남고, 새로고침하면 사라진다) */
interface SessionView {
  folders: Record<string, FolderState>
  expanded: Set<string>
  selectedPath: string | null
  /** 파일별로 고른 줄 범위 */
  lineRanges: Record<string, LineRange>
  /** 왼쪽 칸: 파일 트리 · 변경 목록 · 내용 찾기 */
  sideMode: SideMode
  selectedChange: string | null
  /** 변경 파일별로 고른 diff 줄(row) 범위 */
  diffRanges: Record<string, LineRange>
  /** 마지막 변경 목록 (다시 열 때 먼저 보이고 다시 받는다) */
  changes: ChangesState | null
  /** 내용 찾기 입력·결과 */
  search: SearchState
  /** 커밋 히스토리 거르기·목록·고른 커밋과 파일 */
  history: HistoryState
  /** md 파일을 원본(줄 번호 코드 보기)으로 보는지. 기본은 문서 미리보기 */
  isMarkdownSource: boolean
  /** SVG·HTML 파일을 원본으로 보는지 (종류마다). 기본은 그림·문서 미리보기 */
  sourceViews: Record<SourceViewKind, boolean>
}
type SideMode = 'files' | 'changes' | 'search' | 'history'
const sessionViews = new Map<string, SessionView>()

interface Props {
  sessionId: string
  cwd: string
  /** 위치 글을 이 세션 대화 입력칸에 넣고 대화 탭으로 간다 */
  onAddToChat: (snippet: string) => void
  /** 입력칸이 없는 세션(외부·휴식·퇴근)이면 그 이유. 있으면 Add to chat 을 막고 title 로 보인다 */
  addToChatBlockReason: string | null
  /** 이 PC 에서 연 화면 — Copy file(서버가 이 PC 클립보드에 파일을 넣는다)은 이때만 보인다 */
  isLocal: boolean
  /** 대화 속 경로로 연 요청 (App). 파일은 열고(줄이 있으면 그 줄을 골라 스크롤), 폴더는 트리에서 펼쳐 보이게 한 뒤 onOpenRequestHandled 로 비운다 */
  openRequest: (FilesOpenRequest & { id: number }) | null
  onOpenRequestHandled: () => void
}

/**
 * 세션 패널의 Files 탭: 세션 cwd 를 IDE 처럼 본다. 위 막대(빠른 찾기·경로·편집·저장·Add to chat·Copy 메뉴·↻), 왼쪽 트리(폴더를 펼칠 때 받는다)·변경 목록, 오른쪽 파일 보기·편집기·diff.
 * 편집은 연필 버튼으로 들어가고 이 PC(127.0.0.1) 접속에서만 된다 (서버가 파일마다 editBlockReason 으로 알려 준다).
 * 폰은 트리 → 파일을 누르면 보기 → ← 로 트리. 세션마다 App 이 key 로 새로 만든다
 */
export function FilesTab({ sessionId, cwd, onAddToChat, addToChatBlockReason, isLocal, openRequest, onOpenRequestHandled }: Props) {
  const saved = sessionViews.get(sessionId)
  const [folders, setFolders] = useState<Record<string, FolderState>>(saved?.folders ?? {})
  const [expanded, setExpanded] = useState<Set<string>>(saved?.expanded ?? new Set())
  const [selectedPath, setSelectedPath] = useState<string | null>(saved?.selectedPath ?? null)
  const [lineRanges, setLineRanges] = useState<Record<string, LineRange>>(saved?.lineRanges ?? {})
  const [sideMode, setSideMode] = useState<SideMode>(saved?.sideMode ?? 'files')
  const [selectedChange, setSelectedChange] = useState<string | null>(saved?.selectedChange ?? null)
  const [diffRanges, setDiffRanges] = useState<Record<string, LineRange>>(saved?.diffRanges ?? {})
  const [changesState, setChangesState] = useState<ChangesState>(saved?.changes ?? { status: 'loading' })
  const [diffState, setDiffState] = useState<DiffState | null>(null)
  const [search, setSearch] = useState<SearchState>(saved?.search ?? EMPTY_SEARCH)
  const [history, setHistory] = useState<HistoryState>(saved?.history ?? EMPTY_HISTORY)
  const [isMarkdownSource, setIsMarkdownSource] = useState(saved?.isMarkdownSource ?? false)
  const [sourceViews, setSourceViews] = useState<Record<SourceViewKind, boolean>>(saved?.sourceViews ?? { svg: false, html: false, csv: false })
  /** Ctrl+Shift+F: Search 입력칸에 포커스 (text 가 있으면 그 글로 찾기) */
  const [searchFocus, setSearchFocus] = useState<{ id: number; text: string | null } | null>(null)
  /** Search 결과에서 마지막으로 연 줄 (표시)과 코드 보기를 그 줄로 스크롤할 요청 */
  const [openedMatch, setOpenedMatch] = useState<{ path: string; line: number; stamp: number } | null>(null)
  /** 코드 보기 찾기 막대 (Ctrl+F). 다른 파일을 열어도 같은 글로 이어진다 */
  const [codeFind, setCodeFind] = useState<CodeFindState>({ isOpen: false, focusId: 0, query: '', isCaseSensitive: false })
  /** 변경 목록 머리줄 ↻ (목록과 고른 diff 만) */
  const [changesReloadId, setChangesReloadId] = useState(0)
  const [fileState, setFileState] = useState<FileState | null>(null)
  /** 편집 모드인 파일. 고른 파일이 이것이고 Files 쪽이고 글 파일일 때만 편집기가 보인다 (다른 파일을 열면 null) */
  const [editingPath, setEditingPath] = useState<string | null>(null)
  const editingPathRef = useRef(editingPath)
  editingPathRef.current = editingPath
  /** 편집기 글이 저장된 글과 다르다 (●) */
  const [isDirty, setIsDirty] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const isSavingRef = useRef(false)
  const editorRef = useRef<CodeEditorHandle>(null)
  const wsRef = useRef<HTMLDivElement>(null)
  /** 오른쪽 보기 칸 (Ctrl+Shift+F 가 여기서 골라 둔 글자를 쓴다) */
  const viewRef = useRef<HTMLElement>(null)
  /** 폰에서 파일 보기를 띄웠는지 (데스크톱은 늘 둘 다 보인다) */
  const [isViewing, setIsViewing] = useState(false)
  const [reloadId, setReloadId] = useState(0)
  const [findFocusId, setFindFocusId] = useState(0)
  /** 찾기로 연 파일: 트리에 그 줄이 그려지면 보이게 스크롤한다 */
  const [revealPath, setRevealPath] = useState<string | null>(null)
  const treeRef = useRef<HTMLDivElement>(null)
  /** 트리 줄 우클릭(폰은 길게 누르기) 메뉴: 그 줄과 띄울 자리 */
  const [treeMenu, setTreeMenu] = useState<{ path: string; kind: 'file' | 'dir'; x: number; y: number } | null>(null)
  /** 마지막 contextmenu 시각 — 폰 길게 누르기 뒤 이어지는 click 으로 파일이 열리지 않게 */
  const contextMenuAtRef = useRef(0)
  const expandedRef = useRef(expanded)
  expandedRef.current = expanded
  const rootName = nameOf(cwd.replace(/[\\/]+$/, '').replace(/\\/g, '/')) || cwd

  useEffect(() => {
    sessionViews.set(sessionId, { folders, expanded, selectedPath, lineRanges, sideMode, selectedChange, diffRanges, changes: changesState, search, history, isMarkdownSource, sourceViews })
  }, [sessionId, folders, expanded, selectedPath, lineRanges, sideMode, selectedChange, diffRanges, changesState, search, history, isMarkdownSource, sourceViews])

  const loadFolder = useCallback(
    async (path: string) => {
      // 다시 받을 때는 받은 목록을 둔 채 바꿔 끼운다 (트리가 깜박이지 않게)
      setFolders((prev) => (prev[path]?.status === 'ok' ? prev : { ...prev, [path]: { status: 'loading' } }))
      try {
        const listing = await fetchJson<WorkspaceFolder>(apiUrl(sessionId, 'tree', { path }))
        setFolders((prev) => ({ ...prev, [path]: { status: 'ok', listing } }))
      } catch (error) {
        setFolders((prev) => ({ ...prev, [path]: { status: 'error', message: (error as Error).message } }))
      }
    },
    [sessionId],
  )

  // 열 때·↻: 기준 폴더와 펼친 폴더를 다시 받는다
  useEffect(() => {
    for (const path of ['', ...expandedRef.current]) void loadFolder(path)
  }, [loadFolder, reloadId])

  // 고른 파일 받기 (그림·PDF·동영상·소리는 img·iframe·video·audio 가 직접 받는다). ↻ 로 같은 파일을 다시 받는 동안은 앞 내용을 둔다
  useEffect(() => {
    if (!selectedPath || isRawOnlyKind(previewKindOf(selectedPath))) return
    const controller = new AbortController()
    fetchJson<WorkspaceFile>(apiUrl(sessionId, 'file', { path: selectedPath }), controller.signal).then(
      (file) => {
        setFileState({ path: selectedPath, status: 'ok', file })
        // 편집 중인 파일을 다시 받았으면(↻·충돌 뒤 Reload — 저장 안 한 편집은 버리기로 한 뒤다) 편집기 글도 바꾼다
        if (file.kind === 'text' && editingPathRef.current === selectedPath) editorRef.current?.setText(file.text)
        // 다시 읽은 파일이 줄었으면 고른 범위를 자른다 (글이 아니게 됐으면 뺀다)
        setLineRanges((prev) => {
          const range = prev[selectedPath]
          if (!range) return prev
          const clamped = file.kind === 'text' ? clampLineRange(range, lineCountOf(file.text)) : null
          if (clamped === range) return prev
          const next = { ...prev }
          if (clamped) next[selectedPath] = clamped
          else delete next[selectedPath]
          return next
        })
      },
      (error: Error) => error.name !== 'AbortError' && setFileState({ path: selectedPath, status: 'error', message: error.message }),
    )
    return () => controller.abort()
  }, [sessionId, selectedPath, reloadId])
  const shownFile = fileState && fileState.path === selectedPath ? fileState : null

  // 변경 목록: 열 때(개수를 탭에 보이려고 Files 쪽을 보고 있어도)·↻. 다시 받는 동안은 앞 목록을 둔다
  useEffect(() => {
    const controller = new AbortController()
    setChangesState((prev) => (prev.status === 'ok' ? prev : { status: 'loading' }))
    fetchJson<WorkspaceChanges>(apiUrl(sessionId, 'changes', {}), controller.signal).then(
      (changes) => setChangesState({ status: 'ok', changes }),
      (error: Error) => error.name !== 'AbortError' && setChangesState({ status: 'error', message: error.message }),
    )
    return () => controller.abort()
  }, [sessionId, reloadId, changesReloadId])

  // 고른 변경 파일의 diff (Changes 를 보고 있을 때만). 다시 받은 diff 의 줄 수가 줄었으면 고른 범위를 자른다
  useEffect(() => {
    if (sideMode !== 'changes' || !selectedChange) return
    const controller = new AbortController()
    fetchJson<WorkspaceDiff>(apiUrl(sessionId, 'changes/diff', { path: selectedChange }), controller.signal).then(
      (diff) => {
        setDiffState({ path: selectedChange, status: 'ok', diff })
        const rowCount = diffRowsOf(diff.hunks).length
        setDiffRanges((prev) => {
          const range = prev[selectedChange]
          if (!range) return prev
          const clamped = clampLineRange(range, rowCount)
          if (clamped === range) return prev
          const next = { ...prev }
          if (clamped && rowCount > 0) next[selectedChange] = clamped
          else delete next[selectedChange]
          return next
        })
      },
      (error: Error) => error.name !== 'AbortError' && setDiffState({ path: selectedChange, status: 'error', message: error.message }),
    )
    return () => controller.abort()
  }, [sessionId, sideMode, selectedChange, reloadId, changesReloadId])
  const shownDiff = diffState && diffState.path === selectedChange ? diffState : null
  const diffRows = useMemo(() => (shownDiff?.status === 'ok' ? diffRowsOf(shownDiff.diff.hunks) : []), [shownDiff])
  const diffRange = selectedChange ? (diffRanges[selectedChange] ?? null) : null

  const changeDiffRange = useCallback(
    (range: LineRange | null) => {
      if (!selectedChange) return
      setDiffRanges((prev) => {
        const next = { ...prev }
        if (range) next[selectedChange] = range
        else delete next[selectedChange]
        return next
      })
    },
    [selectedChange],
  )
  const lineRange = selectedPath ? (lineRanges[selectedPath] ?? null) : null

  const changeLineRange = useCallback(
    (range: LineRange | null) => {
      if (!selectedPath) return
      setLineRanges((prev) => {
        const next = { ...prev }
        if (range) next[selectedPath] = range
        else delete next[selectedPath]
        return next
      })
    },
    [selectedPath],
  )

  // Ctrl+P (맥 Meta+P): Files 탭이 열려 있고 모달이 없을 때만 브라우저 인쇄 대신 빠른 찾기. 한글 자판에서도 되게 code 로도 본다.
  // Ctrl+F·Ctrl+Shift+F 도 같은 조건 (onFindKeyRef). 편집기 안 Ctrl+F 는 편집기 키맵이 먼저 받아 defaultPrevented 다
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.defaultPrevented || document.querySelector('.modal-overlay')) return
      const key = event.key.toLowerCase()
      if (event.code === 'KeyF' || key === 'f') {
        onFindKeyRef.current(event)
        return
      }
      if (!(event.code === 'KeyP' || key === 'p') || event.shiftKey) return
      event.preventDefault()
      setFindFocusId((id) => id + 1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const rows = useMemo(() => treeRows(folders, expanded), [folders, expanded])

  useEffect(() => {
    if (!revealPath) return
    const tree = treeRef.current
    const row = tree?.querySelector<HTMLElement>(`[data-path="${CSS.escape(revealPath)}"]`)
    if (!tree || !row) return
    // scrollIntoView 는 overflow hidden 인 조상(패널)까지 움직여서 트리만 스크롤한다
    if (row.offsetTop < tree.scrollTop || row.offsetTop + row.offsetHeight > tree.scrollTop + tree.clientHeight) {
      tree.scrollTop = row.offsetTop - tree.clientHeight / 2
    }
    setRevealPath(null)
  }, [rows, revealPath])

  function toggleFolder(path: string) {
    const next = new Set(expanded)
    if (next.has(path)) {
      next.delete(path)
    } else {
      next.add(path)
      if (folders[path]?.status !== 'ok') void loadFolder(path)
    }
    setExpanded(next)
  }

  function openFile(path: string) {
    if (path !== selectedPath) setEditingPath(null)
    setSelectedPath(path)
    setIsViewing(true)
  }

  /** 다른 파일·Changes·↻ 로 편집기 글이 바뀌거나 사라지기 전에: 저장 안 한 편집이 있으면 버릴지 묻고 버리기로 했을 때만 */
  function guardEdit(run: () => void) {
    whenLeavingAllowed(run)
  }

  /** 빠른 찾기로 고른 파일: 조상 폴더를 펼치고(안 받은 것은 받고) 고른 뒤 트리에서 보이게 한다 */
  function revealFile(path: string) {
    const next = new Set(expanded)
    for (const folder of ancestorFolders(path)) {
      next.add(folder)
      if (folders[folder]?.status !== 'ok') void loadFolder(folder)
    }
    setExpanded(next)
    openFile(path)
    setRevealPath(path)
  }

  function openChange(path: string) {
    setSelectedChange(path)
    setIsViewing(true)
  }

  /** diff 의 Open in Files: Files 쪽으로 바꿔 그 파일을 연다 (트리를 펼쳐 보이게) */
  function openInFiles(path: string) {
    setSideMode('files')
    revealFile(path)
  }

  const isChanges = sideMode === 'changes'
  const isHistory = sideMode === 'history'
  /** 오른쪽이 파일 보기인 쪽 (Files·Search) */
  const isFileSide = !isChanges && !isHistory
  const backLabel = isChanges ? 'Back to changes' : isHistory ? 'Back to commit' : sideMode === 'search' ? 'Back to search' : 'Back to files'
  const textFile = isFileSide && shownFile?.status === 'ok' && shownFile.file.kind === 'text' ? shownFile.file : null
  const isEditing = textFile !== null && editingPath !== null && editingPath === selectedPath
  /** 문서 미리보기의 그림 주소·파일 링크. 링크는 그때의 openInFiles 를 ref 로 부른다 (links 를 바꾸지 않아 글을 다시 그리지 않게) */
  const openDocFileRef = useRef<(path: string) => void>(() => {})
  openDocFileRef.current = (path) => guardEdit(() => openInFiles(path))
  const docLinks = useMemo<DocLinks | null>(() => {
    if (!selectedPath) return null
    const filePath = selectedPath
    return {
      imageUrl: (src) => {
        const target = docImageTarget(filePath, src)
        if (!target) return null
        return 'url' in target ? target.url : `${apiUrl(sessionId, 'file/raw', { path: target.path })}&v=${reloadId}`
      },
      openFile: (href) => {
        const path = resolveDocPath(filePath, href)
        if (path) openDocFileRef.current(path)
      },
    }
  }, [sessionId, selectedPath, reloadId])
  /** md 글 파일을 문서 미리보기로 보는 중 (편집 중이면 편집기). 줄 번호가 없어 줄 고르기·Ctrl+F 찾기 막대를 쓰지 않는다 */
  const isMarkdownPreview = textFile !== null && !isEditing && !isMarkdownSource && isMarkdownPath(selectedPath)
  const previewKind = previewKindOf(selectedPath)
  /** 미리보기 ↔ 원본 전환이 있는 SVG·HTML·csv (md 는 위 isMarkdownPreview) */
  const sourceKind = hasSourceView(previewKind) ? previewKind : null
  /** SVG 그림·HTML 문서·csv 표로 보는 중 (글을 받기 전에도). md 미리보기처럼 줄이 없다 */
  const isRenderedPreview = isFileSide && sourceKind !== null && !isEditing && !sourceViews[sourceKind]
  /** 위 막대 미리보기 ↔ 원본 전환 (md·SVG·HTML·csv). 원본 여부는 종류마다 따로 기억한다 */
  const isSourceShown = sourceKind ? sourceViews[sourceKind] : isMarkdownSource
  const toggleSourceView = () =>
    sourceKind ? setSourceViews((previous) => ({ ...previous, [sourceKind]: !previous[sourceKind] })) : setIsMarkdownSource((previous) => !previous)
  /** 편집을 막는 이유 (서버가 파일마다 준다. 필드가 없는 옛 서버는 저장 API 도 없다) */
  const editBlock = textFile ? (textFile.editBlockReason === undefined ? 'The server needs a restart to support editing' : textFile.editBlockReason) : null
  /** 위 막대가 가리키는 파일과 공유할 줄 (Changes 면 고른 diff 줄의 새 파일 줄 번호, 편집 중이면 누를 때 편집기에서 고른 줄) */
  const shownPath = isChanges ? selectedChange : isHistory ? null : selectedPath
  const shownRange = isChanges ? diffLineRange(diffRows, diffRange) : isEditing || isHistory || isMarkdownPreview || isRenderedPreview ? null : lineRange
  /** 경로 표시줄의 파일. History 면 고른 커밋의 파일이고 Add to chat·Copy path 는 없다 (지난 커밋의 줄 번호라 위치로 공유하지 않는다) */
  const navPath = isHistory ? (history.selectedHash ? history.selectedFile : null) : shownPath
  /** Changes 에서 고른 파일이 지운·없어진 것 — Copy file 을 막는다 */
  const isShownFileGone =
    isChanges && changesState.status === 'ok' && changesState.changes.kind !== 'none'
      ? changesState.changes.files.some((file) => file.path === selectedChange && !isOpenable(file.status))
      : false
  const changesKind = changesState.status === 'ok' ? changesState.changes.kind : null
  /** 파일별 히스토리를 막는 이유 (변경 목록을 받아 git 이 아님을 알 때만) */
  const fileHistoryBlock = changesKind === 'svn' ? 'available for git only' : changesKind === 'none' ? 'not a git repository' : null
  const locationRange = () => (isEditing ? (editorRef.current?.selectionLines() ?? null) : shownRange)
  const entry = selectedPath ? entryOf(folders, selectedPath) : null
  const meta = !isFileSide ? null : shownFile?.status === 'ok' ? shownFile.file : entry

  // 편집을 그만두면 ● 도 끈다. 저장 안 한 편집은 App 이 탭·세션을 바꾸기 전에 묻도록 적어 둔다 (탭이 언마운트되면 편집기 글이 사라진다)
  useEffect(() => {
    if (!isEditing) setIsDirty(false)
  }, [isEditing])
  useEffect(() => {
    setUnsavedEdit(isEditing && isDirty ? selectedPath : null)
  }, [isEditing, isDirty, selectedPath])
  useEffect(() => () => setUnsavedEdit(null), [])
  // 창 닫기·새로고침: 브라우저 기본 확인 창 (beforeunload 는 앱 안 창을 띄울 수 없다)
  useEffect(() => {
    if (!isEditing || !isDirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isEditing, isDirty])

  /**
   * 편집기 글 저장 (PUT file). 열었을 때의 hash 를 실어 보내고, 디스크 파일이 바뀌었으면(409) Overwrite·Reload·Cancel 을 고른다.
   * 저장하면 파일 정보(hash·mtime·크기)를 바꾸고 변경 목록을 다시 받는다
   */
  async function save() {
    const editor = editorRef.current
    const text = editor?.getText() ?? null
    if (!isEditing || !isDirty || !selectedPath || !textFile || !editor || text === null || isSavingRef.current) return
    const path = selectedPath
    isSavingRef.current = true
    setIsSaving(true)
    try {
      let hash = textFile.hash
      for (;;) {
        let response: Response
        try {
          response = await fetch(apiUrl(sessionId, 'file', { path }), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, hash }),
          })
        } catch {
          await alertDialog("Couldn't save the file: network error", { title: 'Save failed' })
          return
        }
        const body = (await response.json().catch(() => null)) as { message?: string; hash?: string; mtime?: string; size?: number; current?: { hash?: string } } | null
        if (response.ok && body?.hash && body.mtime && typeof body.size === 'number') {
          setFileState({ path, status: 'ok', file: { ...textFile, text, hash: body.hash, mtime: body.mtime, size: body.size } })
          editor.markSaved(text)
          setChangesReloadId((id) => id + 1)
          return
        }
        if (response.status === 409 && body?.current?.hash) {
          const choice = await choiceDialog(`${nameOf(path)} changed on disk after you opened it. Overwrite it with your version, or reload it and lose your changes?`, {
            title: 'File changed on disk',
            choices: [
              { label: 'Reload', value: 'reload' },
              { label: 'Overwrite', value: 'overwrite', isDanger: true },
            ],
          })
          if (choice === 'overwrite') {
            hash = body.current.hash
            continue
          }
          if (choice === 'reload') {
            setUnsavedEdit(null)
            setReloadId((id) => id + 1)
          }
          return
        }
        await alertDialog(`Couldn't save the file: ${body?.message ?? `HTTP ${response.status}`}`, { title: 'Save failed' })
        return
      }
    } finally {
      isSavingRef.current = false
      setIsSaving(false)
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save

  // Ctrl+S (맥 Cmd+S): 편집 중이고 포커스가 Files 탭 안(또는 아무 데도 없음)일 때 브라우저 저장 창 대신 저장. 편집기 안은 편집기 키맵이 먼저 받는다
  useEffect(() => {
    if (!isEditing) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const isSKey = event.code === 'KeyS' || event.key.toLowerCase() === 's'
      if (!isSKey || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.defaultPrevented) return
      const active = document.activeElement
      if (document.querySelector('.modal-overlay') || !(active === document.body || (active && wsRef.current?.contains(active)))) return
      event.preventDefault()
      void saveRef.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isEditing])

  function toggleEdit() {
    if (!isEditing) {
      setEditingPath(selectedPath)
      return
    }
    guardEdit(() => setEditingPath(null))
  }

  /**
   * Ctrl+F: 글 파일을 보고 있으면 코드 보기 찾기 막대(편집 중이면 편집기 찾기 패널), 아니면 브라우저 찾기 그대로 (diff·트리).
   * Ctrl+Shift+F: Search 로 바꿔 입력칸에 포커스. 코드·diff·편집기에서 한 줄 글자를 골라 두었으면 그 글로 바로 찾는다
   */
  const onFindKeyRef = useRef<(event: globalThis.KeyboardEvent) => void>(() => {})
  onFindKeyRef.current = (event) => {
    if (!event.shiftKey) {
      if (!textFile || isMarkdownPreview || isRenderedPreview) return
      event.preventDefault()
      setIsViewing(true)
      if (isEditing) editorRef.current?.openSearch()
      else setCodeFind((previous) => ({ ...previous, isOpen: true, focusId: previous.focusId + 1 }))
      return
    }
    event.preventDefault()
    const selection = document.getSelection()
    const selected = isEditing
      ? (editorRef.current?.selectedText() ?? '')
      : selection && !selection.isCollapsed && selection.anchorNode && viewRef.current?.contains(selection.anchorNode)
        ? selection.toString()
        : ''
    setSideMode('search')
    setIsViewing(false)
    setSearchFocus((previous) => ({ id: (previous?.id ?? 0) + 1, text: selectionQuery(selected, search.isRegex) }))
  }

  /** Search 결과 줄: 그 파일을 열고 그 줄을 골라 두고(Add to chat 바로 가능) 그 줄로 스크롤한다. 편집 중인 그 파일이면 편집기에서 그 줄로 */
  function openMatch(path: string, line: number) {
    if (isEditing && path === selectedPath) {
      setOpenedMatch({ path, line, stamp: Date.now() })
      editorRef.current?.revealLine(line)
      setIsViewing(true)
      return
    }
    const open = () => {
      setOpenedMatch({ path, line, stamp: Date.now() })
      // 미리보기에는 줄이 없어 그 줄을 보이게 원본으로 바꾼다
      if (isMarkdownPath(path)) setIsMarkdownSource(true)
      const kind = previewKindOf(path)
      if (hasSourceView(kind)) setSourceViews((previous) => ({ ...previous, [kind]: true }))
      openFile(path)
      setLineRanges((previous) => ({ ...previous, [path]: { start: line, end: line } }))
    }
    if (path === selectedPath) open()
    else guardEdit(open)
  }
  /**
   * 대화 속 경로(App 의 openRequest): Files 쪽으로 바꾸고 조상 폴더(폴더면 그 폴더까지)를 펼쳐 트리에서 보이게 한다.
   * 파일은 열고, 줄이 있으면 Search 결과 줄처럼 그 줄을 골라 스크롤한다. '' 은 cwd 자신이라 트리만 보인다. 편집 중이면 버릴지 먼저 묻는다
   */
  function openRequested(request: FilesOpenRequest) {
    if (isEditing && request.path !== selectedPath) {
      guardEdit(() => openRequested(request))
      return
    }
    setSideMode('files')
    if (request.path === '') {
      setIsViewing(false)
      return
    }
    const next = new Set(expanded)
    for (const folder of request.isDirectory ? [...ancestorFolders(request.path), request.path] : ancestorFolders(request.path)) {
      next.add(folder)
      if (folders[folder]?.status !== 'ok') void loadFolder(folder)
    }
    setExpanded(next)
    setRevealPath(request.path)
    if (request.isDirectory) setIsViewing(false)
    else if (request.line !== null) openMatch(request.path, request.line)
    else openFile(request.path)
  }
  const openRequestedRef = useRef(openRequested)
  openRequestedRef.current = openRequested
  useEffect(() => {
    if (!openRequest) return
    onOpenRequestHandled()
    openRequestedRef.current(openRequest)
  }, [openRequest, onOpenRequestHandled])

  /** 위 막대 History: 고른 파일을 바꾼 커밋만 History 쪽에서 본다 (편집 중이면 버릴지 묻고 편집을 그만둔다 — 편집기가 사라진다) */
  function openFileHistory(path: string) {
    guardEdit(() => {
      setEditingPath(null)
      setHistory((previous) => (previous.filterPath === path ? previous : { ...previous, filterPath: path, selectedHash: null, selectedFile: null }))
      setSideMode('history')
      setIsViewing(false)
    })
  }

  /** 트리 줄 메뉴 항목: 위 막대와 같은 동작·막는 조건 (다른 파일로 바뀌는 것은 저장 안 한 편집 확인 뒤) */
  function treeMenuItems(kind: 'file' | 'dir', path: string): ContextMenuItem[] {
    const bridge = shareBridge()
    const item = (entry: Exclude<TreeMenuEntry, 'separator'>): ContextMenuItem => {
      switch (entry) {
        case 'open':
          return { label: 'Open', onSelect: () => (path === selectedPath ? openFile(path) : guardEdit(() => openFile(path))) }
        case 'add-to-chat':
          return {
            label: 'Add to chat',
            isDisabled: addToChatBlockReason !== null,
            title: addToChatBlockReason ? `Can't add to chat: ${addToChatBlockReason}` : `Add to chat: ${path}`,
            onSelect: () => onAddToChat(chatLocationText(path, null)),
          }
        case 'copy-path':
          return { label: 'Copy path', title: path, onSelect: () => void copyOrAlert(path) }
        case 'copy-full-path':
          return { label: 'Copy full path', title: fullPathOf(cwd, path), onSelect: () => void copyOrAlert(fullPathOf(cwd, path)) }
        case 'copy-file':
          return { label: 'Copy file', title: 'Copy the file to paste it in Explorer or a messenger', onSelect: () => void copyFileToClipboard(sessionId, path) }
        case 'download':
          return { label: 'Download', title: `Download ${nameOf(path)}`, onSelect: () => startDownload(downloadUrl(sessionId, path), nameOf(path)) }
        case 'share':
          return {
            label: 'Share…',
            title: `Share ${nameOf(path)} to another app`,
            onSelect: () => bridge?.share(absoluteDownloadUrl(window.location.origin, sessionId, path), nameOf(path)),
          }
        case 'open-in-chrome':
          return { label: 'Open in Chrome', title: `Open in Chrome: ${fullPathOf(cwd, path)}`, onSelect: () => void openInChrome(sessionId, path) }
        case 'history':
          return {
            label: 'History',
            isDisabled: fileHistoryBlock !== null,
            title: fileHistoryBlock ? `Can't show history: ${fileHistoryBlock}` : `History of ${path}`,
            onSelect: () => openFileHistory(path),
          }
        case 'reveal':
          return { label: 'Show in folder', title: `Show in Explorer: ${fullPathOf(cwd, path)}`, onSelect: () => void revealInExplorer(sessionId, path) }
      }
    }
    return treeMenuEntries({ kind, path, isLocal, hasShareBridge: bridge !== null }).map((entry) => (entry === 'separator' ? entry : item(entry)))
  }

  const closeCodeFind = useCallback(() => setCodeFind((previous) => ({ ...previous, isOpen: false })), [])
  const changeCodeFind = useCallback(
    (query: string, isCaseSensitive: boolean) =>
      setCodeFind((previous) => (previous.query === query && previous.isCaseSensitive === isCaseSensitive ? previous : { ...previous, query, isCaseSensitive })),
    [],
  )

  return (
    <div className={`ws${isViewing ? ' is-viewing' : ''}${isEditing ? ' is-editing' : ''}${sideMode === 'files' && !selectedPath ? ' is-tree-only' : ''}`} ref={wsRef}>
      <div className="ws-toolbar">
        <button
          type="button"
          className="ws-back"
          onClick={() => setIsViewing(false)}
          title={backLabel}
          aria-label={backLabel}
        >
          ←
        </button>
        <QuickFind sessionId={sessionId} focusId={findFocusId} onOpen={(path) => (path === selectedPath && isFileSide ? openInFiles(path) : guardEdit(() => openInFiles(path)))} />
        {/* 좁으면 폴더 부분만 말줄임되고 파일 이름은 남는다 */}
        <nav
          className="ws-path"
          aria-label="Path"
          title={
            navPath
              ? [cwd.replace(/[\\/]+$/, ''), ...navPath.split('/')].join('\\') + (isHistory && history.selectedHash ? ` at ${history.selectedHash.slice(0, 7)}` : '')
              : cwd
          }
        >
          <span className="ws-path-dir">{[rootName, ...(navPath?.split('/').slice(0, -1) ?? [])].join(' / ')}</span>
          {navPath && (
            <>
              <span className="ws-path-sep" aria-hidden="true">
                /
              </span>
              {isEditing && isDirty && (
                <span className="ws-dirty" title="Unsaved changes" aria-label="Unsaved changes">
                  ●
                </span>
              )}
              <FileName name={nameOf(navPath)} className="ws-path-name" />
              {shownRange && <span className="ws-path-lines">{locationText('', shownRange)}</span>}
            </>
          )}
        </nav>
        {meta && (
          <span className="ws-meta" title={formatDateTime(meta.mtime)}>
            {formatSize(meta.size)} · {formatAgo(meta.mtime, Date.now())}
            {shownFile?.status === 'ok' && shownFile.file.kind === 'text' && shownFile.file.encoding === 'euc-kr' && ' · EUC-KR'}
          </span>
        )}
        {isEditing && (
          <button type="button" className="ws-save" disabled={!isDirty || isSaving} onClick={() => void save()} title="Save (Ctrl+S)">
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        )}
        {textFile && !isEditing && (isMarkdownPath(selectedPath) || sourceKind !== null) && (
          <button
            type="button"
            className="ws-md-toggle"
            onClick={toggleSourceView}
            title={isSourceShown ? 'Show preview' : 'Show source'}
            aria-label={isSourceShown ? 'Show preview' : 'Show source'}
          >
            {isSourceShown ? <PreviewIcon /> : <SourceIcon />}
          </button>
        )}
        {textFile && (
          <button
            type="button"
            className={`ws-edit${isEditing ? ' on' : ''}`}
            disabled={!isEditing && editBlock !== null}
            aria-pressed={isEditing}
            onClick={toggleEdit}
            title={isEditing ? 'Stop editing' : editBlock ? `Can't edit: ${editBlock}` : 'Edit'}
            aria-label={isEditing ? 'Stop editing' : 'Edit'}
          >
            <PencilIcon />
          </button>
        )}
        {isFileSide && selectedPath && (
          <button
            type="button"
            className="ws-file-history"
            disabled={fileHistoryBlock !== null}
            onClick={() => openFileHistory(selectedPath)}
            title={fileHistoryBlock ? `Can't show history: ${fileHistoryBlock}` : `History of ${selectedPath}`}
            aria-label="File history"
          >
            <HistoryIcon />
          </button>
        )}
        {shownPath && (
          <>
            <button
              type="button"
              className="ws-add-chat"
              disabled={addToChatBlockReason !== null}
              onClick={() => onAddToChat(chatLocationText(shownPath, locationRange()))}
              title={
                addToChatBlockReason
                  ? `Can't add to chat: ${addToChatBlockReason}`
                  : isEditing
                    ? `Add to chat: ${shownPath} (with the selected lines)`
                    : `Add to chat: ${locationText(shownPath, shownRange)}`
              }
              aria-label="Add to chat"
            >
              <AddToChatIcon />
            </button>
            <CopyMenu
              label="Copy"
              items={[
                {
                  label: 'Copy path',
                  title: isEditing ? `${shownPath} (with the selected lines)` : locationText(shownPath, shownRange),
                  copy: () => copyText(locationText(shownPath, locationRange())),
                },
                { label: 'Copy full path', title: fullPathOf(cwd, shownPath), copy: () => copyText(fullPathOf(cwd, shownPath)) },
                ...(isLocal
                  ? [
                      {
                        label: 'Copy file',
                        title: isShownFileGone ? 'The file is gone from the working copy' : 'Copy the file to paste it in Explorer or a messenger',
                        isDisabled: isShownFileGone,
                        copy: () => copyFileToClipboard(sessionId, shownPath),
                      },
                    ]
                  : []),
                {
                  label: 'Download',
                  title: isShownFileGone ? 'The file is gone from the working copy' : `Download ${nameOf(shownPath)}`,
                  isDisabled: isShownFileGone,
                  copy: async () => {
                    startDownload(downloadUrl(sessionId, shownPath), nameOf(shownPath))
                    return true
                  },
                },
                ...(shareBridge()
                  ? [
                      {
                        label: 'Share…',
                        title: isShownFileGone ? 'The file is gone from the working copy' : `Share ${nameOf(shownPath)} to another app`,
                        isDisabled: isShownFileGone,
                        copy: async () => {
                          const bridge = shareBridge()
                          if (!bridge) return false
                          bridge.share(absoluteDownloadUrl(window.location.origin, sessionId, shownPath), nameOf(shownPath))
                          return true
                        },
                      },
                    ]
                  : []),
              ]}
            />
            {isLocal && previewKind === 'html' && isFileSide && (
              <button
                type="button"
                className="ws-open-chrome"
                onClick={() => void openInChrome(sessionId, shownPath)}
                title={`Open in Chrome: ${fullPathOf(cwd, shownPath)}`}
                aria-label="Open in Chrome"
              >
                <OpenExternalIcon />
              </button>
            )}
            {isLocal && (
              <button
                type="button"
                className="ws-reveal"
                disabled={isShownFileGone}
                onClick={() => void revealInExplorer(sessionId, shownPath)}
                title={isShownFileGone ? 'The file is gone from the working copy' : `Show in Explorer: ${fullPathOf(cwd, shownPath)}`}
                aria-label="Show in folder"
              >
                <FolderIcon />
              </button>
            )}
          </>
        )}
        <button type="button" className="ws-reload" onClick={() => guardEdit(() => setReloadId((id) => id + 1))} title="Reload" aria-label="Reload">
          ↻
        </button>
      </div>
      <div className="ws-body">
        {/* aside 가 아니다: style.css 의 aside 규칙(왼쪽 목록)이 걸린다 */}
        <div className="ws-side">
          <div className="ws-side-tabs" role="tablist" aria-label="Side panel">
            <button type="button" role="tab" aria-selected={sideMode === 'files'} className={sideMode === 'files' ? 'on' : ''} onClick={() => setSideMode('files')}>
              Files
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isChanges}
              className={isChanges ? 'on' : ''}
              onClick={() =>
                !isChanges &&
                guardEdit(() => {
                  setEditingPath(null)
                  setSideMode('changes')
                })
              }
            >
              <span className="ws-side-label">Changes</span>
              {changesState.status === 'ok' && changesState.changes.kind !== 'none' && changesState.changes.files.length > 0 && (
                <span className="ws-count">{changesState.changes.files.length.toLocaleString('en')}{changesState.changes.isTruncated ? '+' : ''}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sideMode === 'search'}
              className={`ws-side-search${sideMode === 'search' ? ' on' : ''}`}
              onClick={() => setSideMode('search')}
              title="Search (Ctrl+Shift+F)"
              aria-label="Search"
            >
              <SearchSideIcon />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isHistory}
              className={`ws-side-search${isHistory ? ' on' : ''}`}
              onClick={() =>
                !isHistory &&
                guardEdit(() => {
                  setEditingPath(null)
                  setSideMode('history')
                })
              }
              title="History"
              aria-label="History"
            >
              <HistoryIcon />
            </button>
          </div>
          {isChanges ? (
            <ChangesList state={changesState} selectedPath={selectedChange} onOpen={openChange} onReload={() => setChangesReloadId((id) => id + 1)} />
          ) : isHistory ? (
            <HistoryPanel
              sessionId={sessionId}
              state={history}
              onStateChange={setHistory}
              reloadId={reloadId}
              branch={changesState.status === 'ok' && changesState.changes.kind === 'git' ? changesState.changes.branch : null}
              addToChatBlockReason={addToChatBlockReason}
              onAddToChat={onAddToChat}
              onOpenFile={(path) => {
                setHistory((previous) => ({ ...previous, selectedFile: path }))
                setIsViewing(true)
              }}
            />
          ) : sideMode === 'search' ? (
            <SearchPanel
              sessionId={sessionId}
              state={search}
              onStateChange={setSearch}
              focusRequest={searchFocus}
              onFocusRequestHandled={() => setSearchFocus(null)}
              openedMatch={openedMatch}
              onOpenMatch={openMatch}
            />
          ) : (
          <div className="ws-tree" ref={treeRef} role="tree" aria-label="Files">
            {rows.map((row) =>
              row.kind === 'entry' ? (
                <button
                  key={row.path}
                  type="button"
                  role="treeitem"
                  aria-expanded={row.entry.kind === 'dir' ? row.isExpanded : undefined}
                  aria-selected={row.path === selectedPath}
                  data-path={row.path}
                  className={`ws-row${row.path === selectedPath ? ' selected' : ''}${treeMenu && sideMode === 'files' && treeMenu.path === row.path ? ' is-context' : ''}`}
                  style={{ '--depth': row.depth } as CSSProperties}
                  title={row.path}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    // 마우스 우클릭 뒤 바로 그 줄을 누르는 것은 막지 않는다 (contextmenu 는 PointerEvent 라 pointerType 이 있다)
                    if ((event.nativeEvent as PointerEvent).pointerType !== 'mouse') contextMenuAtRef.current = performance.now()
                    // 키보드(Shift+F10·메뉴 키)는 좌표가 0 이라 줄 아래에 띄운다
                    const rect = event.currentTarget.getBoundingClientRect()
                    const isKeyboard = event.clientX === 0 && event.clientY === 0
                    setTreeMenu({
                      path: row.path,
                      kind: row.entry.kind === 'dir' ? 'dir' : 'file',
                      x: isKeyboard ? rect.left + 16 : event.clientX,
                      y: isKeyboard ? rect.bottom : event.clientY,
                    })
                  }}
                  onClick={() => {
                    if (performance.now() - contextMenuAtRef.current < LONG_PRESS_CLICK_GUARD_MS) return
                    if (row.entry.kind === 'dir') toggleFolder(row.path)
                    else if (row.path === selectedPath) openFile(row.path)
                    else guardEdit(() => openFile(row.path))
                  }}
                >
                  <span className="ws-chevron" aria-hidden="true">
                    {row.entry.kind === 'dir' ? (row.isExpanded ? '▾' : '▸') : ''}
                  </span>
                  {/* 폴더 아이콘(파일은 같은 폭 빈칸 — 이름 열이 맞는다) */}
                  <span className="ws-kind-icon" aria-hidden="true">
                    {row.entry.kind === 'dir' && <TreeFolderIcon isOpen={row.isExpanded} />}
                  </span>
                  {row.entry.kind === 'dir' ? <span className="ws-row-name">{row.entry.name}</span> : <FileName name={row.entry.name} className="ws-row-name" />}
                </button>
              ) : (
                <div
                  key={row.key}
                  className={`ws-note ${row.note}`}
                  style={{ '--depth': row.depth } as CSSProperties}
                  title={row.note === 'hidden' ? 'Hidden: .git, .svn, node_modules, dist, build and similar folders, and links that point outside' : undefined}
                >
                  {row.text}
                </div>
              ),
            )}
          </div>
          )}
          {treeMenu && sideMode === 'files' && (
            <ContextMenu
              key={`${treeMenu.path}|${treeMenu.x}|${treeMenu.y}`}
              x={treeMenu.x}
              y={treeMenu.y}
              label={nameOf(treeMenu.path)}
              items={treeMenuItems(treeMenu.kind, treeMenu.path)}
              onClose={() => setTreeMenu(null)}
            />
          )}
        </div>
        <section className="ws-view" ref={viewRef}>
          {isChanges ? (
            <ChangeView
              path={selectedChange}
              state={shownDiff}
              rows={diffRows}
              range={diffRange}
              onRangeChange={changeDiffRange}
              onOpenInFiles={openInFiles}
            />
          ) : isHistory ? (
            <CommitDiffView sessionId={sessionId} hash={history.selectedHash} path={history.selectedHash ? history.selectedFile : null} reloadId={reloadId} />
          ) : (
            <FileView
              sessionId={sessionId}
              path={selectedPath}
              state={shownFile}
              reloadId={reloadId}
              lineRange={lineRange}
              onLineRangeChange={changeLineRange}
              revealLine={openedMatch && openedMatch.path === selectedPath ? openedMatch : null}
              find={codeFind}
              onFindChange={changeCodeFind}
              onFindClose={closeCodeFind}
              editor={isEditing ? { ref: editorRef, onDirtyChange: setIsDirty, onSave: () => void saveRef.current() } : null}
              markdown={isMarkdownPreview ? docLinks : null}
              isRenderedPreview={isRenderedPreview}
            />
          )}
        </section>
      </div>
    </div>
  )
}

/** 트리에 받아 둔 그 파일의 목록 항목 (그림·받기 전 크기·시각용) */
function entryOf(folders: Record<string, FolderState>, path: string): WorkspaceEntry | null {
  const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const state = folders[parent]
  return state?.status === 'ok' ? (state.listing.entries.find((entry) => entry.name === nameOf(path)) ?? null) : null
}

/**
 * 변경 목록 (Changes): 머리줄(git · 브랜치 / SVN · ↻. 개수는 탭 배지) + 상태 글자·이름·폴더 줄. 받는 중·실패·형상관리 없음·명령 실패·변경 없음은 회색 한 줄
 */
/** 서버가 이 PC 의 클립보드에 그 파일을 넣는다 (탐색기 Ctrl+C 와 같은 파일 목록). 실패하면 서버 문구를 창으로 보이고 false */
async function copyFileToClipboard(sessionId: string, path: string): Promise<boolean> {
  let response: Response
  try {
    response = await fetch(apiUrl(sessionId, 'file/copy', { path }), { method: 'POST' })
  } catch {
    await alertDialog("Couldn't copy the file: network error", { title: 'Copy failed' })
    return false
  }
  if (response.ok) return true
  const body = (await response.json().catch(() => null)) as { message?: string } | null
  // 재시작 전 옛 서버는 이 경로가 없어 JSON 이 아닌 404 다
  const reason = body?.message ?? (response.status === 404 ? 'the server needs a restart to support this' : `HTTP ${response.status}`)
  await alertDialog(`Couldn't copy the file: ${reason}`, { title: 'Copy failed' })
  return false
}

/** 클립보드에 글을 넣고, 못 넣으면 그 글을 알림 창으로 보인다 (트리 메뉴는 ✓·✕ 를 보일 버튼이 없다) */
async function copyOrAlert(text: string): Promise<void> {
  if (!(await copyText(text))) await alertDialog(`Couldn't copy:
${text}`, { title: 'Copy failed' })
}

/** 서버가 이 PC 의 탐색기를 그 파일을 고른 채 연다. 실패하면 서버 문구를 창으로 보인다 */
async function revealInExplorer(sessionId: string, path: string): Promise<void> {
  let response: Response
  try {
    response = await fetch(apiUrl(sessionId, 'file/reveal', { path }), { method: 'POST' })
  } catch {
    await alertDialog("Couldn't open the folder: network error", { title: 'Show in folder' })
    return
  }
  if (response.ok) return
  const body = (await response.json().catch(() => null)) as { message?: string } | null
  // 재시작 전 옛 서버는 이 경로가 없어 JSON 이 아닌 404 다
  const reason = body?.message ?? (response.status === 404 ? 'the server needs a restart to support this' : `HTTP ${response.status}`)
  await alertDialog(`Couldn't open the folder: ${reason}`, { title: 'Show in folder' })
}

function ChangesList({ state, selectedPath, onOpen, onReload }: { state: ChangesState; selectedPath: string | null; onOpen: (path: string) => void; onReload: () => void }) {
  const changes = state.status === 'ok' ? state.changes : null
  const files: ChangedFile[] = changes && changes.kind !== 'none' ? changes.files : []
  const note =
    state.status === 'loading'
      ? 'Loading…'
      : state.status === 'error'
        ? `Couldn't list changes: ${state.message}`
        : changes?.kind === 'none'
          ? 'Not a git or SVN working copy'
          : changes?.error
            ? changes.error
            : files.length === 0
              ? 'No changes'
              : null
  const isError = state.status === 'error' || (changes?.kind !== 'none' && Boolean(changes?.error))
  return (
    <div className="ws-changes">
      <div className="ws-changes-head">
        <span className="ws-vcs" title={changes && changes.kind !== 'none' && changes.branch ? `Branch ${changes.branch}` : undefined}>
          {changes && changes.kind !== 'none' ? (changes.kind === 'git' ? 'git' : 'SVN') : ''}
          {changes && changes.kind !== 'none' && changes.branch && <span className="ws-branch"> · {changes.branch}</span>}
        </span>
        <button type="button" className="ws-changes-reload" onClick={onReload} title="Refresh changes" aria-label="Refresh changes">
          ↻
        </button>
      </div>
      <div className="ws-change-list" role="listbox" aria-label="Changes">
        {files.map((file) => {
          const slash = file.path.lastIndexOf('/')
          const title = `${STATUS_LABELS[file.status]}: ${file.path}${file.oldPath ? ` (from ${file.oldPath})` : ''}`
          return (
            <button
              key={file.path}
              type="button"
              role="option"
              aria-selected={file.path === selectedPath}
              className={`ws-change${file.path === selectedPath ? ' selected' : ''}`}
              title={title}
              onClick={() => onOpen(file.path)}
            >
              <span className={`ws-change-letter ${file.status}`} aria-label={STATUS_LABELS[file.status]}>
                {STATUS_LETTERS[file.status]}
              </span>
              <FileName name={file.path.slice(slash + 1)} className={`ws-change-name${file.status === 'deleted' || file.status === 'missing' ? ' is-gone' : ''}`} />
              {slash > 0 && <span className="ws-change-dir">{file.path.slice(0, slash)}</span>}
            </button>
          )
        })}
        {note && <div className={`ws-note${isError ? ' error' : ''}`}>{note}</div>}
        {changes && changes.kind !== 'none' && changes.isTruncated && <div className="ws-note">Showing the first 2,000 changes</div>}
        {changes && changes.kind !== 'none' && changes.hiddenCount > 0 && (
          <div className="ws-note" title="Untracked files in .git, node_modules, dist, build and similar folders aren't listed">
            {changes.hiddenCount.toLocaleString('en')} untracked in hidden folders
          </div>
        )}
      </div>
    </div>
  )
}

/** Changes 의 오른쪽: 고른 변경 파일의 diff */
function ChangeView({
  path,
  state,
  rows,
  range,
  onRangeChange,
  onOpenInFiles,
}: {
  path: string | null
  state: DiffState | null
  rows: ReturnType<typeof diffRowsOf>
  range: LineRange | null
  onRangeChange: (range: LineRange | null) => void
  onOpenInFiles: (path: string) => void
}) {
  if (!path) return <p className="hint">Select a changed file to see its diff</p>
  if (!state) return <p className="hint">Loading…</p>
  if (state.status === 'error') return <p className="hint ws-error">Couldn't load the diff: {state.message}</p>
  return <DiffView key={path} diff={state.diff} rows={rows} selection={range} onSelectionChange={onRangeChange} onOpenInFiles={() => onOpenInFiles(path)} />
}

/** 돋보기 (왼쪽 칸 Search 전환) */
function SearchSideIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10.5 10.5L14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

/** 시계 (History — 왼쪽 칸 전환과 위 막대의 파일별 히스토리) */
function HistoryIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** 이 PC 의 Chrome 으로 열기: 상자 밖으로 나가는 화살표 */
function OpenExternalIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M12.5 9v3.75c0 .41-.34.75-.75.75h-8.5a.75.75 0 0 1-.75-.75v-8.5c0-.41.34-.75.75-.75H7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M9.5 2.5h4v4M13.25 2.75 7.5 8.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** 탐색기에서 보기: 폴더 */
function FolderIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d="M1.75 4.25V12.5c0 .41.34.75.75.75h11c.41 0 .75-.34.75-.75V5.75A.75.75 0 0 0 13.5 5H7.6L6.1 3.5H2.5a.75.75 0 0 0-.75.75Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}

/** 연필 (Edit) */
/** 문서 미리보기로: 눈 */
function PreviewIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="2.8" fill="none" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  )
}

/** 원본으로: 꺾쇠 괄호 */
function SourceIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M4 20h4L19 9l-4-4L4 16v4z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M13.5 6.5l4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

/**
 * 오른쪽 파일 보기. 글 파일은 CodeView(줄 고르기 포함), 편집 모드면 그 자리에 CodeEditor, md 미리보기면 MarkdownDocument.
 * 그림·SVG 미리보기·PDF·동영상·소리는 `/file/raw` 를 img·iframe·video·audio 로, docx 는 받아서 HTML 로 바꿔 iframe srcdoc 으로, xlsx·xls 는 받아서 표로 (↻ 마다 &v= 로 다시).
 * csv·tsv 는 받은 글을 표로 (원본 전환이 있다)
 */
function FileView({
  sessionId,
  path,
  state,
  reloadId,
  lineRange,
  onLineRangeChange,
  revealLine,
  find,
  onFindChange,
  onFindClose,
  editor,
  markdown,
  isRenderedPreview,
}: {
  sessionId: string
  path: string | null
  state: FileState | null
  reloadId: number
  lineRange: LineRange | null
  onLineRangeChange: (range: LineRange | null) => void
  revealLine: { line: number; stamp: number } | null
  find: CodeFindState
  onFindChange: (query: string, isCaseSensitive: boolean) => void
  onFindClose: () => void
  /** 편집 모드면 편집기에 줄 것 */
  editor: { ref: Ref<CodeEditorHandle>; onDirtyChange: (isDirty: boolean) => void; onSave: () => void } | null
  /** md 문서 미리보기면 그림·링크 처리 (아니면 null — 코드 보기) */
  markdown: DocLinks | null
  /** SVG 를 그림으로·HTML 을 문서로·csv 를 표로 (아니면 원본 코드 보기) */
  isRenderedPreview: boolean
}) {
  if (!path) return <p className="hint">Select a file to view it</p>
  const kind = previewKindOf(path)
  const rawUrl = `${apiUrl(sessionId, 'file/raw', { path })}&v=${reloadId}`
  // 글로 못 받은 SVG·HTML(1MB 초과 등)은 원본을 보일 수 없어 그림·문서로
  const isRendered = hasSourceView(kind) && (isRenderedPreview || (state?.status === 'ok' && state.file.kind !== 'text'))
  if (kind === 'image' || (kind === 'svg' && isRendered)) {
    // img 로 그려 SVG 안 스크립트는 돌지 않는다 (서버도 CSP sandbox 로 내보낸다)
    return (
      <ZoomStage steps={IMAGE_ZOOM_STEPS} resetKey={rawUrl} className="ws-image">
        {() => <img src={rawUrl} alt={nameOf(path)} draggable={false} />}
      </ZoomStage>
    )
  }
  if (kind === 'html' && isRendered) {
    // sandbox="allow-same-origin" 만 (allow-scripts·allow-forms 등 없음): 문서 스크립트가 돌지 않아 같은 출처여도 앱 API 를 못 부른다 (서버도 CSP sandbox allow-same-origin).
    // 같은 출처라야 메일 로그인한 다른 PC 에서 하위 요청에 쿠키가 붙는다. 경로가 주소에 든 raw 주소라 문서 안 상대 경로 CSS·그림·글꼴이 같은 폴더에서 불러와진다
    return (
      <div className="ws-frame">
        <iframe className="ws-html-frame" src={`${rawPathUrl(sessionId, path)}?v=${reloadId}`} sandbox="allow-same-origin" title={nameOf(path)} />
      </div>
    )
  }
  if (kind === 'pdf') {
    if (window.matchMedia(NO_PDF_FRAME_QUERY).matches) return <PdfPreview key={path} url={rawUrl} />
    return (
      <div className="ws-frame">
        <iframe src={rawUrl} title={nameOf(path)} />
      </div>
    )
  }
  if (kind === 'video') return <VideoPreview key={path} url={rawUrl} />
  if (kind === 'audio') {
    return (
      <div className="ws-media">
        <audio src={rawUrl} controls />
      </div>
    )
  }
  if (kind === 'docx') return <DocxPreview key={path} url={rawUrl} title={nameOf(path)} />
  if (kind === 'sheet') return <WorkbookPreview key={path} url={rawUrl} />
  if (kind === 'hwp') return <HwpPreview key={path} url={rawUrl} />
  if (kind === 'unsupported') return <p className="hint">No preview for this file type</p>
  if (!state) return <p className="hint">Loading…</p>
  if (state.status === 'error') return <p className="hint ws-error">Couldn't open the file: {state.message}</p>
  const { file } = state
  if (file.kind === 'binary') return <p className="hint">Binary file · {formatSize(file.size)} · No preview</p>
  if (file.kind === 'too-large') return <p className="hint">Too large to show · {formatSize(file.size)} (limit 1 MB)</p>
  // csv·tsv 표: 받아 둔 글을 해석한다 (원본 전환은 같은 글의 CodeView)
  if (kind === 'csv' && isRenderedPreview) return <DelimitedTable key={path} text={file.text} delimiter={delimiterOf(path)} />
  if (editor) return <CodeEditor key={path} ref={editor.ref} text={file.text} path={path} onDirtyChange={editor.onDirtyChange} onSave={editor.onSave} />
  if (markdown) return <MarkdownDocument key={path} text={file.text} links={markdown} />
  return (
    <CodeView
      key={path}
      text={file.text}
      language={file.language}
      selection={lineRange}
      onSelectionChange={onLineRangeChange}
      revealLine={revealLine}
      find={find}
      onFindChange={onFindChange}
      onFindClose={onFindClose}
    />
  )
}

/**
 * 파일 이름 빠른 찾기 (`GET /api/sessions/:id/find?q=`). 입력은 150ms 모아 보내고 늦게 온 앞 응답은 버린다.
 * ↑↓ 로 고르고 Enter 로 연다. Esc 는 글이 있으면 지우고 없으면 닫는다 (이벤트를 멈춰 패널이 같이 닫히지 않게)
 */
function QuickFind({ sessionId, focusId, onOpen }: { sessionId: string; focusId: number; onOpen: (path: string) => void }) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<{ query: string; data: WorkspaceFindResult | null; error: string | null } | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const trimmed = query.trim()

  useEffect(() => {
    if (focusId === 0) return
    inputRef.current?.focus()
    inputRef.current?.select()
    setIsOpen(true)
  }, [focusId])

  useEffect(() => {
    if (!trimmed) {
      setResult(null)
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      fetchJson<WorkspaceFindResult>(apiUrl(sessionId, 'find', { q: trimmed }), controller.signal).then(
        (data) => {
          setResult({ query: trimmed, data, error: null })
          setActiveIndex(0)
        },
        (error: Error) => error.name !== 'AbortError' && setResult({ query: trimmed, data: null, error: error.message }),
      )
    }, FIND_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [sessionId, trimmed])

  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const paths = result?.data?.paths ?? []

  function choose(path: string) {
    onOpen(path)
    setQuery('')
    setIsOpen(false)
    inputRef.current?.blur()
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setIsOpen(true)
      if (paths.length > 0) setActiveIndex((index) => (index + (event.key === 'ArrowDown' ? 1 : paths.length - 1)) % paths.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (paths[activeIndex]) choose(paths[activeIndex])
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      if (query) setQuery('')
      else {
        setIsOpen(false)
        inputRef.current?.blur()
      }
    }
  }

  const isSearching = trimmed !== '' && result?.query !== trimmed
  const data = result?.data ?? null
  const notes = [
    result?.error ? `Search failed: ${result.error}` : null,
    isSearching && paths.length === 0 ? 'Searching…' : null,
    data && data.total === 0 ? 'No matching files' : null,
    data && data.total > paths.length ? `Showing ${paths.length} of ${data.total.toLocaleString('en')} · type more to narrow` : null,
    data?.isIndexPartial ? `Searched only the first ${data.fileCount.toLocaleString('en')} files` : null,
  ].filter((note): note is string => note !== null)
  return (
    <div className="ws-find">
      <input
        ref={inputRef}
        type="search"
        value={query}
        placeholder="Go to file"
        title="Go to file (Ctrl+P)"
        aria-label="Go to file"
        spellCheck={false}
        onChange={(event) => {
          setQuery(event.target.value)
          setIsOpen(true)
        }}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        onKeyDown={onKeyDown}
      />
      {isOpen && trimmed && (
        // mousedown 기본 동작을 막아 입력칸 blur 로 목록이 먼저 닫히지 않게
        <div className="ws-find-results" ref={listRef} role="listbox" onMouseDown={(event) => event.preventDefault()}>
          {paths.map((path, i) => {
            const slash = path.lastIndexOf('/')
            return (
              <button
                key={path}
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                className={`ws-find-item${i === activeIndex ? ' active' : ''}`}
                title={path}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => choose(path)}
              >
                <span className="ws-find-name">{path.slice(slash + 1)}</span>
                {slash > 0 && <span className="ws-find-dir">{path.slice(0, slash)}</span>}
              </button>
            )
          })}
          {notes.length > 0 && <div className="ws-find-note">{notes.join(' · ')}</div>}
        </div>
      )}
    </div>
  )
}

/** 트리 폴더 아이콘 (인라인 SVG, 색은 CSS --folder-icon). 펼치면 열린 폴더 모양 */
function TreeFolderIcon({ isOpen }: { isOpen: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
      {isOpen ? (
        <path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3.2l1.5 1.5H13a1.5 1.5 0 0 1 1.5 1.5V6H4.4a1.5 1.5 0 0 0-1.4 1L1.5 11.2V3.5Zm1.9 3.8A1 1 0 0 1 4.3 6.7H15a.6.6 0 0 1 .56.8l-1.9 5.3a1 1 0 0 1-.94.7H1.6a.5.5 0 0 1-.47-.67l2.27-5.53Z" />
      ) : (
        <path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3.2l1.5 1.5H13a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12V3.5Z" />
      )}
    </svg>
  )
}
