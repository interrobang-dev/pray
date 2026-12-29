import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { AssistantApi, AssistantConfirmPath } from './assistantApi.js'
import { localTimeText, reminderAtOf } from './teamServer.js'

/** 비서 모드 env: PRAY_ASSISTANT_TOKEN(서버가 비서를 만들 때 넣는다)·PRAY_SERVER. 없으면 null */
export function assistantModeOf(env: Record<string, string | undefined>): { token: string; baseUrl: string } | null {
  if (!env.PRAY_ASSISTANT_TOKEN) return null
  return { token: env.PRAY_ASSISTANT_TOKEN, baseUrl: env.PRAY_SERVER ?? 'http://127.0.0.1:4710' }
}

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

/** 화면 응답: 그림은 image 블록으로, 나머지(그림 크기·커서·활성 창)는 글로 */
export function screenContent(value: unknown) {
  const { image, ...rest } = value as { image?: { data: string; mimeType: string; width: number; height: number } | null }
  if (!image) return text(rest)
  const { data, mimeType, ...imageSize } = image
  return { content: [{ type: 'image' as const, data, mimeType }, ...text({ ...rest, imageSize }).content] }
}

function failure(error: unknown) {
  return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
}

/** 예약 시각: at·inMinutes 중 하나 또는 둘 다 없음(지금 보내기) */
export function sendAtOf(at: string | undefined, inMinutes: number | undefined, now: Date): { at: string | null } | { error: string } {
  if ((at === undefined || at.trim() === '') && inMinutes === undefined) return { at: null }
  return reminderAtOf(at, inMinutes, now)
}

/** 비서 도구 32개. 설명은 비서 claude 가 읽는다 (한국어) */
export function createAssistantServer(api: AssistantApi): McpServer {
  const server = new McpServer({ name: 'pray', version: '0.1.0' })
  const run = async (work: () => Promise<unknown>) => {
    try {
      return text(await work())
    } catch (error) {
      return failure(error)
    }
  }

  server.registerTool(
    'assistant_overview',
    {
      description:
        'Pray 의 모든 팀·파트·Focus Zone 세션 상태를 본다 (근무·휴식 세션, 그리고 offDuty 에 최근 퇴근한 웹 세션 10개). 세션마다 sessionId·name(역할 + 이름, 사람에게 말할 때 이것으로 부른다)·role(lead 팀장·파트장, member 팀원)·status·canSend(지시를 보낼 수 있는지 — 웹 세션이면 true, 휴식이면 돌아온 뒤 보낸다)·createdByAssistant(비서가 만든 Focus Zone 임시 세션 — assistant_end_focus_session 으로 끝낼 수 있다)·lastText(마지막 말 앞부분). 상태는 계속 바뀌니 답하기 전에 다시 불러라.',
      inputSchema: {},
    },
    () => run(() => api.overview()),
  )

  server.registerTool(
    'assistant_read_session',
    {
      description:
        '한 세션의 최근 대화(사람·claude 글만, 도구 호출 제외)를 본다. 마지막 답을 알고 싶을 때 쓴다. 글은 앞 1,500자까지. waiting 은 지금 기다리는 것: approval(tool·input — 무엇을 승인하는지), question(questions 마다 question·options·multiSelect), 없으면 null.',
      inputSchema: {
        sessionId: z.string().describe('assistant_overview 의 sessionId'),
        count: z.number().int().min(1).max(20).optional().describe('최근 몇 개 (기본 6, 최대 20)'),
      },
    },
    ({ sessionId, count }) => run(() => api.readSession(sessionId, count)),
  )

  server.registerTool(
    'assistant_daily',
    {
      description: '그날 팀마다 한 일 (커밋 제목·팀원 task·끝낸 할 일). 날짜를 빼면 오늘. 오늘부터 7일 전까지만.',
      inputSchema: { date: z.string().optional().describe('YYYY-MM-DD (이 PC 날짜)') },
    },
    ({ date }) => run(() => api.daily(date)),
  )

  server.registerTool(
    'assistant_remind',
    {
      description:
        '사람에게 정한 시각에 울리는 알림을 Pray(Reminders)에 등록한다. 사람에게만 가므로 확인 없이 등록한다. "30분 뒤" 면 inMinutes, "15시" 면 at (둘 중 정확히 하나). 결과의 firesAt 으로 언제 울리는지 말해 줘라.',
      inputSchema: {
        text: z.string().describe('알림 글 (1~500자)'),
        at: z.string().optional().describe('울릴 시각 2026-12-03T15:30 꼴 (오프셋 없으면 이 PC 시각)'),
        inMinutes: z.number().positive().optional().describe('지금부터 몇 분 뒤'),
      },
    },
    ({ text: reminderText, at, inMinutes }) => {
      const now = new Date()
      const resolved = reminderAtOf(at, inMinutes, now)
      if ('error' in resolved) return Promise.resolve(failure(resolved.error))
      return run(async () => {
        const result = (await api.remind(reminderText, resolved.at)) as { reminder?: { at?: string } }
        return { ...result, firesAt: result.reminder?.at ? localTimeText(new Date(result.reminder.at)) : null, now: localTimeText(now) }
      })
    },
  )

  server.registerTool(
    'assistant_prepare_send',
    {
      description:
        '다른 세션에 지시를 보내기 위한 1단계 (아직 아무것도 보내지 않는다). 받는 세션은 assistant_overview 에서 canSend 가 true 인 웹 세션이나 offDuty 의 퇴근 세션(확인하면 다시 출근시킨 뒤 보낸다. 예약은 안 된다). 외부 세션은 안 된다. at·inMinutes 를 주면 그 시각에 보내는 예약, 빼면 확인 뒤 바로 보낸다. 바로 보낸 지시는 그 차례가 끝나거나 승인·질문을 기다리면 <pray-report> 로 알림이 온다. 결과의 readBack 을 사람에게 그대로 읽어 주고 보낼지 물은 뒤 차례를 끝내라. 같은 차례에 assistant_confirm_send 를 부르면 서버가 거절한다.',
      inputSchema: {
        sessionId: z.string().describe('받는 세션 (assistant_overview 의 sessionId)'),
        text: z.string().describe('보낼 글 (1~10,000자, / 로 시작하면 안 된다). 사람의 뜻을 정리하되 말하지 않은 지시를 보태지 않는다'),
        at: z.string().optional().describe('예약 시각 2026-12-03T15:30 꼴 (선택)'),
        inMinutes: z.number().positive().optional().describe('지금부터 몇 분 뒤에 보낼지 (선택)'),
      },
    },
    ({ sessionId, text: sendText, at, inMinutes }) => {
      const resolved = sendAtOf(at, inMinutes, new Date())
      if ('error' in resolved) return Promise.resolve(failure(resolved.error))
      return run(() => api.prepareSend(sessionId, sendText, resolved.at))
    },
  )

  server.registerTool(
    'assistant_confirm_send',
    {
      description:
        '보내기 2단계: 사람이 readBack 을 듣고 바로 다음 말로 분명히 승낙했을 때만 부른다. 서버는 prepare 뒤 사람이 정확히 한 번 말했을 때만 보내고, 5분이 지났거나 사람이 두 번 이상 말했으면 거절한다 (그러면 prepare 부터 다시 하고 다시 물어라). 결과 outcome: sent(보냄. isQueued 면 작업 중이라 대기열에 들어감), deferred(승인 대기·질문 등이라 미룸), scheduled(예약됨), failed.',
      inputSchema: { confirmId: z.string().describe('assistant_prepare_send 결과의 confirmId') },
    },
    ({ confirmId }) => run(() => api.confirmSend(confirmId)),
  )

  server.registerTool(
    'assistant_prepare_create_team',
    {
      description:
        '새 팀을 만들기 위한 1단계 (아직 아무것도 만들지 않는다). 폴더를 빼면 C:\\workspace\\<팀 이름>, 그룹을 빼면 첫 그룹, gitInit 기본 true. 폴더가 없으면 위 폴더 안에 하나만 만들고(위 폴더는 있어야 한다), 이미 있으면 그대로 쓰고, 이미 저장소 안이면 git init 은 건너뛴다. 같은 폴더의 팀이 있거나 그룹을 못 찾으면 거절한다 (그룹 목록을 알려 준다). 결과의 readBack 을 사람에게 그대로 읽어 주고 만들지 물은 뒤 차례를 끝내라. 같은 차례에 assistant_confirm_create_team 을 부르면 서버가 거절한다. startLead 기본 true 면 확인 뒤 팀장(리드)도 띄운다 (readBack 에 들어 있다). 사람이 팀장에게 시킬 일을 함께 말했으면 leadPrompt 로 넘긴다 — 팀장이 뜨면서 바로 받고, 그 차례가 끝나면 <pray-report> 로 알림이 온다.',
      inputSchema: {
        name: z.string().describe('팀 이름 (1~100자). 폴더를 빼면 폴더 이름으로도 쓴다'),
        folder: z.string().optional().describe('팀 폴더 절대 경로 (예: D:\\work\\foo). 사람이 말하지 않았으면 뺀다'),
        group: z.string().optional().describe('넣을 그룹 이름 (대소문자 무시). 사람이 말하지 않았으면 뺀다'),
        gitInit: z.boolean().optional().describe('git init 할지 (기본 true). 사람이 하지 말라고 했을 때만 false'),
        startLead: z.boolean().optional().describe('팀을 만든 뒤 팀장도 띄울지 (기본 true). 사람이 팀장은 띄우지 말라고 했을 때만 false'),
        leadPrompt: z.string().optional().describe('띄운 팀장의 첫 지시 (1~10,000자, / 나 - 로 시작하면 안 된다). 사람이 팀장에게 시킬 일을 말하지 않았으면 뺀다'),
      },
    },
    ({ name, folder, group, gitInit, startLead, leadPrompt }) => run(() => api.prepareCreateTeam({ name, folder, group, gitInit, startLead, leadPrompt })),
  )

  server.registerTool(
    'assistant_confirm_create_team',
    {
      description:
        '팀 만들기 2단계: 사람이 readBack 을 듣고 바로 다음 말로 분명히 승낙했을 때만 부른다. 보내기와 같은 규칙으로 서버가 막는다 (prepare 뒤 사람이 정확히 한 번 말했을 때만, 5분 안). 결과: 만든 팀·그룹·폴더, isFolderCreated, git(initialized·skipped-existing-repo·off), lead(started 면 팀장 이름 name·sessionId, failed 면 reason — 팀은 남아 있다, off), note(사람에게 말할 한 줄).',
      inputSchema: { confirmId: z.string().describe('assistant_prepare_create_team 결과의 confirmId') },
    },
    ({ confirmId }) => run(() => api.confirmCreateTeam(confirmId)),
  )

  server.registerTool(
    'assistant_prepare_focus_session',
    {
      description:
        'Focus Zone 에 임시 세션을 새로 만들어 일을 시키기 위한 1단계 (아직 아무것도 만들지 않는다). 팀과 상관없는 간단하거나 일회성인 일에 쓴다. 세션은 전용 새 폴더(~/.claude/pray/focus/ 아래)에서 뜨고, 끝나면 기록 없이 사라진다. 결과의 readBack 을 사람에게 그대로 읽어 주고 만들지 물은 뒤 차례를 끝내라. 같은 차례에 assistant_confirm_focus_session 을 부르면 서버가 거절한다.',
      inputSchema: {
        prompt: z.string().describe('새 세션에 줄 첫 지시 (1~10,000자, / 나 - 로 시작하면 안 된다). 사람의 뜻을 정리하되 말하지 않은 지시를 보태지 않는다'),
        name: z.string().optional().describe('세션 이름 (100자 이하). 사람이 말하지 않았으면 뺀다 (첫 대화 뒤 자동 제목)'),
        role: z.string().optional().describe('역할 칩 (1~12자, 예: QA). 사람이 말하지 않았으면 뺀다'),
      },
    },
    ({ prompt, name, role }) => run(() => api.prepareFocusSession({ prompt, name, role })),
  )

  server.registerTool(
    'assistant_confirm_focus_session',
    {
      description:
        'Focus Zone 세션 만들기 2단계: 사람이 readBack 을 듣고 바로 다음 말로 분명히 승낙했을 때만 부른다. 보내기와 같은 규칙으로 서버가 막는다 (prepare 뒤 사람이 정확히 한 번 말했을 때만, 5분 안). 확인 한 번으로 세션을 띄우고 첫 지시까지 넘긴다. 결과: sessionId·name·role·folder·note. 그 뒤 진행은 assistant_overview·assistant_read_session 으로 본다.',
      inputSchema: { confirmId: z.string().describe('assistant_prepare_focus_session 결과의 confirmId') },
    },
    ({ confirmId }) => run(() => api.confirmFocusSession(confirmId)),
  )

  server.registerTool(
    'assistant_end_focus_session',
    {
      description:
        '비서가 만든 Focus Zone 임시 세션을 끝낸다 (확인 없이). 결과를 사람에게 전한 뒤에 부른다. assistant_overview 에서 createdByAssistant 가 true 인 세션만 되고, 다른 세션은 거절된다 (사람이 화면에서 끝낸다). 작업 중·승인 기다림이면 거절되니 끝날 때까지 기다렸다 다시 부른다. 끝낸 세션은 기록 없이 목록에서 빠진다.',
      inputSchema: { sessionId: z.string().describe('끝낼 세션 (assistant_confirm_focus_session 결과나 assistant_overview 의 sessionId)') },
    },
    ({ sessionId }) => run(() => api.endFocusSession(sessionId)),
  )

  const confirmTool = (name: string, path: AssistantConfirmPath, prepareName: string, what: string, result: string) =>
    server.registerTool(
      name,
      {
        description: `${what} 2단계: 사람이 readBack 을 듣고 바로 다음 말로 분명히 승낙했을 때만 부른다. 보내기와 같은 규칙으로 서버가 막는다 (prepare 뒤 사람이 정확히 한 번 말했을 때만, 5분 안). ${result}`,
        inputSchema: { confirmId: z.string().describe(`${prepareName} 결과의 confirmId`) },
      },
      ({ confirmId }) => run(() => api.confirm(path, confirmId)),
    )
  const PREPARE_TAIL = '결과의 readBack 을 사람에게 그대로 읽어 주고 할지 물은 뒤 차례를 끝내라. 같은 차례에 확인 도구를 부르면 서버가 거절한다.'

  server.registerTool(
    'assistant_prepare_approval',
    {
      description: `승인을 기다리는 세션의 승인 막대에 답하기 위한 1단계 (아직 답하지 않는다). 먼저 assistant_read_session 의 waiting(approval)으로 무엇을 승인하는지 보고 사람에게 말한 뒤, 사람이 승인·거절을 말했을 때 부른다. 거절하면 그 차례가 멈춘다. 질문 카드는 assistant_prepare_answer. ${PREPARE_TAIL}`,
      inputSchema: {
        sessionId: z.string().describe('승인을 기다리는 세션'),
        decision: z.enum(['approve', 'deny']).describe('approve 승인, deny 거절'),
      },
    },
    ({ sessionId, decision }) => run(() => api.prepare('approvals', { sessionId, decision })),
  )
  confirmTool('assistant_confirm_approval', 'approvals', 'assistant_prepare_approval', '승인 막대 답하기', '결과 outcome: approved, denied(stopped: 그 차례가 멈췄는지).')

  server.registerTool(
    'assistant_prepare_answer',
    {
      description: `질문 카드(claude 가 선택지로 묻는 것)에 답하기 위한 1단계 (아직 답하지 않는다). 먼저 assistant_read_session 의 waiting(question)으로 질문과 선택지를 사람에게 말하고, 사람이 고른 답으로 부른다. 모든 질문에 답해야 한다. ${PREPARE_TAIL}`,
      inputSchema: {
        sessionId: z.string().describe('질문하는 세션'),
        answers: z
          .record(z.string(), z.union([z.string(), z.array(z.string())]))
          .describe('{ 질문문 그대로: 고른 선택지 라벨 그대로 (여럿 고르는 질문은 배열), 선택지에 없으면 사람이 말한 글 }'),
      },
    },
    ({ sessionId, answers }) => run(() => api.prepare('answers', { sessionId, answers })),
  )
  confirmTool('assistant_confirm_answer', 'answers', 'assistant_prepare_answer', '질문 카드 답하기', '결과 outcome: answered.')

  server.registerTool(
    'assistant_prepare_start_session',
    {
      description: `팀(또는 그 팀의 파트)에 새 팀원 세션을 띄우기 위한 1단계 (아직 띄우지 않는다). 그 팀 폴더에서 뜬다. 이름을 빼면 서버가 정해 readBack 에 싣는다. 첫 지시(prompt)를 주면 뜨면서 바로 받고, 끝나면 <pray-report> 로 알림이 온다. 팀장은 띄우지 않는다 (사람이 화면에서). ${PREPARE_TAIL}`,
      inputSchema: {
        team: z.string().describe('팀 이름 또는 assistant_overview 의 teamId'),
        part: z.string().optional().describe('파트 이름 또는 partId (선택)'),
        prompt: z.string().optional().describe('첫 지시 (1~10,000자, / 나 - 로 시작하면 안 된다). 사람이 일을 말하지 않았으면 뺀다'),
        name: z.string().optional().describe('세션 이름. 사람이 말하지 않았으면 뺀다'),
        role: z.string().optional().describe('역할 칩 (1~12자, 기본 Dev). 사람이 말하지 않았으면 뺀다'),
      },
    },
    ({ team, part, prompt, name, role }) => run(() => api.prepare('team-sessions', { team, part, prompt, name, role })),
  )
  confirmTool('assistant_confirm_start_session', 'team-sessions', 'assistant_prepare_start_session', '팀 세션 띄우기', '결과: sessionId·name·note.')

  server.registerTool(
    'assistant_prepare_end_session',
    {
      description: `근무 중인 웹 세션을 끝내기 위한 1단계 (화면 End 와 같다. 퇴근 기록이 남아 다시 출근시킬 수 있다). 작업 중이면 그 차례도 멈춘다 (readBack 에 들어 있다). 비서가 만든 Focus Zone 임시 세션은 확인 없는 assistant_end_focus_session 을 쓴다. ${PREPARE_TAIL}`,
      inputSchema: { sessionId: z.string().describe('끝낼 세션') },
    },
    ({ sessionId }) => run(() => api.prepare('session-ends', { sessionId })),
  )
  confirmTool('assistant_confirm_end_session', 'session-ends', 'assistant_prepare_end_session', '세션 끝내기', '결과 outcome: ended.')

  server.registerTool(
    'assistant_prepare_stop',
    {
      description: `작업 중인 세션의 지금 차례를 멈추기 위한 1단계 (화면 Stop 과 같다). 작업 중일 때만 되고 승인·질문을 기다리는 중에는 안 된다. ${PREPARE_TAIL}`,
      inputSchema: { sessionId: z.string().describe('멈출 세션') },
    },
    ({ sessionId }) => run(() => api.prepare('stops', { sessionId })),
  )
  confirmTool('assistant_confirm_stop', 'stops', 'assistant_prepare_stop', '작업 멈추기', '결과 outcome: stopped·continued(대기 메시지로 이어 일함)·restored·unknown 과 note.')

  server.registerTool(
    'assistant_prepare_model',
    {
      description: `근무 중인 웹 세션의 모델·effort 를 바꾸기 위한 1단계 (화면 Model & effort 와 같다). 세션이 몇 초 다시 뜬다. 작업 중·승인 대기·대기 메시지·백그라운드 작업이 있으면 거절된다. ${PREPARE_TAIL}`,
      inputSchema: {
        sessionId: z.string().describe('바꿀 세션'),
        model: z.enum(['haiku', 'sonnet', 'opus', 'fable']).describe('모델'),
        effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional().describe('effort. 사람이 말하지 않았으면 뺀다 (기본값)'),
      },
    },
    ({ sessionId, model, effort }) => run(() => api.prepare('models', { sessionId, model, effort })),
  )
  confirmTool('assistant_confirm_model', 'models', 'assistant_prepare_model', '모델 바꾸기', '결과 outcome: restarted.')

  server.registerTool(
    'assistant_open_session',
    {
      description: '세션을 사람이 보고 있는 Pray 화면에 연다 (그 세션 대화). 보기만 하는 일이라 확인 없이 부른다. 사람이 "보여 줘"·"열어 줘" 할 때 쓴다.',
      inputSchema: { sessionId: z.string().describe('열 세션') },
    },
    ({ sessionId }) => run(() => api.openSession(sessionId)),
  )

  server.registerTool(
    'assistant_prepare_screen_control',
    {
      description: `이 PC 의 화면을 보면서 마우스·키보드를 대신 조작하기 위한 1단계 (아직 조작하지 않는다). 다른 비서 도구로 할 수 있는 일이면 그 도구를 쓴다. 확인은 지시 하나에 한 번이고, 시작한 뒤의 보기·동작은 확인 없이 한다. 단 PC 조작 모드가 켜져 있으면 확인 없이 바로 시작하고 outcome: started 를 준다 — 그때는 묻지 말고 assistant_screen_look 으로 이어 간다. confirmId 가 오면 모드가 꺼져 있는 것이다: ${PREPARE_TAIL}`,
      inputSchema: { goal: z.string().describe('할 일 요약 한 줄 (1~300자). 사람이 말한 범위만 쓴다. 사람 화면(폰 포함)에 보인다') },
    },
    ({ goal }) => run(() => api.prepare('screen-control', { goal })),
  )
  confirmTool('assistant_confirm_screen_control', 'screen-control', 'assistant_prepare_screen_control', 'PC 조작 시작', '결과 outcome: started. 그 뒤 assistant_screen_look 으로 시작하고, 다 하면 assistant_screen_finish 로 끝낸다.')

  server.registerTool(
    'assistant_prepare_screen_mode',
    {
      description: `PC 조작 모드를 켜기 위한 1단계 (아직 켜지 않는다). 켜 두는 동안에는 PC 조작 지시마다 확인하지 않고 바로 시작한다. 사람이 모드를 켜 달라고 말했을 때만 부른다. 이미 켜져 있으면 outcome: already-on (물을 것 없음). ${PREPARE_TAIL}`,
      inputSchema: {},
    },
    () => run(() => api.prepare('screen-mode', {})),
  )
  confirmTool('assistant_confirm_screen_mode', 'screen-mode', 'assistant_prepare_screen_mode', 'PC 조작 모드 켜기', '결과 outcome: on. 30분 동안 조작이 없으면 저절로 꺼진다.')
  server.registerTool(
    'assistant_end_screen_mode',
    {
      description: 'PC 조작 모드를 끄고 하던 조작도 멈춘다 (확인 없음). 사람이 "모드 종료"·"그만" 처럼 말하면 바로 부른다. 결과 outcome: off, 켜져 있지 않았으면 not-on.',
      inputSchema: {},
    },
    () => run(() => api.endScreenMode()),
  )

  const runScreen = async (work: () => Promise<unknown>) => {
    try {
      return screenContent(await work())
    } catch (error) {
      return failure(error)
    }
  }
  const SCREEN_RULE = '시작한 조작(assistant_confirm_screen_control 로 확인했거나, 모드 중 assistant_prepare_screen_control 로 바로 시작한 것)이 있을 때만 된다. "사람이 멈췄다" 는 응답이 오면 더 조작하지 않는다.'

  server.registerTool(
    'assistant_screen_look',
    {
      description: `이 PC 주 모니터의 지금 화면을 그림으로 본다. 함께 오는 것: imageSize(그림 크기), cursor(커서 자리, 그림 좌표. 주 모니터 밖이면 null), activeWindow(활성 창 제목). region 을 주면 그 부분만 원래 해상도에 가깝게 확대해 본다 (작은 글자·촘촘한 표). 확대한 그림은 보기 전용이고, 동작 좌표와 다음 region 은 여전히 마지막에 받은 전체 그림 기준이다. ${SCREEN_RULE}`,
      inputSchema: {
        region: z
          .object({ x: z.number().min(0), y: z.number().min(0), width: z.number().min(10), height: z.number().min(10) })
          .optional()
          .describe('확대할 영역 (마지막에 받은 전체 그림의 좌표, x·y 는 왼쪽 위). 전체 화면을 보려면 뺀다'),
      },
    },
    (input) => runScreen(() => api.screen('look', input)),
  )

  const ACTION_KIND = z.enum(['click', 'double_click', 'right_click', 'move', 'drag', 'scroll', 'type', 'key', 'wait', 'open'])
  const ACTION_FIELDS = {
    x: z.number().optional().describe('그림 좌표 가로'),
    y: z.number().optional().describe('그림 좌표 세로'),
    toX: z.number().optional().describe('drag 가 끝나는 가로'),
    toY: z.number().optional().describe('drag 가 끝나는 세로'),
    direction: z.enum(['up', 'down', 'left', 'right']).optional().describe('scroll 방향'),
    amount: z.number().int().min(1).max(20).optional().describe('scroll 칸 수 (기본 3)'),
    text: z.string().optional().describe('type 으로 칠 글 (1~2,000자)'),
    keys: z.string().optional().describe('key 로 누를 키 (예: enter, ctrl+s, alt+tab, win)'),
    ms: z.number().min(0).max(10_000).optional().describe('wait 시간 (밀리초, 최대 10,000)'),
    app: z.string().optional().describe('open 으로 열 앱 이름 (시작 메뉴에 보이는 이름, 예: 메모장, Google Chrome)'),
    url: z.string().optional().describe('open 으로 열 주소 (http·https 만)'),
  }

  server.registerTool(
    'assistant_screen_act',
    {
      description: `마우스·키보드 동작을 하거나 앱·사이트를 열고, 화면이 가라앉은 뒤의 그림을 함께 받는다 (look 을 따로 부르지 않아도 된다). 하나면 action 과 그 칸을, 여럿이면 actions 에 차례대로 최대 5개를 넣는다 (둘 중 하나만. 그림은 마지막에 한 번). 앞 동작의 결과가 뻔할 때만 묶는다 (예: 칸 클릭 → 글 입력 → Enter). 묶음이 도중에 막히면 outcome: partial 과 몇 개까지 했는지(doneCount), 지금 화면이 온다. 좌표는 가장 최근에 받은 전체 그림의 픽셀 좌표다 (왼쪽 위가 0,0. 확대한 그림의 좌표가 아니다). 필요한 칸 — click·double_click·right_click·move: x·y / drag: x·y 에서 toX·toY 로 / scroll: x·y·direction·amount / type: text (지금 입력 자리에 친다. 줄바꿈은 Enter 라 메신저에서는 보내질 수 있다) / key: keys / wait: ms / open: app 과 url 중 하나 (앱은 시작 메뉴에 있는 것만, 주소는 기본 브라우저로. 시작 메뉴를 누르지 말고 이것으로 연다. 창이 뜨기를 기다렸다 찍는다. 이름이 없거나 여럿에 맞으면 열지 않고 후보 이름을 알려 준다. 파일·폴더·명령은 열지 못한다. 뜬 창을 봐야 하니 묶음에서는 마지막에 둔다). ${SCREEN_RULE}`,
      inputSchema: {
        action: ACTION_KIND.optional().describe('할 동작 (하나만 할 때)'),
        note: z.string().describe('지금 하는 일 한 줄 (1~120자, 예: "메모장 열기"). 사람 화면(폰 포함)에 그대로 보이니 치는 글의 내용·열 주소·개인 정보는 쓰지 않는다'),
        ...ACTION_FIELDS,
        actions: z.array(z.object({ action: ACTION_KIND.describe('할 동작'), ...ACTION_FIELDS })).min(1).max(5).optional().describe('차례대로 할 동작 1~5개 (묶어서 할 때). note 는 묶음에 하나'),
      },
    },
    (input) => runScreen(() => api.screen('act', input)),
  )

  server.registerTool(
    'assistant_screen_finish',
    {
      description: 'PC 조작을 끝낸다. 일을 다 했거나 더 할 수 없을 때 꼭 부른다 (부르기 전까지 사람 화면에 조작 중으로 보인다). PC 조작 모드는 꺼지지 않는다.',
      inputSchema: { summary: z.string().describe('결과 한두 문장 (1~500자). 사람 화면에 보인다. 못 한 것이 있으면 그대로 쓴다') },
    },
    ({ summary }) => run(() => api.screen('finish', { summary })),
  )

  return server
}
