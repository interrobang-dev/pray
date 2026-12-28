import { describe, expect, it } from 'vitest'
import { DEFAULT_NOTIFICATION_SETTINGS } from './notificationSettings'
import type { NotifySession } from './notify'
import {
  expiredToastKeys,
  isScheduledToastResolved,
  isSessionToastResolved,
  isViewedSessionToast,
  layoutToasts,
  MIN_RESUME_MS,
  newToastItem,
  nextExpiryMs,
  pauseToasts,
  planToasts,
  remainingOf,
  resumeToasts,
  ringKindOf,
  toastDurationMs,
  toastKeyOf,
  upsertToast,
  urgentRingKind,
  type ToastSource,
} from './toastPlan'

const session = (kind: 'done' | 'my-turn' | 'needs-approval' | 'hand-over', sessionId = 's1'): ToastSource => ({ type: 'session', sessionId, kind })

describe('toastKeyOf', () => {
  it('같은 세션·Reminder·예약이면 같은 키', () => {
    expect(toastKeyOf(session('done'))).toBe(toastKeyOf(session('needs-approval')))
    expect(toastKeyOf({ type: 'reminder', reminderId: 'r', firedAt: 'a' })).toBe(toastKeyOf({ type: 'reminder', reminderId: 'r', firedAt: 'b' }))
    expect(toastKeyOf({ type: 'scheduled', scheduledId: 'x' })).toBe('scheduled:x')
    expect(toastKeyOf({ type: 'hook' })).toBe('hook')
  })
})

describe('toastDurationMs', () => {
  it('기본값: 답을 기다리는 것만 남기고 나머지는 7초', () => {
    const settings = DEFAULT_NOTIFICATION_SETTINGS
    expect(toastDurationMs(session('done'), settings)).toBe(7000)
    expect(toastDurationMs(session('my-turn'), settings)).toBeNull()
    expect(toastDurationMs(session('needs-approval'), settings)).toBeNull()
    expect(toastDurationMs(session('hand-over'), settings)).toBe(7000)
    expect(toastDurationMs({ type: 'reminder', reminderId: 'r', firedAt: '' }, settings)).toBeNull()
    expect(toastDurationMs({ type: 'scheduled', scheduledId: 'x' }, settings)).toBe(7000)
  })

  it('종류 스위치가 없는 알림·시험은 설정과 무관하게 7초', () => {
    const settings = { toastDurations: { ...DEFAULT_NOTIFICATION_SETTINGS.toastDurations, done: 'until-handled' as const } }
    for (const type of ['hook', 'update', 'test'] as const) expect(toastDurationMs({ type }, settings)).toBe(7000)
    expect(toastDurationMs(session('done'), settings)).toBeNull()
  })
})

describe('묶음 그림 색', () => {
  it('가장 급한 종류, 없으면 null', () => {
    expect(urgentRingKind([ringKindOf(session('done')), ringKindOf({ type: 'reminder', reminderId: 'r', firedAt: '' }), ringKindOf(session('my-turn'))])).toBe('my-turn')
    expect(urgentRingKind([ringKindOf({ type: 'hook' })])).toBeNull()
  })
})

describe('수명', () => {
  it('같은 키는 그 자리에서 바꾸고 새 키는 끝에 더한다', () => {
    const a = newToastItem(session('done', 'a'), 'a', 7000, 0)
    const b = newToastItem(session('done', 'b'), 'b', 7000, 0)
    const a2 = newToastItem(session('needs-approval', 'a'), 'a2', null, 5)
    expect(upsertToast(upsertToast([a], b), a2).map((item) => item.line)).toEqual(['a2', 'b'])
  })

  it('시간이 다 되면 사라지고, 남는 것은 사라지지 않는다', () => {
    const timed = newToastItem(session('done', 'a'), 'a', 7000, 1000)
    const sticky = newToastItem(session('my-turn', 'b'), 'b', null, 1000)
    expect(nextExpiryMs([timed, sticky], 1000)).toBe(7000)
    expect(expiredToastKeys([timed, sticky], 7999)).toEqual([])
    expect(expiredToastKeys([timed, sticky], 8000)).toEqual(['session:a'])
    expect(nextExpiryMs([sticky], 1000)).toBeNull()
  })

  it('마우스를 올리면 멈추고, 떠나면 남은 시간(적어도 2초)부터 다시', () => {
    const item = newToastItem(session('done'), 'a', 7000, 0)
    const keys = new Set([item.key])
    const paused = pauseToasts([item], keys, 6500)
    expect(remainingOf(paused[0], 60_000)).toBe(500)
    expect(expiredToastKeys(paused, 60_000)).toEqual([])
    const resumed = resumeToasts(paused, keys, 60_000)
    expect(remainingOf(resumed[0], 60_000)).toBe(MIN_RESUME_MS)
    expect(expiredToastKeys(resumed, 60_000 + MIN_RESUME_MS)).toEqual(['session:s1'])
    const early = resumeToasts(pauseToasts([item], keys, 1000), keys, 2000)
    expect(remainingOf(early[0], 2000)).toBe(6000)
  })
})

describe('planToasts', () => {
  const items = ['a', 'b', 'c', 'd', 'e'].map((id, i) => newToastItem(session(i === 4 ? 'my-turn' : 'done', id), id, i === 4 ? null : 7000, 0))

  it('상한 안이면 모두 따로', () => {
    expect(planToasts(items.slice(0, 4), 4)).toEqual({ singles: items.slice(0, 4), more: [] })
  })

  it('넘치면 남는 것을 먼저 따로 띄우고 나머지는 묶음 카드 (원래 순서)', () => {
    const { singles, more } = planToasts(items, 4)
    expect(singles.map((item) => item.line)).toEqual(['a', 'b', 'e'])
    expect(more.map((item) => item.line)).toEqual(['c', 'd'])
  })

  it('남는 것이 상한보다 많아도 없어지지 않고 묶음에 든다', () => {
    const sticky = ['a', 'b', 'c', 'd', 'e'].map((id) => newToastItem(session('my-turn', id), id, null, 0))
    const { singles, more } = planToasts(sticky, 4)
    expect(singles.length + more.length).toBe(5)
    expect(more.map((item) => item.line)).toEqual(['d', 'e'])
  })
})

describe('layoutToasts', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }

  it('아래 모서리는 위로 쌓는다 (0번이 모서리에 가장 가깝다)', () => {
    expect(layoutToasts([100, 80], area, 'bottom-right', 360)).toEqual([
      { x: 1548, y: 928, width: 360, height: 100 },
      { x: 1548, y: 840, width: 360, height: 80 },
    ])
  })

  it('위 모서리는 아래로 쌓는다', () => {
    expect(layoutToasts([100, 80], area, 'top-left', 300)).toEqual([
      { x: 12, y: 12, width: 300, height: 100 },
      { x: 12, y: 120, width: 300, height: 80 },
    ])
  })

  it('가운데 열은 가로 가운데, 위·아래 줄의 쌓는 방향은 모서리와 같다', () => {
    expect(layoutToasts([100, 80], area, 'top-center', 360)).toEqual([
      { x: 780, y: 12, width: 360, height: 100 },
      { x: 780, y: 120, width: 360, height: 80 },
    ])
    expect(layoutToasts([100, 80], area, 'bottom-center', 300)).toEqual([
      { x: 810, y: 928, width: 300, height: 100 },
      { x: 810, y: 840, width: 300, height: 80 },
    ])
  })

  it('가운데 줄은 0번을 세로 가운데에 두고 아래로 쌓는다 (새 카드가 와도 떠 있는 카드는 그대로)', () => {
    const two = layoutToasts([100, 80], area, 'middle-left', 360)
    expect(two).toEqual([
      { x: 12, y: 470, width: 360, height: 100 },
      { x: 12, y: 578, width: 360, height: 80 },
    ])
    expect(layoutToasts([100, 80, 90], area, 'middle-left', 360).slice(0, 2)).toEqual(two)
    expect(layoutToasts([100], area, 'middle-center', 360)[0]).toEqual({ x: 780, y: 470, width: 360, height: 100 })
    expect(layoutToasts([100], area, 'middle-right', 300)[0]).toEqual({ x: 1608, y: 470, width: 300, height: 100 })
  })

  it('가운데 줄이 아래 가장자리를 넘으면 넘는 만큼만 전체를 올린다 (위 가장자리까지)', () => {
    const small = { x: 0, y: 0, width: 1280, height: 672 }
    const rects = layoutToasts([110, 110, 110, 150], small, 'middle-center', 360)
    expect(rects.map((rect) => rect.y)).toEqual([156, 274, 392, 510])
    expect(rects[3].y + rects[3].height).toBe(660)
    // 넘지 않으면 그대로 (0번이 가운데)
    expect(layoutToasts([110, 110], small, 'middle-center', 360).map((rect) => rect.y)).toEqual([281, 399])
    // 작업 영역보다 높으면 0번은 위 가장자리에서 멈춘다
    expect(layoutToasts([300, 300, 300], small, 'middle-center', 360)[0].y).toBe(12)
  })

  it('작업 영역이 0,0 이 아니어도 (위·왼쪽 작업 표시줄) 그 안에', () => {
    const shifted = { x: 0, y: 48, width: 1280, height: 672 }
    expect(layoutToasts([90], shifted, 'top-right', 360)[0]).toEqual({ x: 908, y: 60, width: 360, height: 90 })
    expect(layoutToasts([90], shifted, 'bottom-left', 360)[0]).toEqual({ x: 12, y: 618, width: 360, height: 90 })
    expect(layoutToasts([90], shifted, 'middle-center', 360)[0]).toEqual({ x: 460, y: 339, width: 360, height: 90 })
  })
})

describe('원인이 풀렸는지', () => {
  const base: NotifySession = {
    id: 's1',
    name: 'Park',
    title: null,
    status: 'my-turn',
    isAlive: true,
    lastAssistantText: null,
    pendingTool: null,
    role: 'lead',
    contextTokens: 160_000,
  }

  it('세션이 없어짐·근무가 아님·알린 상태가 아님', () => {
    expect(isSessionToastResolved({ type: 'session', sessionId: 's1', kind: 'my-turn' }, [base])).toBe(false)
    expect(isSessionToastResolved({ type: 'session', sessionId: 's1', kind: 'my-turn' }, [])).toBe(true)
    expect(isSessionToastResolved({ type: 'session', sessionId: 's1', kind: 'my-turn' }, [{ ...base, isAlive: false }])).toBe(true)
    expect(isSessionToastResolved({ type: 'session', sessionId: 's1', kind: 'my-turn' }, [{ ...base, status: 'working' }])).toBe(true)
    expect(isSessionToastResolved({ type: 'session', sessionId: 's1', kind: 'needs-approval' }, [{ ...base, status: 'needs-approval' }])).toBe(false)
    expect(isSessionToastResolved({ type: 'session', sessionId: 's1', kind: 'needs-approval' }, [{ ...base, status: 'working' }])).toBe(true)
  })

  it('인계는 문맥이 내려가거나 리드가 아니면', () => {
    const source = { type: 'session' as const, sessionId: 's1', kind: 'hand-over' as const }
    expect(isSessionToastResolved(source, [{ ...base, status: 'working' }])).toBe(false)
    expect(isSessionToastResolved(source, [{ ...base, contextTokens: 40_000 }])).toBe(true)
    expect(isSessionToastResolved(source, [{ ...base, role: null }])).toBe(true)
  })

  it('예약 실패는 확인·목록에서 빠짐·실패가 아님', () => {
    const failed = { id: 'x', status: 'failed', acknowledgedAt: null }
    expect(isScheduledToastResolved('x', [failed])).toBe(false)
    expect(isScheduledToastResolved('x', [{ ...failed, acknowledgedAt: '2026-12-08T00:00:00Z' }])).toBe(true)
    expect(isScheduledToastResolved('x', [{ ...failed, status: 'pending' }])).toBe(true)
    expect(isScheduledToastResolved('x', [])).toBe(true)
  })
})

describe('isViewedSessionToast', () => {
  it('보고 있는 세션의 알림만 (종류와 무관). Reminders·예약 실패는 아니다', () => {
    expect(isViewedSessionToast(session('my-turn'), 's1')).toBe(true)
    expect(isViewedSessionToast(session('needs-approval'), 's1')).toBe(true)
    expect(isViewedSessionToast(session('my-turn', 's2'), 's1')).toBe(false)
    expect(isViewedSessionToast({ type: 'reminder', reminderId: 's1', firedAt: 'a' }, 's1')).toBe(false)
    expect(isViewedSessionToast({ type: 'scheduled', scheduledId: 's1' }, 's1')).toBe(false)
  })
})
