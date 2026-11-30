import { attendanceOf, type Session } from './types'

type RestFields = Pick<Session, 'attendance' | 'isAlive' | 'status' | 'isResting' | 'question' | 'handover'>

export interface RestAction {
  label: 'Rest' | 'Back to desk'
  /** PUT /api/sessions/:id/rest 의 isResting 값 */
  isRestRequested: boolean
  /** 지금 할 수 없는 이유 (비활성 + title). 할 수 있으면 null */
  blockReason: string | null
}

/** 쉬게 하기·되돌리기 항목 (순수). 근무 중이 아니거나 isResting 이 없는 옛 서버 응답이면 null. 이유는 서버 server/src/rest.ts 의 restConflict 와 같은 규칙 — 같이 고친다 */
export function restActionOf(session: RestFields): RestAction | null {
  if (attendanceOf(session) !== 'present' || session.isResting === undefined) return null
  if (session.isResting) return { label: 'Back to desk', isRestRequested: false, blockReason: null }
  return { label: 'Rest', isRestRequested: true, blockReason: restBlockReason(session) }
}

function restBlockReason(session: RestFields): string | null {
  if (session.question) return "Can't rest while claude is asking a question"
  if (session.handover) return "Can't rest while handing over"
  if (session.status === 'working') return "Can't rest while claude is working"
  if (session.status === 'waiting') return "Can't rest while background tasks are running"
  if (session.status === 'needs-approval') return "Can't rest while claude needs approval"
  return null
}
