import { describe, expect, it } from 'vitest'
import { pcActivityReport } from './pcActivity'

describe('pcActivityReport', () => {
  it('유휴 시간과 잠김을 그대로', () => {
    expect(pcActivityReport(3, 'active')).toEqual({ idleSeconds: 3, isLocked: false })
    expect(pcActivityReport(400, 'idle')).toEqual({ idleSeconds: 400, isLocked: false })
    expect(pcActivityReport(0, 'locked')).toEqual({ idleSeconds: 0, isLocked: true })
  })

  it('상태를 모르거나 유휴 시간이 이상하면 보내지 않는다', () => {
    expect(pcActivityReport(3, 'unknown')).toBeNull()
    expect(pcActivityReport(-1, 'active')).toBeNull()
    expect(pcActivityReport(Number.NaN, 'active')).toBeNull()
  })
})
