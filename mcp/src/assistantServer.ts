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

/** 비서 도구 6개. 설명은 비서 claude 가 읽는다 (한국어) */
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
        'Pray 의 모든 팀·파트·Focus Zone 세션 상태를 본다 (근무·휴식 세션만, 퇴근은 수만). 세션마다 sessionId·name(역할 + 이름, 사람에게 말할 때 이것으로 부른다)·role(lead 팀장·파트장, member 팀원)·status·canSend(지시를 보낼 수 있는지)·lastText(마지막 말 앞부분). 상태는 계속 바뀌니 답하기 전에 다시 불러라.',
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

  return server
}
