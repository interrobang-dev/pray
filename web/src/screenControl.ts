/**
 * PC 조작(Screen control) 카드의 순수 함수: 상태 해석·무엇을 보일지·시간 글자. 규칙 → .claude/rules/screen-control.md "웹 화면"
 * goal·note·summary 는 비서가 쓴 글 그대로 보인다
 */

const STATUSES = ['idle', 'active', 'finished', 'stopped'] as const
const PHASES = ['thinking', 'acting'] as const
const STOP_REASONS = ['user', 'mouse', 'timeout', 'assistant', 'error'] as const
const MODE_END_REASONS = ['user', 'assistant', 'timeout', 'error'] as const

export interface ScreenControlNote {
  at: string
  text: string
}

export interface ScreenControlState {
  id: string | null
  status: (typeof STATUSES)[number]
  /** 진행 중의 단계: acting = 화면을 보거나 동작하는 동안, thinking = 그 사이. 옛 서버는 보내지 않는다 (null) */
  phase: (typeof PHASES)[number] | null
  goal: string | null
  startedAt: string | null
  endedAt: string | null
  notes: ScreenControlNote[]
  summary: string | null
  stopReason: (typeof STOP_REASONS)[number] | null
  message: string | null
  /** PC 조작 모드가 켜져 있는지. 옛 서버(칸 없음)는 null — 버튼을 숨기고 모드 없이 그린다 */
  isMode: boolean | null
  /** 켤 때마다 새 ID. 꺼진 뒤에도 남을 수 있다 */
  modeId: string | null
  modeStartedAt: string | null
  modeEndedAt: string | null
  modeEndReason: (typeof MODE_END_REASONS)[number] | null
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** 서버 응답·SSE 값이 꼴에 맞을 때만 (아니면 null — 카드를 바꾸지 않는다) */
export function parseScreenControl(value: unknown): ScreenControlState | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const status = STATUSES.find((name) => name === raw.status)
  if (!status) return null
  const notes = Array.isArray(raw.notes) ? (raw.notes as unknown[]) : []
  return {
    id: textOrNull(raw.id),
    status,
    phase: PHASES.find((name) => name === raw.phase) ?? null,
    goal: textOrNull(raw.goal),
    startedAt: textOrNull(raw.startedAt),
    endedAt: textOrNull(raw.endedAt),
    notes: notes.filter((note): note is ScreenControlNote => {
      const { at, text } = (note ?? {}) as Record<string, unknown>
      return typeof at === 'string' && typeof text === 'string'
    }),
    summary: textOrNull(raw.summary),
    stopReason: STOP_REASONS.find((name) => name === raw.stopReason) ?? null,
    message: textOrNull(raw.message),
    isMode: typeof raw.isMode === 'boolean' ? raw.isMode : null,
    modeId: textOrNull(raw.modeId),
    modeStartedAt: textOrNull(raw.modeStartedAt),
    modeEndedAt: textOrNull(raw.modeEndedAt),
    modeEndReason: MODE_END_REASONS.find((name) => name === raw.modeEndReason) ?? null,
  }
}

export interface ScreenControlView {
  /** 닫기를 기억하는 조작 ID. 모드만 켜져 있고 조작이 없었으면 null (닫을 수 없다) */
  id: string | null
  /** ready = 모드가 켜져 있고 하는 작업이 없다 */
  kind: 'active' | 'finished' | 'stopped' | 'ready'
  title: string
  goal: string
  /** 멈춘 이유 (서버가 준 영어 글자) */
  message: string | null
  isError: boolean
  /** 크게 보일 글: 진행 중은 마지막 메모, 끝남은 결과, 멈춤은 마지막으로 하던 일 */
  main: { label: string | null; text: string } | null
  /** 펼치면 보이는 앞의 메모 (최근 것부터) */
  earlier: ScreenControlNote[]
  /** 모드 대기 중에 작게 보일 직전 작업의 결과·멈춘 이유 */
  previous: string | null
}

/** 카드에 보일 것. 조작이 없거나, 끝난 조작을 이 화면에서 닫았으면 null. 진행 중·모드 중에는 닫을 수 없다 */
export function screenControlView(state: ScreenControlState | null, dismissedId: string | null): ScreenControlView | null {
  if (!state) return null
  if (state.isMode && state.status !== 'active') {
    const previous = state.status === 'finished' ? state.summary : state.status === 'stopped' ? state.message : null
    return { id: state.id, kind: 'ready', title: 'has control of this PC', goal: '', message: null, isError: false, main: { label: null, text: 'Ready. What should I do?' }, earlier: [], previous }
  }
  if (state.status === 'idle' || !state.id) return null
  if (state.status !== 'active' && state.id === dismissedId) return null
  const base = { id: state.id, kind: state.status, goal: state.goal ?? '', message: null, isError: false, previous: null }
  const newestFirst = [...state.notes].reverse()
  if (state.status === 'finished') {
    return { ...base, title: 'PC control finished', main: state.summary ? { label: null, text: state.summary } : null, earlier: newestFirst }
  }
  const [last, ...earlier] = newestFirst
  if (state.status === 'stopped') {
    return {
      ...base,
      title: 'PC control stopped',
      message: state.message ?? 'Stopped',
      isError: state.stopReason === 'error',
      main: last ? { label: 'Last step', text: last.text } : null,
      earlier,
    }
  }
  return { ...base, title: 'Controlling this PC', main: { label: null, text: last?.text ?? 'Starting…' }, earlier }
}

/**
 * 카드를 이어 쓸 단위 (React key): 모드에서 한 작업은 모드가 꺼진 뒤에도 같은 카드라 작업마다·끌 때 다시 솟지 않는다.
 * 모드 밖의 작업은 작업마다 새 카드다 (꺼진 모드의 modeId 가 남아 있어도)
 */
export function screenControlCardKey(state: ScreenControlState): string | null {
  const { modeId, modeStartedAt, modeEndedAt, startedAt } = state
  const isInEndedMode = modeStartedAt !== null && modeEndedAt !== null && startedAt !== null && Date.parse(startedAt) >= Date.parse(modeStartedAt) && Date.parse(startedAt) <= Date.parse(modeEndedAt)
  return modeId !== null && (state.isMode || isInEndedMode) ? modeId : state.id
}

export type ModeTransition = 'enter' | 'exit'

/** 모드가 바뀌는 것을 본 때만 전환 효과. 처음 받은 상태(prev 없음)·옛 서버에서 넘어온 상태는 효과 없음 */
export function modeTransition(prev: ScreenControlState | null, next: ScreenControlState | null): ModeTransition | null {
  if (prev?.isMode === false && next?.isMode === true) return 'enter'
  if (prev?.isMode === true && next?.isMode === false) return 'exit'
  return null
}

/**
 * 카드의 움직임. isThinking = 작은 방울·구름 빛, isLooping = 계속 도는 움직임(일렁임 포함)을 돌리는지.
 * 이 PC 화면(isLocal)은 thinking 에만 돌린다 — 비서는 동작 뒤 화면이 멈추기를 기다렸다 찍는데(서버 settle) 카드가 움직이면 동작마다 3초를 다 기다린다
 */
export function screenControlMotion(state: ScreenControlState, isLocal: boolean): { isThinking: boolean; isLooping: boolean } {
  const isActive = state.status === 'active'
  const isThinking = isActive && state.phase === 'thinking'
  return { isThinking, isLooping: isActive && (isThinking || !isLocal) }
}

/** 글을 낱말 → 글자로 나눈 것. index 는 나타나는 차례, stepMs 는 글자 사이 (마지막 글자가 spreadMs 안에 시작한다) */
export function letterSteps(text: string, spreadMs: number): { words: { letter: string; index: number }[][]; stepMs: number } {
  let index = 0
  const words = text.split(' ').map((word) => {
    const letters = [...word].map((letter) => ({ letter, index: index++ }))
    index++
    return letters
  })
  return { words, stepMs: Math.min(24, spreadMs / Math.max(1, index)) }
}

/** 두 시각 사이 "0:42"·"12:05"·"1:02:03". 폰 시계가 PC 보다 늦어도 음수로 가지 않는다. 시각을 모르면 null */
export function formatElapsed(startedAt: string | null, end: number): string | null {
  const start = startedAt ? Date.parse(startedAt) : NaN
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  const total = Math.floor(Math.max(0, end - start) / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}
