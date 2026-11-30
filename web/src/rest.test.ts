import { describe, expect, it } from 'vitest'
import { restActionOf } from './rest'

type Target = Parameters<typeof restActionOf>[0]
const session = (patch: Partial<Target> = {}): Target => ({ attendance: 'present', isAlive: true, status: 'done', isResting: false, ...patch })

describe('restActionOf', () => {
  it('차례가 끝났으면 Rest', () => {
    for (const status of ['done', 'my-turn', 'idle', 'unknown'] as const) {
      expect(restActionOf(session({ status }))).toEqual({ label: 'Rest', isRestRequested: true, blockReason: null })
    }
  })

  it('쉬는 중이면 Back to desk', () => {
    expect(restActionOf(session({ status: 'idle', isResting: true }))).toEqual({ label: 'Back to desk', isRestRequested: false, blockReason: null })
  })

  it('쉴 수 없는 때는 이유', () => {
    const reason = (patch: Partial<Target>) => restActionOf(session(patch))?.blockReason
    expect(reason({ status: 'working' })).toBe("Can't rest while claude is working")
    expect(reason({ status: 'waiting' })).toBe("Can't rest while background tasks are running")
    expect(reason({ status: 'needs-approval' })).toBe("Can't rest while claude needs approval")
    expect(reason({ status: 'needs-approval', question: { questions: [] } })).toBe("Can't rest while claude is asking a question")
    expect(reason({ handover: { fromName: 'Park' } })).toBe("Can't rest while handing over")
  })

  it('휴식·퇴근이거나 isResting 이 없는 옛 서버 응답이면 없다', () => {
    expect(restActionOf(session({ attendance: 'break', isAlive: false }))).toBeNull()
    expect(restActionOf(session({ attendance: 'off', isAlive: false }))).toBeNull()
    expect(restActionOf(session({ isResting: undefined }))).toBeNull()
  })
})
