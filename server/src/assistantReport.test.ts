import { describe, expect, it } from 'vitest'
import { queueTraceOf, ReportOutbox, ReportWatches, reportText } from './assistantReport.js'

const ID = 'aaaaaaaa-0000-0000-0000-000000000001'

describe('ReportWatches', () => {
  it('지시 뒤 시작한 차례가 끝나면 done 한 번', () => {
    const w = new ReportWatches()
    w.watch(ID, 0)
    expect(w.onHook(ID, 'UserPromptSubmit', null, 1)).toBeNull()
    expect(w.onHook(ID, 'Stop', null, 2)).toBe('done')
    expect(w.isWatched(ID, 3)).toBe(false)
    expect(w.onHook(ID, 'Stop', null, 4)).toBeNull()
  })

  it('시작을 보기 전의 Stop 은 앞 차례라 알리지 않는다', () => {
    const w = new ReportWatches()
    w.watch(ID, 0)
    expect(w.onHook(ID, 'Stop', null, 1)).toBeNull()
    expect(w.isWatched(ID, 1)).toBe(true)
  })

  it('StopFailure 도 끝이다', () => {
    const w = new ReportWatches()
    w.watch(ID, 0)
    w.onHook(ID, 'UserPromptSubmit', null, 1)
    expect(w.onHook(ID, 'StopFailure', null, 2)).toBe('done')
  })

  it('승인 대기는 한 번만 알리고 도구가 끝나면 다음 승인을 다시 알린다', () => {
    const w = new ReportWatches()
    w.watch(ID, 0)
    w.onHook(ID, 'UserPromptSubmit', null, 1)
    expect(w.onHook(ID, 'PermissionRequest', 'Bash', 2)).toBe('approval')
    expect(w.onHook(ID, 'PermissionRequest', 'Bash', 3)).toBeNull()
    w.onHook(ID, 'PostToolUse', 'Bash', 4)
    expect(w.onHook(ID, 'PermissionRequest', 'Edit', 5)).toBe('approval')
  })

  it('질문은 PermissionRequest(AskUserQuestion)·질문 훅 중 먼저 온 것 하나만', () => {
    const w = new ReportWatches()
    w.watch(ID, 0)
    w.onHook(ID, 'UserPromptSubmit', null, 1)
    expect(w.onHook(ID, 'PermissionRequest', 'AskUserQuestion', 2)).toBe('question')
    expect(w.onQuestion(ID, 3)).toBeNull()
  })

  it('SessionEnd 는 알리지 않고 지켜보기를 끝낸다', () => {
    const w = new ReportWatches()
    w.watch(ID, 0)
    w.onHook(ID, 'UserPromptSubmit', null, 1)
    expect(w.onHook(ID, 'SessionEnd', null, 2)).toBeNull()
    expect(w.isWatched(ID, 2)).toBe(false)
  })

  it('지키지 않는 세션·시간이 지난 것은 알리지 않는다', () => {
    const w = new ReportWatches(100)
    expect(w.onHook(ID, 'Stop', null, 0)).toBeNull()
    w.watch(ID, 0)
    w.onHook(ID, 'UserPromptSubmit', null, 1)
    expect(w.onHook(ID, 'Stop', null, 101)).toBeNull()
  })

  it('지시 글을 알면 차례 끝은 turn-end — 대기열에 있던 지시는 다음 Stop 까지 기다린다', () => {
    const w = new ReportWatches()
    w.watch(ID, 1000, '테스트 돌려 줘')
    expect(w.textOf(ID)).toBe('테스트 돌려 줘')
    expect(w.sinceOf(ID)).toBe(1000)
    w.onHook(ID, 'UserPromptSubmit', null, 1001)
    // 앞 차례 Stop: 지시는 아직 대기열 (enqueue 만)
    expect(w.onHook(ID, 'Stop', null, 1002)).toBe('turn-end')
    expect(w.onTurnEnd(ID, { isQueued: true, isAbsorbed: false }, 1002)).toBeNull()
    expect(w.isWatched(ID, 1003)).toBe(true)
    // 꺼낸 차례에는 UserPromptSubmit 이 다시 오지 않는다. 그 차례의 Stop 이 끝이다
    expect(w.onHook(ID, 'Stop', null, 1004)).toBe('done')
    expect(w.isWatched(ID, 1005)).toBe(false)
  })

  it('대기열을 거치지 않았거나 차례 중간에 받아들였거나 jsonl 을 못 읽었으면 그 끝에 done', () => {
    for (const trace of [{ isQueued: false, isAbsorbed: false }, { isQueued: true, isAbsorbed: true }, null]) {
      const w = new ReportWatches()
      w.watch(ID, 0, 'x')
      w.onHook(ID, 'UserPromptSubmit', null, 1)
      expect(w.onHook(ID, 'Stop', null, 2)).toBe('turn-end')
      expect(w.onTurnEnd(ID, trace, 2)).toBe('done')
      expect(w.isWatched(ID, 3)).toBe(false)
    }
  })

  it('판정 사이 지켜보기가 사라졌으면 아무것도 알리지 않는다', () => {
    const w = new ReportWatches()
    w.watch(ID, 0, 'x')
    w.onHook(ID, 'UserPromptSubmit', null, 1)
    w.onHook(ID, 'Stop', null, 2)
    w.onHook(ID, 'SessionEnd', null, 3)
    expect(w.onTurnEnd(ID, null, 4)).toBeNull()
  })

  it('/clear 로 바뀐 ID 를 따라간다', () => {
    const w = new ReportWatches()
    w.watch(ID, 0)
    w.rename(ID, 'new')
    w.onHook('new', 'UserPromptSubmit', null, 1)
    expect(w.onHook('new', 'Stop', null, 2)).toBe('done')
  })
})

describe('reportText', () => {
  it('< 로 시작하는 한 줄', () => {
    const text = reportText([{ sessionId: ID, kind: 'done', name: 'Andrew (Lead)' }])
    expect(text.startsWith('<pray-report>')).toBe(true)
    expect(text).not.toContain('\n')
    expect(text).toContain(`Andrew (Lead)(${ID})의 차례가 끝났다.`)
    expect(text).not.toContain('승인·질문은')
  })

  it('승인·질문이 있으면 어떻게 할지 묻게 한다', () => {
    const text = reportText([
      { sessionId: 'a', kind: 'done', name: 'A' },
      { sessionId: 'b', kind: 'approval', name: 'B' },
    ])
    expect(text).toContain('A(a)의 차례가 끝났다. B(b)이(가) 승인을 기다린다.')
    expect(text).toContain('어떻게 할지 물어라')
  })
})

describe('ReportOutbox', () => {
  it('같은 세션은 마지막 것만, 되돌리면 그 사이 새것이 이긴다', () => {
    const box = new ReportOutbox()
    box.push({ sessionId: 'a', kind: 'approval', name: 'A' })
    box.push({ sessionId: 'a', kind: 'done', name: 'A' })
    box.push({ sessionId: 'b', kind: 'done', name: 'B' })
    const taken = box.take()
    expect(taken.map((i) => i.kind)).toEqual(['done', 'done'])
    expect(box.size).toBe(0)
    box.push({ sessionId: 'b', kind: 'question', name: 'B' })
    box.putBack(taken)
    expect(box.take()).toEqual([
      { sessionId: 'a', kind: 'done', name: 'A' },
      { sessionId: 'b', kind: 'question', name: 'B' },
    ])
  })
})

describe('queueTraceOf', () => {
  const since = Date.parse('2026-12-09T10:00:00.000Z')
  const at = (sec: number) => new Date(since + sec * 1000).toISOString()
  const enqueue = (content: string, sec = 1) => JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: at(sec), sessionId: 's', content })
  const dequeue = (sec = 5) => JSON.stringify({ type: 'queue-operation', operation: 'dequeue', timestamp: at(sec), sessionId: 's' })
  const absorbed = (prompt: unknown, sec = 3) => JSON.stringify({ type: 'attachment', timestamp: at(sec), attachment: { type: 'queued_command', prompt } })
  const user = (content: unknown, sec = 0) => JSON.stringify({ type: 'user', timestamp: at(sec), message: { role: 'user', content } })
  const jsonl = (...lines: string[]) => lines.join('\n') + '\n'

  it('쉬는 중에 받은 지시: user 줄만 — 대기열 아님', () => {
    expect(queueTraceOf(jsonl(user('테스트 돌려 줘')), '테스트 돌려 줘', since)).toEqual({ isQueued: false, isAbsorbed: false })
  })

  it('작업 중이라 대기열에 들어가 아직 안 꺼냄', () => {
    expect(queueTraceOf(jsonl(enqueue('테스트 돌려 줘')), '테스트 돌려 줘', since)).toEqual({ isQueued: true, isAbsorbed: false })
  })

  it('차례 중간에 받아들임 (remove absorbed_mid_turn + queued_command)', () => {
    expect(queueTraceOf(jsonl(enqueue('테스트 돌려 줘'), absorbed('테스트 돌려 줘')), '테스트 돌려 줘', since)).toEqual({ isQueued: true, isAbsorbed: true })
    expect(queueTraceOf(jsonl(enqueue('x'), absorbed([{ type: 'text', text: 'x' }])), 'x', since)).toEqual({ isQueued: true, isAbsorbed: true })
  })

  it('Stop 직후 이미 꺼내 user 줄이 생겼어도 대기열을 거친 지시다 (받아들임 아님)', () => {
    expect(queueTraceOf(jsonl(enqueue('테스트 돌려 줘'), dequeue(), user('테스트 돌려 줘', 5)), '테스트 돌려 줘', since)).toEqual({ isQueued: true, isAbsorbed: false })
  })

  it('붙여넣기로 감싸인 글·줄바꿈 차이도 같은 글로 본다', () => {
    const wrapped = '\n\n<pasted_content id="ab12">\n긴 지시\r\n둘째 줄\n</pasted_content id="ab12">\n\n'
    expect(queueTraceOf(jsonl(enqueue(wrapped)), '긴 지시\n둘째 줄', since).isQueued).toBe(true)
  })

  it('같은 글을 못 찾으면: 같은 글의 user 줄이 있으면 대기열 아님, 없고 사람 쪽 enqueue 가 있으면 대기열로 어림', () => {
    expect(queueTraceOf(jsonl(user('보낸 지시'), enqueue('사람이 따로 넣은 글')), '보낸 지시', since).isQueued).toBe(false)
    expect(queueTraceOf(jsonl(enqueue('[Pasted text #1 +3 lines]')), '보낸 지시', since).isQueued).toBe(true)
  })

  it('지켜보기 전 줄·< 로 시작하는 알림·깨진 줄은 보지 않는다', () => {
    const old = enqueue('테스트 돌려 줘', -60)
    const notice = enqueue('<task-notification>…</task-notification>')
    expect(queueTraceOf(jsonl(old, notice, '{broken', absorbed('<task-notification>')), '테스트 돌려 줘', since)).toEqual({ isQueued: false, isAbsorbed: false })
  })
})
