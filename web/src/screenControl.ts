/**
 * PC 조작(Screen control) 카드의 순수 함수: 상태 해석·무엇을 보일지·시간 글자. 규칙 → .claude/rules/screen-control.md "웹 화면"
 * goal·note·summary 는 비서가 쓴 글 그대로 보인다
 */

const STATUSES = ['idle', 'active', 'finished', 'stopped'] as const
const STOP_REASONS = ['user', 'mouse', 'timeout', 'assistant', 'error'] as const

export interface ScreenControlNote {
  at: string
  text: string
}

export interface ScreenControlState {
  id: string | null
  status: (typeof STATUSES)[number]
  goal: string | null
  startedAt: string | null
  endedAt: string | null
  notes: ScreenControlNote[]
  summary: string | null
  stopReason: (typeof STOP_REASONS)[number] | null
  message: string | null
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
  }
}

export interface ScreenControlView {
  id: string
  kind: 'active' | 'finished' | 'stopped'
  title: string
  goal: string
  /** 멈춘 이유 (서버가 준 영어 글자) */
  message: string | null
  isError: boolean
  /** 크게 보일 글: 진행 중은 마지막 메모, 끝남은 결과, 멈춤은 마지막으로 하던 일 */
  main: { label: string | null; text: string } | null
  /** 펼치면 보이는 앞의 메모 (최근 것부터) */
  earlier: ScreenControlNote[]
}

/** 카드에 보일 것. 조작이 없거나, 끝난 조작을 이 화면에서 닫았으면 null. 진행 중에는 닫을 수 없다 */
export function screenControlView(state: ScreenControlState | null, dismissedId: string | null): ScreenControlView | null {
  if (!state || state.status === 'idle' || !state.id) return null
  if (state.status !== 'active' && state.id === dismissedId) return null
  const base = { id: state.id, kind: state.status, goal: state.goal ?? '', message: null, isError: false }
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
