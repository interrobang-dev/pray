---
paths:
  - server/src/assistant.ts
  - server/src/assistantPrompt.ts
  - server/src/assistant.test.ts
  - mcp/src/assistantApi.ts
  - mcp/src/assistantServer.ts
  - mcp/src/assistantServer.test.ts
---

# 비서(Assistant) 세션

사람이 글이나 말(앱 전체 Live)로 말하면 Pray 도구로 세션을 보고 다른 세션에 대신 지시를 전하는 전용 웹 세션. 비서 세션 + 앱 조작 MCP 도구 + 지침, 그리고 헤더 Live 버튼으로 말하고 답을 소리로 듣기(→ voice.md "앱 전체 Live")까지다.

하지 않는 것: 승인·거절, 질문 카드 답하기, 세션 만들기·끝내기·다시 출근, 모델·계정 바꾸기, 파일 읽기·고치기, 외부 세션 조작, 비서 자신에게 보내기. 지침이 "할 수 없다, 화면에서 하시라" 고 답하게 한다.

다른 파일에 있는 항목:
- 보내기 경로(대기열·미루기·Enter 잠금·실패 알림) → scheduled-messages.md (비서는 그 경로를 그대로 쓴다)
- mcp 의 리드 모드·`team_*` 도구 → team.md
- `hq.ts` 저장 규칙 전반 → host.md
- 앱 전체 Live(헤더 Live 버튼·맨 위 띠·말 → 비서 입력·답 읽기 TTS·끄는 조건)와 비서 받아쓰기 힌트(근무 중 세션 이름·팀·역할) → voice.md "앱 전체 Live"
- 지시 말풍선(`instructions.jsonl` → "Instruction from …") → team.md

## 구조

- `server/src/assistant.ts` — 순수: 상수(역할 `Assistant`·이름 `Pray`·확인 5분 `CONFIRM_TTL_MS`·토큰 머리 `x-pray-assistant-token`), 토큰 `newAssistantToken`·`isAssistantToken`(timingSafeEqual), 확인 2단계 `ConfirmGate`(아래 핵심 개념), 도구 응답 꼴 `overviewOf`(근무·휴식 세션만 팀 직속·파트·Focus Zone 으로, 비서 자신 빼고, 퇴근은 수만, 상태는 한국어 낱말, `canSend` = 웹 세션 + 근무, 마지막 말 160자)·`recentConversationOf`(사람·claude 글만, 1,500자)·`parseReadCount`(기본 6·1~20)·`dailySummaryOf`(오늘 한 일을 말하기 좋게 줄임: 한 일 있는 팀만 커밋 제목·task·끝낸 할 일 8개씩, 나머지는 이름만)·`spokenNameOf`·`localTimeText`, `/api/daily` 응답 타입 `DailyReportBody`. 테스트 `assistant.test.ts`
- `server/src/assistantPrompt.ts` — 지침 `assistantSystemPrompt`(claude 가 읽어 한국어)와 spawn 인자 `assistantExtraArgs(token, serverUrl)`: `--name "Pray assistant"`·`--permission-mode default`·`--tools ""`(내장 도구 끔)·`--strict-mcp-config`·`--allowedTools mcp__pray`(비서 도구는 묻지 않고)·`--append-system-prompt`·`--mcp-config`(lead.ts `prayMcpConfig`, env `PRAY_ASSISTANT_TOKEN`·`PRAY_SERVER`). `--tools`·`--allowedTools` 는 memberModel.ts `VALUE_OPTIONS` 에 넣어 두었다 (`--tools` 의 빈 값을 모델 바꾸기가 옵션으로 잘못 읽지 않게)
- `server/src/index.ts` 의 "비서" 절 — 띄우기 `ensureAssistant`(겹쳐 불려도 하나)·늘 띄우기 `keepAssistantAlive`(1분)·훅 `noteAssistantPrompt`, API 아래. 세션 목록은 비서에 `isAssistant: true` 를 붙인다 (`snapshotPayload`). `buildDailyReport` 는 `/api/daily` 와 같이 쓴다. 예약 보내기 판정 칸 `scheduledContextOf` 도 회차와 같이 쓴다
- `mcp/src/assistantServer.ts`·`assistantApi.ts` — 비서 모드 MCP (serverInfo `pray`, 도구 6개). `mcp/src/index.ts` 가 env `PRAY_ASSISTANT_TOKEN` 이 있으면 이 모드, 없으면 리드 모드(`mcpModeOf`). 모든 요청에 토큰 머리. 테스트 `assistantServer.test.ts`
- 화면 — 왼쪽 목록 맨 위 "Assistant" 구역(`assistantSessions`: 근무·휴식 비서. 없거나 퇴근이면 구역을 그리지 않고 퇴근 비서는 다른 세션처럼 Off Duty. 한 사람뿐이라 접지 않고(▾ 칸만큼 들인 라벨 `.group-title`) 끌지 않는다 — 목록 끌기는 `data-group-id` 가 있는 li 만 본다. 폴더 줄 없음. Focus Zone 개수·줄에서 뺀다), 사무실 안내 데스크(→ office.md 핵심 개념 "안내 데스크"), `web/src/App.tsx` 헤더 버튼 "Assistant"(`openAssistant`: 목록에 근무·휴식 비서가 있으면 고르고, 없으면 `POST /api/assistant` 뒤 고른다)·`AssistantIcon`, 목록 줄·패널 머리의 역할 칩이 비서면 강조색(`PositionChip` `isAssistant`, style.css `.position-chip.assistant` = `--accent-pill`·`--accent-text`)

## API

- `POST /api/assistant` → `{ sessionId, state: present·break·resumed·created }`, 호스트 연결 없음 503 (화면 버튼. 인증은 다른 `/api` 와 같다)
- `/api/assistant/tools/*` (비서 MCP 전용): **이 PC 요청(`isThisPcRequest`) + 머리 `x-pray-assistant-token` 이 hq 의 토큰과 같을 때만**, 아니면 403. 문구는 claude 가 읽어 한국어
  - `GET overview` → `{ isHostReachable, teams, focusZone, offDutyCount }`
  - `GET sessions/:id/conversation?count=` → `{ name, status, attendance, messages }` (목록에 없음 404, count 꼴 400)
  - `GET daily?date=` → `dailySummaryOf` (날짜 꼴·범위 400)
  - `POST reminders` `{ text, at }` → `{ reminder }` (확인 없음, `createdBy: user`)
  - `POST sends` `{ sessionId, text, at? }` → `{ confirmId, target, at, expiresAt, readBack, targetStatus, next }` — 아무것도 보내지 않는다. 글은 `parseScheduledText`(1~10,000자, `/` 로 시작·`\` 로 끝 거절), 시각은 `parseReminderAt`, 대상은 `sendTargetProblem`(꼴 400·비서 자신 400·목록에 없음 404·외부 409·퇴근 409·바로 보내기인데 휴식 409)
  - `POST sends/:confirmId/confirm` → 게이트 거절이면 409 `{ message, code: unknown·expired·no-reply·stale }`. 통과하면 대상을 다시 검사하고 `addScheduledMessage`(지금 보내기도 지금 시각의 예약) + `recordInstruction`(fromSessionId = 비서). 예약이면 `{ outcome: scheduled, at }`, 지금이면 `scheduledSender.tick()` 을 바로 돌리고 최대 25초 결과를 기다려 `{ outcome: sent, isQueued }`·`{ outcome: deferred, reason }`·`{ outcome: failed, failure }`·`removed`

## 핵심 개념

- **저장은 hq.json 최상위 `assistant: { sessionId, token, createdAt }`** (`readAssistant`·`setAssistant`, 서버만 쓴다. 옛 호스트는 모르는 키를 보존한다). 세션 기록 자체는 보통 웹 세션처럼 `webSessions`·`offDuty` 다. 이름 `Pray`·역할 `Assistant` 는 `sessionNames`·`positions` 에 둔다 (사람이 바꿀 수 있다 — 구별은 역할이 아니라 `assistant.sessionId` 로 한다)
- **폴더는 `~/.claude/pray/assistant/`** (없으면 만든다, 띄우기 전에 신뢰 기록). 어느 팀 폴더도 아니고 그룹·팀 모델에 들어가지 않는다. 화면은 Focus Zone 이 아니라 별도 공간이다: 목록 맨 위 Assistant 구역, 사무실 내용 왼쪽 여백의 안내 데스크(Front desk). 판정은 폴더가 아니라 목록의 `isAssistant` 라 같은 폴더 팀이 생겨도 섬에 넣지 않는다. 첫 화면 Recent·커맨드 팔레트·Needs you·Lead models 의 자리 글자는 아직 팀 없는 세션처럼 "Focus Zone" 이다
- **띄우기**: 처음은 화면 Assistant 버튼(`POST /api/assistant`). 그 뒤 서버가 1분마다: 근무·휴식이면 그대로(휴식은 호스트가 저절로 resume), 퇴근 기록이면 resume(폴더가 있을 때), 어디에도 없으면(한 번도 대화 없이 끝나 기록이 지워짐) 새 ID·새 토큰으로 다시 만든다. **사람이 화면에서 끝낸 것(퇴근 이유 dismissed)은 다시 띄우지 않는다** — 다음 버튼 클릭이 resume 한다. 다시 출근 API 의 "리드가 바뀜" 409 는 지금 비서면 통과한다 (비서도 `--mcp-config` 를 갖고 있어서)
- **리드와의 관계**: 비서는 리드가 아니고 `team_*` 도구가 없다. 근무 중인 웹 세션(보통 팀장)에 사람 대신 지시를 보낸다. 받는 세션 대화에는 "Instruction from [Assistant] Pray" 말풍선으로 보인다
- **MCP 권한**: 비서 MCP 만 토큰을 env 로 받는다 (명령줄 인자·화면·세션 목록에는 없다). 서버는 토큰 + 이 PC 요청만 받으므로 리드·팀원 MCP·다른 PC 는 비서 도구를 못 쓴다. **한계**: 같은 PC 의 프로세스는 hq.json 을 읽어 토큰을 얻을 수 있고, `/api/sessions/:id/input` 은 원래 이 PC 무인증이라 의도적인 우회는 막지 못한다 — 막는 것은 claude 의 실수(확인 없이 보내기)다
- **확인 2단계 (`ConfirmGate`, 서버 메모리)**: `prepare` 가 확인 하나를 만든다 (한 번에 하나, 새 prepare 가 앞 것을 바꾼다). 비서 세션의 `UserPromptSubmit` 훅마다 `notePrompt` 가 사람 입력을 센다 (`<` 로 시작하는 글 = 백그라운드 알림·슬래시 명령은 세지 않는다). `confirm` 은 prepare 뒤 **정확히 한 번** 사람이 말했을 때만 통과한다: 0번 → `no-reply`(확인은 남는다 — 같은 차례에 바로 confirm 한 것), 2번 이상 → `stale`(버림 — 사람이 확인 대신 다른 말을 했고 그 사이 뜻이 바뀌었을 수 있다), 5분 넘음 → `expired`, 모르는 ID·이미 쓰임 → `unknown`. 사람의 답이 승낙인지는 claude 가 판단한다 (서버는 "물은 뒤 사람이 한 번 답했다" 만 보장한다). 서버를 재시작하면 확인이 사라진다 (다시 prepare). 비서가 새로 만들어지면 센 것을 버린다
- **Live 가 보낸 말도 사람 입력이다**: Live 는 받아쓴 글을 비서 세션 `/input` 에 글 → 300ms 뒤 `` 로 쓰므로 `UserPromptSubmit` 훅이 오고 확인 2단계가 사람 답으로 센다 (받아쓰기 오류도 그대로 센다 — 승낙인지는 claude 가 판단한다). 화면 Assistant 버튼과 Live 는 같은 `ensureAssistant`(App.tsx: 퇴근 아닌 `isAssistant` 세션, 없으면 `POST /api/assistant`)를 쓴다
- **보내기는 예약 보내기 경로를 그대로 쓴다** — 직접 pty 에 쓰지 않는다. 그래서 승인 대기·질문·사람이 입력 중·다른 동작(인계·대기 취소·중지·btw) 중이면 미루고(30초마다, 60분 넘으면 실패 → 트레이 알림), 차례 중이면 대기열에 들어가고, 보내는 동안 입력이 잠긴다. 화면 Reminders 창 Scheduled 구역에 사람이 만든 것과 같이 보이고 지울 수 있다
- **지침** (`assistantSystemPrompt`): 한국어 존댓말·한두 문장, 소리로 읽기 좋게(표·코드 블록·목록·긴 경로·ID 금지, 세션은 이름과 역할로), 중요한 것 먼저 묶어 말하기, 받아쓰기 오류(열에 한두 번)를 전제로 애매하면 되묻기, 보기·읽기·알림은 바로, 보내기는 readBack 을 읽어 주고 묻고 차례를 끝낸 뒤 다음 말이 승낙일 때만 confirm, 결과는 도구 결과 그대로, 나중에 먼저 알려 주겠다는 약속 금지, 할 수 없는 일 목록. 지침은 spawn 때 extraArgs 로 저장돼 **새로 만든 비서부터 적용된다** (지금 비서를 끝내고 기록을 지우면 다음 띄우기가 새로 만든다)

## 확인하지 못한 것

- 시험 서버(임시 홈·가짜 pipe·포트 4786, 가짜 호스트가 `\r` 에 UserPromptSubmit 훅을 보냄)와 실제 mcp 프로세스(stdio), 실제 claude(haiku, node-pty, 훅·MCP 는 시험 서버로)로만 확인했다: 만들기·두 번째는 present·spawn 인자, 토큰 없음·틀림 403, overview·read·daily·remind, 비서 자신·슬래시 거절, 확인 없이 confirm 409 no-reply(입력 0건), 사람 답 뒤 sent(글 → 약 0.8초 뒤 `\r`, instructions.jsonl fromSessionId = 비서), 같은 ID 두 번째 unknown, 두 번 말하면 stale, 예약 scheduled, 승인 대기 대상 deferred, 기록이 사라진 비서를 1분 안에 새로 만듦. 실제 claude 는 첫 차례에 overview·prepare 뒤 "보낼까요?" 로 멈추고 "네 보내 주세요" 뒤 confirm → sent 를 정확히 말했다 (두 번)
- 못 본 것: 실행 중인 서버(트레이)·실제 호스트로 비서를 만들고 resume 하는 것, 퇴근(exit·error) 뒤 늘 띄우기의 resume, 사람이 화면에서 끝낸 뒤 버튼으로 다시 여는 것, 실제 받는 세션이 대기열로 받는 것, 확인 5분 만료(단위 테스트만), 받아쓰기처럼 틀린 이름을 말했을 때 되묻는지, 거절된 confirm 뒤 claude 가 다시 묻는지 (실제 서버를 재시작해야 하거나 오래 걸려 남긴다)
- Live 로 말한 것을 실제 claude 비서가 받아 확인 2단계를 지나는 흐름은 보지 못했다 (Live 확인은 가짜 호스트 → voice.md)
