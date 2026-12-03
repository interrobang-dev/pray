import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { DailyTask, DailyTodo, DailyTokens } from './dailyReport.js'
import type { DayCommits } from './dayCommits.js'
import type { ChatMessage } from './messages.js'
import type { Session } from './types.js'

/**
 * 비서 세션의 서버 규칙 (순수. 저장은 @pray/host/hq 의 readAssistant·setAssistant, 라우트·띄우기는 index.ts).
 * 비서 = Pray 가 전용 폴더에 만든 웹 세션 하나. 사람과 대화하며 비서 MCP 도구로 다른 세션을 보고, 사람이 확인한 지시만 보낸다
 */

/** 비서 세션의 역할 칩·이름 (hq positions·sessionNames 에 넣는다. 사람이 바꿀 수 있다) */
export const ASSISTANT_POSITION = 'Assistant'
export const ASSISTANT_NAME = 'Pray'

/** prepare 뒤 이 시간이 지나면 확인 ID 는 쓸 수 없다 */
export const CONFIRM_TTL_MS = 5 * 60_000

/** 비서 MCP 가 서버에 내는 머리 */
export const ASSISTANT_TOKEN_HEADER = 'x-pray-assistant-token'

export function newAssistantToken(): string {
  return randomBytes(32).toString('hex')
}

/** 머리 값이 저장된 토큰과 같은지 (시간이 값에 따라 달라지지 않게 비교). 저장된 토큰이 없으면 false */
export function isAssistantToken(given: unknown, expected: string | null): boolean {
  if (typeof given !== 'string' || !expected) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** 다른 세션에 영향을 주는 일 하나 (지금 보내기 또는 예약). 사람이 확인하기 전까지 서버 메모리에만 있다 */
export interface PendingSend {
  id: string
  targetId: string
  text: string
  /** 예약 시각 UTC ISO. null 이면 지금 보낸다 */
  at: string | null
  preparedAt: number
  /** prepare 때까지 센 사람 입력 수 */
  promptCountAtPrepare: number
}

export type ConfirmRejection = 'unknown' | 'expired' | 'no-reply' | 'stale'

/**
 * 확인 2단계. 지침만 믿지 않고 서버가 막는다:
 * prepare 가 확인 ID 를 주고, confirm 은 prepare 뒤 비서 세션에 사람의 새 입력(UserPromptSubmit 훅)이 정확히 하나 온 뒤에만 통과한다.
 * - 아직 사람 입력이 없음(no-reply): 비서가 묻지 않고 바로 confirm 한 것. pending 은 남겨 둔다 (사람이 답한 뒤 다시 부르면 된다)
 * - 사람 입력이 둘 이상(stale): 확인 대신 다른 말을 했고 그 뒤에 또 말했다. 버린다 — 다시 prepare 하고 다시 물어야 한다
 * - 시간 초과(expired)·모르는 ID(unknown): 버린다
 * 사람 입력이 "네" 인지는 서버가 알 수 없다 (받아쓰기 글이라 낱말로 가리면 틀린다) — 그 하나의 답을 해석하는 것은 비서다.
 * 한 번에 하나만 둔다 (새 prepare 가 앞 것을 바꾼다). 서버 메모리라 서버를 재시작하면 사라진다
 */
export class ConfirmGate {
  private promptCount = 0
  private pending: PendingSend | null = null

  /** 비서 세션의 UserPromptSubmit. `<` 로 시작하는 글(백그라운드 작업 알림 등 Claude Code 가 넣는 것)은 사람 입력으로 세지 않는다 */
  notePrompt(prompt: unknown): void {
    if (typeof prompt === 'string' && prompt.trimStart().startsWith('<')) return
    this.promptCount += 1
  }

  prepare(input: { id: string; targetId: string; text: string; at: string | null }, now: number): PendingSend {
    this.pending = { ...input, preparedAt: now, promptCountAtPrepare: this.promptCount }
    return this.pending
  }

  current(now: number): PendingSend | null {
    if (this.pending && now - this.pending.preparedAt > CONFIRM_TTL_MS) this.pending = null
    return this.pending
  }

  confirm(id: string, now: number): { send: PendingSend } | { rejection: ConfirmRejection } {
    const pending = this.pending
    if (!pending || pending.id !== id) return { rejection: 'unknown' }
    if (now - pending.preparedAt > CONFIRM_TTL_MS) {
      this.pending = null
      return { rejection: 'expired' }
    }
    const replies = this.promptCount - pending.promptCountAtPrepare
    if (replies === 0) return { rejection: 'no-reply' }
    this.pending = null
    if (replies > 1) return { rejection: 'stale' }
    return { send: pending }
  }

  /** 비서 세션이 바뀌면 (새로 만듦) 세던 것을 버린다 */
  reset(): void {
    this.promptCount = 0
    this.pending = null
  }
}

/** confirm 거절 문구 — 비서 claude 가 읽는다 (화면 글자가 아니다) */
export const CONFIRM_REJECTION_MESSAGES: Record<ConfirmRejection, string> = {
  unknown: '확인 ID 가 없거나 이미 쓰였다. assistant_prepare_send 부터 다시 하고 사람에게 다시 물어라.',
  expired: '확인 ID 의 시간(5분)이 지났다. assistant_prepare_send 부터 다시 하고 사람에게 다시 물어라.',
  'no-reply':
    '아직 사람이 답하지 않았다. 보낼 내용을 사람에게 소리 내어 읽어 주고 "보낼까요?" 라고 물은 뒤, 사람이 답하면 그때 다시 불러라. 묻지 않고 보내는 것은 서버가 막는다.',
  stale: '확인을 물은 뒤 사람이 두 번 이상 말해서 이 확인은 버렸다. 보낼 일이 아직 맞으면 assistant_prepare_send 부터 다시 하고 다시 물어라.',
}

const STATUS_WORDS: Record<string, string> = {
  working: '작업 중',
  waiting: '백그라운드 결과 기다리는 중',
  'needs-approval': '승인 기다림',
  'my-turn': '사람 차례 (물어봄)',
  done: '끝남',
  idle: '쉬는 중',
  ended: '끝남',
  unknown: '모름',
}

/** 비서가 소리 내어 말할 세션 이름: "[역할] 이름" → 자동 제목 → ID 앞 8자리 */
export function spokenNameOf(session: Pick<Session, 'id' | 'name' | 'title' | 'position'>): string {
  const name = session.name ?? session.title ?? session.id.slice(0, 8)
  return session.position ? `[${session.position}] ${name}` : name
}

export function clip(text: string | null, limit: number): string | null {
  if (text === null) return null
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

const OVERVIEW_TEXT_LIMIT = 160

export interface OverviewSession {
  sessionId: string
  name: string
  /** lead = 팀장·파트장, member = 팀원(웹), null = 그 밖 */
  role: 'lead' | 'member' | null
  kind: 'web' | 'external'
  attendance: 'present' | 'break'
  status: string
  /** 비서가 지시를 보낼 수 있는지 (근무 중인 웹 세션, 비서 자신 제외) */
  canSend: boolean
  lastText: string | null
}

export interface Overview {
  teams: { teamId: string; name: string; parts: { partId: string; name: string; sessions: OverviewSession[] }[]; sessions: OverviewSession[] }[]
  focusZone: OverviewSession[]
  /** 퇴근 세션 수 (내용은 싣지 않는다) */
  offDutyCount: number
}

/** 모든 팀·세션 상태를 짧게 (비서 문맥을 아낀다). 근무·휴식만 싣고 비서 자신은 뺀다 */
export function overviewOf(
  sessions: readonly Session[],
  teams: readonly { id: string; name: string; parts: readonly { id: string; name: string }[] }[],
  assistantId: string | null,
): Overview {
  const others = sessions.filter((s) => s.id !== assistantId)
  const shown = others.filter((s) => s.attendance !== 'off')
  const brief = (s: Session): OverviewSession => ({
    sessionId: s.id,
    name: spokenNameOf(s),
    role: s.role,
    kind: s.kind,
    attendance: s.attendance === 'break' ? 'break' : 'present',
    status: s.attendance === 'break' ? '휴식 (호스트 재시작 중)' : s.isResting ? '쉬게 함' : (STATUS_WORDS[s.status] ?? s.status),
    canSend: s.kind === 'web' && s.attendance === 'present',
    lastText: clip(s.lastAssistantText, OVERVIEW_TEXT_LIMIT),
  })
  const teamIds = new Set(teams.map((t) => t.id))
  return {
    teams: teams.map((team) => ({
      teamId: team.id,
      name: team.name,
      sessions: shown.filter((s) => s.teamId === team.id && !s.partId).map(brief),
      parts: team.parts.map((part) => ({
        partId: part.id,
        name: part.name,
        sessions: shown.filter((s) => s.teamId === team.id && s.partId === part.id).map(brief),
      })),
    })),
    focusZone: shown.filter((s) => !s.teamId || !teamIds.has(s.teamId)).map(brief),
    offDutyCount: others.length - shown.length,
  }
}

const READ_MESSAGE_LIMIT = 1_500
export const READ_DEFAULT_COUNT = 6
export const READ_MAX_COUNT = 20

/** 세션 최근 대화: 사람·claude 글만 (도구 호출·시스템 줄 빼고) 뒤에서 count 개, 글은 앞 1,500자 */
export function recentConversationOf(messages: readonly ChatMessage[], count: number): { role: 'user' | 'assistant'; at: string; text: string; from: string | null; isQueued: boolean }[] {
  return messages
    .filter((m): m is ChatMessage & { role: 'user' | 'assistant' } => (m.role === 'user' || m.role === 'assistant') && m.text.trim() !== '')
    .slice(-count)
    .map((m) => ({ role: m.role, at: m.timestamp, text: clip(m.text, READ_MESSAGE_LIMIT) ?? '', from: m.from?.name ?? null, isQueued: m.isQueued === true }))
}

/** read_session 의 count 해석: 빼면 기본, 1~20 정수만 */
export function parseReadCount(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return READ_DEFAULT_COUNT
  const count = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN
  return Number.isInteger(count) && count >= 1 && count <= READ_MAX_COUNT ? count : null
}

/** GET /api/daily 응답 (Today 창과 비서가 같이 쓴다) */
export interface DailyReportBody {
  today: string
  oldestDate: string
  date: string
  from: string
  to: string
  myDesk: { todosDone: DailyTodo[] }
  teams: { teamId: string; name: string; commits: DayCommits; tasks: DailyTask[]; tokens: DailyTokens; todosDone: DailyTodo[]; events: { joined: number; released: number } }[]
}

const DAILY_ITEM_LIMIT = 8
const DAILY_TEXT_LIMIT = 100

/** 오늘 한 일을 비서가 말하기 좋게 줄인다: 한 일이 있는 팀만 커밋 제목·task 앞부분·끝낸 할 일 몇 개, 없는 팀은 이름만 */
export function dailySummaryOf(report: DailyReportBody) {
  const active = report.teams.filter((t) => t.commits.items.length > 0 || t.tasks.length > 0 || t.todosDone.length > 0)
  return {
    date: report.date,
    isToday: report.date === report.today,
    teams: active.map((team) => ({
      name: team.name,
      commitCount: team.commits.items.length,
      commits: team.commits.items.slice(0, DAILY_ITEM_LIMIT).map((c) => clip(c.subject, DAILY_TEXT_LIMIT)),
      taskCounts: {
        done: team.tasks.filter((t) => t.status === 'done').length,
        failed: team.tasks.filter((t) => t.status === 'failed').length,
        running: team.tasks.filter((t) => t.status === 'running').length,
      },
      tasks: team.tasks.slice(0, DAILY_ITEM_LIMIT).map((t) => ({
        member: t.memberName ? (t.memberPosition ? `[${t.memberPosition}] ${t.memberName}` : t.memberName) : null,
        status: t.status,
        instruction: clip(t.instructionHead, DAILY_TEXT_LIMIT),
      })),
      todosDone: team.todosDone.slice(0, DAILY_ITEM_LIMIT).map((t) => clip(t.text, DAILY_TEXT_LIMIT)),
    })),
    quietTeams: report.teams.filter((t) => !active.includes(t)).map((t) => t.name),
    myDeskTodosDone: report.myDesk.todosDone.slice(0, DAILY_ITEM_LIMIT).map((t) => clip(t.text, DAILY_TEXT_LIMIT)),
  }
}

/** 이 PC 시각 글자 "2026-12-03 15:30" (비서가 사람에게 읽어 준다) */
export function localTimeText(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 비서를 어떻게 띄울지 (순수, 띄우기·늘 띄우기가 같이 쓴다). 비서는 늘 있는 고정 직원이라 사람이 화면에서 끝낸 것(dismissed)도 되살린다.
 * present = 근무 중(호스트 목록) · break = 휴식(호스트가 저절로 resume) · resume = 퇴근 기록이 있고 폴더가 있음 · create = 기록이 없음(처음·대화 없이 끝나 지워짐·퇴근 기록을 지움)
 */
export type AssistantPlan = 'present' | 'break' | 'resume' | 'create'

export function assistantPlanOf(state: { hasRecord: boolean; isRunning: boolean; isOnBreak: boolean; hasOffDutyWithFolder: boolean }): AssistantPlan {
  if (!state.hasRecord) return 'create'
  if (state.isRunning) return 'present'
  if (state.isOnBreak) return 'break'
  return state.hasOffDutyWithFolder ? 'resume' : 'create'
}

/** 늘 띄우기 다시 시도 간격의 첫 값·상한. 첫 값은 1분 점검보다 조금 짧아 다음 점검에 바로 다시 볼 수 있다 */
export const ASSISTANT_RETRY_BASE_MS = 55_000
export const ASSISTANT_RETRY_MAX_MS = 60 * 60_000

/**
 * 늘 띄우기가 같은 실패(띄우면 곧 꺼짐 — claude 로그인 없음·실행 파일 없음 등)를 1분마다 되풀이하지 않게 하는 간격 (순수, 시계는 부른 쪽).
 * 띄우기(resume·create)를 보낼 때마다 다음 시도를 55초 → 110초 → 220초 … 60분까지 늘리고, 근무·휴식으로 보이면 처음으로 돌린다
 */
export class AssistantRetry {
  private attempts = 0
  private nextAt = 0

  /** 지금 띄워 봐도 되는지 */
  canTry(now: number): boolean {
    return now >= this.nextAt
  }

  /** 띄우기를 보냈다 */
  noteStarted(now: number): void {
    this.nextAt = now + Math.min(ASSISTANT_RETRY_MAX_MS, ASSISTANT_RETRY_BASE_MS * 2 ** this.attempts)
    this.attempts += 1
  }

  /** 근무·휴식으로 보였다 (띄우기가 성공했다) */
  noteAlive(): void {
    this.attempts = 0
    this.nextAt = 0
  }

  /** 연달아 실패한 띄우기 수 (로그용) */
  get failures(): number {
    return Math.max(0, this.attempts - 1)
  }
}
