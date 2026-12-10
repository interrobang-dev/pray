import { describe, expect, it } from 'vitest'
import {
  isReportLine,
  canBargeIn,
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
  turnReplyOf,
  WAKE_TIMEOUT_MS,
  type LiveEvent,
  type LivePhase,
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

describe('canBargeIn (읽는 중 끼어들기)', () => {
  const ok = { listenKind: 'browser' as const, hasEchoCancellation: true, engine: 'pc' as const, isDeviceFallback: false, isMuted: false }
  it('브라우저 경로 + 에코 제거 켜짐 + PC voice 일 때만', () => {
    expect(canBargeIn(ok)).toBe(true)
  })
  it('앱 경로(에코 제거 없는 녹음)·에코 제거가 꺼진 마이크는 하지 않는다', () => {
    expect(canBargeIn({ ...ok, listenKind: 'app' })).toBe(false)
    expect(canBargeIn({ ...ok, listenKind: null })).toBe(false)
    expect(canBargeIn({ ...ok, hasEchoCancellation: false })).toBe(false)
  })
  it('기기 음성·기기 음성으로 넘어간 읽기·음소거는 하지 않는다', () => {
    expect(canBargeIn({ ...ok, engine: 'device' })).toBe(false)
    expect(canBargeIn({ ...ok, isDeviceFallback: true })).toBe(false)
    expect(canBargeIn({ ...ok, isMuted: true })).toBe(false)
  })
})
