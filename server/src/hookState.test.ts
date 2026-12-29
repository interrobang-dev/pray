import { describe, expect, it } from 'vitest'
import { applyApprovalAnswered, applyApprovalDenied, applyHook, applyInterrupted, applyQuestionDenied, applyShellStarted } from './hookState.js'

const base = { session_id: 's1', cwd: 'D:/x' }
const now = new Date('2026-10-20T00:00:00Z')

describe('applyHook', () => {
  it('maps events to status', () => {
    expect(applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, now)?.status).toBe('working')
    expect(applyHook(undefined, { ...base, hook_event_name: 'Stop' }, now)?.status).toBe('my-turn')
    expect(applyHook(undefined, { ...base, hook_event_name: 'SessionEnd' }, now)?.status).toBe('ended')
  })

  it('keeps pending tool only while approval is needed', () => {
    const waiting = applyHook(undefined, { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, now)
    expect(waiting).toMatchObject({ status: 'needs-approval', pendingTool: 'Bash' })
    const resumed = applyHook(waiting, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, now)
    expect(resumed).toMatchObject({ status: 'working', pendingTool: null })
  })

  it('stores last assistant message on Stop and keeps it afterwards', () => {
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop', last_assistant_message: '끝' }, now)
    const working = applyHook(stopped, { ...base, hook_event_name: 'UserPromptSubmit' }, now)
    expect(working?.lastAssistantText).toBe('끝')
  })

  it('ends a turn that failed with an API error (StopFailure) as my-turn without taking the error text as the last message', () => {
    const working = applyHook(applyHook(undefined, { ...base, hook_event_name: 'Stop', last_assistant_message: '앞 차례 말' }, now), { ...base, hook_event_name: 'UserPromptSubmit' }, now)
    const failed = applyHook(working, { ...base, hook_event_name: 'StopFailure', last_assistant_message: 'API Error: Connection lost mid-response.' }, now)
    expect(failed).toMatchObject({ status: 'my-turn', workingSince: null, lastAssistantText: '앞 차례 말', isInterrupted: true })
    expect(applyHook(failed, { ...base, hook_event_name: 'UserPromptSubmit' }, now)).toMatchObject({ status: 'working', isInterrupted: false })
  })

  it('ignores unknown events', () => {
    const previous = applyHook(undefined, { ...base, hook_event_name: 'Stop' }, now)
    expect(applyHook(previous, { ...base, hook_event_name: 'PreCompact' }, now)).toBe(previous)
  })
})

describe('applyHook workingSince', () => {
  const at = (iso: string) => new Date(iso)

  it('starts on UserPromptSubmit and keeps it through tool use and approval in the same turn', () => {
    const started = applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:00Z'))
    const tooled = applyHook(started, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, at('2026-10-21T00:00:30Z'))
    const asking = applyHook(tooled, { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, at('2026-10-21T00:01:00Z'))
    const resumed = applyHook(asking, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, at('2026-10-21T00:01:30Z'))
    expect([started, tooled, asking, resumed].map((s) => s?.workingSince)).toEqual(Array(4).fill('2026-10-21T00:00:00.000Z'))
    expect(resumed?.updatedAt).toBe('2026-10-21T00:01:30.000Z')
  })

  it('clears on Stop, SessionEnd and SessionStart', () => {
    const started = applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, now)
    for (const event of ['Stop', 'SessionEnd', 'SessionStart']) {
      expect(applyHook(started, { ...base, hook_event_name: event }, now)?.workingSince).toBeNull()
    }
  })

  it('does not invent a start when the turn began before the server saw it', () => {
    expect(applyHook(undefined, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, now)?.workingSince).toBeNull()
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop' }, now)
    expect(applyHook(stopped, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, now)?.workingSince).toBeNull()
  })

  it('restarts on the next UserPromptSubmit', () => {
    const first = applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:00Z'))
    const second = applyHook(first, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:05:00Z'))
    expect(second?.workingSince).toBe('2026-10-21T00:05:00.000Z')
  })
})

describe('applyHook statusBeforeEnd', () => {
  it('remembers the status right before SessionEnd', () => {
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop' }, now)
    expect(applyHook(stopped, { ...base, hook_event_name: 'SessionEnd' }, now)?.statusBeforeEnd).toBe('my-turn')
    const working = applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, now)
    expect(applyHook(working, { ...base, hook_event_name: 'SessionEnd' }, now)?.statusBeforeEnd).toBe('working')
  })

  it('is null when SessionEnd comes first and after any other event', () => {
    const ended = applyHook(undefined, { ...base, hook_event_name: 'SessionEnd' }, now)
    expect(ended?.statusBeforeEnd).toBeNull()
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop' }, now)
    const endedAfterStop = applyHook(stopped, { ...base, hook_event_name: 'SessionEnd' }, now)
    expect(applyHook(endedAfterStop, { ...base, hook_event_name: 'UserPromptSubmit' }, now)?.statusBeforeEnd).toBeNull()
  })
})

describe('applyQuestionDenied', () => {
  const at = (iso: string) => new Date(iso)
  /** 앞 차례가 끝나고 새 차례에서 질문을 띄운 상태 */
  const asking = () => {
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop', last_assistant_message: '앞 차례' }, now)
    const started = applyHook(stopped, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:00Z'))
    return applyHook(started, { ...base, hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion' }, at('2026-10-21T00:00:10Z'))
  }

  it('turns a waiting question into working in the same turn, clearing the pending tool', () => {
    const denied = applyQuestionDenied(asking(), at('2026-10-21T00:00:20Z'))
    expect(denied).toEqual({
      status: 'working',
      cwd: 'D:/x',
      lastAssistantText: '앞 차례',
      pendingTool: null,
      updatedAt: '2026-10-21T00:00:20.000Z',
      workingSince: '2026-10-21T00:00:00.000Z',
      statusBeforeEnd: null,
      lastPromptAt: '2026-10-21T00:00:00.000Z',
      isInterrupted: false,
    })
  })

  it('lets the next hook change it as usual', () => {
    const denied = applyQuestionDenied(asking(), at('2026-10-21T00:00:20Z'))
    const stopped = applyHook(denied, { ...base, hook_event_name: 'Stop', last_assistant_message: '취소됨' }, at('2026-10-21T00:00:25Z'))
    expect(stopped).toMatchObject({ status: 'my-turn', pendingTool: null, workingSince: null, lastAssistantText: '취소됨' })
  })

  it('leaves other states and unknown sessions alone', () => {
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop' }, now)
    expect(applyQuestionDenied(stopped, now)).toBe(stopped)
    expect(applyQuestionDenied(undefined, now)).toBeUndefined()
  })
})

describe('applyApprovalAnswered and applyApprovalDenied', () => {
  const at = (iso: string) => new Date(iso)
  /** 앞 차례가 끝나고 새 차례에서 Bash 승인을 기다리는 상태 */
  const waiting = () => {
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop', last_assistant_message: '앞 차례' }, now)
    const started = applyHook(stopped, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:00Z'))
    return applyHook(started, { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, at('2026-10-21T00:00:10Z'))
  }
  const requestedAt = '2026-10-21T00:00:10.000Z'

  it('turns an approved request into working in the same turn', () => {
    expect(applyApprovalAnswered(waiting(), requestedAt, at('2026-10-21T00:00:20Z'))).toEqual({
      status: 'working',
      cwd: 'D:/x',
      lastAssistantText: '앞 차례',
      pendingTool: null,
      updatedAt: '2026-10-21T00:00:20.000Z',
      workingSince: '2026-10-21T00:00:00.000Z',
      statusBeforeEnd: null,
      lastPromptAt: '2026-10-21T00:00:00.000Z',
      isInterrupted: false,
    })
  })

  it('turns a denied request into an interrupted my-turn, keeping the last words of the previous turn', () => {
    expect(applyApprovalDenied(waiting(), requestedAt, at('2026-10-21T00:00:20Z'))).toEqual({
      status: 'my-turn',
      cwd: 'D:/x',
      lastAssistantText: '앞 차례',
      pendingTool: null,
      updatedAt: '2026-10-21T00:00:20.000Z',
      workingSince: null,
      statusBeforeEnd: null,
      lastPromptAt: '2026-10-21T00:00:00.000Z',
      isInterrupted: true,
    })
  })

  it('lets the next hook change it as usual', () => {
    const approved = applyApprovalAnswered(waiting(), requestedAt, at('2026-10-21T00:00:20Z'))
    const used = applyHook(approved, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, at('2026-10-21T00:00:30Z'))
    expect(used).toMatchObject({ status: 'working', workingSince: '2026-10-21T00:00:00.000Z' })
    const denied = applyApprovalDenied(waiting(), requestedAt, at('2026-10-21T00:00:20Z'))
    const next = applyHook(denied, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:30Z'))
    expect(next).toMatchObject({ status: 'working', isInterrupted: false })
  })

  it('leaves other states, other requests and unknown sessions alone', () => {
    const used = applyHook(waiting(), { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, at('2026-10-21T00:00:15Z'))
    expect(applyApprovalAnswered(used, requestedAt, now)).toBe(used)
    expect(applyApprovalDenied(used, requestedAt, now)).toBe(used)
    const nextRequest = applyHook(used, { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, at('2026-10-21T00:00:16Z'))
    expect(applyApprovalAnswered(nextRequest, requestedAt, now)).toBe(nextRequest)
    expect(applyApprovalDenied(nextRequest, requestedAt, now)).toBe(nextRequest)
    expect(applyApprovalAnswered(undefined, requestedAt, now)).toBeUndefined()
    expect(applyApprovalDenied(undefined, requestedAt, now)).toBeUndefined()
  })
})

describe('applyShellStarted', () => {
  it('starts a turn from an ended turn or an unknown state, keeping the last words', () => {
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop', last_assistant_message: '앞 차례' }, now)
    const at = new Date('2026-10-21T00:00:00Z')
    const started = { status: 'working', cwd: 'D:/x', pendingTool: null, workingSince: at.toISOString(), lastPromptAt: at.toISOString(), isInterrupted: false }
    expect(applyShellStarted(stopped, 'D:/x', at)).toMatchObject({ ...started, lastAssistantText: '앞 차례' })
    expect(applyShellStarted(undefined, 'D:/x', at)).toMatchObject({ ...started, lastAssistantText: null })
  })

  it('leaves a running turn (the command is queued) and an approval alone', () => {
    const working = applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, now)
    const waiting = applyHook(working, { ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, now)
    expect(applyShellStarted(working, 'D:/x')).toBe(working)
    expect(applyShellStarted(waiting, 'D:/x')).toBe(waiting)
  })
})

describe('applyInterrupted', () => {
  const at = (iso: string) => new Date(iso)
  /** 앞 차례가 끝나고 새 차례에서 도구를 쓰는 중 */
  const working = () => {
    const stopped = applyHook(undefined, { ...base, hook_event_name: 'Stop', last_assistant_message: '앞 차례' }, now)
    const started = applyHook(stopped, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:00Z'))
    return applyHook(started, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, at('2026-10-21T00:00:10Z'))
  }
  const turnStartedAt = '2026-10-21T00:00:00.000Z'

  it('turns the interrupted turn into my-turn, keeping the last words of the previous turn', () => {
    expect(applyInterrupted(working(), turnStartedAt, at('2026-10-21T00:00:20Z'))).toEqual({
      status: 'my-turn',
      cwd: 'D:/x',
      lastAssistantText: '앞 차례',
      pendingTool: null,
      updatedAt: '2026-10-21T00:00:20.000Z',
      workingSince: null,
      statusBeforeEnd: null,
      lastPromptAt: '2026-10-21T00:00:00.000Z',
      isInterrupted: true,
    })
  })

  it('leaves it alone when another turn started or a hook already changed it', () => {
    const next = applyHook(working(), { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:15Z'))
    expect(applyInterrupted(next, turnStartedAt, now)).toBe(next)
    const stopped = applyHook(working(), { ...base, hook_event_name: 'Stop' }, at('2026-10-21T00:00:15Z'))
    expect(applyInterrupted(stopped, turnStartedAt, now)).toBe(stopped)
    expect(applyInterrupted(undefined, null, now)).toBeUndefined()
  })

  it('matches a turn whose start was not seen (server restarted mid-turn)', () => {
    const resumed = applyHook(undefined, { ...base, hook_event_name: 'PostToolUse', tool_name: 'Bash' }, now)
    expect(applyInterrupted(resumed, null, now)?.status).toBe('my-turn')
  })
})

describe('applyHook lastPromptAt and isInterrupted', () => {
  const at = (iso: string) => new Date(iso)

  it('keeps the last prompt time after the turn ends and updates it on the next prompt', () => {
    const started = applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:00Z'))
    const stopped = applyHook(started, { ...base, hook_event_name: 'Stop' }, at('2026-10-21T00:01:00Z'))
    expect(stopped?.lastPromptAt).toBe('2026-10-21T00:00:00.000Z')
    const ended = applyHook(stopped, { ...base, hook_event_name: 'SessionEnd' }, at('2026-10-21T00:02:00Z'))
    expect(ended?.lastPromptAt).toBe('2026-10-21T00:00:00.000Z')
    const next = applyHook(ended, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:03:00Z'))
    expect(next?.lastPromptAt).toBe('2026-10-21T00:03:00.000Z')
    expect(applyHook(undefined, { ...base, hook_event_name: 'Stop' }, now)?.lastPromptAt).toBeNull()
  })

  it('marks a web stop and clears it on the next hook, keeping it through SessionEnd', () => {
    const started = applyHook(undefined, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:00:00Z'))
    const stopped = applyInterrupted(started, '2026-10-21T00:00:00.000Z', at('2026-10-21T00:00:05Z'))
    expect(stopped?.isInterrupted).toBe(true)
    const ended = applyHook(stopped, { ...base, hook_event_name: 'SessionEnd' }, at('2026-10-21T00:01:00Z'))
    expect(ended).toMatchObject({ status: 'ended', statusBeforeEnd: 'my-turn', isInterrupted: true })
    expect(applyHook(stopped, { ...base, hook_event_name: 'UserPromptSubmit' }, at('2026-10-21T00:01:00Z'))?.isInterrupted).toBe(false)
    expect(applyHook(ended, { ...base, hook_event_name: 'SessionStart' }, at('2026-10-21T00:02:00Z'))?.isInterrupted).toBe(false)
  })
})
