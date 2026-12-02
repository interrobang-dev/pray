import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent, type KeyboardEvent, type Ref } from 'react'
import { flushSync } from 'react-dom'
import { composerDraft } from './composerDraft'
import { MAX_COMPOSER_ROWS, composerPlaceholder, composerRows, parseBtwCommand, quotePreview, withAttachmentPaths, withQuote, type ComposerQuote } from './composerText'
import { formatSize } from './Files'
import { ScheduleMessageModal } from './ScheduleMessageModal'
import type { ScheduledMessage } from './types'
import { formatRecordTime, insertTranscript } from './voice'
import { useVoiceInput, type VoiceState } from './voiceInput'
import { useLiveVoice, type LiveState } from './voiceLiveInput'
import { captionTail, countdownLeft, countdownSeconds, type LivePause } from './voiceLive'

/** 터치 기기(마우스 없음). style.css 의 터치 기기 스타일과 같은 기준. 이 기기에서는 세션을 열 때 입력칸에 포커스하지 않는다 (가상 키보드가 바로 떠 대화를 가린다) */
const TOUCH_QUERY = '(hover: none)'
/** 짧은 placeholder 를 쓰는 화면: 터치 기기 또는 폰 폭(App.tsx 의 NARROW_QUERY 와 같은 값) */
const COMPACT_QUERY = `${TOUCH_QUERY}, (max-width: 768px)`

/** 첨부 한도. 서버 첨부 API(server/src/index.ts MAX_ATTACHMENT_BYTES)와 같다. 넘으면 올리지 않고 칩에 알린다 */
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

/** 입력 상자에 붙인 파일. 고르거나 붙여 넣으면 바로 세션 작업 폴더(scratchpad)에 올리고, 보낼 때 그 경로를 글 끝에 붙인다 */
interface Attachment {
  id: number
  file: File
  /** × 로 빼면 올리기를 멈춘다 */
  controller: AbortController
  /** 올라간 곳 (claude 에게 그대로 넘길 Windows 절대 경로). 올리는 중·실패면 null */
  path: string | null
  /** 실패 이유 (서버 message 등). 있으면 실패 */
  error: string | null
}

/** 입력 상자 위쪽의 첨부 칩: (그림이면 작은 미리보기) 파일 이름 · 크기, 올리는 중·실패 이유, × 로 빼기 */
function AttachmentChip({ attachment, onRemove }: { attachment: Attachment; onRemove: () => void }) {
  const { file, path, error } = attachment
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  // 미리보기 URL 은 칩이 사라질 때(× · 보냄 · 세션 바꿈) 놓는다
  useEffect(() => {
    if (!file.type.startsWith('image/')) return
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const stateClass = error ? ' failed' : path ? '' : ' uploading'
  return (
    <div className={`attachment${stateClass}`} title={error ? `${file.name}\n${error}` : (path ?? file.name)}>
      {previewUrl && <img className="attachment-thumb" src={previewUrl} alt="" />}
      <span className="attachment-name">{file.name}</span>
      <span className="attachment-status" role={error ? 'alert' : undefined}>
        {error ?? (path ? formatSize(file.size) : 'Uploading…')}
      </span>
      <button type="button" className="attachment-remove" onClick={onRemove} title="Remove" aria-label={`Remove ${file.name}`}>
        ×
      </button>
    </div>
  )
}

/** Chat 이 입력 상자에 시키는 것: 제안을 채운다, 포커스, 저장소의 글 다시 읽기 */
export interface ComposerHandle {
  fill: (text: string) => void
  /** 입력칸에 포커스한다 (곁가지 질문 카드를 Esc 로 닫았을 때) */
  focus: () => void
  /** composerDraft 의 글·커서로 다시 그리고 포커스한다 (되돌아온 글을 저장소에 넣은 뒤. restoreToComposerDraft) */
  reload: () => void
  /** 대화 탭에 끌어 놓은 파일을 첨부한다 (클립 버튼·붙여넣기와 같은 길. 막혀 있으면 무시) */
  attach: (files: File[]) => void
  /** 말풍선 인용 버튼: 입력 상자에 인용 칩을 붙인다 (하나만 — 있던 것은 바뀐다). 마우스 기기면 입력칸에 포커스 */
  quote: (quote: ComposerQuote) => void
}

interface Props {
  ref: Ref<ComposerHandle>
  sessionId: string
  /** 근무 중인 웹 세션만 true. 아니면 아무것도 그리지 않는다 — 쓰던 글·첨부는 남는다 (다시 쓸 수 있게 되면 그대로 보인다) */
  isWritable: boolean
  /** 질문 중에는 입력칸을 막는다. 키 입력이 터미널의 질문 화면에 들어가면 Enter 가 1번 선택지로 답해 버린다. 쓰던 글은 남긴다 */
  isAsking: boolean
  /** 인계 중(새 지시자가 인계 글에 답하기 전)에도 질문 중처럼 입력칸·첨부·보내기를 막는다 (서버 /input 409). 쓰던 글은 남긴다 */
  isHandingOver: boolean
  /** Claude 차례 (작업 중·승인 대기). Live 음성 입력은 이때 듣지 않는다 */
  isClaudeTurn: boolean
  /** 보이는 제안 (빈 입력칸에 흐리게 보이고 Tab 또는 Tab 칩으로 채운다). 안 보일 때는 null */
  suggestion: string | null
  /** 입력칸이 비었는지 바뀔 때 (제안 표시 조건). 글자마다 부르지 않는다 */
  onEmptyChange: (isEmpty: boolean) => void
  /** 보낼 글 (첨부 경로를 붙인 것). 입력칸·보낸 칩은 이미 비웠다 */
  onSend: (text: string) => void
  /** `/btw 질문` (질문) · `/btw` (null = 카드 다시 열기). claude 에게 보내지 않는다. 입력칸은 이미 비웠고 첨부 칩은 그대로 둔다 */
  onBtw: (question: string | null) => void
  /** 곁가지 질문 버튼: 카드를 열고 카드 입력칸에 포커스한다. 이 입력칸의 글은 건드리지 않는다 */
  onOpenBtw: () => void
  /** 인용 칩을 누르면 그 말풍선으로 간다 (마크 창 줄과 같은 이동) */
  onGoQuote: (key: string) => void
  /** 보낼 것이 없는(글·첨부·인용 칩이 모두 빈) 입력칸에서 Enter (승인 막대가 보이면 승인. approvalKeys.ts). 이 Enter 는 늘 기본 동작을 막는다 */
  onEmptyEnter: (event: globalThis.KeyboardEvent) => void
  /** 예약 보내기 창 제목 아래 "To …" 에 쓸 이 세션 이름 */
  targetName: string
  /** 예약 보내기 등록 성공 (서버 응답 항목). 입력칸·첨부·인용은 Composer 가 이미 비웠다 */
  onScheduled: (message: ScheduledMessage) => void
}

/** 인용 아이콘: 왼쪽으로 꺾인 답장 화살표 (말풍선 인용 버튼·입력 상자 인용 칩) */
export function QuoteIcon({ size = 14 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.5 3.5 2.5 7.5l4 4" />
      <path d="M2.5 7.5h6.5a4.5 4.5 0 0 1 4.5 4.5v.5" />
    </svg>
  )
}

/** 마이크 아이콘 (입력 상자 음성 입력 버튼) */
function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21" />
    </svg>
  )
}

/** Live 아이콘: 가운데가 높은 소리 막대 다섯 개 (입력 상자 Live 버튼) */
function LiveIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M4 10.5v3M8 7.5v9M12 4.5v15M16 7.5v9M20 10.5v3" />
    </svg>
  )
}

const LIVE_PAUSE_TEXT: Record<LivePause, string> = {
  working: 'Live · Paused while Claude works',
  locked: 'Live · Paused while the input is locked',
  sent: 'Live · Sent · Waiting for Claude',
  held: 'Live · Auto-send canceled · Edit and press Send',
}

/** Live 알림 줄: 듣는 중·말 감지(+부분 자막)·받아쓰는 중·카운트다운(누르면 취소)·쉬는 이유 */
function LiveNote({ state, pause, caption, countdownAt, onCancel }: { state: LiveState; pause: LivePause | null; caption: string; countdownAt: number | null; onCancel: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (countdownAt === null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(timer)
  }, [countdownAt])
  if (state === 'countdown' && countdownAt !== null) {
    const seconds = countdownSeconds(countdownLeft(countdownAt, now))
    return (
      <button type="button" className="voice-note live-countdown" onClick={onCancel} title="Cancel auto-send (Esc)">
        <span className="live-countdown-text" role="status">
          Sending in {seconds} · Tap or press Esc to cancel
        </span>
        <span key={countdownAt} className="live-countdown-bar" aria-hidden="true" />
      </button>
    )
  }
  let text: string
  let modifier = ''
  if (state === 'paused' && pause) {
    text = LIVE_PAUSE_TEXT[pause]
    modifier = ' paused'
  } else if (state === 'starting') text = 'Live · Starting the microphone…'
  else if (state === 'speaking') {
    text = caption ? `Live · ${captionTail(caption)}` : 'Live · Hearing you…'
    modifier = ' hearing'
  } else if (state === 'transcribing') {
    text = caption ? `Live · Transcribing · ${captionTail(caption)}` : 'Live · Transcribing…'
    modifier = ' hearing'
  } else text = 'Live · Listening · Speak, then pause to send'
  return (
    <span className={`voice-note live${modifier}`} role="status">
      {state !== 'paused' && <span className="live-dot" aria-hidden="true" />}
      {text}
    </span>
  )
}

/** 음성 입력 알림 줄: 녹음 중 "Recording 0:05 · Esc to stop" (1초마다 이 줄만 다시 그린다), 받아쓰는 중, 결과 알림 */
function VoiceNote({ state, startedAt, note }: { state: VoiceState; startedAt: number | null; note: { text: string; isError: boolean } | null }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (state !== 'recording') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [state])
  let text: string | null = null
  if (state === 'starting') text = 'Starting the microphone…'
  else if (state === 'recording') text = `Recording ${formatRecordTime(startedAt ? (now - startedAt) / 1000 : 0)} · Press the mic or Esc to stop`
  else if (state === 'transcribing') text = 'Transcribing…'
  else if (note) text = note.text
  if (!text) return null
  const isError = state === 'idle' && note?.isError === true
  return (
    <span className={`voice-note${isError ? ' failed' : ''}${state === 'recording' ? ' recording' : ''}`} role={isError ? 'alert' : 'status'}>
      {text}
    </span>
  )
}

/**
 * 대화 입력 상자: 여러 줄 입력칸·첨부 칩·보내기. 글자 state 를 여기 두어 칠 때마다 대화(Chat)가 다시 그려지지 않는다.
 * 세션을 바꿔도 쓰던 글은 남고 첨부 칩은 비운다. 글·커서는 composerDraft 에도 적어 Files·터미널 탭을 다녀와도(언마운트) 되살린다
 */
export function Composer({ ref, sessionId, isWritable, isAsking, isHandingOver, isClaudeTurn, suggestion, onEmptyChange, onSend, onBtw, onOpenBtw, onGoQuote, onEmptyEnter, targetName, onScheduled }: Props) {
  /** 입력칸·첨부·보내기를 막는다 (질문 중·인계 중. 회색 상자) */
  const isLocked = isAsking || isHandingOver
  const [draft, setDraft] = useState(() => composerDraft.text)
  /** 입력 상자의 첨부 칩. 세션을 바꾸면 비운다 */
  const [attachments, setAttachments] = useState<Attachment[]>([])
  /** 올리는 중인 첨부가 있으면 보내지 않는다 (경로가 빠진 채 가지 않게) */
  const isUploading = attachments.some((attachment) => !attachment.path && !attachment.error)
  /** 다 올라간 첨부. 보낼 때 경로를 글 끝에 붙인다 (실패한 칩은 붙이지 않고 남겨 둔다) */
  const uploaded = attachments.flatMap((attachment) => (attachment.path ? [{ id: attachment.id, path: attachment.path }] : []))
  /** 인용 칩. 보내면 글 앞에 붙이고 비운다. 탭을 오가도 남게 composerDraft 에도 적는다 */
  const [quote, setQuoteState] = useState<ComposerQuote | null>(() => (composerDraft.quote?.sessionId === sessionId ? composerDraft.quote : null))
  /** 예약 보내기 창에 넘긴 최종 글과 그때 붙인 첨부 ID. 창이 닫혀 있으면 null */
  const [scheduleDraft, setScheduleDraft] = useState<{ text: string; attachmentIds: ReadonlySet<number> } | null>(null)
  const nextAttachmentIdRef = useRef(1)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  /** 글을 바꾼다. 비었는지가 바뀔 때만 Chat 에 알린다 (같은 렌더에 묶인다) */
  function changeDraft(next: string) {
    setDraft(next)
    composerDraft.text = next
    if ((next === '') !== (draft === '')) onEmptyChange(next === '')
  }

  // 되살린 글이 있으면 Chat 에 알린다 (Chat 도 같이 새로 마운트돼 빈 것으로 시작한다)
  useEffect(() => {
    if (composerDraft.text !== '') onEmptyChange(false)
  }, []) // 마운트 때 한 번

  // 입력칸이 그려질 때 되살린 커서를 놓고, Add to chat 이 넣은 뒤면 포커스한다 (터치 기기도 — 사람이 누른 버튼이다)
  useEffect(() => {
    const textarea = composerRef.current
    if (!textarea) return
    const { selection } = composerDraft
    if (selection) textarea.setSelectionRange(selection.start, selection.end)
    if (composerDraft.isFocusPending) {
      composerDraft.isFocusPending = false
      textarea.focus()
    }
  }, [isWritable])

  // 줄바꿈 수(rows)로 모자라면 접힌 줄까지 보이게 최대 줄 수까지 높이를 늘린다 (음성 입력처럼 줄바꿈 없는 긴 글이 한 줄에 갇혀 잘렸다)
  useLayoutEffect(() => {
    const textarea = composerRef.current
    if (!textarea) return
    function fit(el: HTMLTextAreaElement) {
      el.style.height = ''
      if (el.scrollHeight <= el.clientHeight) return
      const style = getComputedStyle(el)
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      const maxContent = parseFloat(style.lineHeight) * MAX_COMPOSER_ROWS
      const content = Math.min(el.scrollHeight - padding, maxContent)
      el.style.height = `${style.boxSizing === 'border-box' ? content + padding : content}px`
    }
    fit(textarea)
    // 패널 폭이 바뀌면 접히는 줄 수도 바뀐다
    let width = textarea.clientWidth
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return
      width = textarea.clientWidth
      fit(textarea)
    })
    observer.observe(textarea)
    return () => observer.disconnect()
  }, [draft, isWritable])

  /** 커서·선택을 적어 둔다 (언마운트 뒤에도 Add to chat 이 그 자리에 넣는다) */
  function saveSelection(textarea: HTMLTextAreaElement) {
    composerDraft.selection = { start: textarea.selectionStart, end: textarea.selectionEnd }
  }

  // 앞 세션으로 올리던 것은 그대로 끝나고(그 세션 scratchpad 에 남는다) 결과는 칩이 없어 버려진다
  useEffect(() => {
    setAttachments([])
  }, [sessionId])

  function setQuote(next: ComposerQuote | null) {
    setQuoteState(next)
    composerDraft.quote = next
  }
  // 다른 세션의 말풍선 인용은 버린다 (탭을 다녀와 다시 마운트될 때는 같은 세션이라 남는다)
  useEffect(() => {
    if (composerDraft.quote && composerDraft.quote.sessionId !== sessionId) setQuote(null)
  }, [sessionId])

  /**
   * 입력칸에 채우고 커서를 끝에 둔다. 보내지 않는다 (사람이 확인하고 Enter).
   * 터치 기기에서 칩을 누른 것이면 포커스를 주지 않는다 — 화면 키보드가 올라와 번거롭다 (고치려면 입력칸을 누른다)
   */
  function fill(text: string, isChipTap = false) {
    flushSync(() => changeDraft(text))
    composerDraft.selection = { start: text.length, end: text.length }
    if (isChipTap && window.matchMedia(TOUCH_QUERY).matches) return
    const textarea = composerRef.current
    textarea?.focus()
    textarea?.setSelectionRange(text.length, text.length)
  }
  /** 저장소에 넣은 글을 그린다. 입력칸이 없으면(쓸 수 없는 동안) 포커스는 다시 그려질 때 위 효과가 한다 */
  function reload() {
    flushSync(() => changeDraft(composerDraft.text))
    const textarea = composerRef.current
    if (!textarea) return
    composerDraft.isFocusPending = false
    textarea.focus()
    const { selection } = composerDraft
    if (selection) textarea.setSelectionRange(selection.start, selection.end)
  }
  /** 끌어 놓은 파일: 첨부하고 입력칸에 포커스한다 (이어서 글을 쓰고 Enter) */
  function attachDropped(files: File[]) {
    if (files.length === 0 || isLocked) return
    attachFiles(files)
    composerRef.current?.focus()
  }
  function quoteMessage(next: ComposerQuote) {
    setQuote(next)
    if (!window.matchMedia(TOUCH_QUERY).matches) composerRef.current?.focus()
  }
  /** 받아 적은 글을 입력칸 커서 자리에 넣는다 (선택이 있으면 바꾼다). 보내지 않는다 */
  function insertVoiceText(text: string) {
    const textarea = composerRef.current
    const selection = textarea ? { start: textarea.selectionStart, end: textarea.selectionEnd } : (composerDraft.selection ?? { start: composerDraft.text.length, end: composerDraft.text.length })
    const result = insertTranscript(composerDraft.text, selection.start, selection.end, text)
    flushSync(() => changeDraft(result.text))
    composerDraft.selection = { start: result.cursor, end: result.cursor }
    if (!textarea || window.matchMedia(TOUCH_QUERY).matches) return
    textarea.focus()
    textarea.setSelectionRange(result.cursor, result.cursor)
  }
  const voice = useVoiceInput(sessionId, insertVoiceText)
  /** 자동 보내기가 부르는 가장 최근 submit (draft 가 그때 것이어야 한다) */
  const submitRef = useRef<() => boolean>(() => false)
  const live = useLiveVoice({
    sessionId,
    isWritable,
    isClaudeTurn,
    isLocked,
    isDraftEmpty: draft === '',
    isPushToTalkBusy: voice.state !== 'idle',
    onText: insertVoiceText,
    onAutoSend: () => submitRef.current(),
  })
  useImperativeHandle(ref, () => ({ fill, focus: () => composerRef.current?.focus(), reload, attach: attachDropped, quote: quoteMessage }))

  // 쓸 수 없게 되거나(휴식·퇴근) 세션이 바뀌면 열린 예약 창을 닫는다 (다시 쓸 수 있게 될 때 저절로 다시 뜨지 않게)
  useEffect(() => {
    setScheduleDraft(null)
  }, [isWritable, sessionId])

  /** 보낼 최종 글 (Send 와 같은 순서: 인용 → 글 → 첨부). 보낼 것이 없으면 null */
  function finalText(): string | null {
    const body = withAttachmentPaths(draft.trim(), uploaded.map((attachment) => attachment.path))
    return body ? withQuote(body, quote) : null
  }

  /** 시계 버튼: 지금 보낼 글로 예약 창을 연다 (글은 그 순간 것으로 고정 — 창이 떠 있는 동안 입력칸은 못 고친다) */
  function openSchedule() {
    const text = finalText()
    if (!text || isLocked || isUploading) return
    setScheduleDraft({ text, attachmentIds: new Set(uploaded.map((attachment) => attachment.id)) })
  }

  /** 등록 성공: Send 처럼 입력칸·인용·붙인 첨부 칩을 비운다 (실패 칩은 남긴다) */
  function finishSchedule(message: ScheduledMessage) {
    const sentIds = scheduleDraft?.attachmentIds ?? new Set<number>()
    setScheduleDraft(null)
    changeDraft('')
    setQuote(null)
    setAttachments((current) => current.filter((attachment) => !sentIds.has(attachment.id)))
    onScheduled(message)
    if (!window.matchMedia(TOUCH_QUERY).matches) composerRef.current?.focus()
  }

  function closeSchedule() {
    setScheduleDraft(null)
    if (!window.matchMedia(TOUCH_QUERY).matches) composerRef.current?.focus()
  }

  /** 보내기 (➤·Enter·Live 자동 보내기 같은 길). 보냈거나 곁가지 질문으로 넘겼으면 true */
  function submit(event?: FormEvent): boolean {
    event?.preventDefault()
    // 곁가지 질문은 첨부를 붙이지 않는다 (도구 없이 답해 파일을 못 읽는다). 올리는 중이어도 된다
    const btw = parseBtwCommand(draft)
    if (btw && !isLocked) {
      changeDraft('')
      onBtw(btw.question)
      return true
    }
    // 인용은 칩만으로는 보내지 않는다 (글이나 첨부가 있어야 한다). 순서는 인용 → 글 → 첨부
    const body = withAttachmentPaths(draft.trim(), uploaded.map((attachment) => attachment.path))
    if (!body || isLocked || isUploading) return false
    const text = withQuote(body, quote)
    changeDraft('')
    setQuote(null)
    const sentIds = new Set(uploaded.map((attachment) => attachment.id))
    setAttachments((current) => current.filter((attachment) => !sentIds.has(attachment.id)))
    onSend(text)
    return true
  }
  submitRef.current = submit

  /** 고르거나 붙여 넣거나 끌어 놓은 파일을 칩으로 붙이고 바로 올린다. 20MB 를 넘으면 올리지 않고 칩에 알린다 */
  function attachFiles(files: File[]) {
    if (files.length === 0 || isLocked) return
    const added = files.map(
      (file): Attachment => ({
        id: nextAttachmentIdRef.current++,
        file,
        controller: new AbortController(),
        path: null,
        error: file.size > MAX_ATTACHMENT_BYTES ? 'Over 20MB, not uploaded' : null,
      }),
    )
    setAttachments((current) => [...current, ...added])
    for (const attachment of added) if (!attachment.error) void uploadAttachment(attachment)
  }

  /** 세션 작업 폴더에 올린다. 그 사이 칩이 없어졌으면(× · 세션 바꿈) id 로 못 찾아 결과가 버려진다 */
  async function uploadAttachment(attachment: Attachment) {
    const settle = (result: Pick<Attachment, 'path' | 'error'>) =>
      setAttachments((current) => current.map((item) => (item.id === attachment.id ? { ...item, ...result } : item)))
    const { file } = attachment
    try {
      const response = await fetch(`/api/sessions/${sessionId}/attachments?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
        signal: attachment.controller.signal,
      })
      const body = (await response.json().catch(() => ({}))) as { path?: unknown; message?: unknown }
      if (response.ok && typeof body.path === 'string') settle({ path: body.path, error: null })
      else settle({ path: null, error: typeof body.message === 'string' ? body.message : `HTTP ${response.status}` })
    } catch {
      settle({ path: null, error: 'Network error' })
    }
  }

  function removeAttachment(attachment: Attachment) {
    attachment.controller.abort()
    setAttachments((current) => current.filter((item) => item.id !== attachment.id))
  }

  function onFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    attachFiles(Array.from(event.target.files ?? []))
    // 같은 파일을 다시 고를 수 있게 비운다
    event.target.value = ''
    if (!window.matchMedia(TOUCH_QUERY).matches) composerRef.current?.focus()
  }

  /** 클립보드에 파일·그림만 있으면 첨부로 받는다. 글자가 함께 있으면(엑셀·워드 복사는 글자와 그림을 같이 싣는다) 지금처럼 글자로 붙인다 */
  function onComposerPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files)
    if (files.length === 0 || event.clipboardData.getData('text/plain')) return
    event.preventDefault()
    attachFiles(files)
  }

  /**
   * Enter = 보내기, Shift+Enter = 줄바꿈. 한글 조합 중 Enter 는 조합 확정이라 보내지 않는다.
   * 제안이 보이면 (= 빈 입력칸) Tab = 제안 채우기. 그 밖의 Tab 은 기본 동작(포커스 이동)
   */
  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const isPlainTab = event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
    if (isPlainTab && suggestion && !event.nativeEvent.isComposing) {
      event.preventDefault()
      fill(suggestion)
      return
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    // 폰(터치)은 키보드에 Shift+Enter 가 없어 Enter = 줄바꿈, 보내기는 ➤ 버튼만. 빈 입력칸 Enter 로 승인하지도 않는다 (실수 승인 막기)
    if (window.matchMedia(TOUCH_QUERY).matches) return
    // 보낼 것이 없으면 Chat 에 넘긴다 (승인 막대 Enter). 막기 전에 불러 Chat 이 defaultPrevented 로 넘기지 않게 한다
    const isNothingToSend = !draft.trim() && attachments.length === 0 && !quote
    if (isNothingToSend) onEmptyEnter(event.nativeEvent)
    event.preventDefault()
    if (!isNothingToSend) submit()
  }

  if (!isWritable) return null
  return (
    <>
    <form className="composer" onSubmit={submit}>
      {quote && (
        <div className="composer-quote">
          <button type="button" className="composer-quote-go" onClick={() => onGoQuote(quote.key)} title="Go to the quoted message">
            <QuoteIcon />
            <span className="composer-quote-who">
              {quote.isClaude ? 'Claude' : 'You'}
              {quote.clock && ` · ${quote.clock}`}
            </span>
            <span className="composer-quote-text">{quotePreview(quote.text)}</span>
          </button>
          <button type="button" className="composer-quote-remove" onClick={() => setQuote(null)} title="Remove quote" aria-label="Remove quote">
            ×
          </button>
        </div>
      )}
      {attachments.length > 0 && (
        <div className="attachments" aria-label="Attachments">
          {attachments.map((attachment) => (
            <AttachmentChip key={attachment.id} attachment={attachment} onRemove={() => removeAttachment(attachment)} />
          ))}
          {isUploading && <span className="attachments-note">You can send once uploads finish</span>}
        </div>
      )}
      {live.isOn ? (
        <LiveNote state={live.state} pause={live.pause} caption={live.caption} countdownAt={live.countdownAt} onCancel={live.hold} />
      ) : (
        <VoiceNote state={voice.state} startedAt={voice.startedAt} note={voice.note ?? live.note} />
      )}
      <input ref={fileInputRef} type="file" multiple hidden onChange={onFileInputChange} />
      <button
        type="button"
        className="attach"
        disabled={isLocked}
        onClick={() => fileInputRef.current?.click()}
        aria-label="Attach files"
        title="Attach files"
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <button type="button" className="btw-open" onClick={onOpenBtw} aria-label="Side question (/btw)" title="Side question (/btw)">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-4.5 3.5V17H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path d="M9.7 8.6a2.4 2.4 0 1 1 3.4 2.2c-.7.4-1.1.8-1.1 1.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="12" cy="14.6" r="0.9" fill="currentColor" />
        </svg>
      </button>
      {voice.isVisible && (
        <button
          type="button"
          className={`voice${voice.state === 'recording' || voice.state === 'starting' ? ' recording' : ''}`}
          disabled={voice.state === 'transcribing' || (isLocked && voice.state === 'idle') || live.isOn}
          onClick={voice.toggle}
          aria-label="Voice input"
          aria-pressed={voice.state === 'recording' || voice.state === 'starting'}
          title={voice.state === 'recording' ? 'Voice input: stop (Esc)' : 'Voice input'}
        >
          <MicIcon />
        </button>
      )}
      {live.isVisible && (
        <button
          type="button"
          className={`live-toggle${live.isOn ? ' on' : ''}${live.isMicOpen ? ' mic-on' : ''}${live.state === 'speaking' ? ' hearing' : ''}`}
          disabled={!live.isOn && voice.state !== 'idle'}
          onClick={live.toggle}
          aria-label="Live voice"
          aria-pressed={live.isOn}
          title={live.isOn ? `Live voice: on${live.isMicOpen ? ' · Microphone in use' : ''} · Click to turn off` : 'Live voice: listen and send automatically after a 3s countdown'}
        >
          <LiveIcon />
        </button>
      )}
      <div className="composer-field" title={suggestion ?? undefined}>
        <textarea
          ref={composerRef}
          value={draft}
          onChange={(e) => {
            changeDraft(e.target.value)
            saveSelection(e.target)
            // Live 가 넣은 글을 고치기 시작하면 자동 보내기를 멈춘다
            live.hold()
          }}
          onSelect={(e) => saveSelection(e.currentTarget)}
          onBlur={(e) => saveSelection(e.currentTarget)}
          onKeyDown={onComposerKeyDown}
          onPaste={onComposerPaste}
          placeholder={composerPlaceholder({
            hasSuggestion: Boolean(suggestion),
            isAsking,
            isHandingOver,
            isCompact: window.matchMedia(COMPACT_QUERY).matches,
          })}
          rows={composerRows(draft)}
          disabled={isLocked}
          autoFocus={!window.matchMedia(TOUCH_QUERY).matches}
        />
        {suggestion && (
          <span className="composer-ghost" aria-hidden="true">
            {suggestion}
          </span>
        )}
      </div>
      {suggestion && (
        <button
          type="button"
          className="suggestion-tab"
          onClick={() => fill(suggestion, true)}
          title={`Fill the input with the suggestion: ${suggestion}`}
          aria-label={`Fill the input with the suggestion: ${suggestion}`}
        >
          Tab
        </button>
      )}
      <button
        type="button"
        className="schedule-open"
        disabled={(!draft.trim() && uploaded.length === 0) || isLocked || isUploading}
        onClick={openSchedule}
        aria-label="Schedule send"
        title={isUploading ? "Can't schedule while files are uploading" : 'Schedule send'}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      </button>
      <button
        type="submit"
        className="send"
        disabled={(!draft.trim() && uploaded.length === 0) || isLocked || (isUploading && !parseBtwCommand(draft))}
        aria-label="Send"
        title={isUploading ? "Can't send while files are uploading" : 'Send (Enter)'}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M3 3.5 21.5 12 3 20.5 3 13.6 14 12 3 10.4Z" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      </button>
    </form>
    {scheduleDraft && (
      <ScheduleMessageModal sessionId={sessionId} targetName={targetName} text={scheduleDraft.text} onClose={closeSchedule} onScheduled={finishSchedule} />
    )}
    </>

  )
}
