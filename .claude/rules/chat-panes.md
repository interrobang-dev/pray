---
paths:
  - "web/src/Files.tsx"
  - "web/src/workFilesSource*.ts"
  - "web/src/Shells.tsx"
  - "web/src/Terminal.tsx"
  - "web/src/terminalKeys.ts"
---

# 작업 파일·Shells·터미널 탭

대화 오른쪽 아래 버튼 묶음이 여는 작업 파일(scratchpad) 탐색기(`Files.tsx`)·백그라운드 shell 보기(`Shells.tsx`, 상태 표시줄 Shells 포함)와 세션 패널 터미널 탭(`Terminal.tsx`)을 다룬다. 대화 탭 본체는 chat.md.

공통 규칙·상태·실행 방법·문서 지도는 루트 `CLAUDE.md`. 이 영역을 고치면 그 줄을 고쳐 쓴다.

다른 파일에 있는 항목:
- 버튼 묶음(`.pane-buttons`)·대화 작업 중 표시기 → chat.md (`Chat.tsx`), 대화 속 경로로 열기 → chat-links.md
- 미리보기의 `MarkdownText`·코드 블록 복사 버튼 → chat-markdown.md
- 작업 파일 서버 규칙(`scratchpad.ts`) → server-files.md, 백그라운드 shell 목록(`shells.ts`) → session-list.md, API 경로 → server-api.md
- Shells 요청의 App 쪽(`openShell`) → web-app.md, 터미널 글꼴 → theme.md
- 확인하지 못한 것: 실제 백그라운드 shell·Shells 출력 API → chat.md, 터미널 탭 폰 키 줄 → web-app.md

## 구조

- `web/src/Files.tsx` — 작업 파일 보기. 대화 오른쪽 아래 버튼 묶음(Chat.tsx `.pane-buttons`)의 폴더 버튼(scratchpad 에 파일이 있을 때만. 마크·shell 버튼은 이 위에 쌓인다. 탐색기 모달도 묶음 안에 렌더된다 — 묶음에 z-index 를 주면 모달이 그 쌓임 맥락에 갇힌다)과 탐색기 모달(경로 표시줄·Recent/Name 정렬·폴더 열기·↻. 폴더 열기 버튼(title "Open folder")은 이 PC 에서 연 화면(`IsLocalPage`)에만 있고 경로 표시줄의 지금 폴더를 서버가 이 PC 의 탐색기로 연다(`POST /api/sessions/:id/files/open-folder` → server-api.md, 실패는 알림 창 "Couldn't open folder: …"). 폰은 화면 전체에 목록 → 미리보기 → ←). 미리보기: 이미지는 img(SVG 도 — img 안에서는 스크립트가 안 돈다)를 Files 탭과 같은 확대 칸 `ZoomStage`(막대 − 100% +·휠·핀치·두 번 탭·끌기 → file-preview.md "그림·동영상 확대")에 넣는다, 마크다운·코드·JSON 은 `MarkdownText`(코드는 확장자로 언어를 정한 코드 블록, JSON 은 정리), HTML 은 `<iframe sandbox="">`(allow-scripts 넣지 않음), PDF 는 iframe(sandbox 하면 Chrome 이 PDF 뷰어를 막는다), 소리·영상, 그 밖은 다운로드만. 글자는 256KB 넘으면 Range 로 앞부분만 받고 `cache: 'no-store'` 다 (Range 가 HTTP 캐시와 엮이면 다시 열 때 `ERR_CACHE_OPERATION_NOT_SUPPORTED` 로 실패한다). 대화 속 경로로 열 때는 Chat 의 요청(`request`)으로 그 폴더(파일이면 든 폴더 + 미리보기)로 창을 연다 (아직 파일을 못 봤어도. → chat-links.md). **다른 세션 것** (요청의 `other` = `{ sessionId, source }`): 창 머리 아래 강조색 옅은 줄 `.files-owner` "From [역할 칩] 이름"(Chat 의 `memberOf` — 팀원 만들기 이름 → 세션 목록 → ID 앞 8자리) · [Back to this session](누르면 이 세션 scratchpad 로 새로 연다. 폰 40px). source scratchpad 는 그 세션 `/files` 를 한 번 받아 지금처럼 보이고(제목 "Work files"·경로 표시줄 "scratchpad"·폴더 열기는 그 세션 scratchpad), source cwd 는 제목 "Session folder"·경로 표시줄 "cwd" 이고 폴더마다 `/tree` 한 단계를 받는다 (폴더 파일 수는 몰라 시각만, 2000개에서 잘리면 안내, 폴더 열기 버튼 없음 — 하위 폴더를 여는 API 가 없다). cwd 미리보기 주소(`workFilesSource.ts`, 순수 `workFilesSource.test.ts`): HTML 은 `/raw/<경로>`(창은 `sandbox=""` 그대로), 그림·PDF·소리·영상은 `/file/raw`, 글(md·JSON·코드)은 `/file` JSON 의 text(1MB 넘음·바이너리는 "Couldn't read the file (…)") 이라 새 탭 버튼이 없고, Download 는 `/file/download`. cwd 는 고른 파일을 따로 들고 있어 다른 폴더로 가도 미리보기가 남는다. ↻ 는 그 세션 목록을 다시 받는다. 못 받으면 목록 자리에 "Couldn't read the files (<서버 message>)". 파일이 있는 것을 본 뒤로는 모달을 열 때·새로고침 때만 목록을 다시 받는다 (일하는 동안 transcript 갱신이 잦아서)
- `web/src/Terminal.tsx` — xterm.js(글꼴→theme.md). 출력은 세션별 SSE, 입력·크기는 POST (입력은 `isTerminal: true` 를 실어 인계 중에도 서버가 막지 않는다). **Shift+Enter 는 가로채 `ESC \r`(Alt+Enter 와 같다)로 보낸다** (xterm.js 는 Shift+Enter 도 `\r` 이라 제출이 된다). **한글 조합 중 Shift+Enter 는 조합 확정 글자가 onData 로 나간 직후(없으면 100ms 뒤)에 보내고, keypress·keydown 기본 동작을 막는다** — 바로 보내면 마지막 글자가 줄바꿈 뒤로 가고 `\n` 이 조합 글자와 같이 나간다. 조합 중 Enter 는 code 로도 본다 — Windows Chrome 은 조합 중 Enter keydown 이 key "Process"·code "Enter"·keyCode 229 이고 끝난 뒤 key "Enter" keydown 이 한 번 더 온다(실측). 그 두 번째(Enter keyup 전, repeat 아님)는 보내지 않는다. **폰 폭만 아래 키 줄** Esc·Tab·⇧Tab·↑↓←→·Ctrl+C (`terminalKeys.ts`, 40px): `term.input`(친 키와 같은 길), 화살표는 DECCKM 이면 `ESC O A`, pointerdown·mousedown 을 막아 폰 키보드가 안 닫힌다
- `web/src/Shells.tsx` — 실행 중인 백그라운드 shell(서버 `Session.shells`, claude 가 백그라운드로 띄운 Bash 명령. 근무 중이 아니면 [], 필드가 없는 옛 서버 응답은 없는 것으로) 보기. 문구는 상태 표시줄처럼 영어이고 경과 시간은 "45s"·"3m 12s"·"2h 5m"·"1d 3h"(`formatElapsed`, 대화 작업 중 표시기·작업 묶음 줄도 쓴다. 모달·창이 열려 있을 때만 1초 타이머). `ShellsButton`: 대화 버튼 묶음의 40px 원 `>_` 버튼(인라인 SVG `currentColor`, 오른쪽 위에 개수 숫자, title "N running shells"(1개면 "1 running shell"). 그 세션에 shell 이 있을 때만. shell 거두기를 끄고 띄운 세션(`Session.isShellReapOff` → team.md "shell 거두기 끄기")이면 왼쪽 아래에 개수 숫자와 같은 꼴의 16px 자물쇠 원(`.shells-button-reap`)이 붙고 title 끝에 " · Not reaped under memory pressure" — shell 이 없으면 버튼째 없어 안 보인다(그때는 ⋯ 메뉴 문구 "…on" 으로 안다)). 누르면 **작업 파일 탐색기와 같은 모양의 모달**(Files 모달의 `files-modal` 틀·크기·폰 규칙을 그대로 쓰고 `shells-modal` 로 다른 곳만): 머리줄 "2 running · 1 ended" ··· ×, 왼쪽 목록(명령 고정폭 한 줄 말줄임·전체는 툴팁 / 설명 회색 / 경과 시간), 오른쪽 고른 shell 의 `GET /api/sessions/:id/shells/:shellId/output?lines=200` 출력(고정폭, 긴 줄은 접음, 터미널 색 제어 문자는 지움 — 서버가 지우지 않는다. 받을 때마다 맨 아래로 스크롤)과 머리줄 명령 · "Last 200 lines · 12.1 KB"(앞이 잘렸을 때)·"3 lines · 64 B" · ↻(다시 받는 동안 앞 출력을 둔다). 실패는 그 머리줄에 서버 `message`(없으면 HTTP 코드·"Network error")를 빨강으로. 데스크톱은 열 때 첫 shell 을 고르고, 폰(768px 이하, Files 처럼 화면 전체)은 목록부터 → 누르면 출력 → ← 로 목록. Esc·바깥 클릭·× 로 닫는다. **열어 둔 사이 끝나 목록에서 빠진 shell 은 닫을 때까지 목록 끝에 "Ended" 로 남기고**(고른 채면 그대로, 끝난 순간 출력을 한 번 더 받아 마지막 출력을 보인다. 서버가 끝난 shell 출력도 준다) 모두 끝나 버튼이 사라져도 모달은 열어 둔다. 상태 표시줄 창에서 온 요청은 그 shell 을 고른 채 모달을 연다 (폰도 바로 출력. 그 사이 끝났으면 요청에 실린 shell 을 "Ended" 로 넣는다). shell 이 없어도 마운트해 두어 요청을 처리하고, 세션이 바뀌면 Chat 이 key 로 새로 만든다. `ShellsStatus`: 상태 표시줄 "Shells N"(모든 세션 합. 0 이면 disabled 로 흐림). 누르면 사용량 창처럼 상태 표시줄 바로 위(오른쪽, 360px. 폰은 양옆 16px·줄 44px)에 **세션 이름 없이 왼쪽 목록처럼 그룹 → 팀 → 파트로 묶은** shell 목록(`shellLines`): 그룹 이름(작은 회색 대문자, 둘째 그룹부터 위 여백 — 선은 없다) → 팀 이름(굵게) → 팀 직속 shell → 파트 이름(들여쓰기, 회색) → 파트 shell, 줄은 명령·경과 시간이고 자기 머리보다 한 단 들여쓴다. 순서는 목록과 같은 hq 배열 순이고 그룹이 지워진 팀은 그룹 머리 없이 그 뒤, 팀 없는 세션은 맨 끝 "Focus Zone"(로비. office 에 없는 팀을 가리키는 세션도 shell 이 숨지 않게 여기로). 한 묶음 안은 시작 순. 줄을 누르면 App 의 `openShell`. 다시 누름·바깥 클릭·Esc 로 닫히고, 열어 둔 사이 모두 끝나면 닫힌다

## 핵심 개념

- 터미널 스트림은 `attach` 요청에 호스트가 링버퍼 스냅샷을 한 번 주고(`snapshot` 이벤트, 화면 reset 후 그림), 이후 `output`을 잇는다. 서버만 재시작해도 브라우저가 SSE 재연결하면 같은 경로로 복원된다
