---
paths:
  - "server/src/liveShow*.ts"
  - "web/src/liveShow*.ts"
  - "web/src/callStage*.ts"
  - "web/src/LiveCall.tsx"
  - "web/src/CornerCards.tsx"
  - "web/src/LiveTyping.tsx"
  - "web/src/useAssistantLive.ts"
---

# Live 통화 카드·비서 지시 연출 (따라가기)

앱 전체 Live(→ voice-live.md "앱 전체 Live")를 **통화하는 느낌**으로 보이는 화면: 떠 있는 통화 카드(얼굴·단계·파형·자막·음소거·따라가기·끊기)와, 비서가 다른 세션에 지시를 보낼 때 그 세션을 열어 입력칸에 한 글자씩 치는 모습을 보인 뒤 보내는 연출. Live 의 단계·듣기·읽기·끄기 규칙은 voice-live.md, 비서 보내기(확인 2단계·`ConfirmGate`)는 assistant.md, 예약 보내기 엔진은 scheduled-messages.md. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

사람이 정한 것: 맨 위 띠(`LiveBand`)를 떠 있는 통화 카드로 바꾼다. 비서가 지시할 때 화면도 같이 넘어가 비서가 직접 지시하는 것을 눈으로 본다. Live 중에는 늘 따라간다(카드 토글, 기본 켬).

## 구조

- `server/src/liveShow.ts` — 보내기 연출 (순수·시계 주입, `liveShow.test.ts`). 시간 `showTiming(text)` = 열기 900ms(`SHOW_OPEN_MS`) + 치기 글자(코드 포인트)마다 35ms 를 500~3500ms 로 자름 + 보내기 직전 500ms, 합 최대 `SHOW_MAX_MS` 4.9초. `LiveShowHub` = 따라가는 화면 SSE 연결 모음(`add` → 지우기 함수, `followerCount`, `announce`(show 이벤트, 연결이 없으면 false), `finish`(show-end), `ping`. 쓰다 던지는 연결은 버린다). `sendNowWithShow(text, targetId, targetName, deps)` — 아래 "흐름"
- `server/src/index.ts` — `GET /api/assistant/live-follow`(SSE, `openSse`. 인증은 다른 `/api` 와 같다 — 다른 PC 화면도 따라간다. 이벤트 `show` `{ id, sessionId, targetName, fromName, text, openMs, typingMs, holdMs }`(fromName = 보내는 비서의 지금 이름 Amy·Pray, `sendNowWithShow(text, 대상 ID, 대상 이름, 비서 이름, deps)`. 화면 `parseLiveShow` 는 없으면 "Amy")·`show-end` `{ id, outcome }`, 15초 ping 은 전역 ping 타이머가 같이 보낸다). `POST /api/assistant/tools/sends/:confirmId/confirm` 의 지금 보내기가 `sendNowWithShow` 를 부른다 (targetName = 세션 이름, 없으면 자동 제목·ID 앞 8자리 — 역할은 넣지 않는다. 화면이 역할 칩을 따로 둔다)
- `web/src/liveShow.ts` — 화면 쪽 순수 (`liveShow.test.ts`): `parseLiveShow`(받은 시각을 붙인다 — 단계는 서버 시각이 아니라 받은 시각 기준)·`parseShowEnd`·`showStageAt(show, now)` → opening·typing(친 글, 코드 포인트 단위)·sending·done(보내기 직전 뒤 1.5초 `SHOW_SEND_GRACE_MS` 까지 sending)·`showDoneAt`·`showEndText(name, outcome)`(sent "Instruction sent to X", deferred "X is busy · Will send when it's free", removed "Instruction was removed before sending"(오류), 그 밖 "Couldn't send to X · Check Reminders"(오류))
- `web/src/callStage.ts` — 카드 단계 글자·파형 (`callStage.test.ts`): `callStageOf({ phase, listenState, isMuted, showStage, targetName, canInterrupt, canTalk })` → `{ label, wave: mic·speak·rest, isPaused }`. 연출 중이면 "Instructing <이름>", 그 밖 waking "Connecting · Starting the assistant…", 음소거 "Muted · Unmute to talk", 마이크 켜는 중 "Starting the microphone…", 말소리 "Listening · Hearing you"(mic), 받아쓰기 "Transcribing…", 듣기 "Listening"(mic), sent "Sent · Waiting for the assistant", working "Working · Talk to add more"(mic, 마이크가 열렸을 때 `canTalk`), 음소거·승인 대기로 닫혔으면 "Assistant is working"(도중 말을 읽는 중이면 "Speaking · Still working"(speak), 끼어들 수 있으면 "Speaking · Talk to interrupt" → voice-live.md "도중 말"), fetching "Getting the reply…"(도중 말을 아직 읽는 중이면 "Speaking". Stop 뒤 답 줄이 아직 안 적혔으면 다시 받는 최대 3초 동안도 이 글자 → voice-live.md "답 고르기"), reading "Speaking"(speak, 끼어들 수 있으면 `canInterrupt` 로 "Speaking · Talk to interrupt" → voice-live.md "끼어들기"). 자막 `withCaption`(최근 3줄 `CAPTION_LIMIT`), 마이크 레벨 `micLevel`(RMS 의 제곱근 ×2.2, 0~1 — 작은 말소리도 보이게)
- `web/src/useAssistantLive.ts` — 음소거 `isMuted`(듣기 엔진 `isActive` 에서 뺀다 — 끼어들기도 하지 않는다. 끄면 풀린다), 끼어들기 `canInterrupt`(읽는 중 마이크를 높은 문턱으로 열었다 → voice-live.md "끼어들기"), 따라가기 `isFollowing`(기본 켬, 페이지 메모리에만), 자막 `captions`(보낸 말 You, 읽기 시작한 답·도중 말 — 카드에는 비서 이름으로 보인다. 끄면 비운다), 연출 `show`. **Live 가 켜져 있고 따라가기가 켜진 동안만 `EventSource('/api/assistant/live-follow')` 를 연다** — 서버가 연출을 기다릴지는 이 연결로 정한다. show-end 가 지금 show 의 것이면 카드 알림 줄에 `showEndText`. 알림 줄(`detail`)은 하나이고 보통 6초 뒤 사라지며, 답을 소리로 못 낸 이유·기기 음성으로 넘어감(`untilSpeech`)은 다음 말을 시작할 때까지 남는다 (문구 → voice-live.md "소리로 못 낸 이유"). `voiceLiveInput.ts` 의 `levelRef`(pcm 조각마다 `micLevel`)를 `listen.levelRef` 로 그대로 넘긴다
- `web/src/LiveCall.tsx` — 헤더 Live 버튼 `LiveButton`(모양 → voice-live.md "켜기", title 켜짐 "… · Click to end")과 통화 카드 `LiveCall`. `web/src/LiveTyping.tsx` — 대화 탭 입력칸 위 연출 (40ms 마다 `showStageAt`)
- `web/src/CornerCards.tsx` — 통화 카드와 PC 조작 카드가 쌓이는 자리 `.corner-cards`. 데스크톱은 style.css 만 쓰고, 폰은 카드가 있는 동안 잰 자리(`useCardArea.ts` → reminders.md)를 인라인으로 넣고 덮은 높이를 뒤 화면에 알린다. 두 카드가 같이 쓰는 접기 버튼 `CornerToggle`·`tapToFold` 도 여기 (아래 "카드 모양" 의 폰)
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

## 카드 모양 (`.live-call*`, 새 색 변수 없음)

- **데스크톱**: 자리는 감싸는 `.corner-cards`(PC 조작 카드가 뜨면 그 아래로 쌓인다 → screen-control.md)가 정한다 — `position: fixed` 왼쪽 아래(상태 표시줄 22px 위 12px), 폭 320px, z-index 7 (상태 표시줄 위 창·모달(8·10)이 덮는다), `--panel` 바탕·`--radius-xl`·`--shadow-pop`. **오른쪽 아래가 아닌 이유**: 그 자리가 패널 입력 상자·보내기 버튼이고 연출도 거기서 보인다. 뒤 화면은 그대로 보이고 눌린다.
- **PC 조작 크게 보기 안**: 창이 카드를 덮으므로 통화 중이면 같은 `LiveCall` 을 그 창 안에도 그린다 (`.screen-viewer .live-call`, 같은 `live` 를 받아 통화는 하나다 → screen-control.md "크게 보기")
- **폰**(768 블록): 화면 위에 겹쳐 뜨고 자리를 차지하지 않는다. 칸은 머리·탭 줄·검색 막대 아래부터 입력 상자(목록은 상태 표시줄, 터미널 탭은 키 줄) 위까지이고 카드는 **그 아래 끝에 붙는다**. 키보드로 입력 상자가 올라오면 같이 올라가고, 입력칸 연출(`.live-typing`)이 입력 상자 위로 자라면 그 위로 비킨다. z-index 4 라 ⋯ 메뉴·검색 막대(5)가 위에 온다. 카드 밖은 `pointer-events: none` 이라 뒤 화면이 받는다. 버튼 44px.
  - **기본은 접힌 한 줄(52px)**: 이름·단계 + ⌃ · 음소거 · 끊기. 알림·오류 줄이 있으면 그동안만 그 아래 한 줄이 는다. 카드를 탭하면(`tapToFold`, 다른 버튼과 카드가 연 창 안은 빼고) 얼굴·파형·자막(마지막 2줄, 지시 중에는 지시 글)·따라가기·PC 조작 모드·Skip 이 펼쳐지고 다시 탭하면 접힌다. 단계가 바뀌어도 그대로이고, 카드가 사라지면 다음은 접힌 채 시작한다.
  - PC 조작 카드와 **한 번에 하나만 펼친다** (App 의 `expandedCard`). 높이 520px 이하가 되면(키보드가 열림, `SHORT_QUERY`) 접는다. 그래도 넘치면 `.corner-cards` 안에서 스크롤한다.
  - **마지막 글을 가리지 않는다**: 덮은 높이 `--corner-inset`(`.app[data-corner-inset]`)만큼 뒤 스크롤 칸(목록·대화·Files 탭, style.css 의 목록)의 아래 여백을 늘리고, 대화의 ↓·원 버튼 묶음도 그만큼 올린다. 대화 맨 아래를 보고 있었으면(40px 안) 붙은 채로 내려가고, 위를 읽고 있었으면 보던 자리가 그대로다 (`setInset`). 높이 520px 이하면 원 버튼은 한 줄로, ↓ 는 왼쪽 끝으로 간다.
  - 터미널은 입력 줄이 맨 아래라 접힌 카드 높이(`--corner-rest`)만큼 줄을 줄인다 — 카드가 뜨고 사라질 때 pty 크기가 바뀐다. 펼쳐도 더 줄이지 않아 펼친 동안은 아래 몇 줄이 가린다.
- 위 줄: 얼굴 44px 원(`--accent-soft`, 머리 그림 pixelated, 읽는 중 `--accent` 고리가 퍼지고 내 말을 들으면 `--red` 고리) · 비서 이름(`name`, Amy·Pray) · 단계(`--accent-text`, 쉬면 `--muted`, 지시 중 `--relay-text`, `role=status`) · 파형 7막대(mic = `--red` 막대를 rAF 로 levelRef 높이, speak = `--accent` CSS 출렁임 — TTS 레벨은 얻지 못한다, rest = `--line-strong` 낮게).
- 지시 중: `--relay-bg` 상자 "<비서 이름> → **Andrew** · Instructing" + 지시 글 2줄 (대화의 지시 말풍선 색).
- 자막: 최근 3줄 You(`--muted`)·비서 이름(`--accent-text`) + 듣는 중 부분 자막(흐리게), 줄마다 2줄 말줄임. 알림 줄 `--muted`·오류 `--error`(`role=alert`).
- 버튼: 음소거(켜면 `--red-fill`, aria-pressed, aria-label "Mute microphone") · 따라가기(켜면 `--accent-soft`, aria-label "Follow the assistant", title "Follow: on · Opens the session the assistant instructs"/"Follow: off · Stay on this screen") · PC 조작 모드(켜면 `--accent-soft`, 서버가 모드를 알 때만 → screen-control.md "모드 버튼") · 읽는 중(도중 말 포함, `isReading`) [Skip](title "Stop reading (Esc)") · 오른쪽 끝 끊기(`--red-fill` 알약, aria-label "End Live"). Live 가 꺼진 뒤 이유가 남았으면 알림 한 줄짜리 작은 카드.
- 입력칸 연출 `.live-typing`: `--relay-bg`·`--relay-line` 테두리, 위에 "<show.fromName> is typing"/"<show.fromName> · Sending…"(`--relay-text`), 글 + 깜박이는 caret. 아래에 붙어 위로 자란다(8줄까지). opening 단계에는 안 보인다 (패널이 열리는 중).
- reduced-motion: 고리·출렁임·caret 애니메이션 없음 (speak 막대는 중간 높이로 멈춤).

## 확인하지 못한 것

- 단위 테스트(서버 9·화면 11)와 시험 서버(임시 홈·가짜 pipe·4831·whisper 18183, 빌드는 scratchpad 를 `PRAY_APP_WEB_DIST` 로)로만 확인했다: 가짜 호스트(비서·Andrew, 비서 `\r` 1초 뒤 jsonl 답, Andrew `\r` 에 UserPromptSubmit 훅), headless Chrome 가짜 마이크 wav + 가짜 `speechSynthesis` 로 Live 켜기 → Listening → Hearing you → Sent → working → Speaking → 음소거 → 비서 도구로 prepare·승낙 훅·confirm → 0.6초 안 Andrew 패널(대화 탭)이 열림 → 0.9초부터 한 글자씩 → Sending → 약 4.6초 뒤 `outcome: sent` · 카드 "Instruction sent to Andrew" · Andrew 대화에 지시 말풍선, 끊기 → 카드 사라짐. 데스크톱 라이트·다크, 폰 390. 폰에서 아래에 뜨는 자리와 접기·펼치기는 가짜 상태를 준 scratchpad 빌드로 headless 390·360(키보드 높이 400, 화면 높이를 줄였다 늘리기 포함)에서만 봤다. 다섯 번 돌려 Andrew 입력은 회마다 한 번. 콘솔 오류 없음.
- 보지 못한 것: 실제 폰·안드로이드 앱에서 아래에 뜬 카드(키보드가 화면 높이를 줄이지 않고 덮는 브라우저에서의 자리와 접기, 관성 스크롤 중 카드 높이가 바뀔 때, iOS Safari), 카드가 뜰 때 실제 pty 가 다시 그리는 모습, 실행 중인 서버·트레이 창·실제 claude 비서가 MCP 로 부르는 확인, 안드로이드 앱 WebView(카드·EventSource), 따라가는 화면이 여럿일 때, 연출 중 화면을 닫거나 사람이 직접 패널을 바꾸는 경우(단위 테스트로 보내기가 한 번인 것만), 연출 중 deferred·removed 의 카드 문구, 실제 마이크 레벨에서 파형이 보기 좋은지, reduced-motion.
