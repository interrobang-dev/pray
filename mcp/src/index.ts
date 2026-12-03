import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { AssistantApi } from './assistantApi.js'
import { assistantModeOf, createAssistantServer } from './assistantServer.js'
import { TeamApi } from './teamApi.js'
import { createTeamServer, mcpModeOf } from './teamServer.js'

/**
 * 팀장·파트장·비서 claude 세션에 붙는 stdio MCP 서버. 서버의 /api/team/*·/api/assistant/tools/* 를 호출하는 얇은 어댑터.
 * env 로 모드를 고른다: PRAY_ASSISTANT_TOKEN 이면 비서(assistant_* 도구), 아니면 팀 ID 로 지시자 (새 리드 PRAY_*, 옛 리드 JK_CORP_* — mcpModeOf).
 * 도구가 보는 "팀" 은 자기 지휘 단위(팀장 = 팀 직속, 파트장 = 그 파트)다.
 */
const assistantMode = assistantModeOf(process.env)
const mode = assistantMode ? null : mcpModeOf(process.env)
if (!assistantMode && !mode) {
  console.error('PRAY_TEAM_ID 또는 PRAY_ASSISTANT_TOKEN 환경변수 필요')
  process.exit(1)
}

const server = assistantMode
  ? createAssistantServer(new AssistantApi(assistantMode.baseUrl, assistantMode.token))
  : createTeamServer(mode!, new TeamApi(mode!.baseUrl, mode!.teamId, mode!.partId))
await server.connect(new StdioServerTransport())
