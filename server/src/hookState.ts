import type { HookStatus } from './types.js'

export interface HookPayload {
  session_id: string
  cwd: string
  hook_event_name: string
  tool_name?: string
  last_assistant_message?: string
}

export interface HookState {
  status: HookStatus
  cwd: string
  lastAssistantText: string | null
  pendingTool: string | null
  updatedAt: string
  /** 이번 차례(UserPromptSubmit)를 시작한 시각. updatedAt 은 도구를 쓸 때마다 바뀌어 이걸 따로 둔다. 시작을 못 봤으면 null */
  workingSince: string | null
  /** SessionEnd 직전 상태. 호스트 재시작으로 끝났다가 --resume 으로 다시 뜬 세션을 ended 대신 보여 줄 때 쓴다. ended 가 아니면 null */
  statusBeforeEnd: HookStatus | null
  /** 마지막 UserPromptSubmit 시각. 차례가 끝나도 남는다 — 팀원 task 가 끝난 뒤 새 차례가 있었는지 본다 (turnEnd.ts). 못 봤으면 null */
  lastPromptAt: string | null
  /** 웹 중지(applyInterrupted)·API 오류(StopFailure 훅)로 마지막 말 없이 my-turn 이 됐는지. 다음 훅에서 지운다 (SessionEnd 는 끝나기 직전 값을 남긴다 — statusBeforeEnd 와 같이 쓴다) */
  isInterrupted: boolean
}

const statusByEvent: Record<string, HookStatus> = {
  SessionStart: 'idle',
  UserPromptSubmit: 'working',
  PermissionRequest: 'needs-approval',
  PostToolUse: 'working',
  Stop: 'my-turn',
  // API 오류로 끝난 차례. Claude Code 는 이때 Stop 을 보내지 않아(2.1.334 바이너리: api_error 로 돌아가기 전 StopFailure 만) 안 받으면 working 에 남는다
  StopFailure: 'my-turn',
  SessionEnd: 'ended',
}

/**
 * 웹에서 질문을 거절(취소·대화로 답하기 = deny)한 직후의 상태. deny 에는 PostToolUse 가 오지 않아 Stop 까지 몇 초 동안
 * needs-approval 로 남으므로 서버가 바로 working 으로 돌린다. 같은 차례라 workingSince 는 잇고, 다음 훅이 오면 평소대로 바뀐다.
 * 승인 대기가 아니면(이미 다른 훅이 왔거나 훅을 못 받았으면) 그대로 둔다
 */
export function applyQuestionDenied(previous: HookState | undefined, now: Date = new Date()): HookState | undefined {
  if (previous?.status !== 'needs-approval') return previous
  return { ...previous, status: 'working', pendingTool: null, updatedAt: now.toISOString() }
}

/**
 * 웹 승인 막대에서 승인(Enter)한 직후의 상태. PostToolUse 는 승인한 도구가 끝난 뒤에야 오므로 서버가 바로 working 으로 돌린다.
 * 같은 차례라 workingSince 는 잇는다. 승인 요청을 받은 시각(requestedAt = 그때의 updatedAt)의 승인 대기일 때만 —
 * 그 사이 다른 훅으로 바뀌었거나 새 승인 요청이 왔으면 그대로 둔다. 거절 뒤 대기 메시지로 바로 이어 일할 때(continued)도 쓴다
 */
export function applyApprovalAnswered(previous: HookState | undefined, requestedAt: string, now: Date = new Date()): HookState | undefined {
  if (previous?.status !== 'needs-approval' || previous.updatedAt !== requestedAt) return previous
  return { ...previous, status: 'working', pendingTool: null, updatedAt: now.toISOString() }
}

/**
 * 웹 승인 막대에서 거절(Esc)하고 jsonl 로 멈춘 것을 확인한 뒤의 상태. 거절은 도구 실행 중 중지와 같아 훅이 하나도 오지 않으므로(실측)
 * 서버가 my-turn 으로 돌린다 (applyInterrupted 와 같은 꼴 — 마지막 말 대신 중지로 끝난 차례라 isInterrupted). 조건은 applyApprovalAnswered 와 같다
 */
export function applyApprovalDenied(previous: HookState | undefined, requestedAt: string, now: Date = new Date()): HookState | undefined {
  if (previous?.status !== 'needs-approval' || previous.updatedAt !== requestedAt) return previous
  return { ...previous, status: 'my-turn', pendingTool: null, updatedAt: now.toISOString(), workingSince: null, isInterrupted: true }
}

/**
 * 웹에서 중지(Esc)하고 jsonl 로 멈춘 것을 확인한 뒤의 상태. Claude Code 는 중지에 Stop 훅을 보내지 않아(실측) working 으로 남으므로
 * 서버가 my-turn 으로 돌린다. Esc 를 보낸 그 차례(turnStartedAt = 그때의 workingSince)가 아직 working 일 때만 —
 * 그 사이 다른 훅으로 바뀌었으면 그대로 둔다. lastAssistantText 는 손대지 않는다 (중지에는 마지막 말이 없다)
 */
export function applyInterrupted(previous: HookState | undefined, turnStartedAt: string | null, now: Date = new Date()): HookState | undefined {
  if (previous?.status !== 'working' || previous.workingSince !== turnStartedAt) return previous
  return { ...previous, status: 'my-turn', pendingTool: null, updatedAt: now.toISOString(), workingSince: null, isInterrupted: true }
}

/**
 * 대화 입력 상자에서 셸 모드(`!명령`)를 실행한 직후의 상태. UserPromptSubmit 훅이 오지 않아(실측) 서버가 새 차례로 working 을 만든다.
 * 이미 작업 중(대기열에 들어간다)·승인 대기면 그대로 둔다. 끝은 Stop 훅이고, Stop 이 없는 때는 index.ts 의 watchShellTurn 이 푼다
 */
export function applyShellStarted(previous: HookState | undefined, cwd: string, now: Date = new Date()): HookState | undefined {
  if (previous?.status === 'working' || previous?.status === 'needs-approval') return previous
  return {
    status: 'working',
    cwd,
    lastAssistantText: previous?.lastAssistantText ?? null,
    pendingTool: null,
    updatedAt: now.toISOString(),
    workingSince: now.toISOString(),
    statusBeforeEnd: null,
    lastPromptAt: now.toISOString(),
    isInterrupted: false,
  }
}

export function applyHook(
  previous: HookState | undefined,
  payload: HookPayload,
  now: Date = new Date(),
): HookState | undefined {
  const status = statusByEvent[payload.hook_event_name]
  if (!status) return previous
  // 도구 사용·승인 대기는 같은 차례라 시작 시각을 잇는다. 이전 값이 없으면(서버 재시작 직후 등) 지어내지 않고 null
  const isSameTurn = payload.hook_event_name === 'PostToolUse' || payload.hook_event_name === 'PermissionRequest'
  return {
    status,
    cwd: payload.cwd,
    lastAssistantText:
      payload.hook_event_name === 'Stop'
        ? payload.last_assistant_message ?? null
        : previous?.lastAssistantText ?? null,
    pendingTool:
      payload.hook_event_name === 'PermissionRequest'
        ? payload.tool_name ?? null
        : null,
    updatedAt: now.toISOString(),
    workingSince:
      payload.hook_event_name === 'UserPromptSubmit'
        ? now.toISOString()
        : isSameTurn
          ? previous?.workingSince ?? null
          : null,
    statusBeforeEnd: payload.hook_event_name === 'SessionEnd' ? previous?.status ?? null : null,
    lastPromptAt: payload.hook_event_name === 'UserPromptSubmit' ? now.toISOString() : previous?.lastPromptAt ?? null,
    // StopFailure 의 last_assistant_message 는 오류 문구라 마지막 말로 쓰지 않고, 물음 판정 없이 my-turn 으로 보이게 한다 (turnEnd.ts)
    isInterrupted: payload.hook_event_name === 'SessionEnd' ? previous?.isInterrupted ?? false : payload.hook_event_name === 'StopFailure',
  }
}
