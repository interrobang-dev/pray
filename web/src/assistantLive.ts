/**
 * 앱 전체 Live(비서와 말로 대화)의 순수 함수: 상태 전이 `liveReducer`, 비서 상태 줄이기 `assistantStateOf`, 차례의 마지막 답 `lastReplyOf`.
 * 듣기(마이크)는 listening 일 때만 연다 — 보낸 뒤·비서 작업 중·읽는 중에는 마이크를 닫는다 (스피커 소리가 다시 받아써지지 않게).
 * 규칙 → .claude/rules/voice.md "앱 전체 Live". 마이크·요청·읽기는 useAssistantLive.ts
 */
import { attendanceOf, type ChatMessage, type Session } from './types'

/** 보낸 뒤 비서가 일을 시작하길 기다리는 최대 시간. 넘으면 답을 한 번 찾아보고(놓친 짧은 차례) 다시 듣는다 */
export const SENT_WAIT_MS = 10000
/** 비서를 만들거나 깨우는 최대 시간 (넘으면 끈다) */
export const WAKE_TIMEOUT_MS = 90000

/**
 * - waking: 비서를 만들거나 깨우는 중 (마이크 닫힘)
 * - listening: 마이크를 열고 듣는다 (안의 단계 starting·listening·speaking·transcribing 은 듣기 엔진이 준다)
 * - sent: 보냈다, 비서가 일을 시작하길 기다린다
 * - working: 비서 차례 (작업 중·승인 대기)
 * - fetching: 차례가 끝나 마지막 답을 받는 중
 * - reading: 답을 읽는 중
 */
export type LivePhase =
  | { kind: 'off' }
  | { kind: 'waking'; since: number }
  | { kind: 'listening' }
  | { kind: 'sent'; at: number }
  | { kind: 'working' }
  | { kind: 'fetching'; since: number }
  | { kind: 'reading'; text: string }

/** 비서 상태를 줄인 것: 없음(퇴근·목록에 없음)·휴식(호스트가 다시 띄우는 중)·사람 차례·비서 차례 */
export type AssistantState = 'missing' | 'break' | 'idle' | 'busy'

export type LiveEvent =
  /** 사람이 켰다 */
  | { type: 'start'; now: number }
  /** 끈다 (사람·마이크 오류·화면 떠남·비서가 퇴근·사라짐) */
  | { type: 'stop' }
  /** 비서 상태 (목록이 바뀔 때마다) */
  | { type: 'assistant'; state: AssistantState; now: number }
  /** 받아쓴 글을 비서에게 보냈다 */
  | { type: 'sent'; now: number }
  /** 끝난 차례의 마지막 답 (읽을 글. 없으면 null) */
  | { type: 'reply'; text: string | null }
  /** 읽기가 끝났다 (다 읽음·탭·Esc 로 멈춤·읽을 수 없음) */
  | { type: 'readEnd' }
  /** 시간 확인 (보낸 뒤 기다림·깨우기 시간 초과) */
  | { type: 'tick'; now: number }

export const LIVE_OFF: LivePhase = { kind: 'off' }

/** 상태 전이. 끄는 것(비서가 사라짐 등)도 여기서 off 로 — 알림 글은 부르는 쪽이 정한다 */
export function liveReducer(phase: LivePhase, event: LiveEvent): LivePhase {
  if (event.type === 'stop') return LIVE_OFF
  if (phase.kind === 'off') return event.type === 'start' ? { kind: 'waking', since: event.now } : phase
  switch (event.type) {
    case 'start':
      return phase
    case 'assistant': {
      const { state } = event
      if (phase.kind === 'waking') {
        if (state === 'idle') return { kind: 'listening' }
        if (state === 'busy') return { kind: 'working' }
        return phase
      }
      // 켠 뒤 비서가 퇴근·사라짐 → 끈다. 휴식(호스트 재시작)은 돌아올 때까지 마이크를 닫고 기다린다
      if (state === 'missing') return LIVE_OFF
      if (state === 'break') return { kind: 'waking', since: event.now }
      if (state === 'busy') {
        // 사람이 화면에서 직접 보냈어도 비서 차례면 듣기를 쉰다. 읽는 중·답을 받는 중에 새 차례가 시작되면 그것을 버린다
        return phase.kind === 'working' ? phase : { kind: 'working' }
      }
      // idle (사람 차례): 일하던 차례가 끝났으면 답을 받는다
      if (phase.kind === 'working') return { kind: 'fetching', since: event.now }
      return phase
    }
    case 'sent':
      return phase.kind === 'listening' ? { kind: 'sent', at: event.now } : phase
    case 'reply':
      if (phase.kind !== 'fetching') return phase
      return event.text ? { kind: 'reading', text: event.text } : { kind: 'listening' }
    case 'readEnd':
      return phase.kind === 'reading' ? { kind: 'listening' } : phase
    case 'tick':
      // 보냈는데 비서 차례가 안 보임 (슬래시 명령·목록 갱신 사이에 끝난 짧은 차례) → 답을 한 번 찾아본다
      if (phase.kind === 'sent' && event.now - phase.at >= SENT_WAIT_MS) return { kind: 'fetching', since: event.now }
      if (phase.kind === 'waking' && event.now - phase.since >= WAKE_TIMEOUT_MS) return LIVE_OFF
      return phase
  }
}

/** 마이크를 여는 단계 */
export function isListeningPhase(phase: LivePhase): boolean {
  return phase.kind === 'listening'
}

/** 세션 목록에서 그 비서의 상태. busy = 작업 중·승인 대기 (waiting·done·my-turn·unknown·idle 은 사람 차례) */
export function assistantStateOf(sessions: readonly Session[], assistantId: string | null): AssistantState {
  const session = assistantId ? sessions.find((s) => s.id === assistantId) : undefined
  if (!session || !session.isAssistant) return 'missing'
  const attendance = attendanceOf(session)
  if (attendance === 'off') return 'missing'
  if (attendance === 'break') return 'break'
  // Hand over 로 막 뜬 비서는 인계 글에 답할 때까지 입력이 막혀 있다 (서버 409) — 비서 차례로 본다
  if (session.handover) return 'busy'
  return session.status === 'working' || session.status === 'needs-approval' ? 'busy' : 'idle'
}

/**
 * Live 가 묶일 비서와 그 상태 (순수). 비서가 Hand over 로 바뀌면 새 비서를 따라간다:
 * 지금 비서(isAssistant, 퇴근 아님)가 묶인 것과 다르면 그것으로 바꾸고, 묶인 세션이 비서 표시를 잃었는데(넘겨줌) 새 비서가 아직 목록에 없으면 break 로 본다
 * (waking 으로 마이크를 닫고 기다리다 WAKE_TIMEOUT_MS 넘으면 끈다). 그 밖은 assistantStateOf 그대로
 */
export function liveTargetOf(sessions: readonly Session[], assistantId: string | null): { id: string | null; state: AssistantState } {
  if (!assistantId) return { id: null, state: 'missing' }
  const current = sessions.find((s) => s.isAssistant && attendanceOf(s) !== 'off')
  if (current && current.id !== assistantId) return { id: current.id, state: assistantStateOf(sessions, current.id) }
  const bound = sessions.find((s) => s.id === assistantId)
  if (!current && bound && !bound.isAssistant) return { id: assistantId, state: 'break' }
  return { id: assistantId, state: assistantStateOf(sessions, assistantId) }
}

/**
 * 서버 시계 - 이 기기 시계 (ms). 답 고르기의 sinceMs 를 서버 시계(jsonl timestamp 와 같은 PC 시계)로 바꿀 때 더한다.
 * 폰 시계가 PC 보다 몇 초 빠르면 바로 온 답이 "보낸 시각 2초 전" 앞으로 보여 읽지 않았다.
 * dateHeader = 응답의 Date 머리(초 단위라 +500ms 를 가운데로 본다), sentAt·receivedAt = 요청 앞뒤 이 기기 시각. 못 읽으면 0
 */
export function serverClockOffset(dateHeader: string | null, sentAt: number, receivedAt: number): number {
  const server = dateHeader ? Date.parse(dateHeader) : NaN
  if (!Number.isFinite(server)) return 0
  return server + 500 - (sentAt + receivedAt) / 2
}

/**
 * 마지막 차례(마지막 사람 말 뒤)의 마지막 claude 글. sinceMs 가 있으면 그 시각 뒤에 쓴 답만 (오래된 답을 다시 읽지 않게).
 * 사람 말 = role user (대기 중인 것은 아직 차례가 아니라 건너뛴다). 없으면 null
 */
export function lastReplyOf(messages: readonly ChatMessage[], sinceMs: number | null = null): string | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.role === 'user') {
      if (message.isQueued) continue
      return null
    }
    if (message.role !== 'assistant' || !message.text.trim()) continue
    if (sinceMs !== null && !(Date.parse(message.timestamp) >= sinceMs)) return null
    return message.text
  }
  return null
}
