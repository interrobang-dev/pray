import { describe, expect, it } from 'vitest'
import { assistantStateOf, lastReplyOf, LIVE_OFF, liveReducer, liveTargetOf, SENT_WAIT_MS, serverClockOffset, WAKE_TIMEOUT_MS, type LiveEvent, type LivePhase } from './assistantLive'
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
