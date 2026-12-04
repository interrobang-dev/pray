import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { AssistantApi } from './assistantApi.js'
import { localTimeText, reminderAtOf } from './teamServer.js'

/** 비서 모드 env: PRAY_ASSISTANT_TOKEN(서버가 비서를 만들 때 넣는다)·PRAY_SERVER. 없으면 null */
export function assistantModeOf(env: Record<string, string | undefined>): { token: string; baseUrl: string } | null {
  if (!env.PRAY_ASSISTANT_TOKEN) return null
  return { token: env.PRAY_ASSISTANT_TOKEN, baseUrl: env.PRAY_SERVER ?? 'http://127.0.0.1:4710' }
}

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

function failure(error: unknown) {
  return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
}

/** 예약 시각: at·inMinutes 중 하나 또는 둘 다 없음(지금 보내기) */
export function sendAtOf(at: string | undefined, inMinutes: number | undefined, now: Date): { at: string | null } | { error: string } {
  if ((at === undefined || at.trim() === '') && inMinutes === undefined) return { at: null }
  return reminderAtOf(at, inMinutes, now)
}

/** 비서 도구 11개. 설명은 비서 claude 가 읽는다 (한국어) */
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
        'Pray 의 모든 팀·파트·Focus Zone 세션 상태를 본다 (근무·휴식 세션만, 퇴근은 수만). 세션마다 sessionId·name(역할 + 이름, 사람에게 말할 때 이것으로 부른다)·role(lead 팀장·파트장, member 팀원)·status·canSend(지시를 보낼 수 있는지)·createdByAssistant(비서가 만든 Focus Zone 임시 세션 — assistant_end_focus_session 으로 끝낼 수 있다)·lastText(마지막 말 앞부분). 상태는 계속 바뀌니 답하기 전에 다시 불러라.',
      inputSchema: {},
    },
    () => run(() => api.overview()),
  )

  server.registerTool(
    'assistant_read_session',
    {
      description: '한 세션의 최근 대화(사람·claude 글만, 도구 호출 제외)를 본다. 마지막 답을 알고 싶을 때 쓴다. 글은 앞 1,500자까지.',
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
        '다른 세션에 지시를 보내기 위한 1단계 (아직 아무것도 보내지 않는다). 받는 세션은 assistant_overview 에서 canSend 가 true 인 웹 세션만. at·inMinutes 를 주면 그 시각에 보내는 예약, 빼면 확인 뒤 바로 보낸다. 결과의 readBack 을 사람에게 그대로 읽어 주고 보낼지 물은 뒤 차례를 끝내라. 같은 차례에 assistant_confirm_send 를 부르면 서버가 거절한다.',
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
        '새 팀을 만들기 위한 1단계 (아직 아무것도 만들지 않는다). 폴더를 빼면 C:\\workspace\\<팀 이름>, 그룹을 빼면 첫 그룹, gitInit 기본 true. 폴더가 없으면 위 폴더 안에 하나만 만들고(위 폴더는 있어야 한다), 이미 있으면 그대로 쓰고, 이미 저장소 안이면 git init 은 건너뛴다. 같은 폴더의 팀이 있거나 그룹을 못 찾으면 거절한다 (그룹 목록을 알려 준다). 결과의 readBack 을 사람에게 그대로 읽어 주고 만들지 물은 뒤 차례를 끝내라. 같은 차례에 assistant_confirm_create_team 을 부르면 서버가 거절한다. startLead 기본 true 면 확인 뒤 팀장(리드)도 띄운다 (readBack 에 들어 있다).',
      inputSchema: {
        name: z.string().describe('팀 이름 (1~100자). 폴더를 빼면 폴더 이름으로도 쓴다'),
        folder: z.string().optional().describe('팀 폴더 절대 경로 (예: D:\\work\\foo). 사람이 말하지 않았으면 뺀다'),
        group: z.string().optional().describe('넣을 그룹 이름 (대소문자 무시). 사람이 말하지 않았으면 뺀다'),
        gitInit: z.boolean().optional().describe('git init 할지 (기본 true). 사람이 하지 말라고 했을 때만 false'),
        startLead: z.boolean().optional().describe('팀을 만든 뒤 팀장도 띄울지 (기본 true). 사람이 팀장은 띄우지 말라고 했을 때만 false'),
      },
    },
    ({ name, folder, group, gitInit, startLead }) => run(() => api.prepareCreateTeam({ name, folder, group, gitInit, startLead })),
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

  return server
}
