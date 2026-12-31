import { randomBytes, timingSafeEqual } from 'node:crypto'
import { win32 } from 'node:path'
import { normalizeCwd } from '@pray/host/team'
import { isInFocusDir } from '@pray/host/focusZone'
import { parseScheduledText } from '@pray/host/scheduledMessage'
import type { DailyTask, DailyTodo, DailyTokens } from './dailyReport.js'
import type { DayCommits } from './dayCommits.js'
import { folderNameError, normalizeFolderPath, parentFolderOf } from './folderPicker.js'
import type { ChatMessage } from './messages.js'
import type { Session } from './types.js'
import type { Vcs } from './vcs.js'

/**
 * 비서 세션의 서버 규칙 (순수. 저장은 @pray/host/hq 의 readAssistant·setAssistant, 라우트·띄우기는 index.ts).
 * 비서 = Pray 가 전용 폴더에 만든 웹 세션 하나. 사람과 대화하며 비서 MCP 도구로 다른 세션을 보고, 사람이 확인한 지시만 보낸다
 */

/** 비서 세션의 역할 칩 (hq positions 에 넣는다). 이름은 고른 인물을 따른다 — @pray/host/dotCharacter 의 assistantNameOf */
export const ASSISTANT_POSITION = 'Assistant'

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

/** 다른 세션에 영향을 주는 일 하나 (지금 보내기 또는 예약) */
export interface SendAction {
  kind: 'send'
  targetId: string
  text: string
  /** 예약 시각 UTC ISO. null 이면 지금 보낸다 */
  at: string | null
  /** 퇴근한 세션이라 확인하면 먼저 다시 출근시킨다 (그 뒤 뜨기를 기다려 보낸다) */
  isClockIn?: boolean
}

/** 팀 만들기 하나 (폴더 만들기·git init 포함). 실행 직전에 폴더·그룹·팀을 다시 본다 */
export interface CreateTeamAction {
  kind: 'create-team'
  plan: TeamPlan
}

/** Focus Zone 임시 세션 만들기 + 첫 지시 (확인 한 번으로 둘 다). 세션 이름·역할은 없으면 null (화면 Focus Zone 새 세션과 같이 이름 없이 = 자동 제목) */
export interface FocusSessionAction {
  kind: 'focus-session'
  prompt: string
  name: string | null
  position: string | null
}

/** 승인 막대 답하기 (화면 승인 막대와 같은 POST /api/sessions/:id/approval) */
export interface ApprovalAction {
  kind: 'approval'
  targetId: string
  decision: 'approve' | 'deny'
}

/** 질문 카드 답하기 (POST /api/sessions/:id/answer 의 answers — 질문문 → 고른 라벨·직접 쓴 글) */
export interface AnswerAction {
  kind: 'answer'
  targetId: string
  answers: Record<string, string[]>
}

/** 팀(또는 파트)에 새 팀원 세션 띄우기 (화면 팀 "+" 의 Member 와 같은 startWebSession). 첫 지시는 실행 인자 prompt */
export interface StartSessionAction {
  kind: 'start-session'
  teamId: string
  partId: string | null
  prompt: string | null
  name: string | null
  position: string | null
}

/** 웹 세션 끝내기 (화면 End 와 같은 endWebSession) */
export interface EndSessionAction {
  kind: 'end-session'
  targetId: string
}

/** 작업 중지 (화면 [Stop] 과 같은 POST /api/sessions/:id/interrupt) */
export interface StopAction {
  kind: 'stop'
  targetId: string
}

/** 모델·effort 바꾸기 (화면 Model & effort 와 같은 PUT /api/sessions/:id/model) */
export interface ModelAction {
  kind: 'model'
  targetId: string
  model: string
  effort: string | null
}

/** PC 조작 시작 (screenControl.ts). 확인은 지시 하나에 한 번이고 그 뒤 보기·동작은 확인 없이 한다 */
export interface ScreenControlAction {
  kind: 'screen-control'
  goal: string
}

/** PC 조작 모드 켜기. 켜 두는 동안은 지시마다 확인하지 않아, 켤 때 한 번 확인한다 */
export interface ScreenModeAction {
  kind: 'screen-mode'
}

export type AssistantAction =
  | SendAction
  | CreateTeamAction
  | FocusSessionAction
  | ApprovalAction
  | AnswerAction
  | StartSessionAction
  | EndSessionAction
  | StopAction
  | ModelAction
  | ScreenControlAction
  | ScreenModeAction

/** 일 종류 → 그 확인 도구 이름 (거절 문구·next 에 쓴다) */
export const CONFIRM_TOOLS: Record<AssistantAction['kind'], string> = {
  send: 'assistant_confirm_send',
  'create-team': 'assistant_confirm_create_team',
  'focus-session': 'assistant_confirm_focus_session',
  approval: 'assistant_confirm_approval',
  answer: 'assistant_confirm_answer',
  'start-session': 'assistant_confirm_start_session',
  'end-session': 'assistant_confirm_end_session',
  stop: 'assistant_confirm_stop',
  model: 'assistant_confirm_model',
  'screen-control': 'assistant_confirm_screen_control',
  'screen-mode': 'assistant_confirm_screen_mode',
}

/** prepare 응답의 next (비서가 읽는다) */
export function confirmNextOf(kind: AssistantAction['kind'], verb: string): string {
  return `이 readBack 을 사람에게 읽어 주고 ${verb} 물은 뒤 차례를 끝내라. 사람이 승낙하면 그 다음 차례에 ${CONFIRM_TOOLS[kind]} 를 불러라.`
}

/** 사람이 확인하기 전까지 서버 메모리에만 있는 일 */
export type PendingConfirm = AssistantAction & {
  id: string
  preparedAt: number
  /** prepare 때까지 센 사람 입력 수 */
  promptCountAtPrepare: number
}

export type ConfirmRejection = 'unknown' | 'expired' | 'no-reply' | 'stale' | 'wrong-tool'

/**
 * 확인 2단계. 지침만 믿지 않고 서버가 막는다 (보내기·팀 만들기가 같은 게이트를 쓴다):
 * prepare 가 확인 ID 를 주고, confirm 은 prepare 뒤 비서 세션에 사람의 새 입력(UserPromptSubmit 훅)이 정확히 하나 온 뒤에만 통과한다.
 * - 아직 사람 입력이 없음(no-reply): 비서가 묻지 않고 바로 confirm 한 것. pending 은 남겨 둔다 (사람이 답한 뒤 다시 부르면 된다)
 * - 사람 입력이 둘 이상(stale): 확인 대신 다른 말을 했고 그 뒤에 또 말했다. 버린다 — 다시 prepare 하고 다시 물어야 한다
 * - 시간 초과(expired)·모르는 ID(unknown): 버린다
 * - 다른 일의 confirm 도구로 부름(wrong-tool): 남겨 둔다 (보내기 ID 로 팀 만들기를 하거나 그 반대가 되지 않게)
 * 사람 입력이 "네" 인지는 서버가 알 수 없다 (받아쓰기 글이라 낱말로 가리면 틀린다) — 그 하나의 답을 해석하는 것은 비서다.
 * 한 번에 하나만 둔다 (새 prepare 가 종류와 상관없이 앞 것을 바꾼다). 서버 메모리라 서버를 재시작하면 사라진다
 */
export class ConfirmGate {
  private promptCount = 0
  private pending: PendingConfirm | null = null

  /** 비서 세션의 UserPromptSubmit. `<` 로 시작하는 글(백그라운드 작업 알림 등 Claude Code 가 넣는 것)은 사람 입력으로 세지 않는다. 셌으면 true */
  notePrompt(prompt: unknown): boolean {
    if (typeof prompt === 'string' && prompt.trimStart().startsWith('<')) return false
    this.promptCount += 1
    return true
  }

  prepare(input: AssistantAction & { id: string }, now: number): PendingConfirm {
    this.pending = { ...input, preparedAt: now, promptCountAtPrepare: this.promptCount }
    return this.pending
  }

  current(now: number): PendingConfirm | null {
    if (this.pending && now - this.pending.preparedAt > CONFIRM_TTL_MS) this.pending = null
    return this.pending
  }

  confirm<K extends AssistantAction['kind']>(
    kind: K,
    id: string,
    now: number,
  ): { confirmed: Extract<PendingConfirm, { kind: K }> } | { rejection: ConfirmRejection } {
    const pending = this.pending
    if (!pending || pending.id !== id) return { rejection: 'unknown' }
    if (pending.kind !== kind) return { rejection: 'wrong-tool' }
    if (now - pending.preparedAt > CONFIRM_TTL_MS) {
      this.pending = null
      return { rejection: 'expired' }
    }
    const replies = this.promptCount - pending.promptCountAtPrepare
    if (replies === 0) return { rejection: 'no-reply' }
    this.pending = null
    if (replies > 1) return { rejection: 'stale' }
    return { confirmed: pending as Extract<PendingConfirm, { kind: K }> }
  }

  /** 사람이 비서를 끊었다: 기다리던 확인을 버린다 — 끊은 뒤 한 말이 그 확인의 승낙으로 세어지지 않게 */
  drop(): void {
    this.pending = null
  }

  /** 비서 세션이 바뀌면 (새로 만듦) 세던 것을 버린다 */
  reset(): void {
    this.promptCount = 0
    this.pending = null
  }
}

/** confirm 거절 문구 — 비서 claude 가 읽는다 (화면 글자가 아니다) */
export const CONFIRM_REJECTION_MESSAGES: Record<ConfirmRejection, string> = {
  unknown: '확인 ID 가 없거나 이미 쓰였다. 그 일의 준비 도구(assistant_prepare_*)부터 다시 하고 사람에게 다시 물어라.',
  expired: '확인 ID 의 시간(5분)이 지났다. 그 일의 준비 도구(assistant_prepare_*)부터 다시 하고 사람에게 다시 물어라.',
  'no-reply':
    '아직 사람이 답하지 않았다. 할 일(readBack)을 사람에게 소리 내어 읽어 주고 "할까요?" 라고 물은 뒤, 사람이 답하면 그때 다시 불러라. 묻지 않고 하는 것은 서버가 막는다.',
  stale: '확인을 물은 뒤 사람이 두 번 이상 말해서 이 확인은 버렸다. 할 일이 아직 맞으면 준비 도구부터 다시 하고 다시 물어라.',
  'wrong-tool':
    '이 확인 ID 는 다른 일의 것이다. 준비 도구 응답의 next 에 적힌 assistant_confirm_* 도구로 불러라 (확인은 그대로 남아 있다).',
}

/** 비서 팀 만들기에서 폴더를 주지 않았을 때의 부모 폴더. 이 PC 사용자의 프로젝트는 모두 C:\workspace 아래에 있다 (pray 도 C:\workspace\pray) */
export const DEFAULT_TEAM_PARENT = 'C:\\workspace'

/** 팀 이름 상한 (목록·사무실 라벨에 들어가는 이름이라 짧게) */
export const MAX_TEAM_NAME = 100

/** 비서가 만들 팀. folder 는 normalizeFolderPath 를 지난 Windows 절대 경로 */
export interface TeamPlan {
  name: string
  folder: string
  groupId: string
  groupName: string
  gitInit: boolean
  /** 팀을 만든 뒤 팀장(리드)도 띄울지 (기본 true) */
  startLead: boolean
  /** 띄운 팀장의 첫 지시 (spawn prompt). 없으면 null — 있을 때만 자동 보고로 지켜본다 */
  leadPrompt: string | null
}

export type Problem = { status: 400 | 403 | 404 | 409; message: string }

/** 같은 그룹·같은 폴더 팀 검사 (prepare 와 confirm 이 같이 쓴다). 문구는 비서 claude 가 읽는다 */
export function teamPlanProblem(
  plan: TeamPlan,
  office: { groups: { id: string }[]; teams: { name: string; cwd: string }[] },
  focusDir: string | null = null,
): Problem | null {
  if (focusDir && isInFocusDir(plan.folder, focusDir)) return { status: 400, message: `Focus Zone 전용 폴더(${focusDir}) 아래에는 팀을 만들지 않는다. 다른 폴더를 줘라` }
  if (!office.groups.some((group) => group.id === plan.groupId)) return { status: 404, message: `${plan.groupName} 그룹이 이제 없다. 준비부터 다시 해라` }
  const same = office.teams.find((team) => normalizeCwd(team.cwd) === normalizeCwd(plan.folder))
  if (same) return { status: 409, message: `이 폴더(${plan.folder})의 팀이 이미 있다: ${same.name}. 같은 폴더 팀은 만들지 않는다` }
  return null
}

/**
 * 비서의 팀 만들기 입력 → 만들 팀 (순수). 폴더를 빼면 DEFAULT_TEAM_PARENT\<이름> (그때 이름은 폴더 이름 규칙 folderNameError 를 지나야 한다),
 * 그룹을 빼면 첫 그룹, 그룹 이름은 앞뒤 공백·대소문자를 무시하고 찾는다 (못 찾으면 있는 그룹 이름을 알려 준다). gitInit·startLead 기본 true
 */
export function teamPlanOf(
  input: { name?: unknown; folder?: unknown; group?: unknown; gitInit?: unknown; startLead?: unknown; leadPrompt?: unknown },
  office: { groups: { id: string; name: string }[]; teams: { name: string; cwd: string }[] },
): { plan: TeamPlan } | { problem: Problem } {
  const bad = (message: string): { problem: Problem } => ({ problem: { status: 400, message } })
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (name === '' || name.length > MAX_TEAM_NAME) return bad(`팀 이름은 1~${MAX_TEAM_NAME}자`)
  if (input.gitInit !== undefined && input.gitInit !== null && typeof input.gitInit !== 'boolean') return bad('gitInit 은 true·false')
  if (input.startLead !== undefined && input.startLead !== null && typeof input.startLead !== 'boolean') return bad('startLead 는 true·false')
  let leadPrompt: string | null = null
  if (input.leadPrompt !== undefined && input.leadPrompt !== null && !(typeof input.leadPrompt === 'string' && input.leadPrompt.trim() === '')) {
    if (input.startLead === false) return bad('leadPrompt 는 팀장을 띄울 때만 준다 (startLead false 와 같이 쓸 수 없다)')
    const text = parseScheduledText(input.leadPrompt)
    if ('error' in text) {
      return bad(text.error === 'length' ? '팀장 첫 지시는 1~10,000자' : text.error === 'slash' ? '/ 로 시작하는 글(슬래시 명령)은 첫 지시로 쓰지 않는다' : '글이 \\ 로 끝나면 안 된다')
    }
    // 첫 지시는 claude 실행 인자(spawn prompt)라 - 로 시작하면 옵션으로 읽힌다 (Focus Zone 과 같다)
    if (text.text.startsWith('-')) return bad('팀장 첫 지시는 - 로 시작하면 안 된다 (앞에 말을 붙여라)')
    leadPrompt = text.text
  }
  let folder: string | null
  if (input.folder === undefined || input.folder === null || (typeof input.folder === 'string' && input.folder.trim() === '')) {
    const nameError = folderNameError(name)
    if (nameError) return bad(`팀 이름을 폴더 이름으로 쓸 수 없다 (${nameError}). 폴더 경로를 따로 줘라`)
    folder = win32.join(DEFAULT_TEAM_PARENT, name)
  } else {
    folder = normalizeFolderPath(typeof input.folder === 'string' ? input.folder.trim() : input.folder)
    if (!folder) return bad('폴더는 C:\\workspace\\이름 같은 드라이브 절대 경로여야 한다')
  }
  if (office.groups.length === 0) return { problem: { status: 404, message: '그룹이 하나도 없다. 사람이 화면에서 그룹을 먼저 만들어야 한다' } }
  let group = office.groups[0]
  if (input.group !== undefined && input.group !== null && !(typeof input.group === 'string' && input.group.trim() === '')) {
    const wanted = typeof input.group === 'string' ? input.group.trim().toLowerCase() : ''
    const found = office.groups.find((g) => g.name.trim().toLowerCase() === wanted)
    if (!found) return { problem: { status: 404, message: `그룹을 찾지 못했다: ${String(input.group)}. 있는 그룹: ${office.groups.map((g) => g.name).join(', ')}` } }
    group = found
  }
  const plan: TeamPlan = { name, folder, groupId: group.id, groupName: group.name, gitInit: input.gitInit !== false, startLead: input.startLead !== false, leadPrompt }
  const problem = teamPlanProblem(plan, office)
  return problem ? { problem } : { plan }
}

export type FolderState = 'missing' | 'not-folder' | 'folder'

/** 실행 직전에 디스크에서 본 것: 폴더·위 폴더 상태, 폴더(없으면 위 폴더)가 든 저장소 (detectVcs — 위로 올라가며 찾는다) */
export interface TeamFolderFacts {
  state: FolderState
  parentState: FolderState
  vcs: Vcs | null
}

/** 할 일: 폴더를 만들지, git init 을 할지·건너뛸지 */
export interface TeamSteps {
  createFolder: boolean
  git: 'init' | 'skip-repo' | 'off'
  vcs: Vcs | null
}

/**
 * 폴더 상태 → 할 일 (순수). 없는 폴더는 위 폴더 안에 하나만 만든다 (재귀 아님, 이름 규칙은 /api/fs/mkdir 와 같은 folderNameError).
 * 이미 있는 폴더는 비었든 아니든 그대로 쓴다. 이미 git·SVN 저장소 안이면 git init 은 건너뛴다 (/api/team 은 409 지만 비서는 건너뛰고 알린다)
 */
export function teamStepsOf(plan: TeamPlan, facts: TeamFolderFacts): TeamSteps | { problem: Problem } {
  if (facts.state === 'not-folder') return { problem: { status: 409, message: `${plan.folder} 는 폴더가 아니라 파일이다` } }
  let createFolder = false
  if (facts.state === 'missing') {
    const parent = parentFolderOf(plan.folder)
    if (parent === '') return { problem: { status: 404, message: `드라이브가 없다: ${plan.folder}` } }
    const nameError = folderNameError(win32.basename(plan.folder))
    if (nameError) return { problem: { status: 400, message: `폴더 이름을 쓸 수 없다 (${nameError})` } }
    if (facts.parentState !== 'folder') return { problem: { status: 404, message: `위 폴더가 없다: ${parent}. 폴더는 한 단계만 만든다` } }
    createFolder = true
  }
  const git = !plan.gitInit ? 'off' : facts.vcs ? 'skip-repo' : 'init'
  return { createFolder, git, vcs: facts.vcs }
}

/** 사람에게 읽어 줄 할 일 (소리로 읽힌다) */
export function teamReadBackOf(plan: TeamPlan, steps: TeamSteps): string {
  const where = steps.createFolder ? `${plan.folder} 폴더를 새로 만들고` : `이미 있는 ${plan.folder} 폴더로`
  const git =
    steps.git === 'init'
      ? ' git init 한 뒤'
      : steps.git === 'skip-repo'
        ? ` (이미 ${steps.vcs?.kind === 'svn' ? 'SVN' : 'git'} 저장소 안이라 git init 은 건너뛰고)`
        : ' (git init 은 하지 않고)'
  const team = `${where}${git} ${plan.groupName} 그룹에 ${plan.name} 팀을 만들`
  if (plan.startLead && plan.leadPrompt) return `${team}고 팀장도 띄워 이렇게 시킬게요: ${plan.leadPrompt}`
  return `${team}${plan.startLead ? '고 팀장도 띄울' : ''}게요.`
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

/** Focus Zone 세션 이름 상한 (팀 이름과 같다) */
export const MAX_FOCUS_SESSION_NAME = MAX_TEAM_NAME

/**
 * 비서 Focus Zone 세션 준비의 입력 해석 (문구는 비서 claude 가 읽는다). prompt 는 예약 보내기와 같은 꼴 검사를 먼저 거친 글(text)이다.
 * 첫 지시는 claude 실행 인자(spawn prompt)로 넘기므로 `-` 로 시작하면 옵션으로 읽힌다 — 거절한다.
 * position 은 parsePositionInput 결과 (undefined = 꼴이 틀림)
 */
export function focusSessionPlanOf(
  text: string,
  name: unknown,
  position: string | null | undefined,
): { plan: Omit<FocusSessionAction, 'kind'> } | { problem: Problem } {
  if (text.startsWith('-')) return { problem: { status: 400, message: '첫 지시는 - 로 시작하면 안 된다 (앞에 말을 붙여라)' } }
  if (name !== undefined && name !== null && typeof name !== 'string') return { problem: { status: 400, message: 'name 은 글이어야 한다' } }
  const trimmedName = typeof name === 'string' ? name.trim() : ''
  if (trimmedName.length > MAX_FOCUS_SESSION_NAME || /[\r\n]/.test(trimmedName)) {
    return { problem: { status: 400, message: `세션 이름은 ${MAX_FOCUS_SESSION_NAME}자 이하 한 줄` } }
  }
  if (position === undefined) return { problem: { status: 400, message: '역할(role)은 1~12자 한 줄, [ ] 없이 (예: FE, BE, QA)' } }
  return { plan: { prompt: text, name: trimmedName || null, position } }
}

/** 사람에게 읽어 줄 Focus Zone 세션 만들기 글 */
export function focusReadBackOf(plan: Omit<FocusSessionAction, 'kind'>): string {
  const label = [plan.position ? `[${plan.position}]` : null, plan.name].filter(Boolean).join(' ')
  return `Focus Zone 에 임시 세션${label ? `(${label})` : ''}을 새로 만들어 이렇게 시킬게요: ${plan.prompt}`
}

/** 비서 Focus Zone 세션 끝내기 판정에 쓰는 세션 사실 */
export interface FocusEndFacts {
  /** hq assistantFocusSessions 에 있는지 */
  isCreatedByAssistant: boolean
  /** 세션 목록에 있는지 (근무·휴식) */
  isListed: boolean
  attendance: 'present' | 'break' | 'off' | null
  /** cwd 가 focus 폴더 아래인지 */
  isInFocusDir: boolean
  /** 서버 훅 상태 (서버 판정은 훅 상태를 본다) */
  hookStatus: string | null
}

/**
 * 비서 Focus Zone 세션 끝내기 거절 이유 (없으면 null). 확인 없이 끝내므로 비서가 만든 Focus Zone 세션만, 차례 중이면 거절한다 —
 * 끝내면 하던 일이 잘리고 기록도 없이 사라져 되돌릴 수 없다. 비서는 기다렸다 다시 부르면 된다
 */
export function focusEndProblem(facts: FocusEndFacts): Problem | null {
  if (!facts.isCreatedByAssistant) return { status: 403, message: '비서가 만든 Focus Zone 임시 세션만 끝낼 수 있다. 다른 세션은 사람이 화면에서 끝낸다' }
  if (!facts.isListed || facts.attendance === 'off') return { status: 404, message: '그 세션은 이미 끝났다 (목록에 없다)' }
  if (!facts.isInFocusDir) return { status: 403, message: 'Focus Zone 폴더의 세션이 아니라 끝낼 수 없다' }
  if (facts.hookStatus === 'working') return { status: 409, message: '아직 작업 중이다. 끝날 때까지 기다렸다가(assistant_overview 로 확인) 다시 불러라' }
  if (facts.hookStatus === 'needs-approval') {
    return { status: 409, message: '승인·질문을 기다리는 중이다. 사람에게 알리고, 사람이 화면에서 답하거나 끝내게 한다' }
  }
  return null
}

export interface OverviewSession {
  sessionId: string
  name: string
  /** lead = 팀장·파트장, member = 팀원(웹), null = 그 밖 */
  role: 'lead' | 'member' | null
  kind: 'web' | 'external'
  attendance: 'present' | 'break'
  status: string
  /** 비서가 지시를 보낼 수 있는지 (웹 세션, 비서 자신 제외. 휴식이면 돌아온 뒤 보낸다) */
  canSend: boolean
  /** 비서가 만든 Focus Zone 임시 세션인지 (assistant_end_focus_session 으로 끝낼 수 있다) */
  createdByAssistant: boolean
  lastText: string | null
}

export interface Overview {
  teams: { teamId: string; name: string; parts: { partId: string; name: string; sessions: OverviewSession[] }[]; sessions: OverviewSession[] }[]
  focusZone: OverviewSession[]
  /** 퇴근 세션 수 */
  offDutyCount: number
  /** 퇴근한 웹 세션 (최근 퇴근순 OFF_DUTY_LIST_LIMIT 개). 다시 출근시켜 지시할 수 있다 (assistant_prepare_send) */
  offDuty: { sessionId: string; name: string; team: string | null; endedAt: string | null }[]
}

export const OFF_DUTY_LIST_LIMIT = 10

/** 모든 팀·세션 상태를 짧게 (비서 문맥을 아낀다). 근무·휴식만 싣고 비서 자신은 뺀다 */
export function overviewOf(
  sessions: readonly Session[],
  teams: readonly { id: string; name: string; parts: readonly { id: string; name: string }[] }[],
  assistantId: string | null,
  assistantFocusIds: readonly string[] = [],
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
    canSend: s.kind === 'web',
    createdByAssistant: assistantFocusIds.includes(s.id),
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
    offDuty: others
      .filter((s) => s.attendance === 'off' && s.kind === 'web')
      .sort((a, b) => (b.offDuty?.endedAt ?? '').localeCompare(a.offDuty?.endedAt ?? ''))
      .slice(0, OFF_DUTY_LIST_LIMIT)
      .map((s) => ({
        sessionId: s.id,
        name: spokenNameOf(s),
        team: teams.find((t) => t.id === s.teamId)?.name ?? null,
        endedAt: s.offDuty?.endedAt ?? null,
      })),
  }
}

const READ_MESSAGE_LIMIT = 1_500
export const READ_DEFAULT_COUNT = 6
export const READ_MAX_COUNT = 20

/** 세션 최근 대화: 사람·claude 글만 (도구 호출·중간 안내 요약·시스템 줄 빼고) 뒤에서 count 개, 글은 앞 1,500자 */
export function recentConversationOf(messages: readonly ChatMessage[], count: number): { role: 'user' | 'assistant'; at: string; text: string; from: string | null; isQueued: boolean }[] {
  return messages
    .filter((m): m is ChatMessage & { role: 'user' | 'assistant' } => (m.role === 'user' || m.role === 'assistant') && m.text.trim() !== '' && !m.isUpdate)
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

/** 팀·파트를 이름 또는 ID 로 찾는다 (앞뒤 공백·대소문자 무시, 같은 이름의 첫 것). 문구는 비서가 읽는다 */
export function teamTargetOf(
  teams: readonly { id: string; name: string; parts: readonly { id: string; name: string }[] }[],
  team: unknown,
  part: unknown,
): { teamId: string; teamName: string; partId: string | null; partName: string | null } | { problem: Problem } {
  if (typeof team !== 'string' || !team.trim()) return { problem: { status: 400, message: 'team(팀 이름 또는 teamId)이 필요하다' } }
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const found = teams.find((t) => t.id === team) ?? teams.find((t) => same(t.name, team))
  if (!found) return { problem: { status: 404, message: `그런 팀이 없다. 있는 팀: ${teams.map((t) => t.name).join(', ') || '없음'}` } }
  if (part === undefined || part === null || part === '') return { teamId: found.id, teamName: found.name, partId: null, partName: null }
  if (typeof part !== 'string') return { problem: { status: 400, message: 'part 는 글이어야 한다' } }
  const foundPart = found.parts.find((p) => p.id === part) ?? found.parts.find((p) => same(p.name, part))
  if (!foundPart) return { problem: { status: 404, message: `${found.name} 팀에 그런 파트가 없다. 있는 파트: ${found.parts.map((p) => p.name).join(', ') || '없음'}` } }
  return { teamId: found.id, teamName: found.name, partId: foundPart.id, partName: foundPart.name }
}

/** 사람에게 읽어 줄 팀 새 세션 글. name 은 정해 둔 이름(사람이 말한 것 또는 추천) */
export function startSessionReadBackOf(place: string, name: string, position: string | null, prompt: string | null): string {
  const label = [position ? `[${position}]` : null, name].filter(Boolean).join(' ')
  return prompt ? `${place}에 새 팀원 ${label}을(를) 띄워 이렇게 시킬게요: ${prompt}` : `${place}에 새 팀원 ${label}을(를) 띄울게요 (첫 지시 없이).`
}

/** 비서가 준 질문 답 (질문문 → 고른 라벨·직접 쓴 글 배열) 꼴만 본다. 질문과 맞는지는 서버가 buildAnswers 로 본다 */
export function parseAnswerInput(raw: unknown): Record<string, string[]> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const result: Record<string, string[]> = {}
  for (const [question, value] of Object.entries(raw)) {
    const list = typeof value === 'string' ? [value] : value
    if (!Array.isArray(list) || list.length === 0 || !list.every((v) => typeof v === 'string' && v.trim())) return null
    result[question] = list.map((v: string) => v.trim())
  }
  return Object.keys(result).length ? result : null
}

/** 화면 API 의 영어 거절을 비서에게 넘기는 한 줄 */
export function routeFailureText(what: string, status: number, body: unknown): string {
  const message = body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string' ? (body as { message: string }).message : `HTTP ${status}`
  return `확인은 됐지만 ${what}: ${message} (${status})`
}

/** 승인을 기다리는 도구 호출의 입력 앞부분 (사람에게 무엇을 승인하는지 말하려고). 결과가 없는 마지막 그 이름 도구. 없으면 null */
export function pendingToolInputOf(messages: readonly ChatMessage[], toolName: string | null, limit = 400): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message.role === 'user' && !message.isQueued) return null
    for (let j = message.toolUses.length - 1; j >= 0; j -= 1) {
      const tool = message.toolUses[j]
      if (tool.result !== null || (toolName !== null && tool.name !== toolName)) continue
      return clip(typeof tool.input === 'string' ? tool.input : JSON.stringify(tool.input ?? null), limit)
    }
  }
  return null
}
