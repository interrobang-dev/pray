import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_RETRY_BASE_MS,
  ASSISTANT_RETRY_MAX_MS,
  assistantPlanOf,
  AssistantRetry,
  CONFIRM_TTL_MS,
  ConfirmGate,
  focusEndProblem,
  focusReadBackOf,
  focusSessionPlanOf,
  isAssistantToken,
  newAssistantToken,
  overviewOf,
  parseReadCount,
  recentConversationOf,
  spokenNameOf,
  teamPlanOf,
  teamPlanProblem,
  teamReadBackOf,
  teamStepsOf,
  type TeamPlan,
  CONFIRM_TOOLS,
  confirmNextOf,
  parseAnswerInput,
  pendingToolInputOf,
  routeFailureText,
  startSessionReadBackOf,
  teamTargetOf,
} from './assistant.js'
import { assistantExtraArgs, assistantSystemPrompt } from './assistantPrompt.js'
import { modelSettingOf, withModelSetting } from './memberModel.js'
import type { ChatMessage } from './messages.js'
import type { Session } from './types.js'

const SEND = { kind: 'send' as const, id: 'c1', targetId: 't1', text: '테스트 돌려 줘', at: null }

describe('ConfirmGate', () => {
  it('prepare 직후(사람 입력 없음) confirm 은 거절하고 확인은 남긴다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    expect(gate.confirm('send', 'c1', 10)).toEqual({ rejection: 'no-reply' })
    gate.notePrompt('네 보내 주세요')
    expect(gate.confirm('send', 'c1', 20)).toMatchObject({ confirmed: { targetId: 't1', text: '테스트 돌려 줘' } })
  })

  it('한 번만 통과한다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('네')
    expect(gate.confirm('send', 'c1', 1)).toHaveProperty('confirmed')
    expect(gate.confirm('send', 'c1', 2)).toEqual({ rejection: 'unknown' })
  })

  it('끊으면(drop) 뒤에 한 말이 승낙으로 세어지지 않는다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.drop()
    gate.notePrompt('네')
    expect(gate.confirm('send', 'c1', 1)).toEqual({ rejection: 'unknown' })
  })

  it('prepare 전의 입력은 세지 않는다', () => {
    const gate = new ConfirmGate()
    gate.notePrompt('리드한테 테스트 돌리라고 해')
    gate.prepare(SEND, 0)
    expect(gate.confirm('send', 'c1', 1)).toEqual({ rejection: 'no-reply' })
  })

  it('확인 뒤 사람이 두 번 이상 말했으면 버린다 (확인 대신 다른 말을 한 경우)', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('아 잠깐 상태부터 보여 줘')
    gate.notePrompt('응 이제 보내')
    expect(gate.confirm('send', 'c1', 1)).toEqual({ rejection: 'stale' })
    expect(gate.confirm('send', 'c1', 2)).toEqual({ rejection: 'unknown' })
  })

  it('5분이 지나면 expired, 다른 ID 는 unknown', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('네')
    expect(gate.confirm('send', 'other', 1)).toEqual({ rejection: 'unknown' })
    expect(gate.confirm('send', 'c1', CONFIRM_TTL_MS + 1)).toEqual({ rejection: 'expired' })
  })

  it('새 prepare 는 앞 확인을 바꾸고, < 로 시작하는 알림 글은 사람 입력으로 세지 않는다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.prepare({ ...SEND, id: 'c2' }, 1)
    gate.notePrompt('<task-notification>…</task-notification>')
    expect(gate.confirm('send', 'c2', 2)).toEqual({ rejection: 'no-reply' })
    gate.notePrompt('네')
    expect(gate.confirm('send', 'c1', 3)).toEqual({ rejection: 'unknown' })
    expect(gate.confirm('send', 'c2', 3)).toHaveProperty('confirmed')
  })

  it('reset 은 센 것과 확인을 버린다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.notePrompt('네')
    gate.reset()
    expect(gate.confirm('send', 'c1', 1)).toEqual({ rejection: 'unknown' })
  })
})

describe('ConfirmGate 팀 만들기', () => {
  const PLAN: TeamPlan = { name: 'snack-pop', folder: 'C:\\workspace\\snack-pop', groupId: 'g1', groupName: 'Project', gitInit: true, startLead: true, leadPrompt: null }

  it('보내기와 같은 규칙: 사람 답 한 번 뒤에만 통과하고 한 번에 하나', () => {
    const gate = new ConfirmGate()
    gate.prepare({ kind: 'create-team', id: 't1', plan: PLAN }, 0)
    expect(gate.confirm('create-team', 't1', 1)).toEqual({ rejection: 'no-reply' })
    gate.notePrompt('응 만들어')
    expect(gate.confirm('create-team', 't1', 2)).toEqual({ confirmed: expect.objectContaining({ kind: 'create-team', plan: PLAN }) })
    expect(gate.confirm('create-team', 't1', 3)).toEqual({ rejection: 'unknown' })
  })

  it('다른 일의 confirm 으로 부르면 wrong-tool 이고 확인은 남는다', () => {
    const gate = new ConfirmGate()
    gate.prepare({ kind: 'create-team', id: 't1', plan: PLAN }, 0)
    gate.notePrompt('네')
    expect(gate.confirm('send', 't1', 1)).toEqual({ rejection: 'wrong-tool' })
    expect(gate.confirm('create-team', 't1', 2)).toHaveProperty('confirmed')
  })

  it('팀 만들기 prepare 는 기다리던 보내기를 바꾼다', () => {
    const gate = new ConfirmGate()
    gate.prepare(SEND, 0)
    gate.prepare({ kind: 'create-team', id: 't1', plan: PLAN }, 1)
    gate.notePrompt('네')
    expect(gate.confirm('send', 'c1', 2)).toEqual({ rejection: 'unknown' })
    expect(gate.confirm('create-team', 't1', 2)).toHaveProperty('confirmed')
  })
})

describe('Focus Zone 세션 (비서)', () => {
  const PLAN = { prompt: '로그 정리해 줘', name: null, position: null }

  it('게이트: 사람 답 한 번 뒤에만, 다른 confirm 으로는 wrong-tool', () => {
    const gate = new ConfirmGate()
    gate.prepare({ kind: 'focus-session', id: 'f1', ...PLAN }, 0)
    expect(gate.confirm('focus-session', 'f1', 1)).toEqual({ rejection: 'no-reply' })
    gate.notePrompt('네 만들어 주세요')
    expect(gate.confirm('send', 'f1', 2)).toEqual({ rejection: 'wrong-tool' })
    expect(gate.confirm('focus-session', 'f1', 3)).toEqual({ confirmed: expect.objectContaining({ kind: 'focus-session', prompt: '로그 정리해 줘' }) })
    expect(gate.confirm('focus-session', 'f1', 4)).toEqual({ rejection: 'unknown' })
  })

  it('입력 해석: 이름·역할은 없으면 null, - 로 시작·여러 줄 이름·틀린 역할은 400', () => {
    expect(focusSessionPlanOf('로그 정리해 줘', undefined, null)).toEqual({ plan: PLAN })
    expect(focusSessionPlanOf('x', '  Temp  ', 'QA')).toEqual({ plan: { prompt: 'x', name: 'Temp', position: 'QA' } })
    expect(focusSessionPlanOf('x', '', null)).toEqual({ plan: { prompt: 'x', name: null, position: null } })
    expect(focusSessionPlanOf('--help', undefined, null)).toMatchObject({ problem: { status: 400 } })
    expect(focusSessionPlanOf('x', 'a' + String.fromCharCode(10) + 'b', null)).toMatchObject({ problem: { status: 400 } })
    expect(focusSessionPlanOf('x', 'a'.repeat(101), null)).toMatchObject({ problem: { status: 400 } })
    expect(focusSessionPlanOf('x', 3, null)).toMatchObject({ problem: { status: 400 } })
    expect(focusSessionPlanOf('x', undefined, undefined)).toMatchObject({ problem: { status: 400 } })
  })

  it('readBack 에 역할·이름·지시가 든다', () => {
    expect(focusReadBackOf(PLAN)).toBe('Focus Zone 에 임시 세션을 새로 만들어 이렇게 시킬게요: 로그 정리해 줘')
    expect(focusReadBackOf({ prompt: 'x', name: 'Temp', position: 'QA' })).toContain('임시 세션([QA] Temp)을')
  })

  it('끝내기: 비서가 만든 focus 세션이고 차례 중이 아닐 때만', () => {
    const ok = { isCreatedByAssistant: true, isListed: true, attendance: 'present' as const, isInFocusDir: true, hookStatus: 'my-turn' }
    expect(focusEndProblem(ok)).toBeNull()
    expect(focusEndProblem({ ...ok, hookStatus: null })).toBeNull()
    expect(focusEndProblem({ ...ok, attendance: 'break' })).toBeNull()
    expect(focusEndProblem({ ...ok, isCreatedByAssistant: false })?.status).toBe(403)
    expect(focusEndProblem({ ...ok, isCreatedByAssistant: false, isListed: false })?.status).toBe(403)
    expect(focusEndProblem({ ...ok, isListed: false, attendance: null })?.status).toBe(404)
    expect(focusEndProblem({ ...ok, attendance: 'off' })?.status).toBe(404)
    expect(focusEndProblem({ ...ok, isInFocusDir: false })?.status).toBe(403)
    expect(focusEndProblem({ ...ok, hookStatus: 'working' })).toMatchObject({ status: 409, message: expect.stringContaining('작업 중') })
    expect(focusEndProblem({ ...ok, hookStatus: 'needs-approval' })?.status).toBe(409)
  })
})

describe('teamPlanOf', () => {
  const office = {
    groups: [
      { id: 'g0', name: 'Main' },
      { id: 'g1', name: 'Project' },
    ],
    teams: [{ name: 'Pray', cwd: 'C:\\workspace\\pray' }],
  }

  it('폴더를 빼면 C:\\workspace\\<이름>, 그룹을 빼면 첫 그룹, gitInit 기본 true', () => {
    expect(teamPlanOf({ name: ' snack-pop ' }, office)).toEqual({
      plan: { name: 'snack-pop', folder: 'C:\\workspace\\snack-pop', groupId: 'g0', groupName: 'Main', gitInit: true, startLead: true, leadPrompt: null },
    })
  })

  it('그룹 이름은 대소문자·공백을 무시하고, 폴더는 정규화한다', () => {
    expect(teamPlanOf({ name: 'x', group: ' project ', folder: 'd:/work/x/', gitInit: false }, office)).toEqual({
      plan: { name: 'x', folder: 'D:\\work\\x', groupId: 'g1', groupName: 'Project', gitInit: false, startLead: true, leadPrompt: null },
    })
  })

  it('못 찾은 그룹은 있는 그룹 이름을 알려 준다', () => {
    const result = teamPlanOf({ name: 'x', group: 'Projekt' }, office)
    expect(result).toMatchObject({ problem: { status: 404 } })
    expect('problem' in result && result.problem.message).toContain('Main, Project')
  })

  it('그룹이 없으면 404', () => {
    expect(teamPlanOf({ name: 'x' }, { groups: [], teams: [] })).toMatchObject({ problem: { status: 404 } })
  })

  it('같은 폴더 팀은 거절 (대소문자·슬래시 무시)', () => {
    expect(teamPlanOf({ name: 'p2', folder: 'c:/Workspace/PRAY' }, office)).toMatchObject({ problem: { status: 409 } })
    expect(teamPlanOf({ name: 'pray' }, office)).toMatchObject({ problem: { status: 409 } })
  })

  it('이름·폴더·gitInit 꼴', () => {
    expect(teamPlanOf({ name: '  ' }, office)).toMatchObject({ problem: { status: 400 } })
    expect(teamPlanOf({ name: 'a'.repeat(101) }, office)).toMatchObject({ problem: { status: 400 } })
    // 폴더를 빼면 이름이 폴더 이름 규칙을 지나야 한다
    expect(teamPlanOf({ name: 'a/b' }, office)).toMatchObject({ problem: { status: 400 } })
    expect(teamPlanOf({ name: 'con' }, office)).toMatchObject({ problem: { status: 400 } })
    expect(teamPlanOf({ name: 'a/b', folder: 'D:\\ab' }, office)).toHaveProperty('plan')
    expect(teamPlanOf({ name: 'x', folder: '\\\\server\\share' }, office)).toMatchObject({ problem: { status: 400 } })
    expect(teamPlanOf({ name: 'x', folder: 'relative' }, office)).toMatchObject({ problem: { status: 400 } })
    expect(teamPlanOf({ name: 'x', gitInit: 'yes' }, office)).toMatchObject({ problem: { status: 400 } })
    expect(teamPlanOf({ name: 'x', startLead: 'no' }, office)).toMatchObject({ problem: { status: 400 } })
  })

  it('Focus Zone 전용 폴더(자신·아래)에는 팀을 만들지 않는다', () => {
    const focusDir = String.raw`C:\Users\me\.claude\pray\focus`
    const plan = (folder: string) => ({ name: 'x', folder, groupId: 'g0', groupName: 'Main', gitInit: true, startLead: true, leadPrompt: null })
    expect(teamPlanProblem(plan(focusDir), office, focusDir)).toMatchObject({ status: 400 })
    expect(teamPlanProblem(plan(String.raw`C:\Users\me\.claude\pray\focus\2026-12-04-1530-a3f9`), office, focusDir)).toMatchObject({ status: 400 })
    expect(teamPlanProblem(plan(String.raw`C:\Users\me\.claude\pray\focus-old`), office, focusDir)).toBeNull()
  })

  it('startLead 는 기본 true, false 면 팀장을 띄우지 않는다', () => {
    expect(teamPlanOf({ name: 'x', startLead: false }, office)).toMatchObject({ plan: { startLead: false } })
    expect(teamPlanOf({ name: 'x', startLead: null }, office)).toMatchObject({ plan: { startLead: true } })
  })

  it('팀장 첫 지시(leadPrompt): 빼거나 빈 글은 null, 팀장을 안 띄우면·꼴이 틀리면 400', () => {
    expect(teamPlanOf({ name: 'x' }, office)).toMatchObject({ plan: { leadPrompt: null } })
    expect(teamPlanOf({ name: 'x', leadPrompt: '  ' }, office)).toMatchObject({ plan: { leadPrompt: null } })
    expect(teamPlanOf({ name: 'x', leadPrompt: ' 구조 잡아 줘 ' }, office)).toMatchObject({ plan: { leadPrompt: '구조 잡아 줘' } })
    expect(teamPlanOf({ name: 'x', startLead: false, leadPrompt: 'a' }, office)).toMatchObject({ problem: { status: 400 } })
    for (const leadPrompt of ['/compact', '-x', 'a\\', 3, 'a'.repeat(10_001)]) {
      expect(teamPlanOf({ name: 'x', leadPrompt }, office)).toMatchObject({ problem: { status: 400 } })
    }
  })
})

describe('teamStepsOf·teamReadBackOf', () => {
  const plan: TeamPlan = { name: 'snack-pop', folder: 'C:\\workspace\\snack-pop', groupId: 'g1', groupName: 'Project', gitInit: true, startLead: true, leadPrompt: null }
  const repo = { kind: 'git' as const, root: 'C:\\workspace' }

  it('없는 폴더는 만들고 git init', () => {
    const steps = teamStepsOf(plan, { state: 'missing', parentState: 'folder', vcs: null })
    expect(steps).toEqual({ createFolder: true, git: 'init', vcs: null })
    expect(teamReadBackOf(plan, steps as never)).toBe('C:\\workspace\\snack-pop 폴더를 새로 만들고 git init 한 뒤 Project 그룹에 snack-pop 팀을 만들고 팀장도 띄울게요.')
    expect(teamReadBackOf({ ...plan, startLead: false }, steps as never)).toMatch(/snack-pop 팀을 만들게요\.$/)
    expect(teamReadBackOf({ ...plan, leadPrompt: '구조 잡아 줘' }, steps as never)).toMatch(/snack-pop 팀을 만들고 팀장도 띄워 이렇게 시킬게요: 구조 잡아 줘$/)
  })

  it('있는 폴더는 그대로 쓰고, 이미 저장소 안이면 git init 을 건너뛴다', () => {
    const steps = teamStepsOf(plan, { state: 'folder', parentState: 'folder', vcs: repo })
    expect(steps).toEqual({ createFolder: false, git: 'skip-repo', vcs: repo })
    expect(teamReadBackOf(plan, steps as never)).toContain('이미 git 저장소 안이라 git init 은 건너뛰고')
    expect(teamStepsOf({ ...plan, gitInit: false }, { state: 'folder', parentState: 'folder', vcs: null })).toEqual({ createFolder: false, git: 'off', vcs: null })
  })

  it('위 폴더가 없으면 만들지 않는다 (재귀 아님), 파일 자리는 거절', () => {
    expect(teamStepsOf(plan, { state: 'missing', parentState: 'missing', vcs: null })).toMatchObject({ problem: { status: 404 } })
    expect(teamStepsOf(plan, { state: 'not-folder', parentState: 'folder', vcs: null })).toMatchObject({ problem: { status: 409 } })
    expect(teamStepsOf({ ...plan, folder: 'C:\\workspace\\nul' }, { state: 'missing', parentState: 'folder', vcs: null })).toMatchObject({ problem: { status: 400 } })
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
      ['brk', true, '휴식 (호스트 재시작 중)'],
    ])
    expect(overview.offDuty).toEqual([{ sessionId: 'off', name: 'off', team: 'Team', endedAt: null }])
    expect(overview.teams[0].parts[0].sessions[0]).toMatchObject({ name: '[FE] Jisoo', status: '승인 기다림', canSend: true })
    expect(overview.focusZone.map((s) => s.sessionId)).toEqual(['ext'])
    expect(overview.focusZone[0].canSend).toBe(false)
    expect(overview.focusZone[0].lastText).toHaveLength(161)
  })

  it('비서가 만든 Focus Zone 세션 표시', () => {
    const overview = overviewOf([session({ id: 'f1' }), session({ id: 'f2' })], [], null, ['f2'])
    expect(overview.focusZone.map((s) => [s.sessionId, s.createdByAssistant])).toEqual([
      ['f1', false],
      ['f2', true],
    ])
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

  it('새 비서는 sonnet·low 로 뜨고 그 인자는 끝에 있다', () => {
    const args = assistantExtraArgs('tok', 'http://x')
    expect(args.slice(-4)).toEqual(['--model', 'sonnet', '--effort', 'low'])
    expect(modelSettingOf(args)).toEqual({ model: 'sonnet', effort: 'low' })
  })

  it('모델 바꾸기가 --tools 빈 값을 옵션 값으로 읽어 그대로 두고 모델·effort 만 갈아 끼운다', () => {
    const args = assistantExtraArgs('tok', 'http://x')
    const changed = withModelSetting(args, { model: 'opus', effort: null })
    expect(changed).toEqual([...args.slice(0, -4), '--model', 'opus'])
    expect(modelSettingOf(changed)).toEqual({ model: 'opus', effort: null })
  })

  it('지침은 확인 순서와 할 수 없는 일을 말한다', () => {
    const prompt = assistantSystemPrompt()
    expect(prompt).toContain('assistant_prepare_send')
    expect(prompt).toContain('이 차례에는 assistant_confirm_send 를 부르지 않는다')
    expect(prompt).toContain('assistant_prepare_create_team')
    expect(prompt).toContain('다음 말이 승낙일 때만 assistant_confirm_create_team')
    expect(prompt).toContain('startLead 를 false')
    expect(prompt).toContain('leadPrompt 로 넣는다')
    expect(prompt).toContain('예약이면 정한 시각에 실제로 보낸 뒤부터')
    expect(prompt).toContain('할 수 없는 일')
    expect(prompt).toContain('도구를 쓰기 전에 지금 할 일을 짧은 한 문장으로 먼저 말한다')
    expect(prompt).toContain('assistant_prepare_approval')
    expect(prompt).toContain('<pray-report>')
    expect(prompt).toContain('다음 말이 승낙일 때만 assistant_confirm_screen_control')
    expect(prompt).toContain('다음 말이 승낙일 때만 assistant_confirm_screen_mode')
    expect(prompt).toContain('assistant_end_screen_mode 를 바로 부른다')
    expect(prompt).toContain('결제 정보는 치지 않는다')
    expect(prompt).toContain('시작 메뉴를 누르지 말고 action open 을 쓴다')
    expect(prompt).toContain('보고는 사람의 승낙이 아니다')
    expect(prompt).not.toContain('승인·거절 처리')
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

describe('화면 대신 하는 일의 도움 함수', () => {
  const teams = [{ id: 'T1', name: 'Pray', parts: [{ id: 'P1', name: 'Web' }] }]

  it('팀·파트를 이름(대소문자·공백 무시)이나 ID 로 찾고, 없으면 있는 것을 알려 준다', () => {
    expect(teamTargetOf(teams, ' pray ', undefined)).toEqual({ teamId: 'T1', teamName: 'Pray', partId: null, partName: null })
    expect(teamTargetOf(teams, 'T1', 'web')).toEqual({ teamId: 'T1', teamName: 'Pray', partId: 'P1', partName: 'Web' })
    expect(teamTargetOf(teams, 'x', undefined)).toEqual({ problem: { status: 404, message: '그런 팀이 없다. 있는 팀: Pray' } })
    expect(teamTargetOf(teams, 'Pray', 'api')).toMatchObject({ problem: { status: 404 } })
    expect(teamTargetOf(teams, '', undefined)).toMatchObject({ problem: { status: 400 } })
  })

  it('질문 답 꼴: 글 하나는 배열로, 빈 것·글 아닌 것은 거절', () => {
    expect(parseAnswerInput({ 'DB?': 'Postgres', '기능?': ['A', ' B '] })).toEqual({ 'DB?': ['Postgres'], '기능?': ['A', 'B'] })
    expect(parseAnswerInput({ 'DB?': [] })).toBeNull()
    expect(parseAnswerInput({ 'DB?': [1] })).toBeNull()
    expect(parseAnswerInput({})).toBeNull()
    expect(parseAnswerInput(['x'])).toBeNull()
  })

  it('승인을 기다리는 도구 입력은 이번 차례의 결과 없는 그 이름 도구', () => {
    const message = (patch: Partial<ChatMessage>): ChatMessage => ({ id: 'm', role: 'assistant', timestamp: '', text: '', toolUses: [], ...patch })
    const messages = [
      message({ toolUses: [{ id: 't0', name: 'Bash', input: { command: 'old' }, result: null }] }),
      message({ role: 'user', text: '새 지시' }),
      message({ toolUses: [{ id: 't1', name: 'Read', input: {}, result: 'ok' }, { id: 't2', name: 'Bash', input: { command: 'rm -rf dist' }, result: null }] }),
    ]
    expect(pendingToolInputOf(messages, 'Bash')).toBe('{"command":"rm -rf dist"}')
    expect(pendingToolInputOf(messages, 'Edit')).toBeNull()
  })

  it('확인 도구 이름·next·화면 API 거절 한 줄·팀 세션 readBack', () => {
    expect(CONFIRM_TOOLS.approval).toBe('assistant_confirm_approval')
    expect(CONFIRM_TOOLS['screen-control']).toBe('assistant_confirm_screen_control')
    expect(CONFIRM_TOOLS['screen-mode']).toBe('assistant_confirm_screen_mode')
    expect(confirmNextOf('model', '바꿀지')).toContain('assistant_confirm_model')
    expect(routeFailureText('멈추지 못했다', 409, { message: 'Can only stop while claude is working' })).toBe('확인은 됐지만 멈추지 못했다: Can only stop while claude is working (409)')
    expect(routeFailureText('x', 503, {})).toBe('확인은 됐지만 x: HTTP 503 (503)')
    expect(startSessionReadBackOf('Pray 팀', 'Andrew', 'Dev', '테스트 돌려 줘')).toBe('Pray 팀에 새 팀원 [Dev] Andrew을(를) 띄워 이렇게 시킬게요: 테스트 돌려 줘')
    expect(startSessionReadBackOf('Pray 팀 Web 파트', 'Kim', null, null)).toBe('Pray 팀 Web 파트에 새 팀원 Kim을(를) 띄울게요 (첫 지시 없이).')
  })
})
