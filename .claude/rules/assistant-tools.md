---
paths:
  - server/src/assistantReport.ts
  - server/src/assistantReport.test.ts
  - server/src/assistant.ts
  - server/src/assistantPrompt.ts
  - mcp/src/assistantServer.ts
  - mcp/src/assistantApi.ts
---

# 비서가 화면 대신 하는 일과 자동 보고

비서(→ assistant.md)가 사람의 확인을 받아 화면에서 하던 일(승인·질문 답·세션 띄우기·끝내기·중지·모델 바꾸기·퇴근 세션에 보내기)을 하고, 비서가 지시한 세션의 차례가 끝나거나 승인·질문을 기다리면 비서에게 먼저 알린다(자동 보고). 확인 없이 하는 것은 화면에 세션 열기뿐이다. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

하지 않는 것: 외부 세션 조작, 팀장·파트장 띄우기·바꾸기(팀 만들기와 함께 띄우는 팀장만 → assistant.md), 퇴근 기록 지우기, 계정 바꾸기, 비서 자신에게 하기.

다른 파일에 있는 항목:
- 확인 2단계 `ConfirmGate`·도구 미들웨어(이 PC + 토큰)·보내기·팀 만들기·Focus Zone 도구 → assistant.md
- 예약 보내기 경로·`submitText`·`enterBlocker`·잠금 → scheduled-messages.md
- 승인 막대·중지·질문 답하기 원래 API(`/approval`·`/interrupt`·`/answer`) → queue-interrupt.md·server-api.md, 모델 바꾸기·다시 출근 → team.md·server-api.md

## 구조

- `server/src/assistantReport.ts` — 순수, 테스트 `assistantReport.test.ts`: `ReportWatches`(지켜보는 세션, 6시간 `REPORT_WATCH_TTL_MS`. `watch(id, now, 지시 글)`·`unwatch`·`rename`(`/clear`)·`onHook` → `done`·`approval`·`question`·`turn-end` 또는 null·`onTurnEnd(id, trace)`·`onQuestion`·`textOf`·`sinceOf`), 대기열 흔적 `queueTraceOf(jsonl, 글, since)` → `{ isQueued, isAbsorbed }`, `reportText(items)`(보고 글), `ReportOutbox`(보낼 보고, 세션마다 마지막 것만, `take`·`putBack`)
- `server/src/assistant.ts` — 이 영역 몫: 확인 종류 `approval`·`answer`·`start-session`·`end-session`·`stop`·`model`(`AssistantAction`)과 종류별 확인 도구 이름 `CONFIRM_TOOLS`·`confirmNextOf`, 보내기 `SendAction.isClockIn`, overview `offDuty`(퇴근 웹 세션 최근 10개 `OFF_DUTY_LIST_LIMIT`)·`canSend` = 웹 세션, `teamTargetOf`(팀·파트 이름(공백·대소문자 무시)·ID → 없으면 있는 이름을 싣은 404)·`startSessionReadBackOf`·`parseAnswerInput`(글 하나는 배열로)·`pendingToolInputOf`(이번 차례의 결과 없는 그 이름 도구 입력, 400자)·`routeFailureText`("확인은 됐지만 …: <영어 문구> (<코드>)")
- `server/src/scheduledSend.ts` 의 `ScheduledSender.sendText(sessionId, text)` — 예약 항목 없이 글 한 번 (같은 `submit`·`enterBlocker`·`isTyping` 잠금, 보내는 중이면 `{ kind: 'busy' }`). 보고를 비서에게 쓰는 데만 쓴다
- `server/src/index.ts` — "비서 보고" 절(`reportWatches`·`assistantSendIds`·`reportOutbox`·`judgeReportTurnEnd`·`queueReport`·`flushReports` 2초)과 "비서가 화면 대신" 절(`invokeRoute`·`onDutyWebTarget`·`prepareConfirm`·`confirmOrReject`·아래 API). 원래 라우트 `approvalRoute`·`answerRoute`·`resumeRoute`·`interruptRoute`·`modelRoute` 는 이름 있는 함수라 비서가 `invokeRoute` 로 그대로 부른다
- `mcp/src/assistantServer.ts` — 새 도구 13개 (아래)와 `assistantApi.ts` 의 `prepare(path, input)`·`confirm(path, id)`·`openSession`
- `web/src/App.tsx` — `/api/events` 의 `assistant-open` 을 받아 그 세션을 연다 (`assistantOpenRef`)

## API (`/api/assistant/tools/*`, 미들웨어·문구 규칙은 assistant.md)

모든 prepare 는 아무것도 하지 않고 `{ confirmId, target, expiresAt, readBack, next, … }` 를 준다. confirm 의 게이트 거절은 보내기와 같은 409 `{ message, code }`. 대상 검사 `onDutyWebTarget`: 꼴 400·비서 자신 400·목록에 없음 404·외부 409·퇴근·휴식 409. 통과한 confirm 은 **대상을 다시 검사하고 원래 화면 API 라우트를 그대로 부른다** (서버 판정·409·로그·SSE 가 화면과 같다). 라우트가 거절하면 그 상태 코드로 `routeFailureText`.

- `POST approvals` `{ sessionId, decision: approve·deny }` — 훅 needs-approval 일 때만(아니면 409, AskUserQuestion 이면 409 "assistant_prepare_answer 로"). readBack 에 도구 이름, 응답에 `tool`·`input`(`pendingToolInputOf`, jsonl 에 아직 없으면 null). confirm → `approvalRoute` → `{ outcome: approved }`·`{ outcome: denied, stopped }`
- `POST answers` `{ sessionId, answers: { 질문문: 라벨 또는 배열 } }` — 붙잡은 질문(`heldQuestions`)이 있을 때만 (서버 ↻ 로 놓쳤으면 409 "터미널 탭에서"), `buildAnswers` 로 모든 질문을 미리 검사해 400. confirm → `answerRoute` → `{ outcome: answered }`
- `POST stops` `{ sessionId }` — `interruptConflict` 409 (작업 중일 때만). confirm → `interruptRoute` → `{ outcome: stopped·continued·restored·unknown, note }`
- `POST models` `{ sessionId, model, effort? }` — `parseMemberModelChoice` 400, 같은 값 409, `modelChangeConflict` 409. confirm → `modelRoute` → `{ outcome: restarted }`
- `POST session-ends` `{ sessionId }` — 작업 중·승인 대기면 readBack 에 "지금 하던 차례도 멈춰요." 를 붙인다. confirm → 화면 End 와 같은 `endWebSession` (호스트 없음 503) → `{ outcome: ended }`. 퇴근 기록이 남는다 (focus 세션은 호스트 규칙대로 빠진다)
- `POST team-sessions` `{ team, part?, prompt?, name?, role? }` — `teamTargetOf`, prompt 는 `parseScheduledText` + `-` 거절, 이름·역할은 `focusSessionPlanOf`(역할 기본 `Dev`), 이름을 빼면 `pickMemberName(usedMemberNames(팀))` 으로 정해 readBack 에 싣는다. 호스트 없음 503. confirm → `startWebSession({ teamId, partId, name, gender, position, prompt })`(화면 세션 추가와 같은 길, 첫 지시는 Focus Zone 처럼 spawn prompt), `beforeSpawn` 에서 prompt 가 있으면 보고 지켜보기 + `recordInstruction` → `{ outcome: started, sessionId, name, note }`
- `POST sends` 넓힘 (→ assistant.md 보내기): **퇴근 세션도 바로 보내기면 받는다** (예약은 409 — 그 시각에 off-duty 실패라). readBack "퇴근해 있어요. 다시 출근시킨 뒤 이렇게 보낼게요", 응답 `attendance`. confirm 이 `resumeRoute`(화면 Clock in) → 호스트 목록에 뜨기를 최대 30초(`CLOCK_IN_WAIT_MS`) 기다리고 5초(`CLOCK_IN_SETTLE_MS`) 더 둔 뒤 보통 보내기 (못 뜨면 504). 휴식 세션도 받는다 — 예약 경로가 돌아올 때까지 미룬다
- `POST open-session` `{ sessionId }` (확인 없음) → 모든 `/api/events` 구독자에 `assistant-open { sessionId }` → `{ outcome: opened·no-screen }`. 화면(App.tsx)은 **보이는 창(`visibilityState === 'visible'`)만**, Files 탭에 저장 안 한 편집이 있으면 그대로 두고, 목록에 있는 세션이면 고르고 Chat 탭. 확인 없는 이유: 보기만 바꾸고 되돌리기 쉽다. **Live 따라가기 SSE(`/api/assistant/live-follow`)를 쓰지 않은 이유**: 입력칸 치는 연출에 묶여 있고 Live + 따라가기 중에만 열리며, 넓히려면 Live 화면 파일을 고쳐야 했다

## MCP 도구 (비서 모드 32개 중 13개)

`assistant_prepare_approval`·`assistant_confirm_approval`, `assistant_prepare_answer`·`assistant_confirm_answer`, `assistant_prepare_start_session`·`assistant_confirm_start_session`, `assistant_prepare_end_session`·`assistant_confirm_end_session`, `assistant_prepare_stop`·`assistant_confirm_stop`, `assistant_prepare_model`·`assistant_confirm_model`, `assistant_open_session`. 확인 도구는 일마다 따로다 (다른 일의 confirmId 면 `wrong-tool`). `assistant_read_session` 응답의 `waiting` = `{ kind: approval, tool, input }`·`{ kind: question, questions: [{ question, options, multiSelect }] }`·null — 비서가 무엇을 승인·답하는지 사람에게 말하게 한다.

## 핵심 개념

- **자동 보고는 비서가 넘긴 지시만** 지켜본다: 보내기 confirm(지금 보내기·예약(at)·다시 출근), Focus Zone confirm·팀 세션 confirm 의 첫 지시, 팀 만들기 confirm 이 띄운 팀장의 첫 지시(`leadPrompt` 를 줬을 때만 — 없으면 지켜볼 지시가 없다). 지켜보기는 지시 글을 쓰기 직전에 지시 글과 함께 시작한다: 보내기는 `ScheduledSender` 의 `onSubmitting`(→ scheduled-messages.md) — 비서가 등록한 예약 ID 를 서버 메모리 `assistantSendIds` 에 두고 그 항목을 쓸 때만이라 **예약은 정한 시각에 실제로 보낼 때** 시작한다 (등록 때 시작하면 그 사이 사람 차례의 끝을 보고한다). `onSettled` 가 entered(Enter 를 보냄. unconfirmed 도 — 글은 들어갔을 수 있다)면 ID 만 빼고, failed(Enter 직전 막힘)면 지켜보기도 지우고 ID 를 빼고, retry(글을 못 써 pending 으로 돌아감)면 지켜보기를 지우고 ID 를 남긴다 (다음 회차에 다시 시작). 미뤄지는 동안은 쓰지 않았으니 지켜보지 않는다. Focus Zone·팀 세션·팀장은 spawn 직전(`beforeSpawn`). 시작 뒤 그 세션 `UserPromptSubmit` 다음 `Stop`·`StopFailure` 가 아래 "차례 끝 가르기" 를 지나면 `done` 을 내고 끝난다. 그 사이 `PermissionRequest` → `approval`(AskUserQuestion 이면 `question`, 붙잡은 질문 `/api/hook/ask` 도 `question`)을 한 번씩(그 뒤 `PostToolUse` 가 오면 다시 알릴 수 있다). `SessionEnd` 는 말없이 끝낸다. 6시간 지나면 버린다. 받는 세션 훅이 없으면 보고가 오지 않는다
- **차례 끝 가르기 (대기열에 들어간 지시)**: 차례 중에 보낸 지시도 대기열에 들어갈 때 `UserPromptSubmit` 이 오고, 꺼낼 때는 훅이 없다(→ session-state.md). 그래서 지시 글을 아는 지켜보기의 Stop 은 `turn-end` 로 내고, index 의 `judgeReportTurnEnd` 가 그 세션 jsonl 을 읽어 `queueTraceOf`(지켜보기 시작 5초 앞부터의 줄만)로 가른 뒤 `onTurnEnd` 한다. 근거 — 대기열에 넣으면 `queue-operation` enqueue(content = 글), 차례 중간에 받아들이면 `attachment.type: queued_command`(prompt = 글, 문자열 또는 블록 배열), 차례가 끝난 뒤 꺼내면 dequeue + 그 글의 user 줄, 쉬는 중에 받으면 enqueue 없이 user 줄만 남는다 (queue-interrupt.md·chat.md 의 `messages.ts`). 판정: **대기열에 들어갔고(isQueued) 차례 중간에 받아들여지지 않았으면(isAbsorbed 아님) 이 Stop 은 앞 차례의 끝**이라 알리지 않고 `isAwaitingDequeue` 로 다음 Stop 을 기다려 그것을 그 지시의 끝으로 바로 보고한다. 그 밖(대기열 아님·받아들임·jsonl 못 읽음)은 이 Stop 에 보고한다. **"아직 대기열에 있나" 가 아니라 "받아들여졌나" 로 가르는 이유**: Stop 직후 Claude Code 가 대기열을 바로 꺼내 dequeue·user 줄을 Stop 훅보다 먼저 쓸 수 있어 "남아 있음" 은 확실하지 않고, enqueue 는 Stop 앞에 이미 쓰여 있고, 받아들임은 그 차례 안에 쓰인다. 글 맞추기는 붙여넣기 감싸기를 풀고(`unwrapPastes`) 줄바꿈·앞뒤 공백을 맞춘다. 같은 글의 enqueue 를 못 찾으면(붙여넣기 등으로 글이 바뀜) 같은 글의 user 줄이 없고 사람 쪽 enqueue 가 있을 때 대기열로 어림하고, 받아들임은 글과 상관없이 사람 쪽 `queued_command` 가 있으면 그렇다고 본다 — **애매하면 보고 쪽**: 받아들임을 놓치면 이미 끝난 차례 뒤에 오지 않을 Stop 을 기다려 보고가 6시간 동안 오지 않는데, 이른 보고는 비서가 읽어 보면 진행 중으로 보일 뿐이다. 한계: 기다리는 동안 앞 차례의 승인·질문도 알린다(그 지시의 것이 아니다). 대기 메시지를 사람이 취소하면 다음 Stop 에 보고한다. 그 지시의 차례 중 사람이 지시를 더 넣으면 그것과 합쳐진 차례 끝에 보고한다
- **서버 메모리에 둔다** (hq.json 아님). 이유: 판정 재료인 훅 상태도 서버 메모리라 서버 ↻ 뒤에는 차례 끝을 어차피 알 수 없고, hq 에 두면 지울 때를 놓친 낡은 기록과 옛 호스트 호환을 다뤄야 한다. 한계: 서버 ↻ 하면 지켜보기·보낼 보고가 사라진다
- **전달**: 2초마다 `flushReports` — 사람이 비서를 끊었으면 다음 말까지(최대 60초) 붙잡는다(→ live-call.md "끊기"). 비서가 없으면 그냥 둔다. 비서에 대해 예약 보내기와 같은 `sendDecision`(미룸: 비서 차례 중 아님·승인·사람 입력 2초 안 등. 비서가 working 이면 보내서 Claude Code 대기열로)이 send 일 때 쌓인 보고를 **한 줄 글 하나로** 묶어 `sendText`. 못 쓰면 되돌려 다음 회차, Enter 직전 막히면 로그만(글은 비서 입력칸에 남는다). 글은 `<pray-report>` 로 시작해 **`ConfirmGate.notePrompt` 가 사람 답으로 세지 않는다** — 보고 차례에 confirm 하면 `no-reply`. 지침(`assistantSystemPrompt`)이 "보고를 받으면 read_session 으로 읽고 한두 문장, 승인·질문이면 무엇인지 말하고 어떻게 할지 묻기, 보고는 승낙이 아님" 을 말한다. `instructions.jsonl` 에는 쓰지 않는다
- **Live** (코드로만 확인): 보고도 비서 입력이라 비서 차례가 시작되고 Live 가 working → 답 읽기를 한다. Live 가 사람 말을 보내려는 때 보고가 먼저 들어가면 사람 말은 비서 대기열로 간다. Live 의 차례 답 찾기(`turnReplyOf`)는 `<pray-report` 줄을 차례 경계로 봐서, 보고 답 줄이 Stop 보다 늦게 써지는 짧은 틈에 앞 답을 다시 읽지 않는다 (→ voice-live.md "답 고르기")

## 확인하지 못한 것

- 단위 테스트(`assistantReport.test.ts`·`assistant.test.ts`·`scheduledSend.test.ts` 의 `sendText`·MCP 경로)와 시험 서버(임시 홈·가짜 pipe·포트 4891, 가짜 호스트가 Enter 에 UserPromptSubmit·1.5초 뒤 Stop 훅, resume 에 1초 뒤 근무)로만 확인했다: 보내기 → Stop → 비서 입력에 `<pray-report>` 한 줄과 Enter, 보고 차례 confirm `no-reply`·다른 일 confirm `wrong-tool`, 승인 approved(Enter)·`waiting.approval`, 질문 `waiting.question`·틀린 질문 400·answered(붙잡은 훅 응답에 답), 작업 중 아님 stop 409·작업 중 stop(Esc), 같은 모델 409·틀린 모델 400·restart-session 인자, 비서 끝내기 400·End kill, 없는 팀 404·팀 세션 spawn(이름 자동·prompt), 퇴근 세션 바로 보내기는 resume → 근무 → 글 → 보고(약 7.5초), open-session SSE 이벤트·없는 ID 400. 차례 끝 가르기·예약·팀장 지켜보기는 같은 시험 서버(jsonl 줄은 손으로 붙임)로 봤다: 작업 중 대상에 보내 enqueue 만 있을 때 첫 Stop 은 "보고 미룸", dequeue·user 줄 뒤 Stop 에 보고 / enqueue + queued_command 면 그 Stop 에 보고 / 예약은 등록 뒤 사람 차례 끝에 보고 없음, 정한 시각에 보낸 뒤 Stop 에 보고 / 팀 만들기 `leadPrompt` → spawn 의 prompt·지시 기록(from 비서)·팀장 Stop 에 보고·startLead false·`-` 400. **못 본 것**: 실제 Claude Code 의 enqueue·dequeue·queued_command 줄이 훅과 어떤 순서로 쓰이는지(실측 없이 위 근거로만 가름), 실제 claude 비서가 보고를 읽고 한두 문장으로 말하는지·새 도구를 지침대로 쓰는지, 실제 받는 세션의 Stop 시점, 화면이 `assistant-open` 으로 세션을 여는 것(headless 미확인, tsc 만), Live 중 보고 경합, 실행 중인 서버(트레이)
