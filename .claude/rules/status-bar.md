---
paths:
  - "web/src/App.tsx"
  - "web/src/MachineSwitcher.tsx"
  - "web/src/machines*.ts"
  - "web/src/systemMemory*.ts"
  - "web/src/reconnect*.ts"
  - "web/src/ClaudeUpdateStatus.tsx"
---

# 상태 표시줄·끊김 띠

화면 아래 전체 폭 상태 표시줄(App.tsx — 지금 PC 칩·PC 메뉴·Shift+F, 사용량 자리, Hooks missing, Needs approval, Shells, RAM, 집계, Server/Host ↻)과 서버·호스트가 끊겼을 때 화면 맨 위에 뜨는 끊김 띠(`reconnect.ts`)를 다룬다. 3열 화면 틀·목록·패널은 web-app.md.

공통 규칙·상태·실행 방법·문서 지도는 루트 `CLAUDE.md`. 본문의 "위·아래 …" 는 web-app.md 한 파일이던 때의 말이라 가리키는 항목이 web-app.md 에 있을 수 있다. 이 영역을 고치면 그 줄을 고쳐 쓴다.

다른 파일에 있는 항목:
- 사용량 칸(`UsagePanel`)·사용량 창 → accounts.md
- Shells 칸(`ShellsStatus`)·Shells 창 → chat-panes.md
- Hooks missing 의 서버 쪽(`hookInstall.ts`)·`hookStatus.ts` → host.md
- RAM·재시작 API 경로 → server-api.md, 호스트·서버 ↻ 의 동작 → tray.md
- PC 의 https 주소(`httpsUrl`, Tailscale serve) → security.md, 트레이 창이 다른 PC 로 옮겨 가는 허용 → tray-app.md
- 커맨드 팔레트의 PC 옮겨 가기 → toolbar.md
- Claude update N 의 판정·재시작 규칙(`claudeUpdateRows`·`POST /api/sessions/:id/restart`) → session-state.md "Claude Code 업데이트 알림"
- 상태 표시줄로 세션 고르기(`selectSession`·`officeFocus`)·Shells 줄 `openShell`·폰 패널 밀기 → web-app.md (`App.tsx`)

## 구조

- App.tsx 의 **화면 아래 전체 폭 상태 표시줄**(`.status-bar`, 22px 한 줄(폰 40px). 3열은 그 위 `.layout`): 맨 왼쪽 지금 PC 칩(아래)·사용량(`UsagePanel`), 오른쪽 끝으로 "⚠ Hooks missing"(서버가 settings.json 에 Pray 훅을 못 넣었을 때만, 빨간 글자 버튼, 누르면 다시 넣어 봄 → host.md `hookInstall.ts`) · "Needs approval N"(있을 때만, 빨간 글자 버튼. 누르면 그 중 첫 세션을 연다. 폰은 글자를 빼고 빨간 점 + 수) · "Shells N"(`ShellsStatus`, Shells.tsx. 폰은 0 이면 숨긴다 — 자리를 차지하면 사용량 끝이 잘려서) · "RAM N%"(이 PC 메모리 사용률 = (전체−여유)/전체 반올림, 80% 이상 주의색·90% 이상 빨강 굵게(`memoryLevel`), title·aria-label "Memory 19.8 / 32.0 GB". `systemMemory.ts`, 5초마다 `GET /api/system/memory`, 실패하면 숨김, 폰은 숨김) · "Working N · On duty N" · 연결 상태와 재시작 버튼 (아래). **지금 PC 칩 "office"**(▾ 없음 — 사용량·Shells 처럼 hover 바탕만. `MachineSwitcher.tsx`·`machines.ts`·test. `GET /api/machines` 의 isSelf 이름, title "This PC · <hostName> · Shift+F2". Tailscale 이 ready 가 아님·지금 PC 없음·404·JSON 아님이면 숨김, 네트워크 오류는 앞 값 유지. 처음 뜰 때·메뉴를 열 때·커맨드 팔레트를 열 때 받는다. 누르면 상태 표시줄 위 fixed 메뉴 "Switch PC"(`.menu-list` 모양, 칩 왼쪽 끝에 맞춤, 바깥 클릭·Esc(칩으로 포커스)로 닫힘 `useDismiss`): 줄 = 온라인 점(`.dot on`)·이름·hostName·단축키 회색 "Shift+F2"(폰은 숨김), 순서 지금 PC(✓, 누를 수 없음)와 갈 수 있는 PC 를 섞어 이름순(= Shift+F 번호 순) → 갈 수 없는 PC(번호가 없어 아래로 모은다. 이름순, 흐리게 + 이유 "Offline"·"Pray not running"·"No address"). 고르면 `openMachine` 이 화면 전체 덮개(`.switching-overlay`, 모달·대화 창 위, 트레이 창은 제목 띠 아래부터, 아래는 안 눌림) 가운데 카드 "Switching to home…" + 회색 주소(도는 고리는 끊김 띠 것)를 body 에 직접 붙이고(메뉴·Shift+F·커맨드 팔레트가 모두 이 함수라 React 밖) 그 PC 주소로 `window.location.assign` — **주소 `switchUrlOf`: `httpsUrl`(그 PC 의 Tailscale serve https, → security.md) 이 있으면 https, 없거나(옛 Pray·serve 꺼짐) 안드로이드 앱 WebView(`window.PrayApp`)면 http `url`** (다른 기기 브라우저는 http 면 마이크가 없다. 앱은 자체 녹음이고 포트가 다른 주소는 폰 브라우저로 내보낸다 → android.md 링크 판정). 덮개 회색 주소는 origin, 메뉴 줄 title 은 https 면 "Open Pray on home over HTTPS". https 로 처음 가면 그 PC 의 메일 로그인 화면이 뜨고(serve 리스너는 메일 로그인만) origin 이 달라 `pray.lastSession` 도 따로라 `#resume` 은 그 origin 에서 연 세션만 된다 — 새 페이지가 뜨면 함께 사라지고, 15초 넘게 안 넘어가면 덮개를 지우고 알림 창 "Couldn't reach home. …", 뒤로 가기로 bfcache 에서 되살아나면(`pageshow` persisted) 덮개를 지운다. 트레이 창도 같은 창이 옮겨 간다(허용은 desktop, https 주소 포함 → tray-app.md). 다른 PC 가 없으면 "No other PCs on Tailscale". 폰은 칩 이름 84px 말줄임, 메뉴 화면 폭·줄 44px). **Shift+F1~F12 = 그 번호의 PC 로 바로 옮겨 가기** (`shortcutMachines`: 지금 PC + 옮겨 갈 수 있는 PC 를 Tailscale 이름순 — 지금 PC 도 넣어 어느 PC 에서든 같은 키가 같은 PC(home F1·office F2). 지금 PC 번호는 아무 일 없음. 번호를 바꾸려면 Tailscale 기기 이름을 바꾼다(사람이 정한 방식). 이름이 사이에 끼는 PC 가 생기면 뒤 번호가 밀린다. 번호가 있는 키만 window 캡처 단계에서 가로채 터미널 탭에서도 되고 그 키는 pty 로 안 간다. `.dialog-overlay` 가 떠 있거나 칩이 숨으면 안 가로챈다. 목록은 칩과 같은 값이라 그사이 켜진 PC 는 메뉴·팔레트를 열어야 번호가 생긴다). 연결 상태와 재시작 버튼 "Server ● ↻"·"Host ● ↻" (서버 ↻ 는 서버 연결이 끊겼을 때, 호스트 ↻ 는 호스트가 끊겼을 때 비활성. 둘 다 확인 창 뒤 위 재시작 API. 다시 붙는 중이면 그 ↻ 가 돌고 점이 숨쉰다 — 아래 끊김 띠). "Working" 은 working + waiting(백그라운드 결과를 기다리는 중이라 아직 일하는 것) 을 센다. 집계는 근무 세션만 센다 (휴식·퇴근은 훅 상태가 남아 있어도 안 센다). 폰은 목록 화면에서만 보이고(패널이 열리면 숨겨 입력 상자가 화면 맨 아래에 온다) 높이 40px·버튼은 그 높이 전부(연결 ↻ 는 36×40, 바탕 없음)이고, 360px(갤럭시 S26) 한 줄에 들어가게 "Remaining"·연결 상태 글자·RAM·집계를 빼고(연결 상태는 점과 ↻ 만) 사용량 ↻ 는 사용량 창 머리로 옮긴다 (→ accounts.md). 그래서 360px 에서 승인 대기가 없으면 다 보이고, 승인 대기·긴 사용량 글이면 오른쪽은 그대로 두고 사용량 끝이 잘린다 (사용량 줄은 그대로 눌린다). 그 위 창(사용량·Shells·PC 메뉴)은 표시줄 위 44px.
- **Claude update N** (`web/src/ClaudeUpdateStatus.tsx`, 판정은 session-state.md "Claude Code 업데이트 알림"): 주의색 글자 버튼(Shells N 과 같은 꼴), 누르면 Shells 창과 같은 자리·면의 팝오버(400px, `useDismiss`, 보내는 동안은 바깥 클릭으로 안 닫힘. 모달이 아닌 것은 사용량·Shells·PC 메뉴처럼 상태 표시줄 창이라서) — 머리 "Claude Code 2.1.339 installed", 줄 = 이름 · 지금 버전 · 상태(Ready / Restarting… / 막는 이유 회색 "Wait until claude finishes"·외부 "Restart it in its terminal" / 서버 409 문구 빨강), 아래 "Busy sessions are skipped" + [Restart N](N = 지금 재시작할 수 있고 Restarting… 이 아닌 웹 세션). 누르면 그 세션들만 **기존 `POST /api/sessions/:id/restart` 를 한 세션씩 차례로** 보낸다 (Lead models 창과 같은 방식 — 호스트가 claude 를 끄고 띄우는 일이 몰리지 않고, 판정·409 가 한 세션 재시작과 한 곳이라 새 API 를 두지 않았다). 받아들인 줄은 App `beginRestart` 로 패널 한 줄과 같은 5초 "Restarting…", 실패 줄은 문구가 남고 다시 [Restart N] 에 들어간다. 모두 새 버전이 되면 항목·창이 사라진다. 폰은 숨긴다 (360px 한 줄에 자리가 없다. 패널 한 줄은 그대로 있다)
- **끊김 띠** (`web/src/reconnect.ts` 순수 함수 `nextOutage`·`bannerOf`·`presentWebIds`, `reconnect.test.ts`): 서버·호스트가 끊겼다 다시 붙을 때까지 화면 맨 위(`.app` 의 `<main>` 위, 자리를 차지해 layout 을 민다 — 덮지 않아 화면은 그대로 쓴다)에 한 줄 띠 `.reconnect-band`(`role="status"`, 지시 말풍선 색 `--relay-*` + 도는 고리). 이유와 상관없이(트레이 메뉴·갑작스러운 끊김 포함) 띄우고, 화면 ↻ 를 누른 뒤 15초 안에 끊긴 것만 "Restarting server…"·"Restarting host…", 그 밖은 "Reconnecting to server…"·"Reconnecting to host…". 단계: SSE 가 끊김 → 서버, 서버는 붙었는데 `isHostReachable` false → 호스트, 둘 다 붙었는데 끊기기 전(마지막으로 다 붙어 있던 때) 근무 중이던 웹 세션이 아직 근무가 아님 → "Resuming sessions 3/7"(목록에서 빠진 세션은 기다리지 않는다), 다 돌아오면 초록 "✓ Reconnected" 2초 뒤 사라진다. 끊긴 지 0.8초 안에 다시 붙으면 띄우지 않고 그때는 Reconnected 도 없다. 호스트가 붙은 뒤 90초가 지나도 덜 돌아오면 그만 기다리고 주의색 "Resumed 6/7 · check the session list" 를 6초 (폴더가 없어진 세션처럼 영영 안 돌아오는 것이 있다). 끊긴 동안만 250ms 시계로 다시 계산한다. **SSE 는 `CLOSED` 가 되면 3초 뒤 새로 만든다** — 연결 거절은 브라우저가 알아서 다시 붙지만 200 이 아닌 응답(502·503 등)을 받으면 EventSource 가 영영 멈춰 띠가 끝나지 않았다

## 확인하지 못한 것

- 상태 표시줄 PC 칩·메뉴·Shift+F 단축키는 Vite dev + 실제 서버 `/api/machines` headless 데스크톱·폰 390 다크로 봤다 (Shift+F 로 옮겨 가기까지. 덮개는 같은 마크업을 넣어 모양만, 15초 시간 초과·bfcache 는 못 봤다). 트레이 창에서 옮겨 가기·라이트 테마·hover 모양·실제 키보드로 누른 Shift+F 는 보지 못했다 https 로 옮겨 가기는 단위 테스트(`switchUrlOf`)와 시험 서버(가짜 serve·probe) 빌드 화면의 메뉴 title 까지만 봤다 — 실제 https 로 옮겨 가 메일 로그인·덮개·인증서를 처음 받을 때 15초를 넘는지·트레이 창·앱 WebView 에서 http 로 가는지는 보지 못했다 (두 PC 를 새 버전으로 올려야 해서)
- 끊김 띠는 가짜 서버(web/dist + 시간표대로 호스트 끊김·세션 되살리기·SSE 닫고 503)와 headless(데스크톱·폰 390, 다크)로만 봤다: 단계 글자·↻ 회전·Reconnected·503 뒤 다시 붙기. 실제 서버·호스트 재시작, 라이트 테마, 90초 시간 초과 화면은 보지 못했다 (실제 재시작은 세션을 끊는다. 시간 초과는 단위 테스트)
