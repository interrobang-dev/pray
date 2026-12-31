# Pray (jk-corp)

앱 이름은 **Pray** (문구 "Do your best. Then pray."). 내부 이름도 pray 다 (패키지 `@pray/*`·루트 `pray`, 호스트 pipe `\\.\pipe\pray-host`, 환경변수 `PRAY_*`, MCP 서버 `pray`·도구 `team_*`, mod 플러그인 `pray`, localStorage `pray.*`, 알림 ID `pray`, 스케줄러 작업 `pray-*`). jk-corp 로 남은 것: 저장소·worktree 폴더 이름 (GitHub 저장소는 `interrobang-dev/pray`), 인증 쿠키 `jk_session`, 스프라이트 메타 키 `jkCorp`, 옛 이름을 읽는 호환 코드 (로고·글자 로고 → `theme.md`). 설정 폴더는 `~/.claude/pray/` (옛 `~/.claude/jk-corp/` 만 있으면 트레이·호스트·서버가 시작할 때 한 번 옮긴다 → `host.md` 의 `dataDir.ts`). Windows PC에서 돌아가는 Claude Code 세션 관제판. 세션을 픽셀 사무실의 직원으로 보여주고, 웹에서 띄운 세션은 조작하고 외부(터미널·IDE) 세션은 관찰만 한다. 설계 전문: `docs/plans/2026-10-20-session-office-design.md`.

하지 않는 것: 외부 세션 조작(관찰만) · 코드 서명(설치 파일은 서명 없이 이 PC 에만 설치한다) · HTTPS 직접 제공(https 는 Tailscale serve 가 끝내고 전용 리스너로 넘긴다 → `security.md`) · Claude 토큰 직접 갱신(Claude Code 가 한다).

## 문서 지도 — 영역별 상세는 `.claude/rules/`

이 파일에는 어디서나 지킬 것, 자주 쓰는 실행·확인 명령, 폴더 지도만 있다. 모듈 설명·영역별 핵심 개념·영역별 "확인하지 못한 것" 은 `.claude/rules/<주제>.md` 에 있다.

- rules 파일마다 frontmatter `paths:` 가 걸려 있어 **그 경로의 파일을 Read·Write·Edit 하면 저절로 읽힌다. 그 경로 파일을 열기 전에는 읽히지 않는다.**
- 그래서 **어떤 영역을 고치거나 계획(설계·영향 검토·질문에 답하기)하기 전에 아래 표의 rules 파일을 Read 로 먼저 읽는다.** 계획 단계에서는 코드를 아직 안 열어 저절로 읽히지 않는다. 여러 영역에 걸친 일이면 해당 파일을 모두 읽는다.
- 한 내용은 주 영역 한 곳에만 있고 다른 곳은 "→ xxx.md" 로 가리킨다. rules 본문의 "위·아래 핵심 개념 …" 은 한 파일이던 때의 말이라, 가리키는 항목이 다른 파일에 있으면 그 파일 머리의 "다른 파일에 있는 항목" 에 적혀 있다.

| 파일 | 다루는 것 |
|---|---|
| `host.md` | 호스트(pipe·pty·resume·퇴근 기록)·`hq.json`(`hq.ts` 전문)·설정 폴더·훅 설치·알림 설정·알림 이벤트 스트림·팀 할 일 저장 규칙 |
| `tray-app.md` | 트레이 앱 코드(`desktop/src`): 자식 띄우기·창·창 제목 띠·창 이동 허용(`main.ts`)·트레이 메뉴·세션 알림 판정·Windows 알림 토스트·아이콘·확인·오류 창 |
| `notifications.md` | 트레이 알림 모양: Pray 가 그리는 토스트 창(`prayToast.ts`·`toastPlan.ts`·`toastHtml.ts` — 포커스 안 뺏기·위치·크기·종류별 시간·원인이 풀리면 닫기·넘침 묶음·소리)·설정 창 Notifications 탭·Test 버튼이 트레이에 닿는 길(`toastTestRelay.ts`) |
| `tray.md` | 트레이 앱 띄우기·바로가기·메뉴 할 일·끄기, 서버·호스트 ↻ 때 사라지는 것, exe 브랜딩, 설치판·업데이트·릴리스, 작업 스케줄러 |
| `session-state.md` | 세션 목록 순서·생존 판정·근무/휴식/퇴근·훅 상태·표시 상태(jsonl `turn`·turnEnd 규칙·Rest)·훅 전송 규칙 전문 |
| `testing.md` | `npm run shot` 전체 사용법, 시험 서버·시험 호스트(임시 홈·가짜 pipe·preload), 실제 claude 를 node-pty 로 재기, 규칙 문서 검사(`rulesDocs.test.ts`) |
| `team.md` | 팀·파트 판정, 팀장·파트장 지침·MCP 도구, task 상태, 팀원 이름·모델·effort, 근무 중 웹 세션의 모델·effort 바꾸기, worktree 파트 |
| `security.md` | 인증(`auth.ts`)·Tailscale serve https 전용 리스너(`serveListener.ts`)·DNS rebinding 을 막는 Host 검사·CSRF 를 막는 Origin 검사(`requestGuard.ts`)·훅 경로와 파일 클립보드 복사(`fileClipboard.ts`)·팀 폴더 열기(`openFolder.ts`)·대화 .html 을 Chrome 으로 열기(`openInChrome.ts`)·대화 속 경로 열기(`openPath.ts`)·폴더 고르기·git init(`folderPicker.ts`) 이 PC 전용·`index.ts` 미들웨어 순서 |
| `server-api.md` | 서버 API 경로 전부(`index.ts` 전문, 작업 파일·첨부·세션 cwd 파일 API 꼴 포함), AskUserQuestion, 세션 이름·역할·인물, 폴더 신뢰 |
| `session-list.md` | 서버의 세션 목록 합치기(`sessions.ts`)·jsonl 요약(`transcript.ts`)·백그라운드 shell(`shells.ts`)·훅 상태 계산(`hookState.ts`·`turnEnd.ts`)·jsonl 감시·대화 API 캐시와 증분(`messageCache.ts`) |
| `server-files.md` | 서버의 작업 파일(`scratchpad.ts`)·대화 첨부 저장·세션 cwd 파일 읽기(`workspaceFiles.ts`)·저장(`workspaceSave.ts`)·대화 속 그림 경로(`chatImage.ts`) 규칙 |
| `queue-interrupt.md` | mod(입력 제안·입력칸 알림·곁가지 질문), 보내기의 함정, 셸 모드(`!명령`), 대기열·대기 메시지 취소, 작업 중지, 승인 막대 답하기(`/approval`·Enter/Esc 키), 곁가지 질문 흐름(`btw.ts`) |
| `accounts.md` | 사용량 조회·사용량 창, Claude 계정 보관·전환·로그인·로그아웃 (서버·화면) |
| `chat.md` | 대화 메시지(`messages.ts`)와 대화 탭(말풍선·입력 상자·첨부·곁가지 질문 카드·말풍선 마크) |
| `chat-markdown.md` | 마크다운 렌더러(`Markdown.tsx`)·숫자·경로 강조·복사 버튼·복사 메뉴·대화 탭 안 검색 |
| `chat-panes.md` | 대화 버튼 묶음의 작업 파일 탐색기(`Files.tsx`)·Shells 창과 상태 표시줄 Shells, 터미널 탭(`Terminal.tsx`) |
| `chat-time.md` | 대화 탭 말풍선의 보낸 시각·날짜 구분선·스크롤할 때 위에 뜨는 날짜(`chatTime.ts`·`ScrollDate.tsx`) — 붙이는 곳·연속 메시지 규칙·구분선을 줄 앞에 붙여 그리기·터치 자리·숨기기 |
| `chat-links.md` | 대화 속 그림(`ChatImage`)·로컬 .html 링크(`ChatLink`)·경로·URL 열기(`ChatPath`, Files 탭·작업 파일 창·탐색기)의 화면 쪽, 세션이 올린 Claude Artifact 카드·목록 |
| `file-preview.md` | Files 탭 파일 미리보기(그림·SVG·HTML·PDF·동영상·소리, `filePreview.ts`)·그 raw 주소 `/file/raw?path=`·`/raw/<경로>`(경로 막기·HTML sandbox·JS 막기)·HTML Open in Chrome 버튼 |
| `workspace.md` | 세션 패널 Files 탭(세션 cwd 트리·코드 보기·빠른 찾기·내용 찾기·줄 고르기·Add to chat·이 PC 에서만 되는 편집). 그 서버 API 는 `server-api.md`, 단 내용 찾기 API(`workspaceSearch.ts`)는 이 파일 |
| `workspace-changes.md` | Files 탭 Changes(git/SVN 변경 목록·diff)·History(git 커밋 히스토리)와 그 서버 API(`workspaceChanges.ts`·`workspaceHistory.ts`) |
| `web-app.md` | App.tsx(목록·패널·폰·사무실 숨기기), 응답 타입·공통 문구, 모달·메뉴, 팀 만들기 창·폴더 고르기, 팀 할 일 화면, 역할 칩, 모델 변경 창 |
| `status-bar.md` | 화면 아래 상태 표시줄(지금 PC 칩·PC 메뉴·Shift+F·Hooks missing·Needs approval·Claude update·Shells·RAM·집계·반영 안 된 코드 표시·Server/Host ↻)·끊김 띠(`reconnect.ts`)·전역 SSE 다시 붙기(`eventStream.ts`)·폴링 시간 제한(`usePoll.ts`) |
| `web-loading.md` | 웹 첫 JS 나누기(사무실·터미널·Files·코드 강조 조각, `lazyPart.tsx`)·미리 받기·웹 업데이트 뒤 조각 실패 안내 |
| `toolbar.md` | 목록 툴바(New Group·Reminders·Lead models·Today 줄)와 탭 줄(Sessions·Needs you·All TODOs 사이드바 보기), 팀장·파트장 모델 한꺼번에 바꾸기(Lead models 창), 헤더 돋보기·Ctrl+K 커맨드 팔레트 |
| `office.md` | 사무실 캔버스(Office.tsx 전문), 배치·섬 밀기·그룹 크기, 고정 꾸미기, 라운지·라운지 휴식, 퇴근 거리 |
| `office-art.md` | 목록 아바타·인물 고르기·색 바꾸기, 스프라이트 파이프라인·아틀라스 |
| `reminders.md` | 알림(Reminders): 정한 시각에 사람에게 울리고 확인·미루기까지 5분마다 다시 울리기 — hq.json `reminders` 저장·`/api/reminders`·30초 울리기·목록 툴바 Reminders 창·트레이 알림(Done·Snooze 버튼)·폰 다시 울리기 |
| `scheduled-messages.md` | 예약 보내기: 정한 시각에 웹 세션 입력으로 글 한 번 — hq.json `scheduledMessages`·`/api/scheduled-messages`·보낼지 미룰지 판정·보내는 동안 입력 잠금·입력 상자 시계 버튼·Reminders 창 Scheduled 구역·실패 트레이 알림 |
| `theme.md` | 화면 테마(모드·팔레트·강조색·글자 크기)·설정 창 App 탭·대비 규칙·스크롤바·title 툴팁(`Tooltip.tsx`)·로고·대화 모양(설정 창 Chat 탭) |
| `daily.md` | 오늘 한 일 API(`GET /api/daily`) — 팀마다 그날 커밋·끝난 task·토큰(jsonl)·끝낸 할 일, 출처별 한계·토큰 기준. 화면(Today 창)은 `toolbar.md` |
| `android.md` | 안드로이드 앱(`android/`): WebView 로 지금 웹을 띄우는 껍데기·PC 목록·알림 서비스(각 PC 의 `/api/notifications/stream` SSE), 앱 업데이트(GitHub 릴리스 `android`), 빌드(`npm run android`, 이 PC debug 키)·올리기(`npm run android:release`) |
| `assistant.md` | 비서 세션(Pray 가 만든 전용 웹 세션, `~/.claude/pray/assistant/`): hq.json `assistant`·띄우기·늘 띄우기·비서 MCP 도구(`assistant_*`)와 토큰·보내기 확인 2단계(`ConfirmGate`)·비서 지침·비서 인물 고르기(Amy·Pray, 설정 창 Assistant 탭)·Hand over |
| `assistant-tools.md` | 비서가 사람 확인 뒤 화면 대신 하는 일(승인·질문 답·팀 세션 띄우기·끝내기·중지·모델·퇴근 세션에 보내기)·확인 없는 화면에 세션 열기(SSE `assistant-open`)·비서가 지시한 세션의 자동 보고(`assistantReport.ts`, `<pray-report>`) |
| `screen-control.md` | PC 조작: 비서가 이 PC 화면을 보며 마우스·키보드를 대신 조작 — 비서 도구 `assistant_screen_*`·`/api/screen-control`(상태·Stop·연속 화면·짚은 자리)·SSE `screen-control`·PowerShell 도우미(`screenHelper.ts`)·좌표 환산·사람이 마우스를 움직이면 멈추기·비서 카드의 PC 조작 구역(`ScreenControlCard.tsx`, 진행 요약·Stop·결과)·트레이 표시 카드와 멈춤 단축키(`desktop/src/screenControlCard.ts`) |
| `live-call.md` | 비서 카드(`AssistantCard.tsx`, Live 통화와 PC 조작을 한 카드에. 폰의 접힌 한 줄)·폰의 PC 화면 전체보기(`ScreenFullView.tsx`·`screenFull.ts`)·통화 구역(`LiveCall.tsx`)·끊기(Interrupt, `POST /api/assistant/interrupt`)와 비서 지시 연출: 따라가는 화면 SSE `/api/assistant/live-follow`·보내기 전 연출 시간만큼 미루기(`liveShow.ts`)·그 세션 열기·입력칸에 치는 모습(`LiveTyping.tsx`) |
| `voice.md` | 음성 입력(눌러서 말하기): config `voice`·`/api/voice`·받아쓰기 힌트·whisper-server 수명(`whisperServer.ts`)·입력 상자 마이크·녹음 두 경로(브라우저·안드로이드 앱 브리지 계약 `PrayApp.voice*`) |
| `voice-live.md` | 앱 전체 Live: Live 버튼·단계·말 감지(VAD)·부분 자막·자동 보내기·답 읽기(TTS)·끼어들기·목소리·속도·앱 브리지 |
| `voice-pc.md` | PC 목소리(Supertonic 3, onnxruntime-node): 모델 받기(`ttsModel.ts`, `~/.claude/pray/tts/`)·워커 수명(`ttsServer.ts`·`ttsWorker.ts`)·`/api/voice/tts*`·화면 읽기와 기기 음성으로 넘어가기(`pcSpeech.ts`)·안드로이드 AudioContext |

저절로 읽히는 경로는 각 파일 머리의 `paths:` 를 본다.

### 문서를 고치는 곳

- 기능을 끝내 달라진 것이 있으면 **그 영역의 rules 파일에서 그 줄을 고쳐 쓴다** (덧붙이지 않는다. 틀려진 것은 지운다). 이 파일은 어디서나 지킬 규칙·실행 방법·폴더 지도·문서 지도가 달라질 때만 고친다.
- 새 모듈을 만들면 주 영역 rules 파일에 설명 전문을 쓰고 그 파일 `paths:` 에 경로를 더한다 (이 파일에 모듈 줄을 더하지 않는다. 새 폴더면 아래 "구조" 에 더한다). 새 영역이면 rules 파일을 새로 만들고 위 표에 더한다.
- 확인하지 못한 것은 그 영역 rules 파일의 "확인하지 못한 것" 절에 쓰고, 확인하면 지운다.
- rules 파일 하나는 **4만 자 이하**로 둔다 (나중에 읽히는 파일은 그보다 길면 앞부분만 읽힌다. `node -e "console.log(require('fs').readFileSync('<파일>','utf8').length)"`). 넘으면 주제로 나눈다 (`server/src/rulesDocs.test.ts` 가 `npm test` 에서 한도·`paths:` 글롭·문서 지도 표·가리키는 rules 이름을 본다 → `testing.md`). 이 파일은 2만 자 안팎으로 둔다 (모든 세션이 매 차례 읽는다). `@import` 는 쓰지 않는다 (같이 읽혀 줄지 않는다).

## 실행·확인

```
npm install
npm run hooks:install     # ~/.claude/settings.json 에 http 훅 8개 추가 (상태용 7개 + AskUserQuestion 질문 훅 1개. 기존 훅은 안 건드림. 서버가 시작할 때와 1분마다 빠진 것을 저절로 넣으므로 서버를 띄우기 전에 미리 넣을 때만)
npm run build             # web/dist 생성. 서버가 이걸 정적으로 제공한다
npm run desktop           # 트레이 앱 실행 (호스트·서버를 자식으로 띄우고 창에 사무실을 연다)
npm run package           # 설치 파일 release/dist/Pray-Setup-<버전>.exe (web 빌드 먼저. 올리기는 태그 push → .github/workflows/release.yml)
```

**평소에는 트레이 앱으로 쓴다.** 브라우저로도 `http://127.0.0.1:4710` 접속 가능. 로그: `~/.claude/pray/logs/*.log`. 트레이·설치판·릴리스·스케줄러를 만지기 전에 `tray.md` 를 Read 한다. 고친 것을 반영하는 법:

- 화면(`web/`, 저장소 실행): `npm run build` 뒤 새로고침 (서버가 web/dist 를 준다)
- 서버·호스트: 화면 아래 상태 표시줄 `↻` 또는 트레이 메뉴의 재시작. 호스트 ↻ 는 웹 세션이 끊겼다가 `--resume` 되고, 서버 ↻ 는 몇 초 끊기고 세션은 그대로지만 서버 메모리의 훅 상태·붙잡은 질문·입력칸 제안이 사라진다. 작업 스케줄러 방식에서는 둘 다 종료만 되고 다시 뜨지 않는다 (서버는 `npm run dev` 에서도)
- 트레이(`desktop/src`): `npm run build --workspace desktop` 뒤 트레이 Quit → 다시 켜기 (바로가기는 빌드하지 않고 `desktop/dist/` 를 그대로 실행한다. Restart Pray 도 빌드하지 않는다)
- **설치판의 코드는 릴리스해야 바뀐다** (↻ 는 설치된 코드로 다시 띄운다). 릴리스 = `desktop/package.json` version 을 올려 커밋하고 같은 이름의 태그(`v0.2.0`)를 push. 설치판으로 저장소 코드를 바로 돌리려면 트레이 Troubleshoot ▸ "Run host & server from source…". 설치판과 저장소 실행은 같이 뜨지 않는다
- **트레이 "Quit"만이 진짜 종료** (창 X 는 숨기기. Quit 이면 호스트가 꺼져 웹 세션이 끊기고 다음 실행 때 `--resume`)
- **트레이 앱과 작업 스케줄러를 같이 쓰면 pipe·포트가 충돌한다** (지금은 스케줄러 작업을 제거한 상태). 스케줄러를 멈출 때는 반드시 `scripts/stop.ps1`

설정: `~/.claude/pray/config.json` (저장소 밖. SMTP 비밀번호가 들어 있으니 절대 커밋·출력하지 않는다)

```json
{ "bind": "0.0.0.0", "loginEmails": ["..."], "smtp": { "host", "port", "user", "pass" }, "tailscaleServe": { "port": 4712 } }
```

파일이 없으면 127.0.0.1 전용·메일 로그인 없음으로 뜬다. 다른 PC 에서는 `http://<이 PC IP 또는 PC 이름>:4710` (도메인 이름은 Host 검사로 403 → `security.md`) → 메일 주소 입력 → 6자리 코드(10분, 5회) → 30일 쿠키. 단 같은 Tailscale 계정의 다른 기기(Tailscale 주소로 온 요청)는 메일 로그인 없이 열린다 (→ `security.md`). 토큰은 `~/.claude/pray/auth-tokens.json`. 4710 은 http 라 쿠키에 Secure 가 없고, 다른 기기 브라우저는 보안 컨텍스트가 아니라 마이크(음성 입력) 같은 기능이 없다. https 로 열려면 `tailscaleServe` 를 넣고 `tailscale serve --bg --https=443 http://127.0.0.1:4712` 로 `https://<MagicDNS 이름>` 을 연다 (메일 로그인만·대상은 4710 이 아님·funnel 금지 → `security.md` "Tailscale serve 리스너"). Windows 방화벽이 node.exe 인바운드를 막으면 다른 PC 에서 안 열린다 — 첫 접속 시 허용 필요.

개발 중 화면 작업: 트레이 앱(또는 스케줄러)의 호스트·서버는 그대로 두고 `npm run dev:web` 만 띄워 `http://localhost:4711` 로 본다 (Vite 가 IPv6 localhost 로 열려 `127.0.0.1` 로는 안 열림. `/api` 는 4710 으로 프록시). 서버·호스트 코드를 고쳤으면 트레이 메뉴의 재시작을 쓴다. `npm run dev` (셋 다 tsx 로 실행)는 트레이 앱을 종료한 상태에서만 쓴다. 훅은 Claude Code가 settings.json을 핫리로드하므로 세션 재시작 없이 반영된다.

테스트: `npm test` (host·server·mcp·web·desktop 의 vitest. web·desktop 은 순수 함수만).

**Claude Code 세션 안에서 호스트를 띄우지 말 것.** 띄우더라도 `ptyPool.ts`가 `CLAUDECODE`·`CLAUDE_*` 환경변수를 지우고 자식을 실행한다. 안 지우면 자식 claude가 중첩 실행으로 판단해 종료 코드 1로 죽는다.

## 구조 (폴더 지도 — 모듈 설명은 rules)

모듈 하나의 설명을 찾으려면 `.claude/rules` 에서 그 파일 이름을 Grep 한다. 어느 rules 의 `paths:` 에도 없어 저절로 읽히지 않는 파일: `web/src/questionKeys.ts`·`unknownCommand.ts` → `chat.md`.

- `host/src/` — named pipe `\\.\pipe\pray-host` 호스트: node-pty 로 `claude.exe` 실행·resume·퇴근 기록, `hq.json`, 설정 폴더 → `host.md`. 서버(일부는 화면도)가 `@pray/host/*` 로 같이 쓰는 규칙도 여기 있다: 팀 판정 `team.ts`(→ `team.md`), 인물 배정 `dotCharacter.ts`(→ `office-art.md`), `reminder.ts`·`scheduledMessage.ts`, 알림 판정 `sessionNotice.ts`, `notificationSettings.ts`·`dataDir.ts`(→ `host.md`)
- `desktop/src/` — Electron 트레이 앱(CommonJS) → `tray-app.md`·`tray.md`(사본 중 `dataDir.ts`·`legacyHost.ts`·`notificationSettings.ts` 는 `host.md`), Reminders·예약 실패 알림은 `reminders.md`·`scheduled-messages.md`. CommonJS 라 host·web 을 import 하지 못해 같은 규칙의 **사본**을 둔다 (`notify.ts`·`reminderNotice.ts`·`notificationSettings.ts`·`dataDir.ts`·`legacyHost.ts`·`dotCharacter.ts`·`recolor.ts`·`noticeFace.ts` 의 머리 자리 — 원본을 고치면 같이 고친다)
- `server/src/` — Express 서버(4710): `index.ts` 가 모든 API·SSE·훅 수신 → `server-api.md`. 상태(`hookState`·`turnEnd`·`rest`·`sessions`·`transcript`) → `session-state.md`(모듈 설명·`shells`·`messageCache` → `session-list.md`), 작업 파일·cwd 읽기·저장·그림(`scratchpad`·`workspaceFiles`·`workspaceSave`·`chatImage`) → `server-files.md`, 리드·task·팀원·worktree → `team.md`, 인증·Host/Origin·이 PC 전용 API → `security.md`, 입력 제안·대기 취소·중지·btw·셸 모드 → `queue-interrupt.md`, 사용량·계정 → `accounts.md`, `messages.ts` → `chat.md`, 작업 폴더 찾기 → `workspace.md`, 변경·히스토리 → `workspace-changes.md`, 오늘 한 일 → `daily.md`, 훅 설치·알림 설정·알림 스트림 → `host.md`, 예약 보내기 `scheduledSend.ts` → `scheduled-messages.md`
- `mcp/src/` — 팀장·파트장·비서 claude 에 붙는 stdio MCP 서버 → `team.md`·`assistant.md`
- `mod/` — 웹 세션 전용 Claude Code mod → `queue-interrupt.md`
- `web/src/` — React 화면: 틀·목록·모달 → `web-app.md`, 상태 표시줄·끊김 띠 → `status-bar.md`, 첫 로딩·조각 나누기 → `web-loading.md`, 툴바·팔레트·Today → `toolbar.md`, 대화 → `chat.md`(·`chat-time.md`·`chat-links.md`·`chat-markdown.md`), 터미널·작업 파일·Shells → `chat-panes.md`, Files 탭 → `workspace.md`·`workspace-changes.md`·`file-preview.md`, PixiJS 사무실 → `office.md`, 인물 → `office-art.md`, 알림·예약 → `reminders.md`·`scheduled-messages.md`, 테마·설정 창 → `theme.md`, 사용량·계정 → `accounts.md`
- `android/` — Kotlin 앱 (패키지 `dev.interrobang.pray`) · `scripts/release-android.mts` → `android.md`
- `scripts/` — 트레이 실행·브랜딩·묶기·작업 스케줄러(`launch-hidden.vbs` 포함) → `tray.md`, `shot.mjs` → `testing.md` · `hooks/install.mts` — 훅 설치 명령 → `host.md` · `.github/workflows/release.yml` → `tray.md`
- `tools/sprites/` — 스프라이트 파이프라인 · `web/public/office/` — 아틀라스 → `office-art.md`. `office-v5-down` 이나 `headRect.ts` 를 고치면 `node --import tsx tools/sprites/heads.mts` · `docs/plans/` — 설계 문서

## 어디서나 지킬 규칙

- **화면 글자는 영어, 대화 내용은 그대로.** 영어: 웹 화면의 버튼·라벨·카드·안내·확인·알림·입력 창(`Dialog.tsx`. 브라우저 confirm·alert·prompt 는 쓰지 않는다)·툴팁(title)·aria-label·placeholder, 화면에 뜨는 서버 오류 문구, 트레이 앱 메뉴·알림, 로그인 코드 메일. 그대로 둔다: claude 와의 대화 내용(말풍선, 자리 카드의 마지막 말처럼 claude·사람이 쓴 글 — 쓴 사람의 글이라 번역 대상이 아니다), 리드 지침(`server/src/lead.ts`)·MCP 도구 설명(`mcp/src`)·claude 에게 가는 훅 응답 문구(질문 취소·대화로 답하기 등 — 화면이 아니라 claude 가 읽는 입력이라 바꾸면 claude 의 판단이 바뀔 수 있고, 지침은 이미 떠 있는 리드에 반영되지도 않는다), 로그·코드 주석·문서·커밋 메시지, `<html lang>`(대화 내용이 한국어라). 용어: 팀장 Lead · 파트장 Part lead · 팀원 Member · 팀 Team · 파트 Part · 그룹 Group · 외부 세션 External session · 근무 On duty · 휴식 Break · 퇴근 Off duty · 종료 End · 중지 Stop · 다시 출근 Clock in · 기록 지우기 Delete record. 상태 이름은 `types.ts` 의 `statusLabel`, 지난 시각은 `formatAgo`("5m ago") 를 쓴다. 새 문구는 사용량 창·Shells 창 말투(짧게, 문장 첫 글자만 대문자)에 맞춘다
- **서버가 화면으로 보내는 `{ message }` 도 영어다** — `@pray/host/hq` 의 오류 문구는 한국어라 `error.message` 를 그대로 보내지 않는다 (→ `server-api.md`).
- **색은 `web/src/style.css` 맨 위 `:root`(라이트)·`:root[data-theme='dark']`(다크) 변수로만 쓴다** — literal 로 박지 말고 변수를 만들어 두 값을 다 넣고 `web/src/palettes.ts` 의 `DEFAULT_VARS` 에도 넣는다 (테스트가 같은지 본다). 테마·팔레트 규칙 전문 → `theme.md`. 폰 전용 스타일은 `style.css` 끝 `@media (max-width: 768px)` 블록에만 둔다.
- **`hq.json` 은 호스트·서버 두 프로세스가 같이 읽고 쓴다.** `readHq` 는 모르는 키를 보존한다 (한쪽만 새 코드일 때 다른 쪽 데이터가 지워진 적이 있다). 쓰기는 같은 폴더 임시 파일에 다 쓴 뒤 `renameSync` 로 바꿔 끼우고, 파일이 있는데 읽기·해석에 실패하면 던져서 읽기·쓰기를 모두 막는다. 요청 처리 밖에서 hq 를 부르는 곳을 새로 만들면 예외를 잡아야 한다 (안 잡으면 서버가 죽고 트레이가 재시작을 반복하다 포기한다). 전문 → `host.md` 의 `host/src/hq.ts`.
- **계정 기능 시험 규칙.** 실제 `~/.claude/.credentials.json`·`~/.claude.json`·`~/.claude/pray/` 를 쓰지 않고, 실제 로그인을 끝내지 않고, 기본 폴더에서 실제 `claude auth logout` 을 하지 않는다. 시험 서버(→ `testing.md`)의 preload 로 전역 `fetch` 의 `https://api.anthropic.com/` 를 가짜 API 로 돌리고 가짜 토큰 파일을 둔다. 시험 서버가 띄우는 claude 의 외부 접속은 `HTTPS_PROXY` 를 CONNECT 를 막는 가짜 프록시로 줘서 막는다 (Claude Code 의 OAuth 주소는 `CLAUDE_CODE_CUSTOM_OAUTH_URL` 허용 목록 밖으로 못 돌린다). claude(Bun)의 홈이 `USERPROFILE` 을 따르는지 확인하지 않았으니 시험 서버에서도 기본 폴더 claude 는 띄우지 않는다 (`--claude=` 로 다른 실행 파일을 주고 확인한다)
- **Claude Code 세션 안에서 호스트를 띄우지 않는다** (위 "실행·확인").
- 설정 `~/.claude/pray/config.json` 의 SMTP 비밀번호는 커밋·출력하지 않는다 (위 "실행·확인").

## 핵심 개념 (공통)

상태 규칙 전문은 `session-state.md` 다. **세션 상태·목록·알림을 다루는 일은 그 파일을 먼저 Read 한다.** 여기에는 모르면 틀리게 만들 것만 둔다.

- **세션 목록 순서는 생성순이고 활동으로 바뀌지 않는다.** 왼쪽 목록·사무실 책상이 같은 순서다. 상태는 색 점·배지·아이콘으로 본다 (라운지·퇴근 거리·Shells 만 자기 순서)
- **세션 생존 판정**은 `~/.claude/sessions/*.json`의 pid 로 한다. jsonl 수정 시각은 쓰지 않는다
- **근무·휴식·퇴근** (`Session.attendance`): 근무(present) = pid 기록이나 호스트 목록에 있음, 휴식(break) = `hq.json.webSessions` 에 있는데 프로세스 없음(저절로 `--resume`), 퇴근(off) = 끝난 웹 세션(`hq.json.offDuty`, 다시 출근할 수 있다. Focus Zone 에서 만든 세션은 `~/.claude/pray/focus/` 아래 새 폴더에서 뜨는 임시 세션이라 끝나면 기록 없이 빠진다 → office.md 로비). 끝난 외부 세션과 대화가 없던 웹 세션은 목록에서 빠진다
- **상태**(훅 상태 `HookState.status`)는 훅 이벤트로만 바뀌고 서버 메모리에만 있다 — 서버를 재시작하면 `unknown` 에서 다시 시작하고, 서버가 꺼진 사이 이벤트는 유실된다. 목록에 넣는 기준이 아니다. 예외: 웹 중지는 훅이 오지 않아 서버가 jsonl 로 확인하고 my-turn 으로 돌린다
- **표시 상태**(`Session.status`, 화면에 보이는 것)는 목록이 내보낼 때만 계산한다: 훅 상태에 waiting(안 끝난 백그라운드 MCP·에이전트, 시간 초과로 밀렸거나 서버·감시류가 아닌 30분 안쪽 백그라운드 shell)·done(물음 없이 끝남·팀원 task 끝)을 더하고, 훅으로 차례를 알 수 없으면 jsonl 의 마지막 차례 `turn` 으로 다시 만들고, 사람이 쉬게 했으면(Rest, `isResting`) idle 이다. **대기 취소·중지·모델 변경 409 같은 서버 판정은 훅 상태를 본다** (jsonl 판정을 쓰지 않는다). 바쁨 `isBusy`(계정 전환)는 표시 상태를 따른다
- **차례 시작 `workingSince`** 는 `UserPromptSubmit` 때만 정하고 모르면 지어내지 않고 null 이다 (`updatedAt` 은 도구를 쓸 때마다 바뀌어 못 쓴다)
- **웹 세션 = 호스트 pty 목록에 있는 세션.** `--session-id`로 UUID를 넘겨 pty·jsonl·훅이 같은 키로 묶인다. `/clear` 하면 같은 프로세스가 새 ID 가 되어 호스트가 pid 기록으로 알아채 pty 키·hq.json 을 새 ID 로 옮긴다 (→ session-state.md)
- **그룹 → 팀 → 세션.** 그룹은 그래픽 공간일 뿐이고, 팀은 같은 폴더의 세션 묶음(= 그룹 안의 책상 섬), 세션은 팀 안의 책상이다. 세션의 팀은 저장하지 않고 **cwd 로 매번 판정**한다 (`normalizeCwd`: 소문자·`/`·끝 슬래시 제거, 정확히 같은 폴더만). 팀은 사람이 그룹 라벨 "+"(title "Add team to group")로만 만든다

## 화면 확인 방법 (headless)

화면은 **`npm run shot -- <url> --out <png>`** (`scripts/shot.mjs`, 의존성 없음)로 확인한다. `--help` 에 전체 옵션이 있다. 매번 CDP 스크립트를 새로 짜지 않는다. 캡처 파일은 `Read` 로 열어 본다.

```
npm run shot -- http://127.0.0.1:4710 --out scratchpad/a.png          # 데스크톱 1600x900. --phone 390x844, --s26 360x780 배율 3
npm run shot -- <url> --out a.png --eval "document.title"             # 캡처 직전 JS 결과. 여러 단계는 --steps steps.json
```

- **실제 서버(4710)에는 GET 만 한다.** shot 은 기본으로 GET 이 아닌 `/api` 요청을 가짜 200 으로 막는다 (터미널 탭만 열어도 실제 pty resize 가 POST 된다). `--allow-writes` 는 시험 서버에만 쓴다
- **Chrome 은 띄운 PID 만 끈다.** shot 은 스스로 정리한다(PID 트리·임시 프로필). 이름·명령줄 패턴으로 끄지 않는다 (`taskkill /IM chrome.exe` 로 사용자 Chrome 창까지 닫은 사고가 있었다)
- **새 서버 API 는 실행 중인 서버를 재시작하지 않고 시험 서버로 확인한다** (임시 홈·가짜 pipe·다른 포트). `index.ts` 의 PORT 는 고치지 않고 preload 로 바꾼다. 가짜 pipe 에 연결된 것을 확인한 뒤 시작한다 — 어긋나면 실제 호스트에 붙는다. **시험 서버·시험 호스트를 띄우기 전에 `testing.md` 를 Read 한다**
- 실제 claude 동작은 Pray 호스트를 거치지 않고 node-pty 로 잰다. 훅이 실제 서버로 가지 않게 하고 `--permission-mode default` 를 준다. **띄우기 전에 `testing.md` 를 Read 한다**
