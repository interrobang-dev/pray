import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_RETRY_BASE_MS,
  ASSISTANT_RETRY_MAX_MS,
  assistantPlanOf,
  AssistantRetry,
  CONFIRM_TTL_MS,
  ConfirmGate,
  isAssistantToken,
  newAssistantToken,
  overviewOf,
  parseReadCount,
  recentConversationOf,
  spokenNameOf,
} from './assistant.js'
import { assistantExtraArgs, assistantSystemPrompt } from './assistantPrompt.js'
import { modelSettingOf, withModelSetting } from './memberModel.js'
import type { ChatMessage } from './messages.js'
import type { Session } from './types.js'

const SEND = { id: 'c1', targetId: 't1', text: '테스트 돌려 줘', at: null }

describe('ConfirmGate', () => {
  it('prepare 직후(사람 입력 없음) confirm 은 거절하고 확인은 남긴다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    expect(gate.confirm('c1', 10)).toEqual({ rejection: 'no-reply' })
    gate.notePrompt('네 보내 주세요')
    expect(gate.confirm('c1', 20)).toMatchObject({ send: { targetId: 't1', text: '테스트 돌려 줘' } })
  })

  it('한 번만 통과한다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('네')
    expect(gate.confirm('c1', 1)).toHaveProperty('send')
    expect(gate.confirm('c1', 2)).toEqual({ rejection: 'unknown' })
  })

  it('prepare 전의 입력은 세지 않는다', () => {
    const gate = new ConfirmGate()
    gate.notePrompt('리드한테 테스트 돌리라고 해')
    gate.prepare(SEND, 0)
    expect(gate.confirm('c1', 1)).toEqual({ rejection: 'no-reply' })
  })

  it('확인 뒤 사람이 두 번 이상 말했으면 버린다 (확인 대신 다른 말을 한 경우)', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('아 잠깐 상태부터 보여 줘')
    gate.notePrompt('응 이제 보내')
    expect(gate.confirm('c1', 1)).toEqual({ rejection: 'stale' })
    expect(gate.confirm('c1', 2)).toEqual({ rejection: 'unknown' })
  })

  it('5분이 지나면 expired, 다른 ID 는 unknown', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('네')
    expect(gate.confirm('other', 1)).toEqual({ rejection: 'unknown' })
    expect(gate.confirm('c1', CONFIRM_TTL_MS + 1)).toEqual({ rejection: 'expired' })
  })

  it('새 prepare 는 앞 확인을 바꾸고, < 로 시작하는 알림 글은 사람 입력으로 세지 않는다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.prepare({ ...SEND, id: 'c2' }, 1)
    gate.notePrompt('<task-notification>…</task-notification>')
    expect(gate.confirm('c2', 2)).toEqual({ rejection: 'no-reply' })
    gate.notePrompt('네')
    expect(gate.confirm('c1', 3)).toEqual({ rejection: 'unknown' })
    expect(gate.confirm('c2', 3)).toHaveProperty('send')
  })

  it('reset 은 센 것과 확인을 버린다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('네')
    gate.reset()
    expect(gate.confirm('c1', 1)).toEqual({ rejection: 'unknown' })
  })
})

describe('isAssistantToken', () => {
  it('저장된 토큰과 같을 때만', () => {
    const token = newAssistantToken()
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(isAssistantToken(token, token)).toBe(true)
    expect(isAssistantToken(`${token}x`, token)).toBe(false)
    expect(isAssistantToken(undefined, token)).toBe(false)
    expect(isAssistantToken(token, null)).toBe(false)
    expect(isAssistantToken('', '')).toBe(false)
  })
})

function session(patch: Partial<Session> & Pick<Session, 'id'>): Session {
  return {
    cwd: 'C:/w',
    name: null,
    position: null,
    title: null,
    status: 'idle',
    kind: 'web',
    attendance: 'present',
    isAlive: true,
    lastAssistantText: null,
    role: null,
    teamId: null,
    partId: null,
    isResting: false,
    ...patch,
  } as Session
}

describe('overviewOf', () => {
  it('팀·파트·Focus Zone 으로 나누고 비서 자신·퇴근 세션은 빼고, 보낼 수 있는지 표시한다', () => {
    const sessions = [
      session({ id: 'lead', name: 'Park', position: 'Lead', role: 'lead', teamId: 'T', status: 'working' }),
      session({ id: 'fe', name: 'Jisoo', position: 'FE', role: 'member', teamId: 'T', partId: 'P', status: 'needs-approval' }),
      session({ id: 'ext', title: 'ext title', kind: 'external', status: 'done', lastAssistantText: 'a'.repeat(300) }),
      session({ id: 'off', attendance: 'off', isAlive: false, teamId: 'T' }),
      session({ id: 'brk', attendance: 'break', isAlive: false, teamId: 'T' }),
      session({ id: 'asst', name: 'Pray', position: 'Assistant' }),
    ]
    const overview = overviewOf(sessions, [{ id: 'T', name: 'Team', parts: [{ id: 'P', name: 'Part' }] }], 'asst')
    expect(overview.offDutyCount).toBe(1)
    expect(overview.teams[0].sessions.map((s) => [s.name, s.canSend, s.status])).toEqual([
      ['[Lead] Park', true, '작업 중'],
      ['brk', false, '휴식 (호스트 재시작 중)'],
    ])
    expect(overview.teams[0].parts[0].sessions[0]).toMatchObject({ name: '[FE] Jisoo', status: '승인 기다림', canSend: true })
    expect(overview.focusZone.map((s) => s.sessionId)).toEqual(['ext'])
    expect(overview.focusZone[0].canSend).toBe(false)
    expect(overview.focusZone[0].lastText).toHaveLength(161)
  })

  it('말할 이름은 역할 + 이름 → 자동 제목 → ID 앞 8자리', () => {
    expect(spokenNameOf({ id: '12345678abc', name: null, title: null, position: null })).toBe('12345678')
    expect(spokenNameOf({ id: 'x', name: null, title: 'Fix bug', position: 'BE' })).toBe('[BE] Fix bug')
  })
})

describe('recentConversationOf·parseReadCount', () => {
  const message = (id: string, role: ChatMessage['role'], text: string): ChatMessage => ({ id, role, text, timestamp: `t${id}`, toolUses: [] })
  it('사람·claude 글만 뒤에서 count 개', () => {
    const messages = [message('1', 'user', 'a'), message('2', 'assistant', ''), message('3', 'system', 's'), message('4', 'assistant', 'b'), message('5', 'user', 'c')]
    expect(recentConversationOf(messages, 2).map((m) => m.text)).toEqual(['b', 'c'])
  })
  it('count 는 빼면 6, 1~20 정수만', () => {
    expect(parseReadCount(undefined)).toBe(6)
    expect(parseReadCount('3')).toBe(3)
    expect(parseReadCount('21')).toBeNull()
    expect(parseReadCount('1.5')).toBeNull()
    expect(parseReadCount(['2'])).toBeNull()
  })
})

describe('assistantExtraArgs', () => {
  it('내장 도구를 끄고 비서 MCP 만 묻지 않고 쓰며, 토큰은 MCP env 로만 넘긴다', () => {
    const args = assistantExtraArgs('tok', 'http://127.0.0.1:4710')
    expect(args.slice(0, 9)).toEqual(['--name', 'Pray assistant', '--permission-mode', 'default', '--tools', '', '--strict-mcp-config', '--allowedTools', 'mcp__pray'])
    const config = JSON.parse(args[args.indexOf('--mcp-config') + 1])
    expect(config.mcpServers.pray.env).toMatchObject({ PRAY_ASSISTANT_TOKEN: 'tok', PRAY_SERVER: 'http://127.0.0.1:4710' })
    expect(args.filter((arg) => arg.includes('tok') && !arg.startsWith('{'))).toEqual([])
  })

  it('모델 바꾸기가 --tools 빈 값을 옵션 값으로 읽어 그대로 둔다', () => {
    const args = assistantExtraArgs('tok', 'http://x')
    const changed = withModelSetting(args, { model: 'sonnet', effort: null })
    expect(changed.slice(0, args.length)).toEqual(args)
    expect(modelSettingOf(changed)).toEqual({ model: 'sonnet', effort: null })
  })

  it('지침은 확인 순서와 할 수 없는 일을 말한다', () => {
    const prompt = assistantSystemPrompt()
    expect(prompt).toContain('assistant_prepare_send')
    expect(prompt).toContain('이 차례에는 assistant_confirm_send 를 부르지 않는다')
    expect(prompt).toContain('할 수 없는 일')
  })
})

describe('assistantPlanOf (always-on assistant)', () => {
  const base = { hasRecord: true, isRunning: false, isOnBreak: false, hasOffDutyWithFolder: false }
  it('creates one when there is none yet — no button needed', () => {
    expect(assistantPlanOf({ ...base, hasRecord: false })).toBe('create')
  })
  it('leaves a running or on-break assistant alone (the host resumes a break by itself)', () => {
    expect(assistantPlanOf({ ...base, isRunning: true })).toBe('present')
    expect(assistantPlanOf({ ...base, isOnBreak: true })).toBe('break')
  })
  it('resumes an off-duty assistant, even one a person ended, and recreates one whose record is gone', () => {
    expect(assistantPlanOf({ ...base, hasOffDutyWithFolder: true })).toBe('resume')
    expect(assistantPlanOf(base)).toBe('create')
  })
})

describe('AssistantRetry', () => {
  it('tries right away, then backs off 55s → 110s → 220s … up to 60 minutes while starts keep failing', () => {
    const retry = new AssistantRetry()
    let now = 1_000_000
    expect(retry.canTry(now)).toBe(true)
    const waits: number[] = []
    for (let index = 0; index < 9; index++) {
      retry.noteStarted(now)
      let wait = 0
      while (!retry.canTry(now + wait)) wait += 1000
      waits.push(wait)
      now += wait
    }
    expect(waits.slice(0, 4)).toEqual([55_000, 110_000, 220_000, 440_000])
    expect(Math.max(...waits)).toBe(ASSISTANT_RETRY_MAX_MS)
    expect(retry.failures).toBe(8)
  })
  it('starts over once the assistant is seen alive', () => {
    const retry = new AssistantRetry()
    retry.noteStarted(0)
    retry.noteStarted(ASSISTANT_RETRY_BASE_MS)
    retry.noteAlive()
    expect(retry.canTry(ASSISTANT_RETRY_BASE_MS)).toBe(true)
    expect(retry.failures).toBe(0)
  })
})
