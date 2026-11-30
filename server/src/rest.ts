import type { Session, SessionStatus } from './types.js'

/**
 * 세션 쉬게 하기(Rest) 판정 (순수). 사람이 화면에서 쉬게 한 시각(hq.json restedAt)으로 표시 상태만 idle 로 바꾼다.
 * 훅 상태·서버의 다른 판정은 바꾸지 않고 claude 에 아무것도 보내지 않는다
 */

/** 쉬게 할 수 있는 표시 상태. working·waiting·needs-approval 은 그 상태 그대로 보인다 */
const RESTABLE_STATUSES: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['done', 'my-turn', 'idle', 'unknown'])

export interface RestFacts {
  /** 쉬게 한 시각 (hq.json). 쉬게 한 적이 없으면 undefined */
  restedAt: string | undefined
  attendance: Session['attendance']
  /** 쉬기를 넣기 전 표시 상태 (sessionStatus) */
  status: SessionStatus
  /** 훅의 마지막 UserPromptSubmit 시각. 못 봤으면 null */
  lastPromptAt: string | null
  /** jsonl 의 마지막 대화 줄 시각 (TranscriptSummary.turnEndedAt — cost-state·메타·알림 줄은 빠진다). 없으면 null */
  turnEndedAt: string | null
}

/**
 * 지금 쉬는 중인지: 근무 중이고 쉴 수 있는 상태이며 쉬게 한 뒤 새 차례가 없다.
 * 새 차례는 시각으로 보므로(훅·jsonl 어느 쪽이든 쉬게 한 시각보다 뒤) 그 차례가 끝난 뒤에도, 서버가 훅을 잃은 뒤에도 되살아나지 않는다
 */
export function isResting(facts: RestFacts): boolean {
  if (typeof facts.restedAt !== 'string' || facts.attendance !== 'present' || !RESTABLE_STATUSES.has(facts.status)) return false
  const restedAt = Date.parse(facts.restedAt)
  if (Number.isNaN(restedAt)) return false
  const isAfterRest = (iso: string | null) => iso !== null && Date.parse(iso) > restedAt
  return !isAfterRest(facts.lastPromptAt) && !isAfterRest(facts.turnEndedAt)
}

/**
 * 쉬게 하기·되돌리기를 거절하는 이유 (409 문구. 화면 web/src/rest.ts 가 같은 규칙으로 버튼을 막는다 — 같이 고친다). 없으면 null.
 * 되돌리기는 근무 중이기만 하면 된다 (그 사이 새 차례가 시작됐어도)
 */
export function restConflict(session: Pick<Session, 'attendance' | 'status' | 'question' | 'handover'>, isRestRequested: boolean): string | null {
  if (session.attendance !== 'present') return 'Not on duty'
  if (!isRestRequested) return null
  if (session.question) return "Can't rest while claude is asking a question"
  if (session.handover) return "Can't rest while handing over"
  if (session.status === 'working') return "Can't rest while claude is working"
  if (session.status === 'waiting') return "Can't rest while background tasks are running"
  if (session.status === 'needs-approval') return "Can't rest while claude needs approval"
  return null
}
