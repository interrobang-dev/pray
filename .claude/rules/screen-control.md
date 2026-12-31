---
paths:
  - "server/src/screenAction*.ts"
  - "server/src/screenControl*.ts"
  - "server/src/screenHelper*.ts"
  - "server/src/screenLive*.ts"
  - "server/src/screenLog*.ts"
  - "server/src/screenTalk*.ts"
  - "desktop/src/screenControl*.ts"
  - "server/src/assistantPrompt.ts"
  - "mcp/src/assistantServer.ts"
  - "web/src/screenControl*.ts"
  - "web/src/screenFrame*.ts"
  - "web/src/ScreenControlCard.tsx"
  - "web/src/AssistantCard.tsx"
  - "web/src/ScreenControlMode.tsx"
---

# PC 조작 (Screen control)

사람이 말·글로 시키면 비서 세션(→ assistant.md)이 이 PC 화면을 그림으로 보면서 마우스·키보드를 대신 조작한다. 두뇌는 비서 claude 이고 다른 모델·외부 API 를 쓰지 않는다. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

사용자가 정한 것: 범위는 이 PC 전체(어떤 앱이든). 폰에서 시켜도 된다 — 다른 기기에는 지금 하는 일 요약과 이 PC 의 지금 화면을 이어서 보이고(끄는 설정은 없다), 화면의 한 곳을 짚은 채 말로 시킬 수 있다. 사람 확인은 지시 하나를 시작할 때 한 번, 조작 중에는 확인 없이, 사람이 언제든 멈춘다. **PC 조작 모드**를 켜 두면 켠 것이 승낙이라 지시마다 확인하지 않는다 (되돌리기 어려운 동작 앞에서 묻는 것은 그대로). 켜는 길은 둘 — 말·글(비서 도구, 확인 한 번)과 화면 버튼(확인 없음). 마우스를 움직이면 하던 조작만 멈추고 모드는 남고, Stop·트레이 단축키·"모드 종료" 라는 말은 모드까지 끈다.

사람에게 보이는 곳은 웹 카드(아래 "웹 화면")와 트레이 표시(`desktop/src`)다.

다른 파일에 있는 항목:
- 확인 2단계 `ConfirmGate`·비서 도구 미들웨어(이 PC + 토큰)·지침이 언제부터 적용되는지 → assistant.md, `prepareConfirm`·`confirmOrReject` → assistant-tools.md
- 시험 서버 띄우는 법 → testing.md
- 카드 창 공통(`cardWindow.ts` — 포커스 안 뺏기·버려진 클릭) → notifications.md, 사람 활동 판정(`pcActivity.ts`) → host.md

## 구조

- `server/src/screenAction.ts` — 순수 (`screenAction.test.ts`): 그림 크기 `shotSizeOf`, 좌표 환산 `toScreenPoint`·`toShotPoint`, 넘겨받기 `isTakenOver`(4px `TAKEOVER_TOLERANCE_PX`), 동작 검증 `parseScreenActions`(한 동작·묶음)·`parseScreenAction`·`parseKeys`·`parseLine`, 여는 것 검증 `parseOpenTarget`·앱 이름 맞추기 `matchStartApp`·`resolveApps`, 확대 영역 `parseRegion`·`toScreenRegion`, 짚은 자리 `parsePointed`(0~1 비율)·`pointedPixel`, 동작 → 입력 묶음 `inputStepsOf`(`InputStep`)
- `server/src/screenHelper.ts` — `ScreenDriver`(position·shot(영역을 주면 그 부분만)·probe(320×180 으로 줄인 화면의 해시)·input·apps(시작 메뉴 앱 목록)·open·close. 시험은 가짜로 바꾼다)와 실제 구현 `openScreenHelper`: `powershell.exe`(5.1)가 `Add-Type` 으로 C#(파일 안 `HELPER_SOURCE`, C# 5 문법만)을 컴파일해 stdin·stdout 한 줄씩 주고받는다 (줄 꼴은 파일 머리). 조작 하나 동안만 떠 있고 stdin 이 닫히면 스스로 끝난다. 연속 화면은 같은 소스의 다른 프로세스를 쓴다 (`LiveDriver` 의 `live` — 한 번 찍어 줄인 그림의 해시가 아는 것과 같으면 해시만, 다르면 JPEG 까지). 소스는 env `PRAY_SCREEN_SOURCE` 로 넘긴다 (명령줄 따옴표 이스케이프를 피하고, 설치판에 파일을 더 싣지 않는다). 도우미가 연 앱이 환경변수를 물려받으므로 `helperEnv` 가 `PRAY_*`·`CLAUDE*`·`ELECTRON_*` 를 뺀다 (설치판 서버의 `ELECTRON_RUN_AS_NODE` 가 새면 VS Code 같은 Electron 앱이 창 없이 node 로 돈다). C# 은 가짜 드라이버 테스트가 컴파일하지 않으니 고치면 실제 도우미를 띄워 본다. 오류는 요청 하나 실패 `ScreenRequestError`, 도우미가 죽음 `ScreenHelperGoneError`
- `server/src/screenControl.ts` — `ScreenControl`(상태·진행, 서버 메모리): `checkStart`·`start`·`look`·`act`·`finish`·`stop(reason)`·`tick`(500ms마다 index 가 부른다)·모드 `turnOnMode`·`turnOffMode`(비서가 끔)·`noteHumanPrompt`·카드의 대화 `hear`(사람 말)·`say`(비서 말)·짚은 자리 `setPoint`·`takePoint`(비서에게 줄 문구를 만들고 지운다). 거절은 `ScreenRefusal`(status·code·한국어 문구). 테스트 `screenControl.test.ts`
- `server/src/screenLive.ts` — `ScreenLive`(연속 화면, `screenLive.test.ts`): `frame()`·`screen`(마지막에 찍은 화면 크기)·`tick()`(보는 요청이 없으면 도우미를 닫음)·`close()`, 크기 `liveSizeOf`. 아래 핵심 개념 "연속 화면"
- `server/src/screenLog.ts` — 조작 로그 한 줄의 꼴 `ScreenLogEntry` 와 덧붙이기 `appendScreenLog` (아래 핵심 개념 "조작 로그")
- `server/src/screenTalk.ts` — 순수 (`screenTalk.test.ts`): 마크다운 → 카드에 보일 글 `talkText`(2,000자 `MAX_TALK`. 웹 `speakableText` 와 같은 뜻이지만 눈으로 보는 글이라 긴 인라인 코드·경로를 줄이지 않는다), 기준 시각 뒤 비서의 마지막 말 `lastSaidOf`
- `server/src/index.ts` 의 "PC 조작" 절 — 아래 API, SSE, 비서 jsonl 이 바뀌면 `said` 를 읽는 `refreshScreenSaid`, `screenControlSessionId`(조작을 시작했거나 모드가 묶인 비서 세션)
- `mcp/src/assistantServer.ts` — 도구 8개. 그림은 MCP image 블록(`screenContent`)

## 도구와 흐름

`assistant_prepare_screen_control { goal }` → readBack 을 읽고 묻고 차례 끝 → 사람 승낙 → `assistant_confirm_screen_control { confirmId }` → `assistant_screen_look` → `assistant_screen_act`(되풀이, 결과에 동작 뒤 그림) → `assistant_screen_finish { summary }`.

모드 켜기: `assistant_prepare_screen_mode` → readBack 을 읽고 차례 끝 → 사람 승낙 → `assistant_confirm_screen_mode { confirmId }`. 끄기: `assistant_end_screen_mode`(확인 없음 — 안전한 쪽이라). **모드 중 `assistant_prepare_screen_control` 은 confirmId 대신 `outcome: started` 를 주고 바로 시작한다** — 버튼으로 켠 모드도 비서는 이 응답으로 안다 (비서 입력에 글을 넣지 않는다). look·act·finish 는 같고 finish 뒤에도 모드는 켜져 있다.

`look` 칸: `region { x, y, width, height }`(없으면 전체. 가로·세로 10 이상). `act` 칸: `note`(필수, 1~120자. 묶음이어도 하나)와, 한 동작이면 `action`(click·double_click·right_click·move·drag·scroll·type·key·wait·open)과 그 칸, 묶음이면 `actions`(같은 칸을 가진 동작 1~5개, `MAX_ACTIONS`). 둘을 같이 쓰면 거절. 동작의 칸: `x`·`y`·`toX`·`toY`·`direction`·`amount`(1~20, 기본 3)·`text`(1~2,000자)·`keys`("ctrl+s")·`ms`(최대 10,000)·open 은 `app`(1~100자)과 `url`(http·https, 인코딩한 뒤 2,000자까지) 중 하나만. 보기·동작 결과: 그림 + `{ cursor, activeWindow, imageSize }`.

## API

비서 전용 (`/api/assistant/tools/*`, 이 PC + 토큰, 문구 한국어). 거절은 `{ message, code }`: 400 `invalid`, 409 `not-started`·`stopped`·`busy`·`active`·`screen-changed`·`blocked`, 게이트 거절은 다른 확인과 같다. open 의 못 맞춘 이름·틀린 주소는 `invalid`, 여는 데 실패하면 `blocked`.
- `POST screen-control` `{ goal }` → prepare 응답, `POST screen-control/:confirmId/confirm` → `{ outcome: started, goal, note }`. 모드 중이면 앞의 것이 바로 `{ outcome: started, goal, note }`
- `POST screen-mode` → prepare 응답 또는 `{ outcome: already-on, note }`, `POST screen-mode/:confirmId/confirm` → `{ outcome: on, note }`(켤 수 있는지 다시 본다), `DELETE screen-mode` → `{ outcome: off·not-on, note }`(off 면 하던 조작도 멈춘다. 모드가 아닌 조작은 건드리지 않는다). 못 켜면 409 `not-running`·`blocked`·`active`
- `POST screen/look` `{ region? }` → `{ image: { data, mimeType, width, height }, cursor, activeWindow }`(확대면 + `region`·보기 전용이라는 `note`), `POST screen/act` → 같은 꼴 + `outcome: done`(화면만 못 찍었으면 `image: null` + note. 묶음이 도중에 막히면 200 `outcome: partial` + `doneCount`·`totalCount`·`reason`·`note`), `POST screen/finish` `{ summary }` → `{ outcome: finished }`

화면·트레이용 (인증은 다른 `/api` 와 같다 — 로그인한 폰도 된다):
- `GET /api/screen-control` → 상태 (no-store)
- `GET /api/screen-control/frame` → 이 PC 의 지금 화면 한 장(`image/jpeg`, no-store, `ETag`). `If-None-Match` 가 지금 화면과 같으면 304. 200·304 모두 마우스 커서 자리를 `X-Screen-Cursor: 0.4312,0.2210`(전체 화면의 0~1 비율)으로 싣는다. 커서가 주 모니터 밖이면 이 머리가 없다. 404: 카드가 없음(모드도 조작도 아님), 503 "Couldn't capture the screen". 이 PC 요청에도 준다 (화면이 안 쓸 뿐)
- `POST /api/screen-control/point` `{ x, y }`(화면 전체에서의 비율 0~1) → `{ state }`. 400 "Expected { x, y } between 0 and 1", 409 "The screen isn't being shown"(카드가 없거나 아직 한 번도 안 찍음). `DELETE` 같은 경로 → 지우고 `{ state }`, 없어도 200
- `POST /api/screen-control/mode` (본문 없음) → `{ isOn: true, state }`. 이미 켜져 있으면 그대로 200. 409: "The assistant isn't running"(호스트 목록에 비서가 없음)·"This PC is locked"·"PC control is already running"(모드 아닌 조작이 진행 중)
- `POST /api/screen-control/stop` (본문 없음) → `{ isStopped, state }`. 하던 조작을 멈추고 모드도 끈다. 둘 다 없으면 `isStopped: false` 로 200
- 전역 SSE `/api/events` 의 `screen-control` = 상태 전체. 붙을 때 한 번, 바뀔 때마다

상태 `ScreenControlState`: `{ id, status: idle·active·finished·stopped, phase: thinking·acting·null, goal, startedAt, endedAt, notes: [{ at, text }](최근 50개), summary, stopReason: user·mouse·timeout·assistant·error·null, message, isMode, modeId, modeStartedAt, modeEndedAt, modeEndReason: user·assistant·timeout·error·null, heard: { at, text }·null, said: { at, text }·null, point: { x, y, at }·null }`. `point` 는 아래 핵심 개념 "짚은 자리", `heard`·`said` 는 아래 핵심 개념 "카드의 대화". 모드 칸은 조작 칸과 따로다: 켜면 조작 칸은 비워져 `idle` 이고, 모드 안의 조작은 같은 조작 칸을 쓴다(마우스로 멈춤 = `stopped`·`mouse` 인데 `isMode: true`). `modeId` 는 켤 때마다 새것이고 끈 뒤에도 다음에 켤 때까지 남는다. 조작과 모드가 함께 끝나면 한 번에 알린다. `phase` 는 진행 중에만 있다: acting = `look`·`act` 하나를 처리하는 동안(가라앉기·찍기 포함), thinking = 그 사이. 옛 서버 응답에는 없고 화면·트레이는 null 로 읽어 생각 중 효과 없이 그린다. `message` 는 멈춘 이유의 영어 화면 글자, `goal`·`notes`·`summary` 는 비서가 쓴 글 그대로. 끝난 뒤에도 다음 조작까지 마지막 상태가 남는다. **그림 자체와 창 제목은 싣지 않는다** (그림은 위 `frame` 으로 따로 받는다).

## 웹 화면

앱 전체에 뜨는 비서 카드(`AssistantCard.tsx`, PC·폰, 어느 세션을 보든)의 PC 조작 구역. 통화 구역·접기·Interrupt·카드 전체의 차례 → live-call.md. `web/src/screenControl.ts` — 순수 (`screenControl.test.ts`): `parseScreenControl`(꼴이 틀리면 null = 카드를 바꾸지 않음)·`screenControlView(state, dismissedId)`(보일지·무엇을 보일지)·카드를 이어 쓸 단위 `screenControlCardKey`·전환 판정 `modeTransition`·움직임 판정 `screenControlMotion(state, isLocal)`·글자 나누기 `letterSteps`(300자를 넘으면 글자 대신 낱말이 하나씩 — 움직이는 요소 수를 줄인다)·새 글이 보이는 스크롤 자리 `revealScrollTop`·`formatElapsed`("0:42"·"1:02:03"). `web/src/ScreenControlCard.tsx` — PC 조작 구역 `ControlSection`(그림·글·크게 보기)·폰 전체보기(→ live-call.md "전체보기")와 같이 쓰는 확대·짚기 `ScreenStage`·`usePoint`·안내 `screenHint` 와 보일지·닫기·그림 받기 `useControlView`. 얼굴 방울·머리·Stop 은 `AssistantCard.tsx`. `web/src/ScreenControlMode.tsx` — 모드 버튼·전환 효과·테두리 빛·요청 `postScreenControl`. `web/src/screenFrame.ts` — 연속 화면 받기 `useScreenFrame`·되풀이 `FrameLoop`(`screenFrame.test.ts`). 상태는 App.tsx 가 든다: 처음 GET(SSE 가 먼저 왔으면 버린다), 그 뒤 전역 SSE. 옛 서버(경로 없음)면 카드가 없다.

- **모양**: 비서 얼굴(설정에서 고른 인물, 못 읽으면 로고)이 든 방울과 말풍선이 물처럼 이어진 한 덩어리. `.sc-liquid` 안 도형들을 SVG 필터 `#screen-control-liquid`(번짐 → 문턱, 테두리는 같은 번짐을 더 낮은 문턱으로 자른 것)로 녹인다. **필터 svg 는 카드 안에 있어야 한다** (`flood-color` 가 카드의 지역 변수 `--sc-ring` 을 읽는다). 얼굴 방울은 모서리 곡선이 끝난 곧은 변 위에 둔다 (겹치면 곡선이 흐트러진다). 빛 색은 `--accent` 에서 색조만 돌린 지역 변수라 `DEFAULT_VARS` 대상이 아니다. 그림자는 덩어리 밑 같은 자리 도형 `.sc-shadow` 의 `--shadow-pop` (box-shadow 값이라 drop-shadow 필터로 못 쓴다)
- **움직임**: 처음 뜰 때 방울 → 말풍선 → 글(`.appear`, 1.8초 뒤 뗀다), 문구가 바뀌면 앞 문구가 사라지고 글자 차례로 나타나며 얼굴이 눌렸다 돌아온다, thinking 이면 작은 방울·구름 빛(`--sc-amp` 0~1), 끝나면 모두 멈춤. 계속 도는 것은 모두 `--sc-loop`(running·paused)를 따른다. `prefers-reduced-motion` 이면 없음
- **이 PC 화면(`isLocal`)은 계속 도는 움직임을 thinking 에만 돌리고 acting 이면 0.12초 안에 가라앉힌다**: Pray 창이 화면에 보이면 카드의 움직임 때문에 `settle` 이 화면이 안 멈춘 것으로 보아 동작마다 3초를 다 기다린다. 새 움직임을 더하면 `--sc-loop` 에 묶는다. 글자 나타나기도 이 PC 는 짧다(`LETTER_SPREAD_MS`). 다른 기기는 진행 중 내내 일렁인다
- **대화** (모드 대기·진행 중에만. 끝남·멈춤 카드는 남은 `heard`·`said` 를 쓰지 않는다): 위에서부터 내 말(`heard`, "You", 작고 흐리게) → 하는 일(goal·메모·펼친 앞의 메모) → 비서의 대답(`said`, 본문 크기, 글자 나타나기). 줄 수로 자르지 않고 가운데가 스크롤한다. 새 글이 오면 그 글이 보이게 바로(부드럽게 X — 이 PC 의 움직임) 옮기고, 보이는 높이보다 긴 글은 시작에 맞춘다. 칸이 없는 옛 서버는 null 로 읽어 대화 없이 그린다
- **진행 중**: 이름 + "Controlling this PC · 0:42" + goal(흐리게, 두 줄) + 마지막 메모(크게, 없으면 "Starting…") + [Details]·[Interrupt](비서가 일하는 중 — 조작과 차례를 함께 끊는다 → live-call.md "끊기") 또는 [Stop](그 밖. 조작과 모드만). Stop 은 확인 없이 바로 POST 하고 실패하면 `alertDialog` "Couldn't stop: …". 닫을 수 없다
- **화면 그림** (모드 대기·진행 중, 이 PC 가 아닌 화면만): 머리와 글 사이, 스크롤하는 가운데 밖. 자리는 늘 16:9(폰은 높이 22dvh 까지, 글은 16dvh — 뒤 화면을 남기려고)이고 그림은 그 안에 비율대로 — 처음 받기 전("Loading screen…")에도 자리를 잡아 Stop 이 움직이지 않는다. 한 번도 못 받으면 자리째 없다. 앞 요청이 끝난 뒤에만 다음을 보내고 시작 간격은 작은 그림 2.5초·크게 보기 0.5초, 실패하면 앞 그림을 두고 느린 간격으로, 페이지가 hidden 이거나 폰에서 카드가 접혀 있으면 요청을 멈춘다
- **크게 보기** (그림을 누르면): `Modal` `.image-viewer.screen-viewer` + `ZoomStage`(→ file-preview.md) + 통화 중이면 통화 줄(창이 카드를 덮어서 — `call` 로 받는 `CallStrip`, 모드 버튼은 없다) + 아래 줄에 안내·[Clear](핀이 있을 때)·카드와 같은 [Interrupt]/[Stop]. 새 그림이 와도 확대·자리는 그대로이고 해상도가 바뀌면 맞춤으로. 카드가 내려가면 함께 닫힌다. 안내는 "Screen isn't updating"(세 번 연달아 실패) → 핀이 있으면 "Pointed here. Tell <이름> what to do" → 하는 일의 메모 → "Tap the screen to point at something"
- **짚기**: 크게 보기에서 한 번 탭(데스크톱은 클릭)하면 핀 `.screen-pin`. 다른 곳 탭은 옮기기, 핀에서 20px 안(`isOnPin`)은 지우기. 두 번 탭 확대와 가르느라 350ms 뒤에 놓인다. 서버 답을 기다리지 않고 바로 그린다(`usePoint`). 작은 그림에도 보이지만 거기서는 놓지 못한다(누르면 크게 보기). 핀은 확대해도 같은 크기이고, 어떤 화면 위에서도 보이게 `--accent` 에 밝고 어두운 테두리(`--scene-text`·`--scene-bg`)를 겹쳤다
- **마우스 커서** (`.screen-cursor`): 작은 그림과 크게 보기에 핀 위로 겹쳐 그린다. 실제 모양(I 빔 등)과 상관없이 늘 흰 화살표(어두운 테두리)이고, 화살표 끝 = 요소의 왼쪽 위라 거기를 기준으로 되돌려 확대해도 크기와 가리키는 곳이 같다. `pointer-events: none` 이라 커서 위를 탭해도 핀이 놓인다. 옛 서버면 없다
- **끝남** "PC control finished · 걸린 시간 · 5m ago" + summary + 얼굴 옆 체크, **멈춤** "PC control stopped · …" + `message`(error 만 `--error`) + "Last step" 마지막 메모 (체크 없음). × 로 닫을 때까지 남고, 닫은 `id` 는 localStorage `pray.screenControlDismissed` 에 두어 **그 브라우저에서만** 다시 안 뜬다 (다른 기기에서는 따로 닫는다)
- [Details] 는 goal 전부와 앞의 메모(최근 것부터, 시작부터 지난 시간)를 편다. 앞의 메모가 있거나 goal 이 40자를 넘을 때만 있다. 가운데(goal·메모·결과)만 스크롤해(데스크톱 40vh, 폰 30dvh) Stop 은 늘 보인다
- **Stop 은 아래 줄, × 는 위 줄**: Stop 을 누르려는 순간 조작이 끝나 카드가 바뀌어도 × 가 눌려 결과를 못 보고 닫히지 않게 떨어뜨렸다
- **모드 버튼** (title·aria-label "PC control mode", 켜짐 `aria-pressed`): 비서 대화 입력 상자의 마이크 옆(→ chat.md)과 비서 카드의 통화 버튼 줄(통화 중에만 → live-call.md). 확인 없이 켜고 다시 누르면 끈다(`stop`). 켜기 거절은 서버 문구 그대로 `alertDialog`. 옛 서버(`isMode` 칸 없음 → null)면 버튼이 없다
- **모드 카드**: 모드가 켜져 있고 작업이 없으면 "<이름> has control of this PC" + "Ready. What should I do?"(`heard`·`said` 가 있으면 없다) + 직전 작업의 결과나 멈춘 이유(작게. `heard` 가 있으면 `endedAt` 이 `heard.at` 뒤일 때만 — 앞 지시의 결과가 새 말 아래 남지 않게) + [Stop], 닫을 수 없다. 작업 중은 모드 밖과 같다. 모드가 꺼지면 끝남·멈춤 카드로 돌아가고 작업이 없었으면 사라진다. 카드의 key 가 `modeId` 라 작업이 바뀌어도 다시 솟지 않는다
- **전환 효과** (`useModeFx`·`ScreenControlFx`, `.sc-fx`): `isMode` 가 바뀌는 것을 **본 때만** 켜기 "I HAVE CONTROL" 2.1초·끄기 "YOU HAVE CONTROL" 1.5초 (열 때 이미 켜져 있으면 카드와 빛만). 조준 틀은 그때 잰 카드 자리(`--sc-lock`, 폰에서 접고 펴면 다시 잰다)로 모이고, 카드는 자리만 차지하고 숨어 있다가(`.waiting`. 통화 중이면 이미 뜬 카드의 PC 조작 구역만) 1.75초에 뜬다. 모드 중에는 테두리 빛 `.sc-edge` 가 숨 쉰다. 둘 다 `pointer-events: none`, reduced-motion 이면 멈춘 띠·글자 1.2초와 숨 쉬지 않는 빛. 띠·글자 색은 테마와 무관한 `--scene-bg`·`--scene-text`. 길이를 고치면 `FX_MS`·`CARD_AT_MS` 와 style.css 를 같이 고친다
- **이 PC 화면(`isLocal`)에는 전환 효과·테두리 빛을 그리지 않는다**: 트레이가 모니터 전체에 그리고, Pray 창에서 계속 움직이면 `settle` 이 늘어난다
- **자리** `.corner-cards`: 데스크톱은 왼쪽 아래, 폰은 입력 상자 바로 위에 겹쳐 뜬다. 폰의 접힌 한 줄·펼치기·뒤 화면 스크롤 → live-call.md "카드 모양" 의 폰. 요약 한 줄은 `screenControlBrief`(멈춘 이유·"Done · 결과"·하는 일, 모드 대기는 비서의 대답 → 내 말). 펼친 카드의 위 여백 48px = 고개를 내민 얼굴과 솟는 작은 방울이고, 얼굴 옆을 누르면 뒤 화면이 받는다

## 핵심 개념

- **모드가 꺼지는 때** (`modeEndReason`): Stop API·비서의 [Stop]·카드의 Interrupt(user — 멈춤은 확실한 쪽으로, 조작 중이 아니어도), 비서가 끔·비서 세션이 끝남(모델 바꾸기로 다시 뜸 포함)·Hand over·`/clear`·호스트 끊김(assistant), 조작·도구 호출 없이 30분(timeout, `SCREEN_MODE_IDLE_MS` — 켜 둔 것을 잊어도 확인 없는 조작이 계속 열려 있지 않게), 도우미가 죽음(error — 까닭을 모르는 고장이고, 모드가 남으면 비서가 확인 없이 되풀이해 시작할 수 있다). 마우스·5분 무응답·전체보기의 Interrupt(`stopKeepingMode` → live-call.md "끊기")는 조작만 끝낸다. 서버 ↻ 면 사라진다
- **마우스나 전체보기의 Interrupt 로 멈춘 뒤에는 사람이 새로 말해야 다시 시작된다** (Interrupt 는 하던 조작이 없었어도): 확인 2단계가 사람 입력으로 센 `UserPromptSubmit`(`notePrompt` 가 true — `<pray-report>` 등은 아님)이 멈춘 뒤에 와야 `checkStart` 가 통과한다 (아니면 409 `stopped`). 멈추기 전에 대기열에 넣어 둔 말은 세지 않고, 끊기가 진행 중인 동안 온 훅도 끊기 전에 친 말의 늦은 훅일 수 있어 세지 않는다(`runningAssistantInterrupts`). 말의 뜻은 서버가 모르므로 "다시 할까요" 의 판단은 비서 몫이다
- **모드는 켠 비서 세션의 것이다**: 비서가 바뀌었는데 옛 세션이 아직 안 끝난 틈에 새 비서가 준비를 부르면 모드를 끄고 보통 확인으로 간다
- **카드의 대화 (`heard`·`said`)**: 사람이 비서에게 마지막으로 한 말과 비서가 마지막으로 한 말. 카드가 떠 있을 때(`isCardUp` — 모드 중이거나 조작 중)만, 그 조작·모드의 비서 세션 것만 채운다. 끝난 뒤에는 마지막 값이 남는다 — 모드 밖 조작에서 finish 뒤에 하는 마무리 말은 실리지 않는다 (요약은 `summary`)
  - `heard` 는 확인 2단계가 사람 입력으로 센 `UserPromptSubmit`. 새 `heard` 가 오면 `said` 를 비운다. 모드를 켜거나 모드 밖 조작을 시작하면 둘 다 비우고, 모드 안에서 조작을 시작할 때는 남긴다 (그 지시가 `heard` 다)
  - `said` 는 훅이 아니라 **jsonl 감시**(`TranscriptWatcher`, 줄이 멎고 300ms 뒤)로 읽는다: 차례 도중 도구를 부르기 전의 말(원문 없이 요약만 남은 `isUpdate` 포함)도 나오는 대로 실리고, Stop 훅보다 늦게 적히는 답 줄도 놓치지 않는다. 기준 시각(`talkSince` = 비운 때나 마지막 `heard`)보다 앞 줄은 버려 앞 차례 답이 되살아나지 않는다. 보고(`<pray-report>`)에 대한 답도 비서의 말이라 싣는다. 비서가 일하는 중에 말하면 `heard` 는 바로 바뀌고, 그 뒤 하던 차례에서 나온 말이 `said` 에 올 수 있다
  - 글 내용은 조작 로그·콘솔에 남기지 않는다. `said` 는 같은 글이면 다시 알리지 않는다
- **연속 화면 (`ScreenLive`)**: 다른 기기 화면이 요청할 때만 찍는다. 비서에게 주는 그림과 따로 찍고(그쪽은 비서가 볼 때만 바뀐다) **늘 화면 전체이며 비서 전체 그림과 같은 비율**이라 핀의 비율이 그대로 비서 좌표가 된다. 크기는 비서 그림의 3/4(2560×1440 → 1092×614), JPEG 품질 60 — 실측 39KB·찍기까지 63~74ms, 비서 그림 크기(1456×819)·품질 85 면 100KB. 초당 2장을 15초 받으면 한 코어의 약 11%, 안 바뀐 화면은 304 라 거의 안 보낸다
  - 카드가 떠 있는 동안(`isCardUp`)만이고 내려가면 도우미를 바로 닫는다. 찍는 사이 내려갔으면 그 그림도 주지 않는다. 보는 요청이 30초(`LIVE_IDLE_MS`) 없으면 닫고 다음 요청 때 다시 띄운다(첫 그림 약 0.4~0.8초)
  - **조작 도우미와 다른 프로세스다**: 비서의 동작을 늦추지 않고, 죽어도 모드·조작이 꺼지지 않는다 (5초 뒤부터 다시 띄운다). 여러 기기가 같이 요청하면 한 번 찍어 나눠 준다. 그림은 메모리로만 지나가고 프레임마다 로그를 남기지 않는다. `CopyFromScreen` 은 마우스 커서를 찍지 않아 **커서 자리를 응답 머리로 따로 보내고 화면이 겹쳐 그린다** — 그림에 그려 넣지 않는다 (커서만 움직여도 해시가 바뀌어 그림을 다시 보내게 된다. 지금은 304 와 새 자리만 간다). 앱이 숨긴 커서(전체 화면 동영상 등)도 자리는 와서 화살표가 보인다
- **짚은 자리 (`point`)**: 사람이 짚은 한 곳. 다음에 비서에게 하는 말과 함께 가고 지워진다. 3분(`POINT_TTL_MS`)이 지나거나 카드가 내려가도 지우고, 모드 안에서 조작이 시작·끝나는 것으로는 지우지 않는다
  - **전하는 길은 `UserPromptSubmit` 훅 응답의 `hookSpecificOutput.additionalContext`** 다. 입력 글에 붙이지 않는다 — 사람의 말이 바뀌지 않고 Live·대화 탭·터미널 어디서 말해도 같다. 확인 2단계가 사람 말로 센 것(→ assistant.md)에만 붙어 보고·다른 세션의 말로는 나가지 않는다. 실제 claude(haiku, node-pty)로 쉬는 중에 한 말과 차례 도중 대기열에 넣은 말 모두 좌표를 그대로 답하는 것을 봤다. jsonl 에는 `attachment`(`hook_additional_context`) 줄로 남아 말풍선에 나오지 않는다
  - 문구(`pointedText`)는 검증한 숫자로만 만들고 좌표는 비서 전체 그림의 픽셀이다. 지침 없이 떠 있는 비서도 알아듣게 문구 안에 뜻과 "바로 누르지 말고 먼저 보라" 를 다 적는다. 짚은 것은 되돌리기 어려운 동작의 승낙이 아니다 (지침)
  - 훅 응답이 비서에게 닿지 못하면(서버 시간 초과) 핀은 이미 지워져 다시 짚어야 한다
- **그림 크기**: Claude 는 긴 변 1568px 뿐 아니라 28px 조각 1,568개도 넘지 않게 그림을 다시 줄이고, 그러면 비서가 말하는 좌표가 우리가 아는 그림과 어긋난다 (platform.claude.com "Coordinates and bounding boxes"). 그래서 둘 다 맞는 가장 큰 크기로 미리 줄인다 — 16:9 화면은 1568×882 가 아니라 1456×819. JPEG 품질 85
- **좌표**: 비서는 마지막에 받은 그림의 픽셀로 말하고 서버가 실제 픽셀로 바꾼다. 도우미 스레드를 per-monitor DPI 인식으로 두어 배율과 상관없이 실제 픽셀이다. 주 모니터만 (커서가 다른 모니터면 `cursor: null`). 그림을 본 뒤 해상도가 바뀌면 `screen-changed` 로 다시 보게 한다
- **동작 묶음(`actions`)**: 왕복 횟수가 곧 속도라 결과가 뻔한 동작을 한 번에 받고 그림은 마지막에 한 번 준다. 검증은 모두 먼저 해 하나라도 꼴이 틀리면 아무것도 하지 않고 400. 넣는 도중 막히거나(`ScreenRequestError`) 해상도가 바뀌면 거기서 멈추고 `partial` 과 지금 화면을 준다 (막힌 동작의 긴 글은 일부가 들어갔을 수 있다). 한 동작 꼴은 409 로 거절한다. 동작 사이는 200ms(`ACTION_GAP_MS`) 두고 멈춤·넘겨받기를 본다. 멈췄으면 찍지 않고 409 `stopped` 글 끝에 몇 개까지 했는지 붙인다
- **가라앉은 뒤 찍기(`settle`)**: 동작 뒤 100ms 간격으로 `probe` 해시를 비교해 연달아 두 번 같으면 찍는다. 최소 400ms(아직 반응하지 않은 화면을 가라앉은 것으로 보지 않게), 최대 3초(`SETTLE_MIN_MS`·`SETTLE_MAX_MS` — 동영상처럼 안 멈추는 화면). 완전히 같은지로 보지만 커서는 약 0.5초마다 깜박여 그 사이에 든다. 비교마다 멈춤·넘겨받기를 본다. 마지막 동작이 `wait` 면 비서가 정한 시간만 기다리고 바로 찍는다
- **앱·주소 열기(`open`)**: 시작 메뉴를 눌러 찾는 왕복을 줄인다. 명령 실행과 같아지지 않게 **시작 메뉴 앱 목록(`Get-StartApps`)에 있는 것과 http·https 주소만** 연다 — 인자·실행 파일 경로·파일·폴더는 받지 않는다 (목록에는 설치한 프로그램이 넣은 설명서·웹 링크 항목도 있어 그것은 열린다)
  - 이름은 대소문자 무시 완전 일치 → 하나뿐인 부분 일치. 없거나 여럿이면 열지 않고 후보를 8개까지(`MAX_APP_CANDIDATES`) 알려 준다 (없을 때는 두 글자 조각이 절반 넘게 겹치는 이름). 부분 일치라 "notepad" 는 메모장이 아니라 Notepad++ 를 연다. **이름 맞추기도 검증이라 묶음의 첫 동작 전에** 하고, 틀리면 아무것도 하지 않는다. 목록은 읽는 데 0.2~0.7초라 조작 하나 동안 캐시한다
  - 여는 방법은 셸 실행(`ProcessStartInfo` 의 FileName 하나, 인자 없음): `shell:AppsFolder\<AppID>` 또는 URL 파서가 다시 쓴 주소(공백·따옴표가 없는 ASCII). 도우미 줄에는 base64 로 넘긴다. 도우미는 여는 요청을 2초(`OPEN_WAIT_MS`)까지만 기다린다 — 관리자 확인 창은 사람이 답할 때까지 안 끝나 요청 제한 10초를 넘기면 도우미가 죽은 것으로 본다
  - 연 뒤 활성 창 제목이 바뀌거나, 화면만 바뀐 채 0.6초(`OPEN_CHANGED_MS` — 깜박이는 커서를 창으로 보지 않게) 이어질 때까지 최대 5초(`OPEN_MAX_MS`) 기다린 다음 `settle` 한다. 이미 앞에 있는 앱이면 바뀌는 것이 없어 5초를 다 쓴다. 더 느린 앱은 비서가 `wait` 나 look 으로 본다. 기다리는 동안에도 멈춤·넘겨받기를 보고, 화면을 못 읽으면 연 것으로 답한다
- **확대(`region`)는 보기 전용**: 영역을 실제 픽셀로 바꿔 그 크기 그대로 준다 (상한을 넘는 큰 영역만 줄인다). 오른쪽·아래로 넘친 영역은 자른다. **`run.shot`(좌표·해상도 판정의 기준)을 확대 그림으로 바꾸지 않는다** — 바꾸면 다음 클릭이 엉뚱한 자리로 간다. 응답의 `cursor`·`region` 도 전체 그림 좌표다
- **조작 로그** `~/.claude/pray/logs/screen-control.log`: 동작·보기마다 JSON 한 줄 — `time`·`id`·`action`(+ `look`·`zoom`, 검증 거절 `act`, 조작 끝 `end`, 비서에게 전한 짚은 자리 `point`, 모드 `mode-on`·`mode-off` — 이 두 줄의 `id` 는 모드 ID, `mode-off` 의 `result` 는 끈 까닭)·`note`·`step`("2/3")·`at`·`to`(그림 좌표)·`screenAt`·`screenTo`(실제 픽셀)·`region`·`chars`·`target`(open 의 app·url)·`app`(맞춘 앱 이름)·`openMs`(창이 뜨기까지)·`inputMs`(openMs 포함)·`settleMs`·`shotMs`(묶음은 마지막 줄에만)·`result`(ok·refused·failed·stopped + 사유). **친 글·누른 키·창 제목·연 주소·거절 문구는 적지 않는다** (비밀번호가 섞일 수 있다. 거절 문구는 키 이름을 담는다). 쓰기 실패는 콘솔에만 남기고 조작은 계속한다. 5MB(`MAX_LOG_BYTES`)를 넘으면 다음 줄을 쓰기 전에 `screen-control.log.1` 로 넘기고(옛 `.1` 은 덮는다) 새로 쓴다. 넘기지 못하면 콘솔에 남기고 지금 파일에 이어 쓴다
- **입력 단계(InputStep)**: 동작 하나를 작은 묶음으로 나누고 묶음마다 `SendInput` 한 번. 묶음 사이마다 멈춤·넘겨받기를 본다 (글은 20자씩). 키 조합은 누름·뗌이 한 묶음이라 눌린 채 남지 않는다. 묶음을 넘어 눌러 두는 것은 끌기의 왼쪽 단추뿐이고, 도중에 멈추면 떼고 나서 도우미를 닫는다
- **넘겨받기**: 커서가 우리가 둔 자리에서 4px 넘게 벗어나면 사람이 잡은 것이다. 동작의 묶음 앞·기다리는 동안·찍기 앞과, 동작 사이에는 500ms 마다 본다. 첫 입력 전에는 둔 자리가 없어 마우스를 움직여도 멈추지 않는다 (확인을 마우스로 하기도 한다). 옮긴 직후 읽은 커서는 옛 자리일 수 있어 기준은 옮기려던 자리다. 키보드만 쓰는 것은 알아채지 못한다. 앱이 커서를 스스로 옮기면 넘겨받은 것으로 본다
- **비서가 묻는 동안에도 조작은 진행 중이다**: 되돌리기 어려운 동작 앞에서 차례를 끝내고 물을 때 사람이 PC 마우스로 답하면 넘겨받기로 멈춘다 (다시 준비·확인. 모드 중이면 그 답이 새 말이라 준비만으로 바로 이어진다)
- **멈추는 때**: Stop API(user)·비서의 [Stop]·Interrupt(`interruptRoute`, user)·마우스(mouse)·5분 동안 도구 호출 없음(timeout, `SCREEN_IDLE_MS` — 끝 도구를 잊어도 확인이 계속 살아 있지 않게)·비서 세션이 끝나거나 Hand over·`/clear`·호스트 끊김(assistant)·도우미가 죽음(error). 멈춘 뒤 도구 호출은 409 `stopped`, user·mouse 는 "사람이 멈췄다" 로 시작한다. 서버 ↻ 하면 상태가 사라지고 도우미도 끝난다
- **서버가 막는 것과 지침만 막는 것**: 시작 확인(모드는 켤 때)·한 번에 한 조작·한 동작은 서버가 막는다. 비밀번호·결제 정보 치지 않기, 되돌리기 어려운 동작 앞에서 묻기, 화면 속 글을 지시로 읽지 않기, Pray 창을 조작하지 않기(제 확인에 스스로 "네" 를 칠 수 있다)는 지침(`assistantSystemPrompt`)뿐이다. `win+l`·`ctrl+alt+delete`·`ctrl`·`alt`·`esc` 가 다 든 조합(트레이 멈춤 단축키 — 넣은 입력도 전역 단축키를 울린다)은 서버가 거절한다
- **잠긴 PC 는 시작부터 거절**: 준비(`POST screen-control`) 때 트레이가 알린 신호가 30초 안이고 잠김이면(`pcActivity.ts` `isPcLocked`) 409 `blocked` 로 사람에게 잠금을 풀라고 알리게 한다. 신호가 없으면(트레이 없이 뜬 서버) 막지 않는다
- **입력을 못 넣는 곳**: 잠금 화면에서는 찍기가 오류 없이 **잠금 배경만** 돌려준다(실측 — 앱 창이 하나도 안 보인다). 그래서 PC 가 잠겨 있으면 폰에서 시켜도 할 수 없는데 서버가 미리 거절하지는 않는다. UAC 확인 창은 `blocked` 이거나 검은 그림일 것이다. 관리자 권한 창은 Windows 가 입력을 조용히 버려 오류 없이 아무 일도 없다 (트레이가 보통 권한이라)
- **비서가 넣은 입력은 "PC 를 쓰는 중" 이 아니다**: 넣은 입력도 Windows 유휴 시간을 되돌리므로 서버가 조작 중과 조작이 끝난 때까지의 입력을 빼고 그 전 마지막 사람 활동 시각을 이어 간다 (`humanActivityOf` → host.md). 마우스로 넘겨받아 멈췄으면 바로 사람 활동이다
- 지침은 새로 만든 비서·Hand over 뒤 비서부터다. 떠 있는 비서는 다시 뜨면 도구만 보이고 위 안전 지침이 없다 — 쓰기 전에 Hand over 한다

## 트레이 표시 (`desktop/src`)

- `screenControlPlan.ts` — 순수 (`screenControlPlan.test.ts`): 상태 읽기 `parseScreenControl`(서버 상태 꼴의 사본 — 같이 고친다), 띄울 것 `nextMode`·`modeAfterFailure`·`pollDelay`, 모드가 켜지고 꺼지는 것 `modeChangeOf`, 글자 `cardViewOf`, 카드 폭·최대 높이 `cardStepsOf`, 자리 `cardPosition`·창 자리 `windowRectOf`, 단축키 `STOP_SHORTCUT`(서버 `parseKeys` 의 거절과 같은 조합인지 테스트가 본다), 페이지 `cardHtml`
- `screenControlEffectPlan.ts` — 순수 (`screenControlEffectPlan.test.ts`): 조준 틀이 모일 자리 `effectLayoutOf`, 전체 화면 효과 페이지 `effectHtml`. `screenControlEffect.ts` — `ScreenControlEffect`: 그 창 `open`·`exit`·`place`·`close`. 카드가 부른다
- `screenControlCard.ts` — `ScreenControlCard`: 폴링 `watch`·멈춤 `stop`·창·단축키·효과를 낼 때. `main.ts` 가 하나 만들어 `watch()`, `before-quit` 에 `close()`
- **모양**: 웹 카드와 같은 물방울 덩어리이고 얼굴 방울이 왼쪽, 말풍선이 오른쪽 (폭·높이는 글에 맞춘다 — 아래 "카드 크기"). "<이름> is controlling this PC" · 내 말 · 마지막 메모(없으면 goal) · 비서의 대답 · 회색 "Press Ctrl+Alt+Esc to stop" · 빨강 [Stop]. 주 모니터 작업 영역 위 가운데, 토스트 자리가 위 가운데면 아래 가운데. 끝나면 같은 카드가 "<이름> stopped controlling this PC" + 요약 또는 멈춘 이유(두 줄까지)로 바뀌어(비서가 끝냈을 때만 체크) 7초 뒤 사라진다. 화면 찍기에서 빠지므로 진행 중 내내 움직인다. **안전 표시라 알림 설정(전체 끄기·Windows 방식·크기)과 상관없이 뜨고** 소리는 없다. CSS·필터는 웹 `.screen-control` 의 사본이다 (모양을 고치면 같이 고친다)
- **대화 내용**: 상태의 `heard`(내 말 — 작고 흐리게, 앞에 "You")·`said`(비서의 대답 — 본문 크기)를 하는 일의 위·아래에 보인다. 없으면 그 줄이 없고, 칸을 보내지 않는 옛 서버도 같다. 결과 카드는 쓰지 않는다 (끝난 뒤에도 서버에 값이 남을 수 있다). 대답은 하는 일처럼 글자 차례로 나타나고, 160자를 넘으면 낱말 묶음(80개까지)으로 나타난다 — 글자마다 움직이면 수천 개가 한꺼번에 돈다
- **카드 크기** (`cardStepsOf` → 페이지 `fit`): 폭은 420 → 560 → 720 으로, 높이가 180 을 넘으면 넓힌다. 880 은 720 으로도 최대 높이(작업 영역의 절반)를 넘을 때만. 그래도 넘치면 대답의 끝을 "…" 로 자른다 (내 말이 최대 높이의 1/3 을 넘으면 그것부터 1/3 까지). 스크롤은 없다 — Stop 위가 아니면 휠도 뒤로 지나간다. 얼굴과 Stop 은 큰 카드에서도 위에서 56px 에 머문다(`--face-y`)
- **모드 대기 카드** (`CardMode` `standby`): 모드가 켜져 있으면 작업이 없어도 떠 있다 — "<이름> has control of this PC" · 내 말 · 직전 작업의 요약·멈춘 이유(`endedAt` 이 이번 말 `heard.at` 뒤인 것만 — 앞 지시의 결과가 새 말 아래에 남지 않게) · 대답 · 멈추는 법 · [Stop]. 셋 다 없으면 "Ready. What should I do?". 작업 중은 위와 같다. 7초 결과 카드는 모드가 아닐 때만. 오래 떠 있으므로 대기 중에는 도는 움직임을 멈춘다(`still`). 모드가 꺼지면 끄기 효과가 시작할 때 0.35초에 사라진다
- **전체 화면 효과** (모드만): 주 모니터 전체(`display.bounds`)를 덮는 투명 창 하나. 켜지는 것을 보면 "I HAVE CONTROL" 2.1초 — 조준 틀이 카드 자리로 모이는 1.75초(`CARD_DELAY_MS`)에 카드가 뜬다(단축키는 처음부터 된다). 꺼지는 것을 보면 "YOU HAVE CONTROL" 1.5초 뒤 창을 닫는다. 그 사이는 가장자리 빛만. 트레이가 뜰 때 이미 켜져 있었거나 서버에 못 닿았다가 같은 모드로 돌아오면 효과 없이 빛만, 세 번 못 닿아 치울 때는 효과 없이 닫는다. `prefers-reduced-motion` 이면 빛만. 클릭은 늘 뒤로 지나가고 화면 찍기에서 빠진다. 카드 창을 늘 그 위로 올린다(`moveTop`). 효과 창이 실패해도 카드는 바로 뜬다
- **테두리 빛은 움직이지 않는다**: 시안의 4초 숨쉬기를 돌리면 전체 화면 창을 계속 다시 그린다(2560×1440 에서 GPU 약 0 → 1%, dwm 0.5 → 1.5%). 멈춰 두면 0 이다. 띠의 줄무늬처럼 끝없이 도는 것은 `.enter`·`.exit` 안에서만 돌린다
- **투명 창** (`createCardWindow` 의 `isTransparent`): 창은 카드보다 사방 36px(`CARD_ROOM`) 크다 — 방울·빛·그림자가 잘리지 않게. 위 가운데면 창 y 가 화면 밖 −24 다. 페이지의 카드는 숨어 있다가 창을 띄운 뒤 `appear()` 로 나타난다
- **비서 이름·얼굴** (`main.ts` `assistantLook`): 창을 만들 때 `/api/sessions` 의 비서에서 읽는다 (알림 얼굴과 같은 `sessionFace`). 1.5초 안에 못 받으면 Amy·Pray 마크로 띄운다 (안전 표시라 그림 때문에 늦추지 않는다)
- **상태는 `GET /api/screen-control` 폴링** (0.5초. 떠 있지 않을 때도 — 켜기 효과가 늦지 않게. 떠 있지 않고 못 닿으면 5초). 전역 SSE 를 쓰지 않는 이유: `/api/events` 구독자 수가 비서 `open-session` 의 `opened`·`no-screen` 을 정해 트레이가 붙으면 늘 `opened` 가 된다. 진행 중이거나 모드 중에 세 번 연달아 못 닿으면 치운다 (도우미가 서버의 자식이라 조작도 끝났다). 트레이가 본 적 없는 조작의 결과는 띄우지 않는다
- **단축키 `Ctrl+Alt+Esc`** 는 진행 중이거나 모드가 켜져 있는 동안만 등록한다. 다른 프로그램이 쓰고 있어 등록하지 못하면 카드 글이 "Click Stop or move the mouse to stop" 이다. 멈추기가 실패하면 "Couldn't stop. Move the mouse to take over". 모드 대기 중에는 마우스로 멈추지 않으므로 각각 "Click Stop to stop"·"Couldn't stop. Try again"
- **화면 찍기에서 뺀다** (`setContentProtection(true)` = `WDA_EXCLUDEFROMCAPTURE`). 비서에게 안 보이는 창이라 **Stop 버튼 위가 아니면 클릭이 뒤 창으로 지나간다** (50ms 마다 커서 자리를 보고 `setIgnoreMouseEvents`) — 안 그러면 비서가 그 자리를 누를 때 카드가 대신 눌린다. Stop 버튼 자리를 비서가 누르면 뒤 창이 눌리거나 조작이 멈춘다

## 확인하지 못한 것

- 트레이의 모드 표시도 같은 시험 앱(2560×1440 배율 100%, 단축키 등록은 가짜)으로만 봤다: 효과 창이 포커스를 안 뺏음·NOACTIVATE·클릭 통과(`WindowFromPoint` 가 뒤 창을 줌)·`CopyFromScreen` 에서 빠짐, 켜기·끄기 중간 장면, 빛, 대기 카드(라이트·다크), 카드가 효과 창 위, Stop 클릭·단축키 함수로 끄기, 켜는 중에 끄기, 서버 끊김, 이미 켜진 채 뜨기. 실제 트레이·실제 서버의 모드, 실제 마우스·단축키, 배율 125% 이상, 여러 모니터, `prefers-reduced-motion`, 다른 팔레트, 전체 화면 창 때문에 Windows 가 알림을 미루거나(전체 화면 앱으로 봄) 작업 표시줄이 뒤로 가는지(시험 때 이미 그 상태여서 가리지 못했다)는 보지 못했다
- 트레이 카드는 Electron 시험 앱(scratchpad 로 컴파일한 모듈 + 가짜 서버, 배율 100%)으로만 봤다: 투명 창이 뜸·NOACTIVATE·늘 위, 뜨기·생각 중·문구 바꾸기·멈춤·끝남 모양(라이트·다크, Amy·Pray), 커서 자리(흉내)에 따라 클릭 통과가 바뀜, 페이지에 넣은 클릭으로 Stop → POST 한 번, 결과 7초, `CopyFromScreen`(도우미와 같은 방법) 화면 찍기에서 보호를 켜면 카드가 빠지고 끄면 찍힘. 대화 내용도 같은 시험 앱으로 봤다: 내 말만·짧은 대답·2,000자, 조작 중 메모·도중 말, 아래 자리, 옛 서버, 큰 카드의 Stop(페이지에 넣은 클릭)과 커서 자리(흉내)에 따른 클릭 통과. 실제 서버의 `heard`·`said`, 창이 커지고 줄어드는 순간의 깜빡임은 보지 못했다. 실제 트레이(main.ts `assistantLook` 의 세션·얼굴 읽기 포함), 실제 마우스로 Stop 누르기·뒤 창으로 지나가기, 단축키를 실제로 눌러 멈추기, 배율 125% 이상, 트레이 창에서 읽은 팔레트 색, 투명 창을 계속 그리는 CPU·GPU 부담은 보지 못했다
- 웹 카드는 Vite dev + 가짜 상태(나머지는 실제 서버 GET) headless 로만 봤다: thinking·acting·끝남·멈춤·error·Details·옛 서버(phase 없음)·닫기를 데스크톱(이 PC)·폰 390(다른 기기) × 라이트·다크로, 이 PC 화면이 acting 뒤 도는 애니메이션 0개인 것까지. 카드가 보이는 실제 조작에서 `settle` 이 빨리 끝나는지(조작 로그 `settleMs`), 실제 서버의 조작, Live 카드와 함께, 긴 goal·결과, 트레이 창·안드로이드 앱, `prefers-reduced-motion`, 다른 팔레트는 이 모양으로 보지 못했다
- 웹 카드의 대화(내 말·대답)는 Vite dev + 가짜 상태 headless 로만 봤다: 데스크톱(이 PC 라이트·다른 기기 다크)·폰 390(다른 기기 라이트·다크)에서 내 말만·대답·2,000자·앞 지시의 결과 숨김·조작 중·도중 말·옛 서버·끝남·멈춤, 스크롤 자리. 실제 서버의 `heard`·`said`, 실제 폰에서 긴 대답이 나타날 때 끊기는지, 대답이 자주 바뀔 때의 느낌은 보지 못했다
- 웹의 모드(버튼 두 자리·대기 카드·작업 중·전환 효과·테두리 빛·이 PC 화면·옛 서버·켜기 거절·reduced-motion)는 Vite dev + 가짜 상태 headless 데스크톱·폰 390 으로만 봤다. 효과는 멈춰 세운 장면으로만 봐 실제 속도의 느낌·폰에서 끊기는지는 모른다. Live 카드는 가짜 통화로 마운트해 봤다. 실제 서버의 모드 API·SSE, 트레이 창·안드로이드 앱, 다른 팔레트는 보지 못했다
- 연속 화면과 짚기는 단위 테스트와 시험 서버(임시 홈·가짜 pipe·포트 4899, `isLocal` 만 바꾼 프록시) headless 로 봤다: 실제 도우미로 API(200·304·404, 핀, 훅 응답), 가짜 도우미·그림으로 폰 390·360 다크·360 라이트·데스크톱 다크의 대기·조작 중 카드, 크게 보기, 핀 놓기·옮기기·지우기·확대한 채 놓기, 끌기·두 번 탭에는 안 놓임, 말하면 지워짐, 가짜 통화의 Live 카드(두 자리), hidden 에 요청 멈춤, 이 PC 화면에 없음. 커서는 실제 도우미의 200·304 머리(실제 커서 자리와 맞음)와, 가짜 그림·자리로 폰 360·데스크톱(다크)의 카드·크게 보기·200% 확대·커서 위 탭·304 로 옮기기·없애기를 봤다. 실제 마우스를 움직이는 동안 따라오는 모습, 실제 비서가 짚은 자리를 보고 맞는 것을 누르는지, 실제 폰·안드로이드 앱(손가락 핀치, 화면을 끄거나 앱을 떠날 때 요청이 멈추는지), 느린 회선, 여러 모니터, 같은 PC 를 Tailscale 주소로 연 화면(다른 기기로 보여 그림이 뜨고 다시 찍힌다)은 보지 못했다
- **실제 입력을 한 번도 넣지 않았다** (사용자가 PC 를 쓰는 중이라): `SendInput` 의 클릭·끌기·스크롤·한글 입력·키 조합, 옮긴 자리의 정확함, 4px 떨림 폭, 넘겨받기의 실제 느낌, 왼손잡이 단추 바꿈, 관리자 창·UAC·잠금 화면에서의 응답. 구조체 크기(40바이트)와 C# 컴파일만 봤다
- **실제로 앱·주소를 연 적이 없다** (사용자가 PC 를 쓰는 중이라): 창이 앞으로 오는지(뒤에서 뜨고 작업 표시줄만 깜박일 수 있다), 관리자 확인 창·느린 앱, 이미 떠 있는 앱, 기본 브라우저의 새 탭, 5초·0.6초가 알맞은지(조작 로그 `openMs`). 실제 도우미로는 `apps`(189개, 첫 번째 0.36초·다음 0.25초, 모두 제 이름으로 하나씩 맞음)와 http 아닌 주소의 거절만 봤고, `shell:AppsFolder\<AppID>` 189개는 셸이 해석하는 것까지만 봤다. 흐름은 단위 테스트와 시험 서버(포트 4899·가짜 도우미)로 봤다
- 실제 도우미는 커서 읽기·찍기·확대·`probe` 만 봤다 (2560×1440 잠금 배경: 첫 답 0.3초·찍기 0.08~0.14초·확대 640×360 0.01초·`probe` 0.04초, 확대 자리가 전체 그림과 맞음). 움직이는 실제 화면에서 `settle` 이 언제 끝나는지, 400ms·3초·동작 사이 200ms 가 알맞은지는 보지 못했다 — 처음 써 볼 때 조작 로그의 `settleMs` 로 본다. 배율이 100% 가 아닌 화면·모니터 여러 대는 보지 못했다. 앱 창까지 찍히는지는 잠금을 푼 상태에서 다시 봐야 한다
- API·게이트·SSE·Stop·넘겨받기·비서 끝남은 단위 테스트와 시험 서버(임시 홈·가짜 pipe·포트 4899, powershell 대신 가짜 도우미)로만 봤다. 동작 묶음·가라앉기·확대·로그도 마찬가지다
- 모드의 서버 쪽은 단위 테스트와 시험 서버(임시 홈·가짜 pipe·포트 4899·가짜 도우미, 훅은 손으로 POST)로만 봤다: 켜기 두 길과 거절, 모드 중 바로 시작, 마우스 뒤 새 말 전 거절, Stop·비서가 끔·비서 [Stop]·exit·`/clear`·호스트 끊김·도우미 죽음, SSE. 30분·5분은 단위 테스트만. 실제 비서 claude 가 지침대로 모드를 켜고 끄고 되묻지 않고 이어 가는지, 실제 Hand over 는 보지 못했다
- `heard`·`said` 의 서버 쪽은 단위 테스트와 시험 서버(임시 홈·가짜 pipe·포트 4899·가짜 도우미, 훅·jsonl 줄은 손으로)로만 봤다: 차례 도중 말, Stop 훅 0.12초 뒤에 적힌 답, 보고·다른 세션 말 제외, 새 말에 비움, 2,000자, 카드가 없을 때. 실제 claude 의 말이 카드에 뜨기까지 걸리는 시간, 붙여넣기로 감싸인 긴 말이 훅에 어떤 꼴로 오는지(`<` 로 시작하면 사람 말로 세지 않는다)는 보지 못했다
- 실제 비서 claude 가 MCP image 블록을 받아 좌표를 맞게 말하는지(확대해 본 뒤에도 전체 그림 좌표로 말하는지), 알맞을 때만 묶는지, 지침대로 멈추고 묻는지, 설치판·실행 중인 서버(트레이)에서 도는지
