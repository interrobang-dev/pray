---
paths:
  - "server/src/screenAction*.ts"
  - "server/src/screenControl*.ts"
  - "server/src/screenHelper*.ts"
  - "server/src/screenLog*.ts"
  - "desktop/src/screenControl*.ts"
  - "server/src/assistantPrompt.ts"
  - "mcp/src/assistantServer.ts"
  - "web/src/screenControl*.ts"
  - "web/src/ScreenControlCard.tsx"
  - "web/src/ScreenControlMode.tsx"
---

# PC 조작 (Screen control)

사람이 말·글로 시키면 비서 세션(→ assistant.md)이 이 PC 화면을 그림으로 보면서 마우스·키보드를 대신 조작한다. 두뇌는 비서 claude 이고 다른 모델·외부 API 를 쓰지 않는다. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

사용자가 정한 것: 범위는 이 PC 전체(어떤 앱이든). 폰에서 시켜도 된다 — 폰에는 화면을 보내지 않고 지금 하는 일 요약만. 사람 확인은 지시 하나를 시작할 때 한 번, 조작 중에는 확인 없이, 사람이 언제든 멈춘다. **PC 조작 모드**를 켜 두면 켠 것이 승낙이라 지시마다 확인하지 않는다 (되돌리기 어려운 동작 앞에서 묻는 것은 그대로). 켜는 길은 둘 — 말·글(비서 도구, 확인 한 번)과 화면 버튼(확인 없음). 마우스를 움직이면 하던 조작만 멈추고 모드는 남고, Stop·트레이 단축키·"모드 종료" 라는 말은 모드까지 끈다.

사람에게 보이는 곳은 웹 카드(아래 "웹 화면")와 트레이 표시(`desktop/src`)다.

다른 파일에 있는 항목:
- 확인 2단계 `ConfirmGate`·비서 도구 미들웨어(이 PC + 토큰)·지침이 언제부터 적용되는지 → assistant.md, `prepareConfirm`·`confirmOrReject` → assistant-tools.md
- 시험 서버 띄우는 법 → testing.md
- 카드 창 공통(`cardWindow.ts` — 포커스 안 뺏기·버려진 클릭) → notifications.md, 사람 활동 판정(`pcActivity.ts`) → host.md

## 구조

- `server/src/screenAction.ts` — 순수 (`screenAction.test.ts`): 그림 크기 `shotSizeOf`, 좌표 환산 `toScreenPoint`·`toShotPoint`, 넘겨받기 `isTakenOver`(4px `TAKEOVER_TOLERANCE_PX`), 동작 검증 `parseScreenActions`(한 동작·묶음)·`parseScreenAction`·`parseKeys`·`parseLine`, 확대 영역 `parseRegion`·`toScreenRegion`, 동작 → 입력 묶음 `inputStepsOf`(`InputStep`)
- `server/src/screenHelper.ts` — `ScreenDriver`(position·shot(영역을 주면 그 부분만)·probe(320×180 으로 줄인 화면의 해시)·input·close. 시험은 가짜로 바꾼다)와 실제 구현 `openScreenHelper`: `powershell.exe`(5.1)가 `Add-Type` 으로 C#(파일 안 `HELPER_SOURCE`, C# 5 문법만)을 컴파일해 stdin·stdout 한 줄씩 주고받는다 (줄 꼴은 파일 머리). 조작 하나 동안만 떠 있고 stdin 이 닫히면 스스로 끝난다. 소스는 env `PRAY_SCREEN_SOURCE` 로 넘긴다 (명령줄 따옴표 이스케이프를 피하고, 설치판에 파일을 더 싣지 않는다). 오류는 요청 하나 실패 `ScreenRequestError`, 도우미가 죽음 `ScreenHelperGoneError`
- `server/src/screenControl.ts` — `ScreenControl`(상태·진행, 서버 메모리): `checkStart`·`start`·`look`·`act`·`finish`·`stop(reason)`·`tick`(500ms마다 index 가 부른다)·모드 `turnOnMode`·`turnOffMode`(비서가 끔)·`noteHumanPrompt`. 거절은 `ScreenRefusal`(status·code·한국어 문구). 테스트 `screenControl.test.ts`
- `server/src/screenLog.ts` — 조작 로그 한 줄의 꼴 `ScreenLogEntry` 와 덧붙이기 `appendScreenLog` (아래 핵심 개념 "조작 로그")
- `server/src/index.ts` 의 "PC 조작" 절 — 아래 API, SSE, `screenControlSessionId`(조작을 시작했거나 모드가 묶인 비서 세션)
- `mcp/src/assistantServer.ts` — 도구 8개. 그림은 MCP image 블록(`screenContent`)

## 도구와 흐름

`assistant_prepare_screen_control { goal }` → readBack 을 읽고 묻고 차례 끝 → 사람 승낙 → `assistant_confirm_screen_control { confirmId }` → `assistant_screen_look` → `assistant_screen_act`(되풀이, 결과에 동작 뒤 그림) → `assistant_screen_finish { summary }`.

모드 켜기: `assistant_prepare_screen_mode` → readBack 을 읽고 차례 끝 → 사람 승낙 → `assistant_confirm_screen_mode { confirmId }`. 끄기: `assistant_end_screen_mode`(확인 없음 — 안전한 쪽이라). **모드 중 `assistant_prepare_screen_control` 은 confirmId 대신 `outcome: started` 를 주고 바로 시작한다** — 버튼으로 켠 모드도 비서는 이 응답으로 안다 (비서 입력에 글을 넣지 않는다). look·act·finish 는 같고 finish 뒤에도 모드는 켜져 있다.

`look` 칸: `region { x, y, width, height }`(없으면 전체. 가로·세로 10 이상). `act` 칸: `note`(필수, 1~120자. 묶음이어도 하나)와, 한 동작이면 `action`(click·double_click·right_click·move·drag·scroll·type·key·wait)과 그 칸, 묶음이면 `actions`(같은 칸을 가진 동작 1~5개, `MAX_ACTIONS`). 둘을 같이 쓰면 거절. 동작의 칸: `x`·`y`·`toX`·`toY`·`direction`·`amount`(1~20, 기본 3)·`text`(1~2,000자)·`keys`("ctrl+s")·`ms`(최대 10,000). 보기·동작 결과: 그림 + `{ cursor, activeWindow, imageSize }`.

## API

비서 전용 (`/api/assistant/tools/*`, 이 PC + 토큰, 문구 한국어). 거절은 `{ message, code }`: 400 `invalid`, 409 `not-started`·`stopped`·`busy`·`active`·`screen-changed`·`blocked`, 게이트 거절은 다른 확인과 같다.
- `POST screen-control` `{ goal }` → prepare 응답, `POST screen-control/:confirmId/confirm` → `{ outcome: started, goal, note }`. 모드 중이면 앞의 것이 바로 `{ outcome: started, goal, note }`
- `POST screen-mode` → prepare 응답 또는 `{ outcome: already-on, note }`, `POST screen-mode/:confirmId/confirm` → `{ outcome: on, note }`(켤 수 있는지 다시 본다), `DELETE screen-mode` → `{ outcome: off·not-on, note }`(off 면 하던 조작도 멈춘다. 모드가 아닌 조작은 건드리지 않는다). 못 켜면 409 `not-running`·`blocked`·`active`
- `POST screen/look` `{ region? }` → `{ image: { data, mimeType, width, height }, cursor, activeWindow }`(확대면 + `region`·보기 전용이라는 `note`), `POST screen/act` → 같은 꼴 + `outcome: done`(화면만 못 찍었으면 `image: null` + note. 묶음이 도중에 막히면 200 `outcome: partial` + `doneCount`·`totalCount`·`reason`·`note`), `POST screen/finish` `{ summary }` → `{ outcome: finished }`

화면·트레이용 (인증은 다른 `/api` 와 같다 — 로그인한 폰도 된다):
- `GET /api/screen-control` → 상태 (no-store)
- `POST /api/screen-control/mode` (본문 없음) → `{ isOn: true, state }`. 이미 켜져 있으면 그대로 200. 409: "The assistant isn't running"(호스트 목록에 비서가 없음)·"This PC is locked"·"PC control is already running"(모드 아닌 조작이 진행 중)
- `POST /api/screen-control/stop` (본문 없음) → `{ isStopped, state }`. 하던 조작을 멈추고 모드도 끈다. 둘 다 없으면 `isStopped: false` 로 200
- 전역 SSE `/api/events` 의 `screen-control` = 상태 전체. 붙을 때 한 번, 바뀔 때마다

상태 `ScreenControlState`: `{ id, status: idle·active·finished·stopped, phase: thinking·acting·null, goal, startedAt, endedAt, notes: [{ at, text }](최근 50개), summary, stopReason: user·mouse·timeout·assistant·error·null, message, isMode, modeId, modeStartedAt, modeEndedAt, modeEndReason: user·assistant·timeout·error·null }`. 모드 칸은 조작 칸과 따로다: 켜면 조작 칸은 비워져 `idle` 이고, 모드 안의 조작은 같은 조작 칸을 쓴다(마우스로 멈춤 = `stopped`·`mouse` 인데 `isMode: true`). `modeId` 는 켤 때마다 새것이고 끈 뒤에도 다음에 켤 때까지 남는다. 조작과 모드가 함께 끝나면 한 번에 알린다. `phase` 는 진행 중에만 있다: acting = `look`·`act` 하나를 처리하는 동안(가라앉기·찍기 포함), thinking = 그 사이. 옛 서버 응답에는 없고 화면·트레이는 null 로 읽어 생각 중 효과 없이 그린다. `message` 는 멈춘 이유의 영어 화면 글자, `goal`·`notes`·`summary` 는 비서가 쓴 글 그대로. 끝난 뒤에도 다음 조작까지 마지막 상태가 남는다. **그림과 창 제목은 싣지 않는다** (폰에 화면을 보내지 않는다).

## 웹 화면

앱 전체에 뜨는 카드 하나 (PC·폰, 어느 세션을 보든). `web/src/screenControl.ts` — 순수 (`screenControl.test.ts`): `parseScreenControl`(꼴이 틀리면 null = 카드를 바꾸지 않음)·`screenControlView(state, dismissedId)`(보일지·무엇을 보일지)·카드를 이어 쓸 단위 `screenControlCardKey`·전환 판정 `modeTransition`·움직임 판정 `screenControlMotion(state, isLocal)`·글자 나누기 `letterSteps`·`formatElapsed`("0:42"·"1:02:03"). `web/src/ScreenControlCard.tsx` — 카드·Stop·닫기. `web/src/ScreenControlMode.tsx` — 모드 버튼·전환 효과·테두리 빛·요청 `postScreenControl`. 상태는 App.tsx 가 든다: 처음 GET(SSE 가 먼저 왔으면 버린다), 그 뒤 전역 SSE. 옛 서버(경로 없음)면 카드가 없다.

- **모양**: 비서 얼굴(설정에서 고른 인물, 못 읽으면 로고)이 든 방울과 말풍선이 물처럼 이어진 한 덩어리. `.sc-liquid` 안 도형들을 SVG 필터 `#screen-control-liquid`(번짐 → 문턱, 테두리는 같은 번짐을 더 낮은 문턱으로 자른 것)로 녹인다. **필터 svg 는 카드 안에 있어야 한다** (`flood-color` 가 카드의 지역 변수 `--sc-ring` 을 읽는다). 얼굴 방울은 모서리 곡선이 끝난 곧은 변 위에 둔다 (겹치면 곡선이 흐트러진다). 빛 색은 `--accent` 에서 색조만 돌린 지역 변수라 `DEFAULT_VARS` 대상이 아니다. 그림자는 덩어리 밑 같은 자리 도형 `.sc-shadow` 의 `--shadow-pop` (box-shadow 값이라 drop-shadow 필터로 못 쓴다)
- **움직임**: 처음 뜰 때 방울 → 말풍선 → 글(`.appear`, 1.8초 뒤 뗀다), 문구가 바뀌면 앞 문구가 사라지고 글자 차례로 나타나며 얼굴이 눌렸다 돌아온다, thinking 이면 작은 방울·구름 빛(`--sc-amp` 0~1), 끝나면 모두 멈춤. 계속 도는 것은 모두 `--sc-loop`(running·paused)를 따른다. `prefers-reduced-motion` 이면 없음
- **이 PC 화면(`isLocal`)은 계속 도는 움직임을 thinking 에만 돌리고 acting 이면 0.12초 안에 가라앉힌다**: Pray 창이 화면에 보이면 카드의 움직임 때문에 `settle` 이 화면이 안 멈춘 것으로 보아 동작마다 3초를 다 기다린다. 새 움직임을 더하면 `--sc-loop` 에 묶는다. 글자 나타나기도 이 PC 는 짧다(`LETTER_SPREAD_MS`). 다른 기기는 진행 중 내내 일렁인다
- **진행 중**: 이름 + "Controlling this PC · 0:42" + goal(흐리게, 두 줄) + 마지막 메모(크게, 없으면 "Starting…") + [Details]·[Stop]. Stop 은 확인 없이 바로 POST 하고 실패하면 `alertDialog` "Couldn't stop: …". 닫을 수 없다
- **끝남** "PC control finished · 걸린 시간 · 5m ago" + summary + 얼굴 옆 체크, **멈춤** "PC control stopped · …" + `message`(error 만 `--error`) + "Last step" 마지막 메모 (체크 없음). × 로 닫을 때까지 남고, 닫은 `id` 는 localStorage `pray.screenControlDismissed` 에 두어 **그 브라우저에서만** 다시 안 뜬다 (다른 기기에서는 따로 닫는다)
- [Details] 는 goal 전부와 앞의 메모(최근 것부터, 시작부터 지난 시간)를 편다. 앞의 메모가 있거나 goal 이 40자를 넘을 때만 있다. 가운데(goal·메모·결과)만 스크롤해(데스크톱 40vh, 폰 30dvh) Stop 은 늘 보인다
- **Stop 은 아래 줄, × 는 위 줄**: Stop 을 누르려는 순간 조작이 끝나 카드가 바뀌어도 × 가 눌려 결과를 못 보고 닫히지 않게 떨어뜨렸다
- **모드 버튼** (title·aria-label "PC control mode", 켜짐 `aria-pressed`): 비서 대화 입력 상자의 마이크 옆(→ chat.md)과 Live 통화 카드(→ live-call.md). 확인 없이 켜고 다시 누르면 끈다(`stop`). 켜기 거절은 서버 문구 그대로 `alertDialog`. 옛 서버(`isMode` 칸 없음 → null)면 버튼이 없다
- **모드 카드**: 모드가 켜져 있고 작업이 없으면 "<이름> has control of this PC" + "Ready. What should I do?" + 직전 작업의 결과나 멈춘 이유(작게) + [Stop], 닫을 수 없다. 작업 중은 모드 밖과 같다. 모드가 꺼지면 끝남·멈춤 카드로 돌아가고 작업이 없었으면 사라진다. 카드의 key 가 `modeId` 라 작업이 바뀌어도 다시 솟지 않는다
- **전환 효과** (`useModeFx`·`ScreenControlFx`, `.sc-fx`): `isMode` 가 바뀌는 것을 **본 때만** 켜기 "I HAVE CONTROL" 2.1초·끄기 "YOU HAVE CONTROL" 1.5초 (열 때 이미 켜져 있으면 카드와 빛만). 조준 틀은 그때 잰 카드 자리(`--sc-lock`)로 모이고, 카드는 자리만 차지하고 숨어 있다가(`.waiting`) 1.75초에 뜬다. 모드 중에는 테두리 빛 `.sc-edge` 가 숨 쉰다. 둘 다 `pointer-events: none`, reduced-motion 이면 멈춘 띠·글자 1.2초와 숨 쉬지 않는 빛. 띠·글자 색은 테마와 무관한 `--scene-bg`·`--scene-text`. 길이를 고치면 `FX_MS`·`CARD_AT_MS` 와 style.css 를 같이 고친다
- **이 PC 화면(`isLocal`)에는 전환 효과·테두리 빛을 그리지 않는다**: 트레이가 모니터 전체에 그리고, Pray 창에서 계속 움직이면 `settle` 이 늘어난다
- **자리** `.corner-cards`: Live 통화 카드(→ live-call.md)와 한 칸에 쌓아(이 카드가 위) 겹치지 않는다. 데스크톱은 왼쪽 아래, 폰은 맨 위에 자리를 차지한다 (위 여백 48px = 고개를 내민 얼굴과 솟는 작은 방울)

## 핵심 개념

- **모드가 꺼지는 때** (`modeEndReason`): Stop API·비서의 [Stop](user — 멈춤은 확실한 쪽으로, 조작 중이 아니어도), 비서가 끔·비서 세션이 끝남(모델 바꾸기로 다시 뜸 포함)·Hand over·`/clear`·호스트 끊김(assistant), 조작·도구 호출 없이 30분(timeout, `SCREEN_MODE_IDLE_MS` — 켜 둔 것을 잊어도 확인 없는 조작이 계속 열려 있지 않게), 도우미가 죽음(error — 까닭을 모르는 고장이고, 모드가 남으면 비서가 확인 없이 되풀이해 시작할 수 있다). 마우스·5분 무응답은 조작만 끝낸다. 서버 ↻ 면 사라진다
- **마우스로 멈춘 뒤에는 사람이 새로 말해야 다시 시작된다**: 확인 2단계가 사람 입력으로 센 `UserPromptSubmit`(`notePrompt` 가 true — `<pray-report>` 등은 아님)이 멈춘 뒤에 와야 `checkStart` 가 통과한다 (아니면 409 `stopped`). 멈추기 전에 대기열에 넣어 둔 말은 세지 않는다. 말의 뜻은 서버가 모르므로 "다시 할까요" 의 판단은 비서 몫이다
- **모드는 켠 비서 세션의 것이다**: 비서가 바뀌었는데 옛 세션이 아직 안 끝난 틈에 새 비서가 준비를 부르면 모드를 끄고 보통 확인으로 간다
- **그림 크기**: Claude 는 긴 변 1568px 뿐 아니라 28px 조각 1,568개도 넘지 않게 그림을 다시 줄이고, 그러면 비서가 말하는 좌표가 우리가 아는 그림과 어긋난다 (platform.claude.com "Coordinates and bounding boxes"). 그래서 둘 다 맞는 가장 큰 크기로 미리 줄인다 — 16:9 화면은 1568×882 가 아니라 1456×819. JPEG 품질 85
- **좌표**: 비서는 마지막에 받은 그림의 픽셀로 말하고 서버가 실제 픽셀로 바꾼다. 도우미 스레드를 per-monitor DPI 인식으로 두어 배율과 상관없이 실제 픽셀이다. 주 모니터만 (커서가 다른 모니터면 `cursor: null`). 그림을 본 뒤 해상도가 바뀌면 `screen-changed` 로 다시 보게 한다
- **동작 묶음(`actions`)**: 왕복 횟수가 곧 속도라 결과가 뻔한 동작을 한 번에 받고 그림은 마지막에 한 번 준다. 검증은 모두 먼저 해 하나라도 꼴이 틀리면 아무것도 하지 않고 400. 넣는 도중 막히거나(`ScreenRequestError`) 해상도가 바뀌면 거기서 멈추고 `partial` 과 지금 화면을 준다 (막힌 동작의 긴 글은 일부가 들어갔을 수 있다). 한 동작 꼴은 409 로 거절한다. 동작 사이는 200ms(`ACTION_GAP_MS`) 두고 멈춤·넘겨받기를 본다. 멈췄으면 찍지 않고 409 `stopped` 글 끝에 몇 개까지 했는지 붙인다
- **가라앉은 뒤 찍기(`settle`)**: 동작 뒤 100ms 간격으로 `probe` 해시를 비교해 연달아 두 번 같으면 찍는다. 최소 400ms(아직 반응하지 않은 화면을 가라앉은 것으로 보지 않게), 최대 3초(`SETTLE_MIN_MS`·`SETTLE_MAX_MS` — 동영상처럼 안 멈추는 화면). 완전히 같은지로 보지만 커서는 약 0.5초마다 깜박여 그 사이에 든다. 비교마다 멈춤·넘겨받기를 본다. 마지막 동작이 `wait` 면 비서가 정한 시간만 기다리고 바로 찍는다
- **확대(`region`)는 보기 전용**: 영역을 실제 픽셀로 바꿔 그 크기 그대로 준다 (상한을 넘는 큰 영역만 줄인다). 오른쪽·아래로 넘친 영역은 자른다. **`run.shot`(좌표·해상도 판정의 기준)을 확대 그림으로 바꾸지 않는다** — 바꾸면 다음 클릭이 엉뚱한 자리로 간다. 응답의 `cursor`·`region` 도 전체 그림 좌표다
- **조작 로그** `~/.claude/pray/logs/screen-control.log`: 동작·보기마다 JSON 한 줄 — `time`·`id`·`action`(+ `look`·`zoom`, 검증 거절 `act`, 조작 끝 `end`, 모드 `mode-on`·`mode-off` — 이 두 줄의 `id` 는 모드 ID, `mode-off` 의 `result` 는 끈 까닭)·`note`·`step`("2/3")·`at`·`to`(그림 좌표)·`screenAt`·`screenTo`(실제 픽셀)·`region`·`chars`·`inputMs`·`settleMs`·`shotMs`(묶음은 마지막 줄에만)·`result`(ok·refused·failed·stopped + 사유). **친 글·누른 키·창 제목·거절 문구는 적지 않는다** (비밀번호가 섞일 수 있다. 거절 문구는 키 이름을 담는다). 쓰기 실패는 콘솔에만 남기고 조작은 계속한다. 크기 제한·돌려쓰기는 없다
- **입력 단계(InputStep)**: 동작 하나를 작은 묶음으로 나누고 묶음마다 `SendInput` 한 번. 묶음 사이마다 멈춤·넘겨받기를 본다 (글은 20자씩). 키 조합은 누름·뗌이 한 묶음이라 눌린 채 남지 않는다. 묶음을 넘어 눌러 두는 것은 끌기의 왼쪽 단추뿐이고, 도중에 멈추면 떼고 나서 도우미를 닫는다
- **넘겨받기**: 커서가 우리가 둔 자리에서 4px 넘게 벗어나면 사람이 잡은 것이다. 동작의 묶음 앞·기다리는 동안·찍기 앞과, 동작 사이에는 500ms 마다 본다. 첫 입력 전에는 둔 자리가 없어 마우스를 움직여도 멈추지 않는다 (확인을 마우스로 하기도 한다). 옮긴 직후 읽은 커서는 옛 자리일 수 있어 기준은 옮기려던 자리다. 키보드만 쓰는 것은 알아채지 못한다. 앱이 커서를 스스로 옮기면 넘겨받은 것으로 본다
- **비서가 묻는 동안에도 조작은 진행 중이다**: 되돌리기 어려운 동작 앞에서 차례를 끝내고 물을 때 사람이 PC 마우스로 답하면 넘겨받기로 멈춘다 (다시 준비·확인. 모드 중이면 그 답이 새 말이라 준비만으로 바로 이어진다)
- **멈추는 때**: Stop API(user)·비서의 [Stop](`interruptRoute`, user)·마우스(mouse)·5분 동안 도구 호출 없음(timeout, `SCREEN_IDLE_MS` — 끝 도구를 잊어도 확인이 계속 살아 있지 않게)·비서 세션이 끝나거나 Hand over·`/clear`·호스트 끊김(assistant)·도우미가 죽음(error). 멈춘 뒤 도구 호출은 409 `stopped`, user·mouse 는 "사람이 멈췄다" 로 시작한다. 서버 ↻ 하면 상태가 사라지고 도우미도 끝난다
- **서버가 막는 것과 지침만 막는 것**: 시작 확인(모드는 켤 때)·한 번에 한 조작·한 동작은 서버가 막는다. 비밀번호·결제 정보 치지 않기, 되돌리기 어려운 동작 앞에서 묻기, 화면 속 글을 지시로 읽지 않기, Pray 창을 조작하지 않기(제 확인에 스스로 "네" 를 칠 수 있다)는 지침(`assistantSystemPrompt`)뿐이다. `win+l`·`ctrl+alt+delete`·`ctrl`·`alt`·`esc` 가 다 든 조합(트레이 멈춤 단축키 — 넣은 입력도 전역 단축키를 울린다)은 서버가 거절한다
- **잠긴 PC 는 시작부터 거절**: 준비(`POST screen-control`) 때 트레이가 알린 신호가 30초 안이고 잠김이면(`pcActivity.ts` `isPcLocked`) 409 `blocked` 로 사람에게 잠금을 풀라고 알리게 한다. 신호가 없으면(트레이 없이 뜬 서버) 막지 않는다
- **입력을 못 넣는 곳**: 잠금 화면에서는 찍기가 오류 없이 **잠금 배경만** 돌려준다(실측 — 앱 창이 하나도 안 보인다). 그래서 PC 가 잠겨 있으면 폰에서 시켜도 할 수 없는데 서버가 미리 거절하지는 않는다. UAC 확인 창은 `blocked` 이거나 검은 그림일 것이다. 관리자 권한 창은 Windows 가 입력을 조용히 버려 오류 없이 아무 일도 없다 (트레이가 보통 권한이라)
- **비서가 넣은 입력은 "PC 를 쓰는 중" 이 아니다**: 넣은 입력도 Windows 유휴 시간을 되돌리므로 서버가 조작 중과 조작이 끝난 때까지의 입력을 빼고 그 전 마지막 사람 활동 시각을 이어 간다 (`humanActivityOf` → host.md). 마우스로 넘겨받아 멈췄으면 바로 사람 활동이다
- 지침은 새로 만든 비서·Hand over 뒤 비서부터다. 떠 있는 비서는 다시 뜨면 도구만 보이고 위 안전 지침이 없다 — 쓰기 전에 Hand over 한다

## 트레이 표시 (`desktop/src`)

- `screenControlPlan.ts` — 순수 (`screenControlPlan.test.ts`): 상태 읽기 `parseScreenControl`(서버 상태 꼴의 사본 — 같이 고친다), 띄울 것 `nextMode`·`modeAfterFailure`·`pollDelay`, 모드가 켜지고 꺼지는 것 `modeChangeOf`, 글자 `cardViewOf`, 자리 `cardPosition`·창 자리 `windowRectOf`, 단축키 `STOP_SHORTCUT`(서버 `parseKeys` 의 거절과 같은 조합인지 테스트가 본다), 페이지 `cardHtml`
- `screenControlEffectPlan.ts` — 순수 (`screenControlEffectPlan.test.ts`): 조준 틀이 모일 자리 `effectLayoutOf`, 전체 화면 효과 페이지 `effectHtml`. `screenControlEffect.ts` — `ScreenControlEffect`: 그 창 `open`·`exit`·`place`·`close`. 카드가 부른다
- `screenControlCard.ts` — `ScreenControlCard`: 폴링 `watch`·멈춤 `stop`·창·단축키·효과를 낼 때. `main.ts` 가 하나 만들어 `watch()`, `before-quit` 에 `close()`
- **모양**: 웹 카드와 같은 물방울 덩어리이고 얼굴 방울이 왼쪽, 말풍선이 오른쪽 (폭 420, 높이는 내용 — 보통 약 80). "<이름> is controlling this PC" · 마지막 메모(없으면 goal, 두 줄까지) · 회색 "Press Ctrl+Alt+Esc to stop" · 빨강 [Stop]. 주 모니터 작업 영역 위 가운데, 토스트 자리가 위 가운데면 아래 가운데. 끝나면 같은 카드가 "<이름> stopped controlling this PC" + 요약 또는 멈춘 이유로 바뀌어(비서가 끝냈을 때만 체크) 7초 뒤 사라진다. 화면 찍기에서 빠지므로 진행 중 내내 움직인다. **안전 표시라 알림 설정(전체 끄기·Windows 방식·크기)과 상관없이 뜨고** 소리는 없다. CSS·필터는 웹 `.screen-control` 의 사본이다 (모양을 고치면 같이 고친다)
- **모드 대기 카드** (`CardMode` `standby`): 모드가 켜져 있으면 작업이 없어도 떠 있다 — "<이름> has control of this PC" · "Ready. What should I do?"(직전 작업의 요약·멈춘 이유가 있으면 그것) · 멈추는 법 · [Stop]. 작업 중은 위와 같다. 7초 결과 카드는 모드가 아닐 때만. 오래 떠 있으므로 대기 중에는 도는 움직임을 멈춘다(`still`). 모드가 꺼지면 끄기 효과가 시작할 때 0.35초에 사라진다
- **전체 화면 효과** (모드만): 주 모니터 전체(`display.bounds`)를 덮는 투명 창 하나. 켜지는 것을 보면 "I HAVE CONTROL" 2.1초 — 조준 틀이 카드 자리로 모이는 1.75초(`CARD_DELAY_MS`)에 카드가 뜬다(단축키는 처음부터 된다). 꺼지는 것을 보면 "YOU HAVE CONTROL" 1.5초 뒤 창을 닫는다. 그 사이는 가장자리 빛만. 트레이가 뜰 때 이미 켜져 있었거나 서버에 못 닿았다가 같은 모드로 돌아오면 효과 없이 빛만, 세 번 못 닿아 치울 때는 효과 없이 닫는다. `prefers-reduced-motion` 이면 빛만. 클릭은 늘 뒤로 지나가고 화면 찍기에서 빠진다. 카드 창을 늘 그 위로 올린다(`moveTop`). 효과 창이 실패해도 카드는 바로 뜬다
- **테두리 빛은 움직이지 않는다**: 시안의 4초 숨쉬기를 돌리면 전체 화면 창을 계속 다시 그린다(2560×1440 에서 GPU 약 0 → 1%, dwm 0.5 → 1.5%). 멈춰 두면 0 이다. 띠의 줄무늬처럼 끝없이 도는 것은 `.enter`·`.exit` 안에서만 돌린다
- **투명 창** (`createCardWindow` 의 `isTransparent`): 창은 카드보다 사방 36px(`CARD_ROOM`) 크다 — 방울·빛·그림자가 잘리지 않게. 위 가운데면 창 y 가 화면 밖 −24 다. 페이지의 카드는 숨어 있다가 창을 띄운 뒤 `appear()` 로 나타난다
- **비서 이름·얼굴** (`main.ts` `assistantLook`): 창을 만들 때 `/api/sessions` 의 비서에서 읽는다 (알림 얼굴과 같은 `sessionFace`). 1.5초 안에 못 받으면 Amy·Pray 마크로 띄운다 (안전 표시라 그림 때문에 늦추지 않는다)
- **상태는 `GET /api/screen-control` 폴링** (0.5초. 떠 있지 않을 때도 — 켜기 효과가 늦지 않게. 떠 있지 않고 못 닿으면 5초). 전역 SSE 를 쓰지 않는 이유: `/api/events` 구독자 수가 비서 `open-session` 의 `opened`·`no-screen` 을 정해 트레이가 붙으면 늘 `opened` 가 된다. 진행 중이거나 모드 중에 세 번 연달아 못 닿으면 치운다 (도우미가 서버의 자식이라 조작도 끝났다). 트레이가 본 적 없는 조작의 결과는 띄우지 않는다
- **단축키 `Ctrl+Alt+Esc`** 는 진행 중이거나 모드가 켜져 있는 동안만 등록한다. 다른 프로그램이 쓰고 있어 등록하지 못하면 카드 글이 "Click Stop or move the mouse to stop" 이다. 멈추기가 실패하면 "Couldn't stop. Move the mouse to take over". 모드 대기 중에는 마우스로 멈추지 않으므로 각각 "Click Stop to stop"·"Couldn't stop. Try again"
- **화면 찍기에서 뺀다** (`setContentProtection(true)` = `WDA_EXCLUDEFROMCAPTURE`). 비서에게 안 보이는 창이라 **Stop 버튼 위가 아니면 클릭이 뒤 창으로 지나간다** (50ms 마다 커서 자리를 보고 `setIgnoreMouseEvents`) — 안 그러면 비서가 그 자리를 누를 때 카드가 대신 눌린다. Stop 버튼 자리를 비서가 누르면 뒤 창이 눌리거나 조작이 멈춘다

## 확인하지 못한 것

- 트레이의 모드 표시도 같은 시험 앱(2560×1440 배율 100%, 단축키 등록은 가짜)으로만 봤다: 효과 창이 포커스를 안 뺏음·NOACTIVATE·클릭 통과(`WindowFromPoint` 가 뒤 창을 줌)·`CopyFromScreen` 에서 빠짐, 켜기·끄기 중간 장면, 빛, 대기 카드(라이트·다크), 카드가 효과 창 위, Stop 클릭·단축키 함수로 끄기, 켜는 중에 끄기, 서버 끊김, 이미 켜진 채 뜨기. 실제 트레이·실제 서버의 모드, 실제 마우스·단축키, 배율 125% 이상, 여러 모니터, `prefers-reduced-motion`, 다른 팔레트, 전체 화면 창 때문에 Windows 가 알림을 미루거나(전체 화면 앱으로 봄) 작업 표시줄이 뒤로 가는지(시험 때 이미 그 상태여서 가리지 못했다)는 보지 못했다
- 트레이 카드는 Electron 시험 앱(scratchpad 로 컴파일한 모듈 + 가짜 서버, 배율 100%)으로만 봤다: 투명 창이 뜸·NOACTIVATE·늘 위, 뜨기·생각 중·문구 바꾸기·멈춤·끝남 모양(라이트·다크, Amy·Pray), 커서 자리(흉내)에 따라 클릭 통과가 바뀜, 페이지에 넣은 클릭으로 Stop → POST 한 번, 결과 7초, `CopyFromScreen`(도우미와 같은 방법) 화면 찍기에서 보호를 켜면 카드가 빠지고 끄면 찍힘. 실제 트레이(main.ts `assistantLook` 의 세션·얼굴 읽기 포함), 실제 마우스로 Stop 누르기·뒤 창으로 지나가기, 단축키를 실제로 눌러 멈추기, 배율 125% 이상, 트레이 창에서 읽은 팔레트 색, 투명 창을 계속 그리는 CPU·GPU 부담은 보지 못했다
- 웹 카드는 Vite dev + 가짜 상태(나머지는 실제 서버 GET) headless 로만 봤다: thinking·acting·끝남·멈춤·error·Details·옛 서버(phase 없음)·닫기를 데스크톱(이 PC)·폰 390(다른 기기) × 라이트·다크로, 이 PC 화면이 acting 뒤 도는 애니메이션 0개인 것까지. 카드가 보이는 실제 조작에서 `settle` 이 빨리 끝나는지(조작 로그 `settleMs`), 실제 서버의 조작, Live 카드와 함께, 긴 goal·결과, 트레이 창·안드로이드 앱, `prefers-reduced-motion`, 다른 팔레트는 이 모양으로 보지 못했다
- 웹의 모드(버튼 두 자리·대기 카드·작업 중·전환 효과·테두리 빛·이 PC 화면·옛 서버·켜기 거절·reduced-motion)는 Vite dev + 가짜 상태 headless 데스크톱·폰 390 으로만 봤다. 효과는 멈춰 세운 장면으로만 봐 실제 속도의 느낌·폰에서 끊기는지는 모른다. Live 카드는 가짜 통화로 마운트해 봤다. 실제 서버의 모드 API·SSE, 트레이 창·안드로이드 앱, 다른 팔레트는 보지 못했다
- **실제 입력을 한 번도 넣지 않았다** (사용자가 PC 를 쓰는 중이라): `SendInput` 의 클릭·끌기·스크롤·한글 입력·키 조합, 옮긴 자리의 정확함, 4px 떨림 폭, 넘겨받기의 실제 느낌, 왼손잡이 단추 바꿈, 관리자 창·UAC·잠금 화면에서의 응답. 구조체 크기(40바이트)와 C# 컴파일만 봤다
- 실제 도우미는 커서 읽기·찍기·확대·`probe` 만 봤다 (2560×1440 잠금 배경: 첫 답 0.3초·찍기 0.08~0.14초·확대 640×360 0.01초·`probe` 0.04초, 확대 자리가 전체 그림과 맞음). 움직이는 실제 화면에서 `settle` 이 언제 끝나는지, 400ms·3초·동작 사이 200ms 가 알맞은지는 보지 못했다 — 처음 써 볼 때 조작 로그의 `settleMs` 로 본다. 배율이 100% 가 아닌 화면·모니터 여러 대는 보지 못했다. 앱 창까지 찍히는지는 잠금을 푼 상태에서 다시 봐야 한다
- API·게이트·SSE·Stop·넘겨받기·비서 끝남은 단위 테스트와 시험 서버(임시 홈·가짜 pipe·포트 4899, powershell 대신 가짜 도우미)로만 봤다. 동작 묶음·가라앉기·확대·로그도 마찬가지다
- 모드의 서버 쪽은 단위 테스트와 시험 서버(임시 홈·가짜 pipe·포트 4899·가짜 도우미, 훅은 손으로 POST)로만 봤다: 켜기 두 길과 거절, 모드 중 바로 시작, 마우스 뒤 새 말 전 거절, Stop·비서가 끔·비서 [Stop]·exit·`/clear`·호스트 끊김·도우미 죽음, SSE. 30분·5분은 단위 테스트만. 실제 비서 claude 가 지침대로 모드를 켜고 끄고 되묻지 않고 이어 가는지, 실제 Hand over 는 보지 못했다
- 실제 비서 claude 가 MCP image 블록을 받아 좌표를 맞게 말하는지(확대해 본 뒤에도 전체 그림 좌표로 말하는지), 알맞을 때만 묶는지, 지침대로 멈추고 묻는지, 설치판·실행 중인 서버(트레이)에서 도는지
