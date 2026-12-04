---
paths:
  - server/src/assistant.ts
  - server/src/assistantPrompt.ts
  - server/src/assistant.test.ts
  - mcp/src/assistantApi.ts
  - mcp/src/assistantServer.ts
  - mcp/src/assistantServer.test.ts
  - web/src/assistantLive.ts
---

# 비서(Assistant) 세션

사람이 글이나 말(앱 전체 Live)로 말하면 Pray 도구로 세션을 보고 다른 세션에 대신 지시를 전하는 전용 웹 세션. **앱에 늘 있는 고정 직원**이다: 서버가 늘 띄워 두고, 늘 같은 인물(`pray`)·이름 Pray·역할 Assistant 로 비서실에 앉고, Hand over 로 세션이 바뀌어도 그 자리를 잇는다. 비서 세션 + 앱 조작 MCP 도구 + 지침, 그리고 헤더 Live 버튼으로 말하고 답을 소리로 듣기(→ voice.md "앱 전체 Live")까지다.

하지 않는 것: 승인·거절, 질문 카드 답하기, 세션 만들기·끝내기·다시 출근, 모델·계정 바꾸기, 파일 읽기·고치기, 외부 세션 조작, 비서 자신에게 보내기. 지침이 "할 수 없다, 화면에서 하시라" 고 답하게 한다.

다른 파일에 있는 항목:
- 보내기 경로(대기열·미루기·Enter 잠금·실패 알림) → scheduled-messages.md (비서는 그 경로를 그대로 쓴다)
- mcp 의 리드 모드·`team_*` 도구 → team.md
- `hq.ts` 저장 규칙 전반 → host.md
- 앱 전체 Live(헤더 Live 버튼·맨 위 띠·말 → 비서 입력·답 읽기 TTS·끄는 조건)와 비서 받아쓰기 힌트(근무 중 세션 이름·팀·역할) → voice.md "앱 전체 Live"
- 지시 말풍선(`instructions.jsonl` → "Instruction from …")·인계 글 규칙(`leadHandoff.ts`)·인계 중 입력 막기(`handoffState.ts`) → team.md
- 인물 아틀라스·머리 아틀라스·마스크 파이프라인 전반 → office-art.md

## 구조

- `server/src/assistant.ts` — 순수: 상수(역할 `Assistant`·이름 `Pray`·확인 5분 `CONFIRM_TTL_MS`·토큰 머리 `x-pray-assistant-token`), 늘 띄우기 판정 `assistantPlanOf`(아래 핵심 개념 "늘 띄우기")·다시 시도 간격 `AssistantRetry`, 토큰 `newAssistantToken`·`isAssistantToken`(timingSafeEqual), 확인 2단계 `ConfirmGate`(아래 핵심 개념), 도구 응답 꼴 `overviewOf`(근무·휴식 세션만 팀 직속·파트·Focus Zone 으로, 비서 자신 빼고, 퇴근은 수만, 상태는 한국어 낱말, `canSend` = 웹 세션 + 근무, 마지막 말 160자)·`recentConversationOf`(사람·claude 글만, 1,500자)·`parseReadCount`(기본 6·1~20)·`dailySummaryOf`(오늘 한 일을 말하기 좋게 줄임: 한 일 있는 팀만 커밋 제목·task·끝낸 할 일 8개씩, 나머지는 이름만)·`spokenNameOf`·`localTimeText`, `/api/daily` 응답 타입 `DailyReportBody`. 테스트 `assistant.test.ts`
- `server/src/assistantPrompt.ts` — 지침 `assistantSystemPrompt`(claude 가 읽어 한국어)와 spawn 인자 `assistantExtraArgs(token, serverUrl)`: `--name "Pray assistant"`·`--permission-mode default`·`--tools ""`(내장 도구 끔)·`--strict-mcp-config`·`--allowedTools mcp__pray`(비서 도구는 묻지 않고)·`--append-system-prompt`·`--mcp-config`(lead.ts `prayMcpConfig`, env `PRAY_ASSISTANT_TOKEN`·`PRAY_SERVER`). `--tools`·`--allowedTools` 는 memberModel.ts `VALUE_OPTIONS` 에 넣어 두었다 (`--tools` 의 빈 값을 모델 바꾸기가 옵션으로 잘못 읽지 않게)
- `server/src/index.ts` 의 "비서" 절 — 비서를 바꾸는 일은 모두 `runAssistantStep` 한 줄로 차례대로 돈다 (겹쳐 불려도 하나): 띄우기 `ensureAssistant`/`startAssistant`, Hand over `handOverAssistant`, 둘이 쓰는 새 비서 준비 `prepareAssistant`(hq.json 쓰기)·`sendAssistantSpawn`. 늘 띄우기 `keepAssistantAlive`(호스트 연결 3초 뒤 + 1분마다)·훅 `noteAssistantPrompt`, API 아래. 세션 목록은 비서에 `isAssistant: true` 를 붙인다 (`snapshotPayload`). `buildDailyReport` 는 `/api/daily` 와 같이 쓴다. 예약 보내기 판정 칸 `scheduledContextOf` 도 회차와 같이 쓴다
- `mcp/src/assistantServer.ts`·`assistantApi.ts` — 비서 모드 MCP (serverInfo `pray`, 도구 6개). `mcp/src/index.ts` 가 env `PRAY_ASSISTANT_TOKEN` 이 있으면 이 모드, 없으면 리드 모드(`mcpModeOf`). 모든 요청에 토큰 머리. 테스트 `assistantServer.test.ts`
- `host/src/dotCharacter.ts`(트레이 사본 `desktop/src/dotCharacter.ts`) — 비서 인물: `ASSISTANT_CHARACTER = 'pray'`·`ASSISTANT_FALLBACK_CHARACTER = 'lead-suit'`·전용 판 이름 `ASSISTANT_SHEET = 'office-pray-down'`·`withAssistantCharacters`(본 판 인물 목록에 전용 판의 `pray` 만 더함)·`assistantLookOf`·자동 배정 후보 `poolOf`(pray 뺌). `dotLookOf` 가 `isAssistant` 면 저장·해시와 상관없이 `assistantLookOf` (아래 핵심 개념 "고정 인물")
- `web/src/assistantLive.ts` 의 `liveTargetOf` — Live 가 Hand over 를 따라가는 판정 (아래 핵심 개념 "Hand over")
- 화면 — 왼쪽 목록 맨 위 "Assistant" 구역(`assistantSessions`: 근무·휴식 비서. 없거나 퇴근이면 구역을 그리지 않고 퇴근 비서는 다른 세션처럼 Off Duty. Focus Zone 처럼 라벨 `renderGroupToggle` 로 접고 펴며(접히면 상태 요약 점, 기억은 localStorage `pray.isAssistantCollapsed` → web-app.md) 끌지 않는다 — 목록 끌기는 `data-group-id` 가 있는 li 만 본다. 폴더 줄 없음. Focus Zone 개수·줄에서 뺀다), 사무실 비서실(→ office.md 핵심 개념 "비서실"). 비서를 여는 곳은 이 둘이다 (헤더 Assistant 버튼은 없다 — 늘 떠 있어 만들 일이 없다). Hand over 자리: 목록 줄 ⋯ 메뉴·폰 패널 ⋯ 메뉴 "Hand over…"(근무 중 비서만, `sessionMenu.ts` 에서 End session 바로 위)와 대화 입력 상자의 문맥 크기 버튼(리드와 같은 자리, title "Hand over: start a new assistant with this one's history") → 확인 창 "Hand over the assistant?" → `POST /api/assistant/hand-over` → 그 비서를 보고 있었으면 새 비서를 고른다, 실패는 알림 창 (`App.tsx` `handOverAssistant`). **비서는 이름·역할·인물이 고정이라 이름 바꾸기 창을 열 수 없다** — 목록 줄 ⋯ 메뉴(`sessionMenuEntries` 가 rename 을 뺀다. 휴식 비서는 메뉴가 비어 ⋯ 도 없다)·패널 머리 ✎·폰 패널 ⋯ 의 Rename… 이 비서에게만 없다. 서버도 `PATCH /api/sessions/:id` 를 409 "The assistant's name and role can't be changed" 로 거절하고, 세션 목록(`snapshotPayload`)은 저장값과 상관없이 이름 `Pray`·역할 `Assistant`(`ASSISTANT_NAME`·`ASSISTANT_POSITION`)로 내보낸다 (예전에 바꾼 이름이 남아 있어도). 인물 고르기 격자는 `poolOf` 라 pray 가 없다. 목록 줄·패널 머리의 역할 칩이 비서면 강조색(`PositionChip` `isAssistant`, style.css `.position-chip.assistant` = `--accent-pill`·`--accent-text`)

## API

- `POST /api/assistant` → `{ sessionId, state: present·break·resumed·created }`, 호스트 연결 없음 503 (Live 가 켤 때 쓴다. 인증은 다른 `/api` 와 같다)
- `POST /api/assistant/hand-over` → `{ sessionId, previousSessionId }`. 비서 기록 없음 404, 호스트 연결 없음 503, 이미 인계 중 409 "The assistant is still taking over — wait for its reply", 휴식 중 409
- 비서에 대한 다른 API 의 거절: `PUT /api/sessions/:id/character` 가 지금 비서면 409 "The assistant's character can't be changed", 다른 세션이 `pray` 를 고르면 400 (`parseCharacter`). 넘겨준 옛 비서의 다시 출근(`/resume`)은 409 "Can't clock in: the assistant was handed over" (extraArgs 에 `PRAY_ASSISTANT_TOKEN` 이 있는데 지금 비서가 아님)
- `/api/assistant/tools/*` (비서 MCP 전용): **이 PC 요청(`isThisPcRequest`) + 머리 `x-pray-assistant-token` 이 hq 의 토큰과 같을 때만**, 아니면 403. 문구는 claude 가 읽어 한국어
  - `GET overview` → `{ isHostReachable, teams, focusZone, offDutyCount }`
  - `GET sessions/:id/conversation?count=` → `{ name, status, attendance, messages }` (목록에 없음 404, count 꼴 400)
  - `GET daily?date=` → `dailySummaryOf` (날짜 꼴·범위 400)
  - `POST reminders` `{ text, at }` → `{ reminder }` (확인 없음, `createdBy: user`)
  - `POST sends` `{ sessionId, text, at? }` → `{ confirmId, target, at, expiresAt, readBack, targetStatus, next }` — 아무것도 보내지 않는다. 글은 `parseScheduledText`(1~10,000자, `/` 로 시작·`\` 로 끝 거절), 시각은 `parseReminderAt`, 대상은 `sendTargetProblem`(꼴 400·비서 자신 400·목록에 없음 404·외부 409·퇴근 409·바로 보내기인데 휴식 409)
  - `POST sends/:confirmId/confirm` → 게이트 거절이면 409 `{ message, code: unknown·expired·no-reply·stale }`. 통과하면 대상을 다시 검사하고 `addScheduledMessage`(지금 보내기도 지금 시각의 예약) + `recordInstruction`(fromSessionId = 비서). 예약이면 `{ outcome: scheduled, at }`, 지금이면 — **Live 로 따라가는 화면이 있으면 보내기 연출을 먼저 알리고 그 시간(최대 4.9초)만큼 뒤 시각의 예약으로 만든다** (`liveShow.ts` → live-call.md) — `scheduledSender.tick()` 을 돌리고 최대 25초 결과를 기다려 `{ outcome: sent, isQueued }`·`{ outcome: deferred, reason }`·`{ outcome: failed, failure }`·`removed`

## 핵심 개념

- **저장은 hq.json 최상위 `assistant: { sessionId, token, createdAt }`** (`readAssistant`·`setAssistant`, 서버만 쓴다. 옛 호스트는 모르는 키를 보존한다). 세션 기록 자체는 보통 웹 세션처럼 `webSessions`·`offDuty` 다. 이름 `Pray`·역할 `Assistant` 는 `sessionNames`·`positions` 에 둔다 (사람이 바꿀 수 있다 — 구별은 역할이 아니라 `assistant.sessionId` 로 한다)
- **폴더는 `~/.claude/pray/assistant/`** (없으면 만든다, 띄우기 전에 신뢰 기록). 어느 팀 폴더도 아니고 그룹·팀 모델에 들어가지 않는다. 화면은 Focus Zone 이 아니라 별도 공간이다: 목록 맨 위 Assistant 구역, 사무실 내용 왼쪽 여백의 비서실(Assistant). 판정은 폴더가 아니라 목록의 `isAssistant` 라 같은 폴더 팀이 생겨도 섬에 넣지 않는다. 첫 화면 Recent·커맨드 팔레트·Needs you·Lead models 의 자리 글자는 아직 팀 없는 세션처럼 "Focus Zone" 이다
- **늘 띄우기** (`assistantPlanOf`): 서버가 호스트에 연결되면 3초 뒤(`ASSISTANT_FIRST_CHECK_DELAY_MS`), 그 뒤 1분마다 본다 — hq 기록 없음 → 새로 만듦(create), 근무 → 그대로, 휴식 → 그대로(호스트가 저절로 resume), 퇴근 기록이 있고 폴더가 있음 → resume, 그 밖(한 번도 대화 없이 끝나 기록이 지워짐) → 새 ID·새 토큰으로 만듦. 화면에서 만드는 버튼은 없다 (첫 실행도 서버가 만든다). **사람이 화면에서 끝낸 것(dismissed)도 다시 띄운다** — 고정 직원이라 "없는 상태" 를 두지 않는다. 그래서 화면 End 는 "1분 안에 같은 대화로 다시 뜨는 재시작" 이다. 이유: 끝낸 상태를 남기면 Live·비서실·Needs you 가 "비서 없음" 을 따로 다뤄야 하고, 그 상태에서 다시 여는 길(옛 헤더 버튼)이 또 필요하다. 문맥을 비우고 싶으면 Hand over 가 그 일을 한다. **실패를 반복할 때**(claude 로그인 없음·바로 죽음): 호스트 연결이 없으면 조용히 건너뛰고(로그 없음), 띄웠는데 다음 확인에도 근무가 아니면 `AssistantRetry` 가 다음 시도를 55초 → 110초 → … 최대 60분으로 늘린다 (근무를 보면 처음으로). 로그는 상태가 바뀔 때와 다시 시도할 때 한 줄씩이라 1분마다 쌓이지 않고, 예외는 잡아 서버를 죽이지 않는다. 다시 출근 API 의 "리드가 바뀜" 409 는 지금 비서면 통과한다 (비서도 `--mcp-config` 를 갖고 있어서)
- **고정 인물** (`pray`, 웹툰 나이트런의 프레이): 비서는 늘 인물 ID `pray` 를 쓴다. `dotLookOf` 가 `isAssistant` 를 보고 저장된 인물·해시를 무시하므로 세션 ID 가 바뀌어도(Hand over·새로 만듦) 그대로고, hq.json `characters` 에 저장하지 않는다. **그림은 전용 판 `office-pray-*` 에서 읽고, 그 판이 없거나 못 읽으면 `lead-suit` 로 그린다** (그것도 없으면 본 판 첫 인물. 아래 "Pray 인물 그림"): 정장이라 비서실에 어울리고, 세 방향·색 마스크·머리 칩이 다 있고, 여성 인물이라 프레이와 성별이 맞다. 색은 늘 기본(null) — 바꾸지 않는다. `pray` 는 자동 배정 후보(`poolOf`)·인물 고르기 격자에서 빠지고 다른 세션에 저장된 `pray` 는 무시·거절한다 (그래서 `pray` 가 목록에 더해져도 기존 18명의 해시 고르기가 바뀌지 않는다). 대체 인물 `lead-suit` 는 비서가 쓰는 동안 "쓰는 중" 으로 세어 자동 배정이 되도록 피한다 (해시로 그리는 옛 세션은 겹칠 수 있다). 그리는 곳은 모두 `dotLookOf` 를 거쳐 따로 고칠 것이 없다: 사무실 책상·비서실·라운지(`Office.tsx` `lookOf`)·퇴근 거리(같은 파일 `dotLookOf`)·목록 아바타·첫 화면(App `renderAvatar`)·트레이 알림 얼굴(`desktop/src/main.ts` `sessionFace`, `NotifySession.isAssistant`). 넘겨준 옛 비서는 비서가 아니라 퇴근 거리에서 자기 해시 인물로 보인다
- **Hand over** (`POST /api/assistant/hand-over`, 리드 Hand over 와 같은 인계 글·인계 중 규칙을 쓴다): 새 ID·새 토큰을 hq.json `assistant` 에 넣고 고정 이름·역할(Pray · Assistant)을 쓴다 (**호스트에 kill·spawn 을 보내기 전에** 쓴다 — 뒤에 쓰면 호스트가 같은 때 webSessions·offDuty 를 쓰며 덮어써 옛 비서가 퇴근이 아니라 휴식으로 남았다) → 옛 비서를 화면 End 와 같은 kill(dismissed) → 새 비서 spawn → 인계 중 표시(`startHandover`) → `handOverHistory(new, old, 'assistant')` 가 4초 뒤 인계 글을 보낸다. 넘어가는 것: hq `assistant` 자리·MCP 도구(새 토큰), 비서실·Assistant 구역(`isAssistant`), 고정 인물, 이름 Pray·역할 Assistant(사람이 바꾼 이름이면 그것). 옛 비서는 비서가 아니게 되어 옛 토큰이 403, 늘 띄우기가 되살리지 않고(그 기록은 지금 비서가 아니다) 다시 출근도 409 — 같은 폴더·옛 토큰의 claude 가 둘이 되지 않게. 인계 글은 "아래는 이전 비서(Pray) …" 로 시작하고, 확인 2단계는 서버 메모리라 넘어가지 않아 "기다리던 보내기는 이어지지 않는다 — assistant_prepare_send 부터 다시" 를 붙인다 (`leadHandoff.ts` `ASSISTANT_HANDOFF_NOTE`). 휴식 중이면 409 (호스트가 나중에 옛 세션을 resume 해 비서 아닌 비서 폴더 claude 가 생기지 않게). **Live 는 새 비서를 따라간다** (`liveTargetOf`): 묶인 비서와 다른 지금 비서(isAssistant, 퇴근 아님)가 목록에 보이면 그것으로 바꾸고 "Live moved to the new assistant" 를 띄운다. 새 비서가 아직 목록에 없는 사이(옛 것은 비서 표시를 잃음)는 break 로 보아 마이크를 닫고 기다리고(90초 넘으면 끈다), 인계 중(`session.handover`)은 busy 로 보아 인계 답이 끝날 때까지 보내지 않는다 (보내면 409). 끄지 않는 이유: 사람이 켠 Live 는 "비서와 말하기" 라 비서가 바뀌어도 뜻이 같고, 인계 답 뒤 바로 이어 말할 수 있다
- **리드와의 관계**: 비서는 리드가 아니고 `team_*` 도구가 없다. 근무 중인 웹 세션(보통 팀장)에 사람 대신 지시를 보낸다. 받는 세션 대화에는 "Instruction from [Assistant] Pray" 말풍선으로 보인다
- **MCP 권한**: 비서 MCP 만 토큰을 env 로 받는다 (명령줄 인자·화면·세션 목록에는 없다). 서버는 토큰 + 이 PC 요청만 받으므로 리드·팀원 MCP·다른 PC 는 비서 도구를 못 쓴다. **한계**: 같은 PC 의 프로세스는 hq.json 을 읽어 토큰을 얻을 수 있고, `/api/sessions/:id/input` 은 원래 이 PC 무인증이라 의도적인 우회는 막지 못한다 — 막는 것은 claude 의 실수(확인 없이 보내기)다
- **확인 2단계 (`ConfirmGate`, 서버 메모리)**: `prepare` 가 확인 하나를 만든다 (한 번에 하나, 새 prepare 가 앞 것을 바꾼다). 비서 세션의 `UserPromptSubmit` 훅마다 `notePrompt` 가 사람 입력을 센다 (`<` 로 시작하는 글 = 백그라운드 알림·슬래시 명령은 세지 않는다). `confirm` 은 prepare 뒤 **정확히 한 번** 사람이 말했을 때만 통과한다: 0번 → `no-reply`(확인은 남는다 — 같은 차례에 바로 confirm 한 것), 2번 이상 → `stale`(버림 — 사람이 확인 대신 다른 말을 했고 그 사이 뜻이 바뀌었을 수 있다), 5분 넘음 → `expired`, 모르는 ID·이미 쓰임 → `unknown`. 사람의 답이 승낙인지는 claude 가 판단한다 (서버는 "물은 뒤 사람이 한 번 답했다" 만 보장한다). 서버를 재시작하면 확인이 사라진다 (다시 prepare). 비서가 새로 만들어지거나 `/clear` 로 비서 ID 가 바뀌면(hq `assistant.sessionId` 를 호스트가 옮긴다 → session-state.md) 센 것·확인을 버린다 — claude 문맥에서 prepare 도 지워졌다
- **Live 가 보낸 말도 사람 입력이다**: Live 는 받아쓴 글을 비서 세션 `/input` 에 글 → 300ms 뒤 `
` 로 쓰므로 `UserPromptSubmit` 훅이 오고 확인 2단계가 사람 답으로 센다 (받아쓰기 오류도 그대로 센다 — 승낙인지는 claude 가 판단한다). Live 는 켤 때 `ensureAssistant`(App.tsx: 퇴근 아닌 `isAssistant` 세션, 없으면 `POST /api/assistant` — 늘 띄우기를 기다리지 않고 바로 만들거나 깨운다)를 쓴다
- **보내기는 예약 보내기 경로를 그대로 쓴다** — 직접 pty 에 쓰지 않는다. 그래서 승인 대기·질문·사람이 입력 중·다른 동작(인계·대기 취소·중지·btw) 중이면 미루고(30초마다, 60분 넘으면 실패 → 트레이 알림), 차례 중이면 대기열에 들어가고, 보내는 동안 입력이 잠긴다. 화면 Reminders 창 Scheduled 구역에 사람이 만든 것과 같이 보이고 지울 수 있다
- **지침** (`assistantSystemPrompt`): 한국어 존댓말·한두 문장, 소리로 읽기 좋게(표·코드 블록·목록·긴 경로·ID 금지, 세션은 이름과 역할로), 중요한 것 먼저 묶어 말하기, 받아쓰기 오류(열에 한두 번)를 전제로 애매하면 되묻기, 보기·읽기·알림은 바로, 보내기는 readBack 을 읽어 주고 묻고 차례를 끝낸 뒤 다음 말이 승낙일 때만 confirm, 결과는 도구 결과 그대로, 나중에 먼저 알려 주겠다는 약속 금지, 할 수 없는 일 목록. 지침은 spawn 때 extraArgs 로 저장돼 **새로 만든 비서부터 적용된다** (바꾼 지침을 쓰려면 Hand over 한다)

## Pray 인물 그림 (전용 아틀라스)

`pray` 는 본 판 `office-v5-*` 에 넣지 않고 **전용 판** `web/public/office/office-pray-{down,up,right}.{png,json}`·`-recolor.{png,json}`·`office-pray-down-head.json`·`-head.png`·`-head-recolor.png` 에서 읽는다. 꼴은 같은 이름의 v5 파일과 같고 인물은 `pray` 하나다. 본 판에 넣으면 255색 팔레트를 다시 잡아 기존 18명의 픽셀이 바뀌므로 따로 둔다. 판을 만드는 쪽(레시피 `tools/sprites/recipes/office-pray-*.json`)은 office-art.md 의 `tools/sprites/`.

- **합치는 규칙은 하나** (`withAssistantCharacters`): 본 판 인물 목록에 전용 판의 `pray` 만 더한다 (전용 판의 다른 인물은 무시, 본 판에 이미 `pray` 가 있으면 그대로). 전용 판이 없으면 목록에 `pray` 가 없어 `assistantLookOf` 가 저절로 `lead-suit` 를 준다 — 오류·빈 칩 없음
- **서버** (`character.ts` `makeCharacterListReader`): 본 판 + 전용 판 down JSON 을 읽어 합친다. 전용 판은 조용히 읽어(없음·깨짐 로그 없음) 없으면 본 판만. 인물 검사·쓰는 중 세기가 이 목록을 쓴다
- **화면 목록·첫 화면** (App.tsx): 본 판 머리와 **같이** `loadHeadArt('office-pray-down')`(약 3KB)을 받아 둘이 다 오면 한 번에 넣는다 (머리 판은 판 이름마다 캐시. 전용 판만 못 읽으면 경고하고 본 판만 — 비서는 lead-suit, 새로고침 때 다시). 예전처럼 비서가 목록에 생긴 뒤 따로 받으면 그동안 lead-suit 가 잠깐 보였다 pray 로 바뀌었다. `renderAvatar` 는 `look.id === 'pray'` 면 전용 머리 판으로 그린다
- **사무실** (Office.tsx): 첫 그리기 전에 `loadDotArt` 가 본 판과 같이 세 방향 전용 판(약 140KB)을 받아 첫 그림부터 pray 다 (`DotArt.assistantPeople` null=안 받음·loading·failed·판). 못 읽으면 failed 로 lead-suit 이고, 다음 마운트에서 비서가 있으면 `loadAssistantPeople` 이 다시 받으며 그동안(loading)은 redraw 가 그리지 않고 돌아가 받거나 못 읽으면 `onRecolorLoaded` 로 다시 그린다. 인물 목록(`charactersOf`)·판 고르기(`peopleSheetOf` → `characterArt.ts` `atlasOf`)가 `pray` 만 전용 판으로 보낸다. 실패는 console.warn 하고 lead-suit 로, 화면을 다시 띄우면 다시 시도한다
- **트레이 알림 얼굴** (`desktop/src/main.ts` `sessionFace`): 비서면 전용 판 down 을 읽어 `noticeFace.ts` `withAssistantFaces` 로 `pray` 인물·머리만 더한다. 못 읽으면 경고만 하고 본 판으로(lead-suit)
- **자리 메타도 전용 판에 있다**: pray 의 라운지 옆자리 `sideOffsetY`·카페 의자 `sideSeatLift` 는 `office-pray-right.json`, 창 얼굴 `headBox` 는 `office-pray-down.json` 의 `meta.jkCorp` 에 v5-props·v6 와 같은 키 경로로 있다. 화면(Office.tsx `loungeMetaOf`·`streetMetaOf`)이 `characterArt.ts` `withAssistantByState` 로 pray 값만 본 메타에 더한다. 전용 판이 없으면 본 메타 그대로(pray 를 안 그리니 쓸 일 없음)
- 판을 바꾼 뒤: `npm run build` 하고 새로고침. 서버는 다음 읽기에서 바뀐 판을 본다 (재시작 필요 없음)

## 확인하지 못한 것

- 시험 서버(임시 홈·가짜 pipe·포트 4786, 가짜 호스트가 `\r` 에 UserPromptSubmit 훅을 보냄)와 실제 mcp 프로세스(stdio), 실제 claude(haiku, node-pty, 훅·MCP 는 시험 서버로)로만 확인했다: 만들기·두 번째는 present·spawn 인자, 토큰 없음·틀림 403, overview·read·daily·remind, 비서 자신·슬래시 거절, 확인 없이 confirm 409 no-reply(입력 0건), 사람 답 뒤 sent(글 → 약 0.8초 뒤 `\r`, instructions.jsonl fromSessionId = 비서), 같은 ID 두 번째 unknown, 두 번 말하면 stale, 예약 scheduled, 승인 대기 대상 deferred, 기록이 사라진 비서를 1분 안에 새로 만듦. 실제 claude 는 첫 차례에 overview·prepare 뒤 "보낼까요?" 로 멈추고 "네 보내 주세요" 뒤 confirm → sent 를 정확히 말했다 (두 번)
- 고정 직원(늘 띄우기·고정 인물·Hand over)은 단위 테스트와 시험 서버(임시 홈·가짜 호스트 pipe·포트 4794, 가짜 호스트가 hq.json webSessions·offDuty 를 쓰고 `\r` 에 UserPromptSubmit·1초 뒤 Stop 훅) + headless(데스크톱·폰, 라이트·다크)로만 확인했다: 비서 기록 없는 홈에서 서버 시작만으로 생성(3초), 재시작 뒤 근무 중 비서는 그대로, 화면 End(dismissed) 뒤 1분 안에 resume, 인물 PUT 409·다른 세션 `pray` 400, 이름 바꾸기 창에 인물 카드 없음, ⋯ 메뉴 Hand over…, Hand over 뒤 새 비서 isAssistant·이름·역할·비서실·같은 인물(대체 lead-suit), 옛 비서 dismissed 퇴근·옛 토큰 403·새 토큰 200·다시 출근 409, 인계 중 `/input` 409·두 번째 Hand over 409, 4초 뒤 인계 글(`아래는 이전 비서(Pray)`)과 지시 말풍선. 실패 반복 간격(`AssistantRetry`)은 단위 테스트만 — 실제 claude 로그인 없음·호스트 없음으로 오래 돌려 로그를 보지는 않았다. Live 가 Hand over 를 따라가는 것은 순수 함수 테스트만 (마이크 경로를 headless 로 돌리지 않았다). 실제 claude 가 인계 글을 받아 한 문장으로 답하는지, 트레이 알림 얼굴은 보지 못했다
- 못 본 것: 실행 중인 서버(트레이)·실제 호스트로 비서를 만들고 resume 하는 것, 퇴근(exit·error) 뒤 늘 띄우기의 resume, 실제 받는 세션이 대기열로 받는 것, 확인 5분 만료(단위 테스트만), 받아쓰기처럼 틀린 이름을 말했을 때 되묻는지, 거절된 confirm 뒤 claude 가 다시 묻는지 (실제 서버를 재시작해야 하거나 오래 걸려 남긴다)
- Live 로 말한 것을 실제 claude 비서가 받아 확인 2단계를 지나는 흐름은 보지 못했다 (Live 확인은 가짜 호스트 → voice.md)
- 전용 판은 시험 서버 + headless(데스크톱·폰, 라이트·다크)로 비서실·목록 칩·라운지 앞·뒷모습·퇴근 거리 카페 옆모습과 판을 지웠을 때의 lead-suit 를 봤다. 라운지 옆자리·집 창 얼굴도 봤다. 트레이 알림 얼굴(`withAssistantFaces`)은 단위 테스트만이다
