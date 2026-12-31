---
paths:
  - "server/src/liveShow*.ts"
  - "web/src/liveShow*.ts"
  - "web/src/callStage*.ts"
  - "web/src/LiveCall.tsx"
  - "web/src/AssistantCard.tsx"
  - "server/src/assistantInterrupt*.ts"
  - "web/src/CornerCards.tsx"
  - "web/src/LiveTyping.tsx"
  - "web/src/useAssistantLive.ts"
  - "web/src/screenFull*.ts"
  - "web/src/ScreenFullView.tsx"
---

# 비서 카드 (Live 통화 + PC 조작)·폰 전체보기·끊기·비서 지시 연출 (따라가기)

앱 전체 Live(→ voice-live.md "앱 전체 Live")를 **통화하는 느낌**으로 보이는 화면: 떠 있는 비서 카드의 통화 구역(단계·파형·자막·음소거·따라가기·통화 끊기)과 비서의 일을 끊는 Interrupt, 비서가 다른 세션에 지시를 보낼 때 그 세션을 열어 입력칸에 한 글자씩 치는 모습을 보인 뒤 보내는 연출. Live 의 단계·듣기·읽기·끄기 규칙은 voice-live.md, 비서 보내기(확인 2단계·`ConfirmGate`)는 assistant.md, 예약 보내기 엔진은 scheduled-messages.md. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

사람이 정한 것: Live 통화와 PC 조작은 카드 하나에 보인다(PC 조작 구역 → screen-control.md "웹 화면"). 하던 일을 강제로 끊고 새 지시를 할 수 있다. 비서가 지시할 때 화면도 같이 넘어가 비서가 직접 지시하는 것을 눈으로 본다. Live 중에는 늘 따라간다(카드 토글, 기본 켬).

## 구조

- `server/src/liveShow.ts` — 보내기 연출 (순수·시계 주입, `liveShow.test.ts`). 시간 `showTiming(text)` = 열기 900ms(`SHOW_OPEN_MS`) + 치기 글자(코드 포인트)마다 35ms 를 500~3500ms 로 자름 + 보내기 직전 500ms, 합 최대 `SHOW_MAX_MS` 4.9초. `LiveShowHub` = 따라가는 화면 SSE 연결 모음(`add` → 지우기 함수, `followerCount`, `announce`(show 이벤트, 연결이 없으면 false), `finish`(show-end), `ping`. 쓰다 던지는 연결은 버린다). `sendNowWithShow(text, targetId, targetName, deps)` — 아래 "흐름"
- `server/src/index.ts` — `GET /api/assistant/live-follow`(SSE, `openSse`. 인증은 다른 `/api` 와 같다 — 다른 PC 화면도 따라간다. 이벤트 `show` `{ id, sessionId, targetName, fromName, text, openMs, typingMs, holdMs }`(fromName = 보내는 비서의 지금 이름 Amy·Pray, `sendNowWithShow(text, 대상 ID, 대상 이름, 비서 이름, deps)`. 화면 `parseLiveShow` 는 없으면 "Amy")·`show-end` `{ id, outcome }`, 15초 ping 은 전역 ping 타이머가 같이 보낸다). `POST /api/assistant/tools/sends/:confirmId/confirm` 의 지금 보내기가 `sendNowWithShow` 를 부른다 (targetName = 세션 이름, 없으면 자동 제목·ID 앞 8자리 — 역할은 넣지 않는다. 화면이 역할 칩을 따로 둔다)
- `web/src/liveShow.ts` — 화면 쪽 순수 (`liveShow.test.ts`): `parseLiveShow`(받은 시각을 붙인다 — 단계는 서버 시각이 아니라 받은 시각 기준)·`parseShowEnd`·`showStageAt(show, now)` → opening·typing(친 글, 코드 포인트 단위)·sending·done(보내기 직전 뒤 1.5초 `SHOW_SEND_GRACE_MS` 까지 sending)·`showDoneAt`·`showEndText(name, outcome)`(sent "Instruction sent to X", deferred "X is busy · Will send when it's free", removed "Instruction was removed before sending"(오류), 그 밖 "Couldn't send to X · Check Reminders"(오류))
- `web/src/callStage.ts` — 카드 단계 글자·파형 (`callStage.test.ts`): `callStageOf({ phase, listenState, isMuted, showStage, targetName, canInterrupt, canTalk })` → `{ label, wave: mic·speak·rest, isPaused }`. 연출 중이면 "Instructing <이름>", 그 밖 waking "Connecting · Starting the assistant…", 음소거 "Muted · Unmute to talk", 마이크 켜는 중 "Starting the microphone…", 말소리 "Listening · Hearing you"(mic), 받아쓰기 "Transcribing…", 듣기 "Listening"(mic), sent "Sent · Waiting for the assistant", working "Working · Talk to add more"(mic, 마이크가 열렸을 때 `canTalk`), 음소거·승인 대기로 닫혔으면 "Assistant is working"(도중 말을 읽는 중이면 "Speaking · Still working"(speak), 끼어들 수 있으면 "Speaking · Talk to interrupt" → voice-live.md "도중 말"), fetching "Getting the reply…"(도중 말을 아직 읽는 중이면 "Speaking". Stop 뒤 답 줄이 아직 안 적혔으면 다시 받는 최대 3초 동안도 이 글자 → voice-live.md "답 고르기"), reading "Speaking"(speak, 끼어들 수 있으면 `canInterrupt` 로 "Speaking · Talk to interrupt" → voice-live.md "끼어들기"). 자막 `withCaption`(최근 3줄 `CAPTION_LIMIT`), 마이크 레벨 `micLevel`(RMS 의 제곱근 ×2.2, 0~1 — 작은 말소리도 보이게)
- `web/src/useAssistantLive.ts` — 음소거 `isMuted`(듣기 엔진 `isActive` 에서 뺀다 — 끼어들기도 하지 않는다. 끄면 풀린다), 끼어들기 `canInterrupt`(읽는 중 마이크를 높은 문턱으로 열었다 → voice-live.md "끼어들기"), 따라가기 `isFollowing`(기본 켬, 페이지 메모리에만), 자막 `captions`(보낸 말 You, 읽기 시작한 답·도중 말 — 카드에는 비서 이름으로 보인다. 끄면 비운다), 연출 `show`. **Live 가 켜져 있고 따라가기가 켜진 동안만 `EventSource('/api/assistant/live-follow')` 를 연다** — 서버가 연출을 기다릴지는 이 연결로 정한다. show-end 가 지금 show 의 것이면 카드 알림 줄에 `showEndText`. 알림 줄(`detail`)은 하나이고 보통 6초 뒤 사라지며, 답을 소리로 못 낸 이유·기기 음성으로 넘어감(`untilSpeech`)은 다음 말을 시작할 때까지 남는다 (문구 → voice-live.md "소리로 못 낸 이유"). `voiceLiveInput.ts` 의 `levelRef`(pcm 조각마다 `micLevel`)를 `listen.levelRef` 로 그대로 넘긴다
- `web/src/AssistantCard.tsx` — **비서 카드**: 얼굴·이름 하나에 통화 구역과 PC 조작 구역, 접기, 끊기/Stop 버튼(`StopButton`, 전체보기와 같이 쓴다). `web/src/LiveCall.tsx` — 헤더 Live 버튼 `LiveButton`(모양 → voice-live.md "켜기", title 켜짐 "… · Click to end")과 통화 구역 조각(`useCallView`·`CallStage`·`Wave`·`CallCaptions`·`CallNote`·`CallActions`), 크게 보기 창 안의 통화 줄 `CallStrip`. `web/src/LiveTyping.tsx` — 대화 탭 입력칸 위 연출 (40ms 마다 `showStageAt`)
- `server/src/assistantInterrupt.ts` — 끊기의 순수 부분 (`assistantInterrupt.test.ts`): 멈출 때까지 중지 되풀이 `interruptUntilStopped`, 끊은 뒤 첫 말에 붙는 글 `INTERRUPTED_NOTE`
- `web/src/CornerCards.tsx` — 비서 카드(Live 가 꺼진 이유만 남은 작은 카드 `.live-call.ended` 도)가 뜨는 자리 `.corner-cards`. 데스크톱은 style.css 만 쓰고, 폰은 카드가 있는 동안 잰 자리(`useCardArea.ts` → reminders.md)를 인라인으로 넣고 덮은 높이를 뒤 화면에 알린다. 접기 버튼 `CornerToggle`·`tapToFold` 도 여기 (아래 "카드 모양" 의 폰)
- `App.tsx` — 카드를 `<main>` 앞에 그리고 비서 머리 그림(`headImageUrl`, 비서 인물이면 그 전용 머리 판 `headArtOf`)을 얼굴로, 고른 인물의 이름(`assistantNameOf`)을 `name` 으로 준다(그림을 못 읽으면 로고). 새 show id 가 오면 따라가기 켬 + Files 탭에 저장 안 한 편집 없음(`hasUnsavedEdit`) + 그 세션이 목록에 있을 때 `selectSessionRef.current(id)` + 대화 탭. `Chat` → `Composer` 로 그 세션의 show 만 `liveTyping` 으로 넘긴다. 연출 중인 예약 메시지는 대화 탭 예약 띠에서 뺀다 (같은 글이 두 번 보이지 않게)

## 흐름 (`sendNowWithShow`)

1. `decide()`(= `sendDecision`, 지금 보낼 수 있는지)가 send 이고 **따라가는 연결이 있을 때만** 연출 시간을 잡는다. 아니면 지금처럼 바로(지연 0).
2. 예약 메시지를 **한 번만** 만든다 — 시각 = 지금 + 연출 시간 (연결이 없으면 지금). 그다음 `announce`(show id = 메시지 id).
3. 그 시각까지 잔다 (타이머가 일찍 깨면 남은 만큼 다시). **기다리는 동안 화면이 닫혀도 보내기는 그대로** — 메시지는 이미 있고 보내기는 서버(`scheduledSender`) 한 길뿐이라 잃거나 두 번 보내지 않는다. 기다리는 사이 사람이 Reminders 에서 지우면 removed.
4. 연출했으면 `decide()` 를 다시 본다 (기다린 사이 받는 세션이 승인 대기 등으로 바뀌었을 수 있다 — deferred 판정에 쓴다). `isTargetWorking`(훅 working) 이면 대기열로 들어간 것(isQueued).
5. `tick()` 으로 예약 보내기 회차를 돌리고 최대 25초 결과를 본다 (pending → deferred, sent, removed, 그 밖 `{ outcome: 상태, failure }` — 연출 전과 같은 응답). 연출했으면 `finish(id, outcome)`.

- **화면은 보이기만 한다.** 입력칸 글(사람이 쓰던 것)은 건드리지 않고 `.composer-field` 위를 덮었다 거둔다. 실제 입력은 서버의 예약 보내기 한 길(글 → 조용해지면 Enter → UserPromptSubmit 확인).
- **보낸 뒤 원래 보던 화면으로 돌아가지 않는다**: 사람은 지시가 들어간 것과 받는 세션이 일하기 시작하는 것을 보고 싶어 하고, 돌아가면 그 결과를 놓친다. 또 연달아 지시하면 화면이 왔다 갔다 한다. 따라가기를 끄면 화면은 그대로다.
- 따라가기를 켜 둔 화면이 여럿이면(PC·폰) 모두 같은 연출을 받고 서버는 한 번만 기다린다.
- 예약 보내기(`at` 있음)는 연출하지 않는다.

## 끊기 (카드·전체보기의 Interrupt)

- **보이는 때**: 비서의 표시 상태가 working 일 때만(`canStopTurn`. 승인·질문 대기·Hand over 인계 중은 아니다), Live 가 꺼져 있어도. 그 자리에 working 이 아니고 PC 조작(모드)만 켜져 있으면 [Stop](PC 조작만 끝낸다 → screen-control.md), 둘 다 아니면 없다. 헤더·입력 상자에는 두지 않는다
- **화면** (`useAssistantLive` `interrupt`): 읽기를 멈추고 `interrupt` 이벤트로 바로 listening(waking·off 는 그대로), 끊기 전에 줄에 서서 아직 안 친 말은 버리고, `POST /api/assistant/interrupt` 를 **입력 줄(`enqueueInput`)에 세운다** — 치던 말의 Enter 뒤, 끊은 다음 한 말 앞. 응답 전에는 비서가 아직 바쁘다는 상태를 무시한다. 결과 알림 "Interrupted · Say what to do next"(Live 켜짐), 못 멈췄으면 오류 줄이고 아직 바쁘면 working 으로 돌아간다
- **서버** (`POST /api/assistant/interrupt`, 본문 `{ keepMode?: true }` 는 전체보기만 보낸다, 응답은 `/interrupt` 와 같은 꼴): ① 기다리던 확인을 버린다(`ConfirmGate.drop`) ② 비서의 지금 보내기 중 아직 치기 시작하지 않은 것(연출 중)을 지운다 → 비서는 removed 를 받고 대상 세션은 입력을 받지 않는다. 이미 치는 중이면 그대로 보내진다 ③ 기존 `interruptRoute` 를 부른다 — PC 조작을 멈추고 모드도 끄고(`keepMode` 면 모드는 남기고 사람의 새 말을 기다린다 → screen-control.md "멈춘 뒤에는". 둘 다 409 여도) Esc 한 번 ④ `continued`(대기하던 말로 다음 차례가 시작됨)면 멈출 때까지 되풀이(300ms 간격, 최대 5번)
- **대기하던 말은 버린다**: 남기면 Claude Code 가 그것부터 해서 새 지시가 밀린다. 대기 취소(↑)로 먼저 비우지 않는 것은 그 길이 mod 와 최대 10초를 기다려서다. 대화에는 중지된 말로 남는다
- **승인·질문 대기에는 키를 보내지 않는다** (409. Esc 는 거절, 글+Enter 는 승인이 될 수 있다). 그때 이 API 가 불려도 ①~③의 PC 조작 멈춤까지는 한다
- **끊은 뒤 첫 사람 말**에 `INTERRUPTED_NOTE` 가 `additionalContext` 로 한 번 붙는다 (앞의 일을 이어 하지 말고 이번 말만. 비서 지침이 아니라 훅 응답이라 이미 떠 있는 비서에도 닿는다). 그 말이 올 때까지 최대 60초(`REPORT_HOLD_MS`)는 자동 보고(→ assistant-tools.md)를 붙잡는다 — 먼저 들어가면 새 말이 그 뒤로 밀린다
- 말로 끊기("멈춰")는 없다

## 카드 모양 (`AssistantCard.tsx`, 새 색 변수 없음)

- **카드 하나**: 통화 중이거나 보일 PC 조작이 있으면 뜬다. 하나만 켜져 있으면 그 구역만 있는 같은 카드라 켜고 끌 때 얼굴·테두리·자리가 그대로다. 방울 얼굴·움직임(`.screen-control`·`.sc-*`)은 screen-control.md "모양"·"움직임". 통화 없이 뜰 때와 카드가 처음 뜰 때만 솟는다(`.appear`)
- 위에서부터: 머리(얼굴 · 이름 · 통화 중이면 단계, 아니면 PC 조작 제목·시간 · 파형) → 자막 → 알림 줄 → (통화 중이면 선과 "Controlling this PC · 0:42" 줄) PC 조작 구역 → [Details] … [Interrupt 또는 Stop] → 통화 버튼 줄
- **같은 말을 두 번 보이지 않는다**: PC 조작 구역에 내 말·비서의 대답이 있으면 자막은 듣는 중 부분 자막만
- 단계(`--accent-text`, 쉬면 `--muted`, 지시 중 `--relay-text`, `role=status`) · 파형 7막대(mic = `--red` 막대를 rAF 로 levelRef 높이, speak = `--accent` CSS 출렁임 — TTS 레벨은 얻지 못한다, rest = `--line-strong` 낮게) · 얼굴 고리(읽는 중 `--accent` 가 퍼지고 내 말을 들으면 `--red`). **이 PC 화면에서 PC 조작이 acting 이면 파형·고리를 멈춘다** (`settle` → screen-control.md)
- 지시 중: `--relay-bg` 상자 "<비서 이름> → **Andrew** · Instructing" + 지시 글 2줄. 자막: 최근 3줄 You(`--muted`)·비서 이름(`--accent-text`) + 부분 자막(흐리게), 줄마다 2줄 말줄임. 알림 줄 `--muted`·오류 `--error`(`role=alert`)
- Interrupt 와 통화 중의 Stop 은 옅은 빨강(`--red-soft` 면·`--error` 글자, 네모 아이콘) — 통화 끊기(`--red-fill` 알약)와 헷갈리지 않게. 누르는 동안 "Interrupting…"
- 통화 버튼 줄(통화 중에만): 음소거(켜면 `--red-fill`, aria-pressed, aria-label "Mute microphone") · 따라가기(켜면 `--accent-soft`, aria-label "Follow the assistant", title "Follow: on · Opens the session the assistant instructs"/"Follow: off · Stay on this screen") · PC 조작 모드(→ screen-control.md "모드 버튼") · 읽는 중 [Skip](title "Stop reading (Esc)") · 오른쪽 끝 통화 끊기(aria-label "End Live"). Live 가 꺼진 뒤 이유가 남았고 PC 조작도 없으면 알림 한 줄짜리 작은 카드
- **데스크톱**: `.corner-cards` 는 `position: fixed` 왼쪽 아래(상태 표시줄 22px 위 12px), 폭 320px, z-index 7 (상태 표시줄 위 창·모달(8·10)이 덮는다). **오른쪽 아래가 아닌 이유**: 그 자리가 패널 입력 상자·보내기 버튼이고 연출도 거기서 보인다. 뒤 화면은 그대로 보이고 눌린다
- **PC 화면 크게 보기 안**: 창이 카드를 덮으므로 통화 중이면 통화 줄 `CallStrip`(단계·파형·자막·버튼, 같은 `live`)을, 아래 줄에 같은 Interrupt/Stop 을 그린다
- **폰**(768 블록): 화면 위에 겹쳐 뜨고 자리를 차지하지 않는다. 칸은 머리·탭 줄·검색 막대 아래부터 입력 상자(목록은 상태 표시줄, 터미널 탭은 키 줄) 위까지이고 카드는 **그 아래 끝에 붙는다**. 키보드로 입력 상자가 올라오면 같이 올라가고, 입력칸 연출(`.live-typing`)이 입력 상자 위로 자라면 그 위로 비킨다. z-index 4 라 ⋯ 메뉴·검색 막대(5)가 위에 온다. 카드 밖은 `pointer-events: none` 이라 뒤 화면이 받는다. 버튼 44px
  - **기본은 접힌 한 줄(52px)**: 이름 · 한 줄(`cardLine`: 조작 중이면 하는 일, 아니면 통화 단계, 통화가 없으면 조작 카드의 요약) + ⌃ · Interrupt 또는 Stop · 음소거 · 통화 끊기. 이 셋은 급할 때 한 번에 눌러야 해서 남기고, 따라가기·모드·Skip·Details·×(통화 중)는 펼쳐야 나온다. 통화 중이면 버튼이 넷이라 Interrupt/Stop 은 네모만(이름은 aria-label), 통화가 없으면 글자까지. 알림·오류 줄이 있으면 그동안만 그 아래 한 줄이 는다. 카드를 탭하면(`tapToFold`, 다른 버튼과 카드가 연 창 안은 빼고) 펼쳐지고 다시 탭하면 접힌다. 카드가 사라지면 다음은 접힌 채 시작한다
  - 높이 520px 이하가 되면(키보드가 열림, `SHORT_QUERY`) 접는다. 그래도 넘치면 `.corner-cards` 안에서 스크롤한다
  - **마지막 글을 가리지 않는다**: 덮은 높이 `--corner-inset`(`.app[data-corner-inset]`)만큼 뒤 스크롤 칸(목록·대화·Files 탭, style.css 의 목록)의 아래 여백을 늘리고, 대화의 ↓·원 버튼 묶음도 그만큼 올린다. 대화 맨 아래를 보고 있었으면(40px 안) 붙은 채로 내려가고, 위를 읽고 있었으면 보던 자리가 그대로다 (`setInset`). 높이 520px 이하면 원 버튼은 한 줄로, ↓ 는 왼쪽 끝으로 간다
  - 터미널은 입력 줄이 맨 아래라 접힌 카드 높이(`--corner-rest`)만큼 줄을 줄인다 — 카드가 뜨고 사라질 때 pty 크기가 바뀐다. 펼쳐도 더 줄이지 않아 펼친 동안은 아래 몇 줄이 가린다
- 입력칸 연출 `.live-typing`: `--relay-bg`·`--relay-line` 테두리, 위에 "<show.fromName> is typing"/"<show.fromName> · Sending…"(`--relay-text`), 글 + 깜박이는 caret. 아래에 붙어 위로 자란다(8줄까지). opening 단계에는 안 보인다 (패널이 열리는 중).
- reduced-motion: 고리·출렁임·caret 애니메이션 없음 (speak 막대는 중간 높이로 멈춤).

## 전체보기 (폰의 Full screen)

폰에서 PC 화면을 가득 보면서 시키는 화면. **Live 와 PC 조작 모드는 따로 켜고 끈다**(사람이 정한 것): Live 가 꺼져 있으면 글로, 켜져 있으면 말로 시킨다. `web/src/screenFull.ts` — 열고 닫기 `useScreenFull`과 순수 판정(`screenFull.test.ts`), `web/src/ScreenFullView.tsx` — 화면(`Modal` `.screen-full`). 그림·커서·핀은 PC 화면 크게 보기와 같은 조각이다(`ScreenStage`·`usePoint`·`screenHint` → screen-control.md "크게 보기"·"짚기"). 서버에 전용 API 는 없다.

- **버튼**: 펼친 카드에만. 통화 중이면 통화 버튼 줄의 모드 버튼 옆 네 모서리 아이콘, 아니면 [Details] 줄의 글자 "Full screen". 데스크톱·이 PC 화면(제 화면이 비친다)·모드를 모르는 옛 서버에는 없다
- **열기**: 모드도 조작도 없으면 모드를 켜고(거절이면 서버 문구를 `alertDialog` 로 보이고 열지 않는다). Live 는 켜지 않는다. 모드 밖의 조작 중이면 모드를 켜지 않고 연다 — 화면이 이미 오고 서버도 그때는 거절한다(그 조작이 끝나면 닫힌다)
- **글로 시키기** (Live 가 꺼져 있을 때, `TypeBar`): 그림을 덮지 않고 그 아래 한 줄(그래서 눌러도 핀이 놓이지 않는다), 세 줄까지 자란다. Enter(조합 중·Shift 는 빼고)나 ➤ 로 `live.sendText` → Live 의 말과 같은 `submitToAssistant`(`submitInput` 줄). 대화 탭과 달리 폰에서도 Enter 가 보내기다. 비서가 승인·질문을 기다리거나 근무 중이 아니면 보내지 않고 까닭을 알림 줄에 보인다(`typedTargetOf`). 일하는 중이면 Claude Code 대기열로 간다. 보내면 키보드를 내리고, 못 보낸 글은 입력칸에 돌려놓는다. 쓰던 글은 Live 를 켰다 꺼도 남는다. 자막 대신 PC 조작 상태의 `heard`·`said` 를 보이고(`typedTalk`), 소리로 듣지 않으므로 대답은 다섯 줄까지 — 더 긴 대답은 카드에서 본다
- **키보드**: 앱은 화면 높이가 줄고, 높이를 줄이지 않고 덮는 브라우저는 `visualViewport` 로 남은 자리에 맞춘다(`areaAboveKeyboard`). 남은 높이가 260px 이하면(`@container screen-full`) 팝업은 알림·오류만 남기고 입력칸은 두 줄까지
- **Live 버튼**: 버튼 띠의 헤더와 같은 `LiveButton`(`live.toggle`). 켜면 입력칸이 사라지고 음소거가 나온다. Live 를 쓸 수 없는 기기에는 없다
- **닫기**: ×·Esc·뒤로 가기가 모두 `history.back()` → popstate 한 길이다. 답을 읽는 중의 첫 Esc 는 읽기만 멈춘다. **전체보기가 켠 모드(같은 `modeId`)가 아직 켜져 있을 때만 끈다**(`shouldEndMode`. 끄면 하던 조작도 멈춘다). Live 는 그대로 둔다. 모드·조작이 끝나면(Stop·시간 초과·카드의 Interrupt) 보일 화면이 없어 함께 닫힌다. **전체보기의 Interrupt 는 모드를 남겨(`keepMode`) 닫히지 않는다** — 화면을 계속 보며 새로 시킨다. 끊기 요청이 끝나면 같은 자리에 Stop 이 나오므로 1초(`STOP_LOCK_MS`) 동안 흐리게 잠근다 — 한 번 더 눌러 모드가 꺼지며 닫히지 않게 (모드 밖의 조작 중에 열었거나 `keepMode` 를 모르는 옛 서버면 닫힌다). 연 채 새로고침하거나 앱을 끝내면 모드가 남는다(서버의 30분 제한이 끈다)
- **폰을 가로로 돌리면 768px 을 넘는다**: 그래서 스타일은 768 블록이 아니라 기본 자리에 있고, 열려 있는 동안 App 의 `isNarrow` 를 true 로 잡아 둔다 — 안 그러면 뒤에서 사무실을 띄우고 패널 기록을 되돌려 뒤로 가기가 어긋난다. 패널 기록 맞추기도 닫힐 때까지 쉰다
- **모양**: 바탕은 테마와 관계없이 `--scene-bg`. 팝업은 왼쪽 아래(통화 중이면 단계·파형과 내 말·답 마지막 한 줄씩 `latestCaptions`, 알림, 안내)이고 `pointer-events: none` 이라 가린 곳도 짚을 수 있다. 버튼 44px 은 가로에서 16:9 그림 오른쪽에 남는 띠에 들어간다 — × 는 위, Live·음소거·Interrupt/Stop 은 아래(잘못 누르지 않게). 확대 막대는 숨기고 핀치·두 번 탭만
- `screen.orientation.lock('landscape')` 는 되면 쓰고 거절·미지원이면 그대로 둔다. 전체 화면(`requestFullscreen`)은 쓰지 않는다 — `ZoomStage` 가 그때 손짓을 받지 않는다
- 열려 있는 동안 카드는 접힌 것으로 두어 그림을 두 번 받지 않고, 전환 효과·테두리 빛도 그리지 않는다

## 확인하지 못한 것

- 전체보기의 Interrupt(모드 남기기)는 시험 서버(임시 홈·가짜 pipe·가짜 도우미)와 headless 390×844, Live 가 꺼진 채로만 봤다. 통화 중에 끊고 바로 새로 말하는 것은 보지 못했다
- 전체보기의 글 입력칸은 가짜 서버 + headless(390×844·844×390·844×180, 라이트·다크)로만 봤다: 보내기 한 번, 조합 중 Enter, 승인 대기·실패, 핀, Live 켜고 끄기, 키보드가 덮는 브라우저는 `visualViewport` 값을 덮어서. 실제 폰의 화면 키보드(한글 조합 뒤 Enter 포함)·iOS Safari 의 자리는 보지 못했다
- 전체보기는 가짜 Live 훅·가짜 서버를 준 scratchpad 빌드로 headless 에서만 봤다 (390×844 → 844×390 은 iframe 크기를 바꿔 돌린 것처럼). 보지 못한 것: 실제 폰·안드로이드 앱의 회전과 뒤로 가기, 가로 고정이 되는 브라우저, 핀치, 실제 통화·실제 PC 화면, 연 채 비서가 다른 세션을 여는 경우
- 합친 카드는 가짜 Live 훅·가짜 PC 조작 상태를 준 scratchpad 빌드로 headless 데스크톱 1400·폰 390·360(라이트·다크, 접힘·펼침·크게 보기)에서만 봤다. 끊기는 시험 서버(임시 홈·가짜 pipe·가짜 화면 도우미)로 서버 흐름만 봤다: 차례 + PC 조작, 대기하던 말 둘, 승인 대기 409, 확인 대기, 연출 중, 끊은 뒤 첫 말의 문맥. **보지 못한 것**: 실제 claude 비서·실제 통화·실제 폰에서의 끊기(누른 뒤 듣기까지, 스피커 꼬리가 첫말로 들어오는지, 대기하던 말 여러 개에 Esc 를 되풀이할 때, 비서가 문맥대로 이어 하지 않는지), 통화 중 PC 조작이 시작되고 끝나는 순간의 움직임, 켜기 효과가 합친 카드로 모이는 모습, 다른 팔레트
- 단위 테스트(서버 9·화면 11)와 시험 서버(임시 홈·가짜 pipe·4831·whisper 18183, 빌드는 scratchpad 를 `PRAY_APP_WEB_DIST` 로)로만 확인했다: 가짜 호스트(비서·Andrew, 비서 `\r` 1초 뒤 jsonl 답, Andrew `\r` 에 UserPromptSubmit 훅), headless Chrome 가짜 마이크 wav + 가짜 `speechSynthesis` 로 Live 켜기 → Listening → Hearing you → Sent → working → Speaking → 음소거 → 비서 도구로 prepare·승낙 훅·confirm → 0.6초 안 Andrew 패널(대화 탭)이 열림 → 0.9초부터 한 글자씩 → Sending → 약 4.6초 뒤 `outcome: sent` · 카드 "Instruction sent to Andrew" · Andrew 대화에 지시 말풍선, 끊기 → 카드 사라짐. 데스크톱 라이트·다크, 폰 390. 폰에서 아래에 뜨는 자리와 접기·펼치기는 가짜 상태를 준 scratchpad 빌드로 headless 390·360(키보드 높이 400, 화면 높이를 줄였다 늘리기 포함)에서만 봤다. 다섯 번 돌려 Andrew 입력은 회마다 한 번. 콘솔 오류 없음.
- 보지 못한 것: 실제 폰·안드로이드 앱에서 아래에 뜬 카드(키보드가 화면 높이를 줄이지 않고 덮는 브라우저에서의 자리와 접기, 관성 스크롤 중 카드 높이가 바뀔 때, iOS Safari), 카드가 뜰 때 실제 pty 가 다시 그리는 모습, 실행 중인 서버·트레이 창·실제 claude 비서가 MCP 로 부르는 확인, 안드로이드 앱 WebView(카드·EventSource), 따라가는 화면이 여럿일 때, 연출 중 화면을 닫거나 사람이 직접 패널을 바꾸는 경우(단위 테스트로 보내기가 한 번인 것만), 연출 중 deferred·removed 의 카드 문구, 실제 마이크 레벨에서 파형이 보기 좋은지, reduced-motion.
