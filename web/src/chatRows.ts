import type { ChatMessage, ToolUse } from './types'

/** 작업 묶음에 들어간 claude 메시지 하나: 설명 글(답변 글이거나 글이 없으면 null)과 일반 도구 호출 */
export interface WorkPart {
  message: ChatMessage
  text: string | null
  toolUses: ToolUse[]
}

/** 답변 전 작업 묶음 = 한 줄로 접는 claude 의 중간 설명 글과 일반 도구 호출 */
export interface Work {
  /**
   * 묶음 구간(relay·질문 카드·사람 쪽·system 메시지 사이)의 첫 메시지 ID. 펼침 상태를 기억하는 키 (대화를 다시 받아도 그대로다).
   * 글·도구가 없는 메시지여도 구간 첫 메시지라 차례가 끝나 답변이 빠져도 바뀌지 않는다
   */
  key: string
  parts: WorkPart[]
  toolCount: number
  /** 도구 이름별 개수. 많은 순 (같으면 먼저 쓴 순) */
  toolCounts: { name: string; count: number }[]
  /** 첫 메시지부터 묶음 다음 메시지(답변·relay)까지. 다음 메시지가 없으면 마지막 메시지까지 */
  durationMs: number
  /**
   * 아직 안 끝난 묶음 = 차례가 진행 중이고 대화 맨 끝(대기 메시지 제외)의 묶음. 접혀 있어도 설명 글은 말풍선으로 보이고(도구 줄만 접힌다)
   * 줄에 시간이 없다. 아직 답변인지 모르는 가장 최근 글도 따로 빼지 않고 parts 의 제자리에 든다.
   * 지금 도는 도구(결과 없음)는 toolCount·toolCounts·parts 의 도구에서 빠진다 (끝난 도구가 없으면 toolCount 0 이고 줄을 그리지 않는다)
   */
  isInProgress: boolean
}

/**
 * 대화 탭의 한 줄. message = 사람 쪽·system 메시지(지금처럼 그린다), text = claude 글 말풍선(답변 또는 도구 없는 구간의 글),
 * work = 작업 묶음, special = 묶지 않는 도구 호출 (relay 말풍선·질문 카드. S 는 Chat 이 정한다)
 */
export type ChatRow<S> =
  | { kind: 'message'; message: ChatMessage }
  | { kind: 'text'; message: ChatMessage }
  | { kind: 'work'; work: Work }
  | { kind: 'special'; toolUse: ToolUse; special: S }

/**
 * 이만큼 긴 글은 뒤에 일을 더 했어도 답변으로 본다. 실제 세션에서 잰 것: 접힌 중간 설명 글은 거의 모두 100자 미만이고,
 * 300자가 넘는 것은 모두 보고·답이었다 (보고를 쓰고 이어서 팀원을 기다리는 등)
 */
export const LONG_TEXT_LENGTH = 300

interface RunItem {
  message: ChatMessage
  /** 메시지의 글. 앞에 답변 말풍선으로 이미 뺐으면 빈 글 */
  text: string
  /** classify 가 null 을 준 도구 호출 */
  toolUses: ToolUse[]
}

function workOf(allParts: WorkPart[], run: RunItem[], isInProgress: boolean): Work {
  // 진행 중 묶음은 지금 도는 도구(결과가 아직 없는 호출)를 개수·펼친 안쪽에서 뺀다 — 작업 중 표시기에 보이고, 끝나 결과가 들어오면 그때 든다.
  // 도구만 있던 part 가 비어도 parts 는 줄이지 않는다 (시간 계산·Chat 의 parts[0] 때문. 그리는 쪽이 빈 part 를 건너뛴다)
  const parts = isInProgress ? allParts.map((part) => ({ ...part, toolUses: part.toolUses.filter((toolUse) => toolUse.result !== null) })) : allParts
  const toolUses = parts.flatMap((part) => part.toolUses)
  const counts = new Map<string, number>()
  for (const toolUse of toolUses) counts.set(toolUse.name, (counts.get(toolUse.name) ?? 0) + 1)
  const lastPart = parts[parts.length - 1]
  const next = run[run.findIndex((item) => item.message === lastPart.message) + 1]
  const durationMs = Date.parse(next?.message.timestamp ?? lastPart.message.timestamp) - Date.parse(parts[0].message.timestamp)
  return {
    key: run[0].message.id,
    parts,
    toolCount: toolUses.length,
    toolCounts: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    durationMs: Math.max(0, durationMs) || 0,
    isInProgress,
  }
}

/**
 * relay·질문 카드 사이의 메시지들. 답변이 이 안에 있으면 묶음을 답변 바로 위에 둔다. 도구가 하나도 없으면 묶지 않고 글 말풍선 그대로.
 * 진행 중이면 답변을 빼지 않는다 (Chat 이 parts 의 설명 글을 시간 순서대로 그린다)
 */
function runRows<S>(run: RunItem[], answer: ChatMessage | undefined, isInProgress: boolean): ChatRow<S>[] {
  const separateAnswer = isInProgress ? undefined : answer
  const parts: WorkPart[] = run
    .map(({ message, text, toolUses }) => ({ message, text: message === separateAnswer || !text ? null : text, toolUses }))
    .filter((part) => part.text !== null || part.toolUses.length > 0)
  const rows: ChatRow<S>[] = parts.some((part) => part.toolUses.length > 0)
    ? [{ kind: 'work', work: workOf(parts, run, isInProgress) }]
    : parts.map((part) => ({ kind: 'text', message: part.message }))
  if (separateAnswer && run.some((item) => item.message === separateAnswer)) rows.push({ kind: 'text', message: separateAnswer })
  return rows
}

/**
 * 마지막 글이 아니어도 접지 않는 답변인지: 도구를 부르지 않은 글(거기서 차례가 끝났고, 사람 글 없이 다음 차례가 이어졌다 — 사용 한도가 풀려
 * 저절로 이어 할 때 등)이거나 긴 글. 중간 안내 요약(isUpdate)은 답변이 아니다
 */
function isEarlyAnswer(message: ChatMessage): boolean {
  return message.text !== '' && !message.isUpdate && (message.toolUses.length === 0 || message.text.length >= LONG_TEXT_LENGTH)
}

/**
 * 사람 쪽·system 메시지 사이의 claude 메시지들. 마지막으로 글이 있는 메시지의 글과 그 앞의 isEarlyAnswer 글이 답변이다 (묶음을 그 자리에서 나눈다).
 * isLive 면 이 구간이 진행 중인 차례의 끝이라 마지막 relay·질문 카드 뒤의 묶음이 진행 중이다
 */
function segmentRows<S>(segment: ChatMessage[], classify: (toolUse: ToolUse, message: ChatMessage) => S | null, isLive: boolean): ChatRow<S>[] {
  const answer = [...segment].reverse().find((message) => message.text && !message.isUpdate)
  const rows: ChatRow<S>[] = []
  let run: RunItem[] = []
  for (const message of segment) {
    const specials: ChatRow<S>[] = []
    const toolUses: ToolUse[] = []
    for (const toolUse of message.toolUses) {
      const special = classify(toolUse, message)
      if (special === null) toolUses.push(toolUse)
      else specials.push({ kind: 'special', toolUse, special })
    }
    if (message !== answer && isEarlyAnswer(message)) {
      // 앞 묶음 → 이 글 말풍선 → 이 메시지의 도구부터 새 묶음
      rows.push(...runRows<S>([...run, { message, text: message.text, toolUses: [] }], message, false))
      run = toolUses.length > 0 ? [{ message, text: '', toolUses }] : []
    } else {
      run.push({ message, text: message.text, toolUses })
    }
    // 지금 화면처럼 메시지 안에서는 글·일반 도구 다음에 relay·질문 카드. 그 자리에서 묶음을 나눈다
    if (specials.length > 0) {
      rows.push(...runRows<S>(run, answer, false), ...specials)
      run = []
    }
  }
  rows.push(...runRows<S>(run, answer, isLive))
  return rows
}

/**
 * 대화 메시지 → 화면 줄. 사람 쪽·system 메시지(대기 중 포함)가 구간을 나누고, 구간 안의 claude 중간 설명 글과 일반 도구 호출
 * (classify 가 null 을 준 것)을 작업 묶음으로 접는다 (답변이 여럿이면 답변마다 나눈다). 차례가 진행 중(isTurnInProgress)이고 대화 맨 끝(대기 메시지 제외)이
 * claude 메시지면 그 구간의 마지막 묶음은 아직 안 끝난 것이라 진행 중이다. classify 는 도구 호출과 그 호출이 든 메시지를 받는다
 */
export function buildChatRows<S>(
  messages: ChatMessage[],
  classify: (toolUse: ToolUse, message: ChatMessage) => S | null,
  isTurnInProgress: boolean,
): ChatRow<S>[] {
  const lastMessage = [...messages].reverse().find((message) => !message.isQueued)
  const liveMessage = isTurnInProgress && lastMessage?.role === 'assistant' ? lastMessage : undefined
  const rows: ChatRow<S>[] = []
  let segment: ChatMessage[] = []
  const flushSegment = () => segmentRows(segment, classify, liveMessage !== undefined && segment.at(-1) === liveMessage)
  for (const message of messages) {
    if (message.role === 'assistant') {
      segment.push(message)
      continue
    }
    rows.push(...flushSegment(), { kind: 'message', message })
    segment = []
  }
  rows.push(...flushSegment())
  return rows
}

/**
 * 줄의 키 (React key·그리는 범위의 시작 위치). 대화를 다시 받아도 같은 줄이면 같다.
 * 종류마다 앞말을 붙여 같은 메시지에서 나온 줄(묶음과 그 답변 등)이 겹치지 않는다
 */
export function rowKeyOf<S>(row: ChatRow<S>): string {
  switch (row.kind) {
    case 'message':
      return `m:${row.message.id}`
    case 'text':
      return `t:${row.message.id}`
    case 'work':
      return `w:${row.work.key}`
    case 'special':
      return `s:${row.toolUse.id}`
  }
}

/**
 * 화면 요소의 data-jump-key 가 든 줄의 번호. 없으면 -1. 키 꼴은 Chat 이 다는 것과 같다: 메시지 ID(말풍선·사람 쪽·system 글·
 * 묶음 안 설명 글), `<메시지 ID>:<순번>`(system 글 안 알림), `relay:<도구 ID>`·`relay:<메시지 ID>:<순번>`(지시·보고 한 줄),
 * `tool:<도구 ID>`(묶음 안 명령 줄), `artifact:<도구 ID>`(Artifact 카드)
 */
export function rowIndexOfJumpKey<S>(rows: ChatRow<S>[], jumpKey: string): number {
  if (jumpKey.startsWith('tool:')) {
    const toolId = jumpKey.slice('tool:'.length)
    return rows.findIndex((row) => row.kind === 'work' && row.work.parts.some((part) => part.toolUses.some((toolUse) => toolUse.id === toolId)))
  }
  if (jumpKey.startsWith('artifact:')) {
    const toolId = jumpKey.slice('artifact:'.length)
    return rows.findIndex((row) => row.kind === 'special' && row.toolUse.id === toolId)
  }
  const isRelay = jumpKey.startsWith('relay:')
  const id = isRelay ? jumpKey.slice('relay:'.length) : jumpKey
  return rows.findIndex((row) => {
    switch (row.kind) {
      case 'special':
        return isRelay && row.toolUse.id === id
      case 'message':
        return id === row.message.id || id.startsWith(`${row.message.id}:`)
      case 'text':
        return !isRelay && id === row.message.id
      case 'work':
        // 묶음 안에서 키가 붙는 것은 설명 글이 있는 말풍선뿐이다
        return !isRelay && row.work.parts.some((part) => part.message.id === id && part.text !== null)
    }
  })
}

/**
 * 접혀 있으면 이 메시지의 설명 글을 감추는 작업 묶음의 키 (점프가 찾은 글을 보이게 펼치려고). 끝난 묶음 안 설명 글이면 그 묶음,
 * 진행 중 묶음은 접혀 있어도 설명 글이 말풍선으로 보이므로 null. 답변·묶음 밖 메시지도 null
 */
export function hidingWorkKey<S>(rows: ChatRow<S>[], message: ChatMessage): string | null {
  for (const row of rows) {
    if (row.kind !== 'work' || row.work.isInProgress) continue
    if (row.work.parts.some((part) => part.message === message && part.text !== null)) return row.work.key
  }
  return null
}

/**
 * 맨 끝에 이어 붙은 대기 메시지(`isQueued` 인 message 줄) 묶음이 시작하는 줄 번호. 없으면 rows.length.
 * Chat 이 그 앞 줄 → 작업 중 표시기 → 대기 메시지 순으로 그린다 (대기 메시지는 지금 차례가 끝난 뒤에 claude 가 받는다)
 */
export function queuedTailStart<S>(rows: ChatRow<S>[]): number {
  let start = rows.length
  while (start > 0) {
    const row = rows[start - 1]
    if (row.kind !== 'message' || !row.message.isQueued) break
    start -= 1
  }
  return start
}
