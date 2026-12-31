import { describe, expect, it } from 'vitest'
import {
  isReportLine,
  BARGE_FAILURE_LIMIT,
  canBargeIn,
  canStopTurn,
  interruptFailureText,
  AWAITING_ANSWER_TEXT,
  isAwaitingAnswer,
  isMicPhase,
  assistantStateOf,
  lastReplyOf,
  LIVE_OFF,
  liveReducer,
  liveTargetOf,
  notReadText,
  REPLY_RETRY_LIMIT_MS,
  REPLY_RETRY_MS,
  replyStepOf,
  SENT_WAIT_MS,
  serverClockOffset,
  silentReasonText,
  speakingTextOf,
  unheardOf,
  turnReplyOf,
  WAKE_TIMEOUT_MS,
  type LiveEvent,
  type LivePhase,
  typedTargetOf,
} from './assistantLive'
import type { ChatMessage, Session } from './types'

function run(phase: LivePhase, ...events: LiveEvent[]): LivePhase {
  return events.reduce(liveReducer, phase)
}

describe('liveReducer', () => {
  it('켜기 → 깨우기 → 비서가 사람 차례면 듣기', () => {
    const waking = liveReducer(LIVE_OFF, { type: 'start', now: 1 })
    expect(waking).toEqual({ kind: 'waking', since: 1 })
    expect(liveReducer(waking, { type: 'assistant', state: 'missing', now: 2 })).toBe(waking)
    expect(liveReducer(waking, { type: 'assistant', state: 'break', now: 2 })).toBe(waking)
    expect(liveReducer(waking, { type: 'assistant', state: 'idle', now: 2 })).toEqual({ kind: 'listening' })
  })

  it('듣기 → 보내기 → 비서 작업 중 쉬기 → 차례 끝 → 답 받기 → 읽기 → 다시 듣기', () => {
    let phase = run(LIVE_OFF, { type: 'start', now: 0 }, { type: 'assistant', state: 'idle', now: 0 })
    phase = liveReducer(phase, { type: 'sent', now: 100 })
    expect(phase).toEqual({ kind: 'sent', at: 100 })
    // 보낸 직후 목록은 아직 사람 차례
    expect(liveReducer(phase, { type: 'assistant', state: 'idle', now: 200 })).toBe(phase)
    phase = liveReducer(phase, { type: 'assistant', state: 'busy', now: 300 })
    expect(phase).toEqual({ kind: 'working' })
    phase = liveReducer(phase, { type: 'assistant', state: 'idle', now: 5000 })
    expect(phase).toEqual({ kind: 'fetching', since: 5000 })
    phase = liveReducer(phase, { type: 'reply', text: '네, 보냈습니다.' })
    expect(phase).toEqual({ kind: 'reading', text: '네, 보냈습니다.' })
    expect(liveReducer(phase, { type: 'readEnd' })).toEqual({
      kind: 'listening',
    })
  })

  it('탭·Esc 로 읽기를 멈추면 바로 듣기 (readEnd)', () => {
    expect(liveReducer({ kind: 'reading', text: '긴 답' }, { type: 'readEnd' })).toEqual({ kind: 'listening' })
  })

  it('답이 없으면(중지·글 없는 차례) 읽지 않고 듣기', () => {
    expect(liveReducer({ kind: 'fetching', since: 0 }, { type: 'reply', text: null })).toEqual({ kind: 'listening' })
  })

  it('보냈는데 비서 차례가 안 보이면 SENT_WAIT_MS 뒤 답을 찾아본다', () => {
    const sent: LivePhase = { kind: 'sent', at: 1000 }
    expect(liveReducer(sent, { type: 'tick', now: 1000 + SENT_WAIT_MS - 1 })).toBe(sent)
    expect(liveReducer(sent, { type: 'tick', now: 1000 + SENT_WAIT_MS })).toEqual({ kind: 'fetching', since: 1000 + SENT_WAIT_MS })
  })

  it('듣는 중·읽는 중이라도 비서 차례가 시작되면 쉰다 (사람이 화면에서 직접 보냄)', () => {
    expect(liveReducer({ kind: 'listening' }, { type: 'assistant', state: 'busy', now: 0 })).toEqual({ kind: 'working' })
    expect(liveReducer({ kind: 'reading', text: 'x' }, { type: 'assistant', state: 'busy', now: 0 })).toEqual({ kind: 'working' })
    expect(liveReducer({ kind: 'fetching', since: 0 }, { type: 'assistant', state: 'busy', now: 0 })).toEqual({ kind: 'working' })
  })

  it('비서가 퇴근·사라지면 끈다, 휴식이면 깨우기로 돌아가 기다린다', () => {
    expect(liveReducer({ kind: 'listening' }, { type: 'assistant', state: 'missing', now: 0 })).toBe(LIVE_OFF)
    expect(liveReducer({ kind: 'reading', text: 'x' }, { type: 'assistant', state: 'break', now: 7 })).toEqual({ kind: 'waking', since: 7 })
  })

  it('끄기는 어느 단계에서나 off', () => {
    for (const phase of [{ kind: 'listening' }, { kind: 'working' }, { kind: 'reading', text: 'x' }, { kind: 'sent', at: 0 }] as LivePhase[]) {
      expect(liveReducer(phase, { type: 'stop' })).toBe(LIVE_OFF)
    }
  })

  it('깨우기가 너무 오래 걸리면 끈다', () => {
    expect(liveReducer({ kind: 'waking', since: 0 }, { type: 'tick', now: WAKE_TIMEOUT_MS })).toBe(LIVE_OFF)
  })

  it('꺼져 있으면 start 밖의 이벤트는 무시', () => {
    expect(liveReducer(LIVE_OFF, { type: 'assistant', state: 'idle', now: 0 })).toBe(LIVE_OFF)
    expect(liveReducer(LIVE_OFF, { type: 'sent', now: 0 })).toBe(LIVE_OFF)
  })

  it('듣기가 아닐 때 온 늦은 보내기·답·읽기 끝은 무시', () => {
    const working: LivePhase = { kind: 'working' }
    expect(liveReducer(working, { type: 'sent', now: 0 })).toBe(working)
    expect(liveReducer(working, { type: 'reply', text: 'x' })).toBe(working)
    expect(liveReducer(working, { type: 'readEnd' })).toBe(working)
  })
})

describe('assistantStateOf', () => {
  const make = (patch: Partial<Session>) =>
    ({
      id: 'a',
      isAssistant: true,
      attendance: 'present',
      isAlive: true,
      status: 'my-turn',
      ...patch,
    }) as Session
  it('근무 중: 작업 중·승인 대기만 busy', () => {
    expect(assistantStateOf([make({ status: 'working' })], 'a')).toBe('busy')
    expect(assistantStateOf([make({ status: 'needs-approval' })], 'a')).toBe('busy')
    for (const status of ['my-turn', 'done', 'waiting', 'idle', 'unknown'] as const) expect(assistantStateOf([make({ status })], 'a')).toBe('idle')
  })
  it('휴식은 break, 퇴근·없음·비서 표시가 없으면 missing', () => {
    expect(assistantStateOf([make({ attendance: 'break' })], 'a')).toBe('break')
    expect(assistantStateOf([make({ attendance: 'off' })], 'a')).toBe('missing')
    expect(assistantStateOf([make({})], 'b')).toBe('missing')
    expect(assistantStateOf([make({ isAssistant: undefined })], 'a')).toBe('missing')
    expect(assistantStateOf([make({})], null)).toBe('missing')
  })
  it('Hand over 로 막 뜬 비서는 인계 답 전까지 busy', () => {
    expect(assistantStateOf([make({ handover: { fromName: 'Pray' } })], 'a')).toBe('busy')
  })
})

describe('liveTargetOf (Hand over 를 따라간다)', () => {
  const make = (patch: Partial<Session>) =>
    ({ id: 'a', isAssistant: true, attendance: 'present', isAlive: true, status: 'my-turn', ...patch }) as Session
  it('그대로면 묶인 비서와 그 상태', () => {
    expect(liveTargetOf([make({})], 'a')).toEqual({ id: 'a', state: 'idle' })
    expect(liveTargetOf([make({})], null)).toEqual({ id: null, state: 'missing' })
  })
  it('새 비서가 목록에 오면 그 비서로 바꾼다', () => {
    const sessions = [make({ isAssistant: undefined, attendance: 'off', isAlive: false }), make({ id: 'b', handover: { fromName: 'Pray' } })]
    expect(liveTargetOf(sessions, 'a')).toEqual({ id: 'b', state: 'busy' })
  })
  it('넘겨줬는데 새 비서가 아직 목록에 없으면 break (깨우기처럼 기다린다), 그냥 끝났으면 missing', () => {
    expect(liveTargetOf([make({ isAssistant: undefined })], 'a')).toEqual({ id: 'a', state: 'break' })
    expect(liveTargetOf([make({ attendance: 'off', isAlive: false })], 'a')).toEqual({ id: 'a', state: 'missing' })
  })
})

describe('lastReplyOf', () => {
  let id = 0
  const msg = (role: ChatMessage['role'], text: string, timestamp = '2026-12-03T00:00:10Z', extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id: String(++id),
    role,
    text,
    timestamp,
    toolUses: [],
    ...extra,
  })

  it('마지막 사람 말 뒤의 마지막 claude 글', () => {
    expect(lastReplyOf([msg('user', '앞'), msg('assistant', '중간 설명'), msg('assistant', ''), msg('assistant', '답입니다'), msg('system', '<알림>')])).toBe('답입니다')
  })
  it('사람 말 뒤에 답이 없으면 null (앞 차례 답을 읽지 않는다)', () => {
    expect(lastReplyOf([msg('assistant', '옛 답'), msg('user', '새 말')])).toBeNull()
    expect(lastReplyOf([])).toBeNull()
  })
  it('대기 중인 사람 말은 건너뛴다', () => {
    expect(lastReplyOf([msg('user', '말'), msg('assistant', '답'), msg('user', '대기', undefined, { isQueued: true })])).toBe('답')
  })
  it('sinceMs 앞에 쓴 답은 버린다', () => {
    const since = Date.parse('2026-12-03T00:00:05Z')
    expect(lastReplyOf([msg('assistant', '옛 답', '2026-12-03T00:00:01Z')], since)).toBeNull()
    expect(lastReplyOf([msg('assistant', '새 답', '2026-12-03T00:00:06Z')], since)).toBe('새 답')
  })
})

describe('serverClockOffset', () => {
  it('Date 머리(초 단위)와 요청 앞뒤 시각으로 서버 시계 - 이 기기 시계를 어림한다', () => {
    // 서버 15:00:03.4 에 답함 → Date 는 15:00:03. 기기 시계는 4초 빠르다
    const server = Date.parse('2026-12-03T15:00:03.400Z')
    const local = server + 4000
    const offset = serverClockOffset('Thu, 03 Dec 2026 15:00:03 GMT', local - 50, local + 50)
    expect(Math.abs(offset - -4000)).toBeLessThanOrEqual(1000)
  })
  it('Date 머리가 없거나 읽을 수 없으면 0 (기기 시계 그대로)', () => {
    expect(serverClockOffset(null, 1000, 1100)).toBe(0)
    expect(serverClockOffset('nope', 1000, 1100)).toBe(0)
  })
  it('폰 시계가 PC 보다 몇 초 빠르면 바로 온 답이 기기 시계로는 "보내기 전" 이라 버려진다 — 서버 시계로 바꾸면 읽는다', () => {
    const msg = (role: ChatMessage['role'], text: string, timestamp: string): ChatMessage => ({ id: text, role, text, timestamp, toolUses: [] })
    const skew = 4000 // 폰이 4초 빠름
    const sentServer = Date.parse('2026-12-03T15:08:17.500Z')
    const messages = [msg('user', '다시 테스트', '2026-12-03T15:08:17.909Z'), msg('assistant', '네, 다시 테스트 답변입니다.', '2026-12-03T15:08:19.025Z')]
    const sentAtLocal = sentServer + skew
    // 고치기 전: 기기 시계 그대로 비교하면 못 읽는다
    expect(lastReplyOf(messages, sentAtLocal - 2000)).toBeNull()
    // 답을 받은 응답의 Date 머리로 서버 시계로 바꾸면 읽는다
    const fetchedLocal = Date.parse('2026-12-03T15:08:19.600Z') + skew
    const offset = serverClockOffset('Thu, 03 Dec 2026 15:08:19 GMT', fetchedLocal - 40, fetchedLocal + 40)
    expect(lastReplyOf(messages, sentAtLocal + offset - 2000)).toBe('네, 다시 테스트 답변입니다.')
  })
})

describe('turnReplyOf·replyStepOf (Stop 훅이 답 줄보다 먼저 온다)', () => {
  let id = 0
  const at = (seconds: number) => `2026-12-08T00:00:${String(seconds).padStart(2, '0')}.000Z`
  const msg = (role: ChatMessage['role'], text: string, seconds: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id: String(++id),
    role,
    text,
    timestamp: at(seconds),
    toolUses: [],
    ...extra,
  })
  const tool = { id: 't', name: 'mcp__pray__assistant_overview', input: {}, result: null }
  const since = Date.parse(at(10))
  const before = [msg('user', '앞 말', 1), msg('assistant', '앞 차례 답', 2)]

  it('Stop 직후: 보낸 말만 있고 답이 아직 없으면 pending (앞 차례 답을 읽지 않는다)', () => {
    expect(turnReplyOf([...before, msg('user', '새 말', 11)], since)).toEqual({ kind: 'pending' })
  })
  it('보낸 말도 아직 안 적혔으면(맨 끝이 앞 차례) pending', () => {
    expect(turnReplyOf(before, since)).toEqual({ kind: 'pending' })
  })
  it('맨 끝 claude 메시지가 도구 호출로 끝나면 pending — 그 앞 중간 설명 글을 답으로 읽지 않는다', () => {
    const messages = [...before, msg('user', '새 말', 11), msg('assistant', '확인해 볼게요', 12, { toolUses: [{ ...tool, result: '{}' }] })]
    expect(turnReplyOf(messages, since)).toEqual({ kind: 'pending' })
    expect(turnReplyOf([...messages, msg('assistant', '세 팀이 일하고 있어요.', 13)], since)).toEqual({ kind: 'reply', text: '세 팀이 일하고 있어요.' })
  })
  describe('자동 보고(<pray-report>)로 시작한 차례', () => {
    // 서버 messages 는 '<' 로 시작하는 사람 줄을 role system 으로 준다
    const report = (seconds: number, extra: Partial<ChatMessage> = {}) => msg('system', '<pray-report>비서가 지시한 세션 보고: Andrew 차례 끝</pray-report>', seconds, extra)
    const spoke = [...before, msg('user', '새 말', 11), msg('assistant', '네, 보낼게요.', 12)]

    it('보고 답이 아직 안 적혔으면 pending — 앞 차례 답을 이번 답으로 읽지 않는다', () => {
      expect(turnReplyOf([...spoke, report(20)], since)).toEqual({ kind: 'pending' })
      // Live 로 말한 적이 없어 보낸 시각이 없어도
      expect(turnReplyOf([...spoke, report(20)], null)).toEqual({ kind: 'pending' })
    })
    it('보고 뒤 답이 적히면 그 답', () => {
      const messages = [...spoke, report(20), msg('assistant', 'Andrew 가 끝냈어요.', 22)]
      expect(turnReplyOf(messages, since)).toEqual({ kind: 'reply', text: 'Andrew 가 끝냈어요.' })
      expect(turnReplyOf(messages, null)).toEqual({ kind: 'reply', text: 'Andrew 가 끝냈어요.' })
    })
    it('보고 뒤 도구 호출만 있으면 pending', () => {
      expect(turnReplyOf([...spoke, report(20), msg('assistant', '읽어 볼게요', 21, { toolUses: [{ ...tool, result: '{}' }] })], null)).toEqual({ kind: 'pending' })
    })
    it('대기 중인 보고는 아직 차례가 아니라 건너뛴다 (앞 차례 답이 이번 답)', () => {
      expect(turnReplyOf([...spoke, report(20, { isQueued: true })], since)).toEqual({ kind: 'reply', text: '네, 보낼게요.' })
    })
    it('다시 읽기가 끝나도 예전 규칙(lastReplyOf)이 보고 앞 답을 고르지 않는다', () => {
      expect(lastReplyOf([...spoke, report(20)], null)).toBeNull()
      expect(lastReplyOf([...spoke, report(20)], since)).toBeNull()
      expect(replyStepOf([...spoke, report(20)], null, REPLY_RETRY_LIMIT_MS)).toEqual({ type: 'give-up', reason: 'no-reply' })
      expect(replyStepOf([...spoke, report(20), msg('assistant', '끝냈어요.', 22)], null, 0)).toEqual({ type: 'read', text: '끝냈어요.' })
    })
    it('보고가 아닌 알림 system 글은 여전히 건너뛴다', () => {
      expect(isReportLine(msg('system', '<task-notification>', 13))).toBe(false)
      expect(isReportLine(report(20))).toBe(true)
      expect(isReportLine(msg('user', '<pray-report>…</pray-report>', 20))).toBe(true)
    })
  })

  it('중지 줄로 끝난 차례는 none, 알림 system 글·대기 중 말은 건너뛴다', () => {
    expect(turnReplyOf([...before, msg('user', '새 말', 11), msg('system', '[Request interrupted by user]', 12, { isInterrupt: true })], since)).toEqual({ kind: 'none' })
    const messages = [...before, msg('user', '새 말', 11), msg('assistant', '답', 12), msg('system', '<task-notification>', 13), msg('user', '대기', 14, { isQueued: true })]
    expect(turnReplyOf(messages, since)).toEqual({ kind: 'reply', text: '답' })
  })
  it('보낸 시각을 모르면(sinceMs null) 마지막 사람 말 뒤만 본다', () => {
    expect(turnReplyOf(before)).toEqual({ kind: 'reply', text: '앞 차례 답' })
    expect(turnReplyOf([...before, msg('user', '새 말', 11)])).toEqual({ kind: 'pending' })
  })

  it('pending·요청 실패면 REPLY_RETRY_LIMIT_MS 안에서는 다시 읽고, 답이 오면 읽는다', () => {
    const pending = [...before, msg('user', '새 말', 11)]
    expect(replyStepOf(pending, since, 0)).toEqual({ type: 'wait' })
    expect(replyStepOf(null, since, REPLY_RETRY_LIMIT_MS - REPLY_RETRY_MS)).toEqual({ type: 'wait' })
    expect(replyStepOf([...pending, msg('assistant', '네.', 12)], since, 260)).toEqual({ type: 'read', text: '네.' })
  })
  it('끝까지 없으면 포기 — 답 없음과 받기 실패를 가른다', () => {
    const pending = [...before, msg('user', '새 말', 11)]
    expect(replyStepOf(pending, since, REPLY_RETRY_LIMIT_MS)).toEqual({ type: 'give-up', reason: 'no-reply' })
    expect(replyStepOf(null, since, REPLY_RETRY_LIMIT_MS)).toEqual({ type: 'give-up', reason: 'fetch-failed' })
  })
  it('끝까지 도구 호출로 끝나면 예전 규칙(lastReplyOf)으로 이번 차례 글을 읽는다', () => {
    const messages = [...before, msg('user', '새 말', 11), msg('assistant', '확인해 볼게요', 12, { toolUses: [tool] })]
    expect(replyStepOf(messages, since, 0)).toEqual({ type: 'wait' })
    expect(replyStepOf(messages, since, REPLY_RETRY_LIMIT_MS)).toEqual({ type: 'read', text: '확인해 볼게요' })
  })
  it('중지로 끝난 차례는 기다리지 않고 알리지도 않는다', () => {
    const messages = [...before, msg('user', '새 말', 11), msg('system', '[Request interrupted by user]', 12, { isInterrupt: true })]
    expect(replyStepOf(messages, since, 0)).toEqual({ type: 'give-up', reason: 'stopped' })
    expect(silentReasonText('stopped')).toBeNull()
  })
  it('소리로 못 낸 이유 글', () => {
    expect(silentReasonText('no-reply')).toBe("Not read aloud · Couldn't find the reply")
    expect(silentReasonText('fetch-failed')).toBe("Not read aloud · Couldn't load the reply")
    expect(silentReasonText('empty')).toBe('Not read aloud · Nothing to read in the reply')
    expect(notReadText('No on-device Korean voice', null)).toBe('Not read aloud · No on-device Korean voice')
    expect(notReadText('No on-device Korean voice', "PC voice isn't downloaded")).toBe("Not read aloud · PC voice isn't downloaded · No on-device Korean voice")
  })
})

describe('차례 도중 말 (liveReducer)', () => {
  const working: LivePhase = { kind: 'working' }
  const said = (text: string): LiveEvent => ({ type: 'said', text })
  const idle: LiveEvent = { type: 'assistant', state: 'idle', now: 9 }
  const reply = (text: string | null): LiveEvent => ({ type: 'reply', text })
  const readEnd: LiveEvent = { type: 'readEnd' }

  it('도중 말 1개 + 최종 답: 일하는 중에 읽고, 끝나면 최종 답을 읽는다', () => {
    let phase = run(working, said('네, 열게요'))
    expect(phase.kind).toBe('working')
    expect(speakingTextOf(phase)).toBe('네, 열게요')
    phase = run(phase, readEnd)
    expect(phase).toEqual({ kind: 'working' })
    expect(speakingTextOf(phase)).toBeNull()
    phase = run(phase, idle, reply('열었어요'))
    expect(phase).toEqual({ kind: 'reading', text: '열었어요' })
    expect(run(phase, readEnd)).toEqual({ kind: 'listening' })
  })
  it('도중 말 여러 개는 온 차례로 이어 읽고 같은 글은 두 번 넣지 않는다', () => {
    let phase = run(working, said('하나'), said('둘'), said('둘'))
    expect(speakingTextOf(phase)).toBe('하나')
    phase = run(phase, readEnd)
    expect(speakingTextOf(phase)).toBe('둘')
    expect(run(phase, readEnd)).toEqual({ kind: 'working' })
  })
  it('읽는 중 차례가 끝나도 끊지 않고 이어서 최종 답을 읽는다', () => {
    const phases = [idle, reply('답')].reduce<LivePhase[]>((all, event) => [...all, liveReducer(all[all.length - 1], event)], [run(working, said('하나'), said('둘'))])
    expect(phases.map((phase) => phase.kind)).toEqual(['working', 'fetching', 'reading'])
    expect(phases.map(speakingTextOf)).toEqual(['하나', '하나', '하나'])
    const second = run(phases[2], readEnd)
    expect(speakingTextOf(second)).toBe('둘')
    expect(run(second, readEnd)).toEqual({ kind: 'reading', text: '답' })
  })
  it('최종 답이 이미 읽는 글뿐이면(reply null·같은 글) 그것만 마저 읽고 듣는다', () => {
    for (const event of [reply(null), reply('하나')]) {
      const phase = run(working, said('하나'), idle, event)
      expect(phase).toEqual({ kind: 'reading', text: '하나' })
      expect(run(phase, readEnd)).toEqual({ kind: 'listening' })
    }
  })
  it('음소거·중지(hush): 도중 말을 멈추고, 답을 받는 중이면 듣기로. 최종 답을 읽는 중이면 그대로', () => {
    expect(run(working, said('하나'), { type: 'hush' })).toEqual({ kind: 'working' })
    expect(liveReducer(working, { type: 'hush' })).toBe(working)
    expect(run(working, said('하나'), idle, { type: 'hush' })).toEqual({ kind: 'listening' })
    const reading: LivePhase = { kind: 'reading', text: '답' }
    expect(liveReducer(reading, { type: 'hush' })).toBe(reading)
  })
  it('새 차례가 시작되거나 끄면 읽던 것을 버린다, 일하는 중이 아니면 도중 말을 받지 않는다', () => {
    expect(run(working, said('하나'), idle, { type: 'assistant', state: 'busy', now: 10 })).toEqual({ kind: 'working' })
    expect(run(working, said('하나'), { type: 'stop' })).toBe(LIVE_OFF)
    const listening: LivePhase = { kind: 'listening' }
    expect(liveReducer(listening, said('하나'))).toBe(listening)
  })
  describe('끼어들기', () => {
    const barge: LiveEvent = { type: 'bargeIn' }
    it('도중 말에 끼어들면 듣고, 보내면 비서가 일하는 중이라 바로 working', () => {
      const phase = run(working, said('하나'), barge)
      expect(phase.kind).toBe('listening')
      expect(speakingTextOf(phase)).toBeNull()
      expect(run(phase, { type: 'sent', now: 5, isBusy: true })).toEqual({ kind: 'working' })
      expect(run(phase, { type: 'sent', now: 5, isBusy: false })).toEqual({ kind: 'sent', at: 5 })
    })
    it('보낼 말이 없었으면 하던 단계로 — 그 사이 차례가 끝났으면 최종 답을 받으러', () => {
      const phase = run(working, said('하나'), barge)
      expect(run(phase, { type: 'resume', isBusy: true, now: 7 })).toEqual({ kind: 'working' })
      expect(run(phase, idle, { type: 'resume', isBusy: false, now: 7 })).toEqual({ kind: 'fetching', since: 7 })
      const last = run(working, said('하나'), idle, reply('답'), barge)
      expect(run(last, { type: 'resume', isBusy: false, now: 7 })).toEqual({ kind: 'reading', text: '답' })
    })
    it('최종 답에 끼어들면 지금처럼 듣기뿐', () => {
      const phase = run({ kind: 'reading', text: '답' }, barge)
      expect(phase).toEqual({ kind: 'listening' })
      expect(liveReducer(phase, { type: 'resume', isBusy: false, now: 7 })).toBe(phase)
    })
    it('소리 없이 일하는 중 말하면 듣고, 보낼 말이 없으면 하던 단계로', () => {
      const phases: LivePhase[] = [working, { kind: 'sent', at: 1 }, { kind: 'fetching', since: 1 }]
      for (const phase of phases) {
        const hearing = liveReducer(phase, barge)
        expect(hearing).toEqual({ kind: 'listening', after: phase })
        expect(liveReducer(hearing, { type: 'resume', isBusy: phase.kind === 'working', now: 7 })).toEqual(phase)
      }
      expect(run(working, barge, { type: 'sent', now: 5, isBusy: true })).toEqual(working)
      expect(run(working, barge, idle, { type: 'resume', isBusy: false, now: 7 })).toEqual({ kind: 'fetching', since: 7 })
      expect(liveReducer({ kind: 'waking', since: 0 }, barge)).toEqual({ kind: 'waking', since: 0 })
    })
    it('말하는 중 새 차례가 시작돼도 끝까지 듣는다 (도중 말을 읽기 시작하지 않는다)', () => {
      const busy: LiveEvent = { type: 'assistant', state: 'busy', now: 3 }
      const hearing: LivePhase = { kind: 'listening', after: working }
      expect(liveReducer({ kind: 'listening' }, { ...busy, isHearing: true })).toEqual(hearing)
      expect(run(working, barge, idle, busy)).toEqual(hearing)
      expect(run({ kind: 'sent', at: 1 }, barge, busy)).toEqual(hearing)
      expect(liveReducer(hearing, said('하나'))).toBe(hearing)
    })
    it('일하는 중 보낸 말이 다음 차례를 열면(keepsUnread) 읽던 앞 차례 답을 이어 읽는다', () => {
      const next: LiveEvent = { type: 'assistant', state: 'busy', now: 3, keepsUnread: true }
      expect(liveReducer({ kind: 'reading', text: '답', next: ['둘'] }, next)).toEqual({ kind: 'working', said: ['답', '둘'] })
      expect(run(working, said('하나'), idle, next)).toEqual({ kind: 'working', said: ['하나'] })
      expect(liveReducer({ kind: 'fetching', since: 0 }, next)).toEqual(working)
    })
  })
})

describe('unheardOf·replyStepOf (도중에 읽은 말을 다시 읽지 않는다)', () => {
  const at = (seconds: number) => `2026-12-08T00:00:${String(seconds).padStart(2, '0')}.000Z`
  const msg = (id: string, role: ChatMessage['role'], text: string, seconds: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, role, text, timestamp: at(seconds), toolUses: [], ...extra })
  const toolUses = [{ id: 't', name: 'mcp__pray__assistant_overview', input: {}, result: null }]
  const since = Date.parse(at(10))
  const before = [msg('u0', 'user', '앞 말', 1), msg('a0', 'assistant', '앞 차례 답', 2)]
  const asked = [...before, msg('u1', 'user', '메모장 열어', 11)]
  const first = msg('a1', 'assistant', '네, 메모장 열게요.', 12, { toolUses })
  const none = new Map<string, string>()
  const texts = (messages: ChatMessage[], heard = none, from: number | null = since) => unheardOf(messages, from, heard).said.map((item) => item.text)

  it('도구 앞말은 도구 줄이 붙기 전·뒤 모두 한 번만 (같은 메시지)', () => {
    expect(texts([...asked, { ...first, toolUses: [] }])).toEqual(['네, 메모장 열게요.'])
    expect(texts([...asked, first], new Map([['a1', '네, 메모장 열게요.']]))).toEqual([])
  })
  it('같은 메시지의 글이 늘었으면 늘어난 뒤쪽만', () => {
    expect(texts([...asked, { ...first, text: '네, 메모장 열게요.\n잠시만요.' }], new Map([['a1', '네, 메모장 열게요.']]))).toEqual(['잠시만요.'])
  })
  it('isAcrossTurns: 사람 말을 넘어 앞 차례 답도, 시각 앞은 빼고, 앞 차례 중지는 멈춤이 아니다', () => {
    const queued = [...asked, first, msg('a2', 'assistant', '열었어요.', 13), msg('u2', 'user', '계산기도', 14)]
    const heard = new Map([['a1', '네, 메모장 열게요.']])
    expect(unheardOf(queued, since, heard, true)).toEqual({ isStopped: false, said: [{ id: 'a2', text: '열었어요.', full: '열었어요.' }] })
    expect(unheardOf(queued, since, heard).said).toEqual([])
    const stopped = [...asked, msg('s', 'system', '중지', 13, { isInterrupt: true })]
    expect(unheardOf(stopped, since, none, true).isStopped).toBe(true)
    expect(unheardOf([...stopped, msg('u2', 'user', '다시', 14)], since, none, true).isStopped).toBe(false)
  })
  it('도중 말 여러 개는 오래된 것부터, 코드뿐인 말은 뺀다', () => {
    expect(texts([...asked, first, msg('a2', 'assistant', '```\ncode\n```', 13, { toolUses }), msg('a3', 'assistant', '**적을게요.**', 14, { toolUses })])).toEqual(['네, 메모장 열게요.', '적을게요.'])
  })
  it('앞 차례 답은 뺀다: 이번 말이 아직 안 적힘(시각)·사람 말·보고 줄이 경계', () => {
    expect(texts(before)).toEqual([])
    expect(texts(asked)).toEqual([])
    const report = msg('r', 'system', '<pray-report>Andrew 차례 끝</pray-report>', 20)
    expect(texts([...asked, first, report], none, Date.parse(at(20)))).toEqual([])
    expect(texts([...asked, first, report, msg('a4', 'assistant', '읽어 볼게요.', 21, { toolUses })], none, Date.parse(at(20)))).toEqual(['읽어 볼게요.'])
  })
  it('앞 차례에 읽은 것과 같은 글이라도 이번 차례 말이면 읽는다', () => {
    expect(texts([...asked, msg('a1', 'assistant', '앞 차례 답', 12)], new Map([['a0', '앞 차례 답']]))).toEqual(['앞 차례 답'])
  })
  it('중지 줄이 맨 끝이면 isStopped 이고 그 앞말도 주지 않는다', () => {
    const stop = msg('s', 'system', '[Request interrupted by user]', 13, { isInterrupt: true })
    expect(unheardOf([...asked, first, stop], since, none)).toEqual({ isStopped: true, said: [] })
    expect(replyStepOf([...asked, first, stop], since, 0, new Map([['a1', '네, 메모장 열게요.']]))).toEqual({ type: 'give-up', reason: 'stopped' })
  })

  const heard = new Map([['a1', '네, 메모장 열게요.']])
  it('최종 답: 도중에 읽은 말 뒤의 새 답만 읽는다', () => {
    expect(replyStepOf([...asked, first], since, 0, heard)).toEqual({ type: 'wait' })
    expect(replyStepOf([...asked, first, msg('a2', 'assistant', '열었어요.', 15)], since, 0, heard)).toEqual({ type: 'read', text: '열었어요.' })
  })
  it('최종 답이 이미 읽은 말이면(같은 메시지·같은 글) heard', () => {
    expect(replyStepOf([...asked, { ...first, toolUses: [] }], since, 0, heard)).toEqual({ type: 'heard' })
    expect(replyStepOf([...asked, first, msg('a2', 'assistant', '네, 메모장 열게요.', 15)], since, 0, heard)).toEqual({ type: 'heard' })
  })
  it('도중 말만 있고 최종 답이 끝내 없으면 알리지 않고 끝낸다', () => {
    expect(replyStepOf([...asked, first], since, REPLY_RETRY_LIMIT_MS, heard)).toEqual({ type: 'heard' })
  })
  it('도구 없는 답·도중에 읽지 못한 차례는 지금과 같다', () => {
    const messages = [...asked, msg('a1', 'assistant', '네, **그래요**.', 12)]
    expect(replyStepOf(messages, since, 0)).toEqual({ type: 'read', text: '네, **그래요**.' })
    expect(replyStepOf(messages, since, 0, new Map([['a0', '앞 차례 답']]))).toEqual({ type: 'read', text: '네, 그래요.' })
  })
  it('코드뿐인 최종 답은 그대로 준다 (부른 쪽이 Nothing to read 를 알린다)', () => {
    expect(replyStepOf([...asked, first, msg('a2', 'assistant', '```\nx\n```', 15)], since, 0, heard)).toEqual({ type: 'read', text: '```\nx\n```' })
  })
})

describe('일하는 중 마이크', () => {
  it('isMicPhase: 듣기와 소리 없이 일하는 동안만', () => {
    const open: LivePhase[] = [{ kind: 'listening' }, { kind: 'sent', at: 0 }, { kind: 'working' }, { kind: 'fetching', since: 0 }]
    const closed: LivePhase[] = [LIVE_OFF, { kind: 'waking', since: 0 }, { kind: 'working', said: ['네'] }, { kind: 'fetching', since: 0, said: ['네'] }, { kind: 'reading', text: '네' }]
    expect(open.map(isMicPhase)).toEqual(open.map(() => true))
    expect(closed.map(isMicPhase)).toEqual(closed.map(() => false))
  })
  it('isAwaitingAnswer: 승인 대기·질문 중', () => {
    const of = (extra: object) => isAwaitingAnswer([{ id: 'a', status: 'working', ...extra } as unknown as Session], 'a')
    expect(of({})).toBe(false)
    expect(of({ status: 'needs-approval' })).toBe(true)
    expect(of({ question: { questions: [] } })).toBe(true)
    expect(isAwaitingAnswer([], 'a')).toBe(false)
  })
})

describe('typedTargetOf (글로 시키기)', () => {
  const assistant = { id: 'a', isAssistant: true, attendance: 'present', isAlive: true, status: 'working' } as unknown as Session
  it('근무 중인 비서. 일하는 중이어도 보낸다 (대기열로 간다)', () => {
    const other = { ...assistant, id: 'b', isAssistant: undefined }
    const old = { ...assistant, id: 'old', attendance: 'off' as const }
    expect(typedTargetOf([other, old, assistant])).toEqual({ id: 'a', blocked: null })
  })
  it('승인·질문 대기면 Live 와 같은 문구로 막는다', () => {
    expect(typedTargetOf([{ ...assistant, status: 'needs-approval' }])).toEqual({ id: null, blocked: AWAITING_ANSWER_TEXT })
    expect(typedTargetOf([{ ...assistant, question: {} } as unknown as Session])).toEqual({ id: null, blocked: AWAITING_ANSWER_TEXT })
  })
  it('비서가 없거나 퇴근·휴식이면 막는다', () => {
    for (const sessions of [[], [{ ...assistant, attendance: 'off' as const }], [{ ...assistant, attendance: 'break' as const }]])
      expect(typedTargetOf(sessions).blocked).toContain("isn't running")
  })
})

describe('끊기 (카드 Interrupt)', () => {
  it('켜져 있으면 어느 단계든 바로 듣기, 깨우는 중·꺼짐은 그대로', () => {
    expect(liveReducer({ kind: 'working' }, { type: 'interrupt' })).toEqual({ kind: 'listening' })
    expect(liveReducer({ kind: 'sent', at: 1 }, { type: 'interrupt' })).toEqual({ kind: 'listening' })
    expect(liveReducer({ kind: 'waking', since: 1 }, { type: 'interrupt' })).toEqual({ kind: 'waking', since: 1 })
    expect(liveReducer(LIVE_OFF, { type: 'interrupt' })).toEqual(LIVE_OFF)
  })
  it('canStopTurn: 비서가 일하는 중일 때만 — 승인·질문 대기, 쉬는 중, 다른 세션은 아니다', () => {
    const assistant = { id: 'a', isAssistant: true, attendance: 'present', isAlive: true, status: 'working' } as unknown as Session
    expect(canStopTurn([assistant])).toBe(true)
    expect(canStopTurn([{ ...assistant, status: 'needs-approval' }])).toBe(false)
    expect(canStopTurn([{ ...assistant, question: {} } as unknown as Session])).toBe(false)
    expect(canStopTurn([{ ...assistant, status: 'my-turn' }])).toBe(false)
    expect(canStopTurn([{ ...assistant, attendance: 'break' }])).toBe(false)
    expect(canStopTurn([{ ...assistant, isAssistant: undefined }])).toBe(false)
  })
  it('interruptFailureText: 멈췄으면 null, 거절·모름은 이유', () => {
    expect(interruptFailureText(true, { outcome: 'stopped' }, 200)).toBeNull()
    expect(interruptFailureText(true, { outcome: 'restored', text: '글' }, 200)).toBeNull()
    expect(interruptFailureText(true, { outcome: 'restored' }, 200)).toContain('still in')
    expect(interruptFailureText(true, { outcome: 'unknown' }, 200)).toContain('May still be working')
    expect(interruptFailureText(false, { message: 'No' }, 409)).toBe("Couldn't interrupt · No")
  })
})

describe('canBargeIn (읽는 중 끼어들기)', () => {
  const ok = { listenKind: 'browser' as const, hasEchoCancellation: true, engine: 'pc' as const, isDeviceFallback: false, isMuted: false, failedBarges: 0 }
  it('브라우저 경로 + 에코 제거 켜짐 + PC voice 일 때만', () => {
    expect(canBargeIn(ok)).toBe(true)
  })
  it('앱 경로는 에코 제거가 켜졌으면 엔진을 가리지 않는다', () => {
    const app = { ...ok, listenKind: 'app' as const }
    expect(canBargeIn(app)).toBe(true)
    expect(canBargeIn({ ...app, engine: 'device' })).toBe(true)
    expect(canBargeIn({ ...app, isDeviceFallback: true })).toBe(true)
    expect(canBargeIn({ ...app, hasEchoCancellation: false })).toBe(false)
    expect(canBargeIn({ ...app, isMuted: true })).toBe(false)
  })
  it('앱 경로는 헛끼어들기가 쌓이면 그만둔다 (브라우저는 그대로)', () => {
    expect(canBargeIn({ ...ok, listenKind: 'app', failedBarges: BARGE_FAILURE_LIMIT - 1 })).toBe(true)
    expect(canBargeIn({ ...ok, listenKind: 'app', failedBarges: BARGE_FAILURE_LIMIT })).toBe(false)
    expect(canBargeIn({ ...ok, failedBarges: BARGE_FAILURE_LIMIT })).toBe(true)
  })
  it('경로가 없거나 에코 제거가 꺼진 마이크는 하지 않는다', () => {
    expect(canBargeIn({ ...ok, listenKind: null })).toBe(false)
    expect(canBargeIn({ ...ok, hasEchoCancellation: false })).toBe(false)
  })
  it('브라우저의 기기 음성·기기 음성으로 넘어간 읽기·음소거는 하지 않는다', () => {
    expect(canBargeIn({ ...ok, engine: 'device' })).toBe(false)
    expect(canBargeIn({ ...ok, isDeviceFallback: true })).toBe(false)
    expect(canBargeIn({ ...ok, isMuted: true })).toBe(false)
  })
})
