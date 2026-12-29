import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { AssistantApi } from './assistantApi.js'
import { assistantModeOf, createAssistantServer, sendAtOf } from './assistantServer.js'

/** 가짜 fetch: 받은 요청을 적고 정한 응답을 준다 */
function fakeFetch(respond: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const calls: { url: string; init: RequestInit }[] = []
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const { status, body } = respond(url, init)
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { calls, impl }
}

async function connect(api: AssistantApi) {
  const server = createAssistantServer(api)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  return client
}

describe('assistantModeOf', () => {
  it('토큰이 있을 때만 비서 모드', () => {
    expect(assistantModeOf({ PRAY_ASSISTANT_TOKEN: 't', PRAY_SERVER: 'http://x' })).toEqual({ token: 't', baseUrl: 'http://x' })
    expect(assistantModeOf({ PRAY_ASSISTANT_TOKEN: 't' })?.baseUrl).toBe('http://127.0.0.1:4710')
    expect(assistantModeOf({ PRAY_TEAM_ID: 'T1' })).toBeNull()
  })
})

describe('sendAtOf', () => {
  it('둘 다 없으면 지금 보내기, 하나면 그 시각, 둘 다면 오류', () => {
    const now = new Date('2026-12-03T00:00:00Z')
    expect(sendAtOf(undefined, undefined, now)).toEqual({ at: null })
    expect(sendAtOf(undefined, 30, now)).toEqual({ at: '2026-12-03T00:30:00.000Z' })
    expect(sendAtOf('2026-12-03T15:30', undefined, now)).toEqual({ at: '2026-12-03T15:30' })
    expect(sendAtOf('2026-12-03T15:30', 5, now)).toHaveProperty('error')
  })
})

describe('createAssistantServer', () => {
  it('비서 도구 서른두 개만 있고 팀장 도구는 없다', async () => {
    const client = await connect(new AssistantApi('http://x', 't'))
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual([
      'assistant_confirm_answer',
      'assistant_confirm_approval',
      'assistant_confirm_create_team',
      'assistant_confirm_end_session',
      'assistant_confirm_focus_session',
      'assistant_confirm_model',
      'assistant_confirm_screen_control',
      'assistant_confirm_screen_mode',
      'assistant_confirm_send',
      'assistant_confirm_start_session',
      'assistant_confirm_stop',
      'assistant_daily',
      'assistant_end_focus_session',
      'assistant_end_screen_mode',
      'assistant_open_session',
      'assistant_overview',
      'assistant_prepare_answer',
      'assistant_prepare_approval',
      'assistant_prepare_create_team',
      'assistant_prepare_end_session',
      'assistant_prepare_focus_session',
      'assistant_prepare_model',
      'assistant_prepare_screen_control',
      'assistant_prepare_screen_mode',
      'assistant_prepare_send',
      'assistant_prepare_start_session',
      'assistant_prepare_stop',
      'assistant_read_session',
      'assistant_remind',
      'assistant_screen_act',
      'assistant_screen_finish',
      'assistant_screen_look',
    ])
    await client.close()
  })

  it('모든 요청에 비서 토큰 머리를 붙이고 경로·본문을 맞게 보낸다', async () => {
    const { calls, impl } = fakeFetch(() => ({ status: 200, body: { ok: true } }))
    const client = await connect(new AssistantApi('http://x', 'secret', impl))
    await client.callTool({ name: 'assistant_overview', arguments: {} })
    await client.callTool({ name: 'assistant_read_session', arguments: { sessionId: 's1', count: 3 } })
    await client.callTool({ name: 'assistant_prepare_send', arguments: { sessionId: 's1', text: '테스트 돌려 줘' } })
    await client.callTool({ name: 'assistant_confirm_send', arguments: { confirmId: 'abc' } })
    expect(calls.map((c) => [c.init.method ?? 'GET', c.url])).toEqual([
      ['GET', 'http://x/api/assistant/tools/overview'],
      ['GET', 'http://x/api/assistant/tools/sessions/s1/conversation?count=3'],
      ['POST', 'http://x/api/assistant/tools/sends'],
      ['POST', 'http://x/api/assistant/tools/sends/abc/confirm'],
    ])
    for (const call of calls) expect((call.init.headers as Record<string, string>)['X-Pray-Assistant-Token']).toBe('secret')
    expect(JSON.parse(calls[2].init.body as string)).toEqual({ sessionId: 's1', text: '테스트 돌려 줘', at: null })
    await client.close()
  })

  it('팀 만들기 두 단계의 경로·본문 (빠진 칸은 보내지 않아 서버가 기본값을 정한다)', async () => {
    const { calls, impl } = fakeFetch(() => ({ status: 200, body: { ok: true } }))
    const client = await connect(new AssistantApi('http://x', 'secret', impl))
    await client.callTool({ name: 'assistant_prepare_create_team', arguments: { name: 'snack-pop' } })
    await client.callTool({ name: 'assistant_prepare_create_team', arguments: { name: 'x', folder: 'D:/x', group: 'project', gitInit: false, startLead: false } })
    await client.callTool({ name: 'assistant_confirm_create_team', arguments: { confirmId: 'abc' } })
    await client.callTool({ name: 'assistant_prepare_create_team', arguments: { name: 'y', leadPrompt: '구조부터 잡아 줘' } })
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['POST', 'http://x/api/assistant/tools/teams'],
      ['POST', 'http://x/api/assistant/tools/teams'],
      ['POST', 'http://x/api/assistant/tools/teams/abc/confirm'],
      ['POST', 'http://x/api/assistant/tools/teams'],
    ])
    expect(JSON.parse(calls[3].init.body as string)).toEqual({ name: 'y', leadPrompt: '구조부터 잡아 줘' })
    for (const call of calls) expect((call.init.headers as Record<string, string>)['X-Pray-Assistant-Token']).toBe('secret')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ name: 'snack-pop' })
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ name: 'x', folder: 'D:/x', group: 'project', gitInit: false, startLead: false })
    await client.close()
  })

  it('Focus Zone 세션 만들기·끝내기의 경로·본문 (빠진 이름·역할은 보내지 않는다)', async () => {
    const { calls, impl } = fakeFetch(() => ({ status: 200, body: { ok: true } }))
    const client = await connect(new AssistantApi('http://x', 'secret', impl))
    await client.callTool({ name: 'assistant_prepare_focus_session', arguments: { prompt: '로그 정리해 줘' } })
    await client.callTool({ name: 'assistant_prepare_focus_session', arguments: { prompt: 'x', name: 'Temp', role: 'QA' } })
    await client.callTool({ name: 'assistant_confirm_focus_session', arguments: { confirmId: 'abc' } })
    await client.callTool({ name: 'assistant_end_focus_session', arguments: { sessionId: 's/1' } })
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['POST', 'http://x/api/assistant/tools/focus-sessions'],
      ['POST', 'http://x/api/assistant/tools/focus-sessions'],
      ['POST', 'http://x/api/assistant/tools/focus-sessions/abc/confirm'],
      ['DELETE', 'http://x/api/assistant/tools/focus-sessions/s%2F1'],
    ])
    for (const call of calls) expect((call.init.headers as Record<string, string>)['X-Pray-Assistant-Token']).toBe('secret')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ prompt: '로그 정리해 줘' })
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ prompt: 'x', name: 'Temp', role: 'QA' })
    await client.close()
  })

  it('화면 대신 하는 일들의 두 단계 경로·본문과 화면 열기', async () => {
    const { calls, impl } = fakeFetch(() => ({ status: 200, body: { ok: true } }))
    const client = await connect(new AssistantApi('http://x', 'secret', impl))
    const steps: [string, Record<string, unknown>][] = [
      ['assistant_prepare_approval', { sessionId: 's1', decision: 'deny' }],
      ['assistant_confirm_approval', { confirmId: 'a1' }],
      ['assistant_prepare_answer', { sessionId: 's1', answers: { 'DB?': 'Postgres', '기능?': ['A', 'B'] } }],
      ['assistant_confirm_answer', { confirmId: 'a2' }],
      ['assistant_prepare_start_session', { team: 'pray', prompt: '테스트 돌려 줘' }],
      ['assistant_confirm_start_session', { confirmId: 'a3' }],
      ['assistant_prepare_end_session', { sessionId: 's1' }],
      ['assistant_confirm_end_session', { confirmId: 'a4' }],
      ['assistant_prepare_stop', { sessionId: 's1' }],
      ['assistant_confirm_stop', { confirmId: 'a5' }],
      ['assistant_prepare_model', { sessionId: 's1', model: 'sonnet' }],
      ['assistant_confirm_model', { confirmId: 'a6' }],
      ['assistant_open_session', { sessionId: 's1' }],
    ]
    for (const [name, args] of steps) {
      const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean }
      expect(result.isError, name).toBeFalsy()
    }
    const base = 'http://x/api/assistant/tools'
    expect(calls.map((c) => c.url)).toEqual([
      `${base}/approvals`,
      `${base}/approvals/a1/confirm`,
      `${base}/answers`,
      `${base}/answers/a2/confirm`,
      `${base}/team-sessions`,
      `${base}/team-sessions/a3/confirm`,
      `${base}/session-ends`,
      `${base}/session-ends/a4/confirm`,
      `${base}/stops`,
      `${base}/stops/a5/confirm`,
      `${base}/models`,
      `${base}/models/a6/confirm`,
      `${base}/open-session`,
    ])
    for (const call of calls) {
      expect(call.init.method).toBe('POST')
      expect((call.init.headers as Record<string, string>)['X-Pray-Assistant-Token']).toBe('secret')
    }
    expect(JSON.parse(calls[2].init.body as string)).toEqual({ sessionId: 's1', answers: { 'DB?': 'Postgres', '기능?': ['A', 'B'] } })
    expect(JSON.parse(calls[4].init.body as string)).toEqual({ team: 'pray', prompt: '테스트 돌려 줘' })
    expect(JSON.parse(calls[10].init.body as string)).toEqual({ sessionId: 's1', model: 'sonnet' })
    await client.close()
  })

  it('PC 조작: 경로·본문을 맞게 보내고 그림은 image 블록으로 준다', async () => {
    const { calls, impl } = fakeFetch((url) =>
      url.includes('/screen/') && !url.endsWith('finish')
        ? { status: 200, body: { image: { data: 'QUJD', mimeType: 'image/jpeg', width: 1456, height: 819 }, cursor: { x: 1, y: 2 }, activeWindow: '메모장' } }
        : { status: 200, body: { ok: true } },
    )
    const client = await connect(new AssistantApi('http://x', 'secret', impl))
    await client.callTool({ name: 'assistant_prepare_screen_control', arguments: { goal: '메모장에 적기' } })
    await client.callTool({ name: 'assistant_confirm_screen_control', arguments: { confirmId: 'c1' } })
    const look = (await client.callTool({ name: 'assistant_screen_look', arguments: {} })) as { content: { type: string; data?: string; text?: string }[] }
    const act = (await client.callTool({ name: 'assistant_screen_act', arguments: { action: 'click', x: 3, y: 4, note: '누르기' } })) as { content: { type: string }[] }
    await client.callTool({ name: 'assistant_screen_finish', arguments: { summary: '끝' } })
    const region = { x: 1, y: 2, width: 30, height: 40 }
    await client.callTool({ name: 'assistant_screen_look', arguments: { region } })
    const batch = { note: '찾기', actions: [{ action: 'click', x: 3, y: 4 }, { action: 'type', text: '글' }] }
    await client.callTool({ name: 'assistant_screen_act', arguments: batch })
    const tooMany = await client.callTool({ name: 'assistant_screen_act', arguments: { note: '찾기', actions: Array(6).fill({ action: 'wait', ms: 1 }) } }).then((result) => result.isError, () => true)
    expect(tooMany).toBe(true)
    const open = { note: '열기', actions: [{ action: 'open', app: '메모장' }, { action: 'open', url: 'https://a.com/?a=1&b="2"' }] }
    await client.callTool({ name: 'assistant_screen_act', arguments: open })
    expect(JSON.parse(calls[7].init.body as string)).toEqual(open)
    expect(JSON.parse(calls[5].init.body as string)).toEqual({ region })
    expect(JSON.parse(calls[6].init.body as string)).toEqual(batch)
    const base = 'http://x/api/assistant/tools'
    expect(calls.map((c) => c.url)).toEqual([`${base}/screen-control`, `${base}/screen-control/c1/confirm`, `${base}/screen/look`, `${base}/screen/act`, `${base}/screen/finish`, `${base}/screen/look`, `${base}/screen/act`, `${base}/screen/act`])
    expect(JSON.parse(calls[3].init.body as string)).toEqual({ action: 'click', x: 3, y: 4, note: '누르기' })
    expect(look.content[0]).toEqual({ type: 'image', data: 'QUJD', mimeType: 'image/jpeg' })
    expect(JSON.parse(look.content[1].text!)).toEqual({ cursor: { x: 1, y: 2 }, activeWindow: '메모장', imageSize: { width: 1456, height: 819 } })
    expect(act.content[0].type).toBe('image')
    await client.close()
  })

  it('PC 조작 모드: 켜기 준비·확인과 끄기', async () => {
    const { calls, impl } = fakeFetch(() => ({ status: 200, body: { ok: true } }))
    const client = await connect(new AssistantApi('http://x', 'secret', impl))
    await client.callTool({ name: 'assistant_prepare_screen_mode', arguments: {} })
    await client.callTool({ name: 'assistant_confirm_screen_mode', arguments: { confirmId: 'c1' } })
    await client.callTool({ name: 'assistant_end_screen_mode', arguments: {} })
    const base = 'http://x/api/assistant/tools/screen-mode'
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([['POST', base], ['POST', `${base}/c1/confirm`], ['DELETE', base]])
    await client.close()
  })

  it('서버 거절 문구를 도구 오류로 돌려준다 (확인 없이 보내기)', async () => {
    const { impl } = fakeFetch(() => ({ status: 409, body: { message: '아직 사람이 답하지 않았다.', code: 'no-reply' } }))
    const client = await connect(new AssistantApi('http://x', 't', impl))
    const result = (await client.callTool({ name: 'assistant_confirm_send', arguments: { confirmId: 'abc' } })) as {
      isError?: boolean
      content: { text: string }[]
    }
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('아직 사람이 답하지 않았다')
    await client.close()
  })
})
