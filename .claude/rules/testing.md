---
paths:
  - "scripts/shot.mjs"
  - "scripts/shotChrome.mjs"
  - "host/src/shotChrome.test.mjs"
  - "server/src/rulesDocs.test.ts"
  - "server/src/*.test.ts"
  - "host/src/*.test.ts"
  - "mcp/src/*.test.ts"
---

# 화면 확인·시험 서버·실제 claude 재기

headless 캡처(`npm run shot`), 새 서버 API 를 임시 홈·가짜 pipe 로 확인하는 시험 서버·시험 호스트, 실제 claude 를 node-pty 로 재는 방법을 다룬다. 시험 서버·시험 호스트·실제 claude 를 띄우기 전에 읽는다. 계정 기능 시험 규칙은 루트 `CLAUDE.md` "어디서나 지킬 규칙" 에 있다.

## 화면 확인 (headless)

화면은 **`npm run shot -- <url> --out <png>`** (`scripts/shot.mjs`, 의존성 없음)로 확인한다. `--help` 에 전체 옵션이 있다. 매번 CDP 스크립트를 새로 짜지 않는다.

```
npm run shot -- http://127.0.0.1:4710 --out scratchpad/a.png                 # 데스크톱 1600x900, 6초 기다린 뒤 캡처
npm run shot -- http://127.0.0.1:4710 --out scratchpad/p.png --phone         # 390x844 mobile·터치·hover:none
npm run shot -- http://127.0.0.1:4710 --out scratchpad/s.png --s26           # 360x780 배율 3 (갤럭시 S26). --height 400 을 더하면 키보드가 열린 높이
npm run shot -- <url> --out a.png --eval "document.title"                    # 캡처 직전 JS 결과를 JSON 으로 출력
npm run shot -- <url> --out a.png --steps steps.json                         # [{type: click|hover|drag|key|eval|wait|shot, ...}]  hover = 마우스만 옮김(툴팁·hover 모양)
```

- 포트는 비어 있는 것을 알아서 잡아 여러 팀원이 동시에 써도 겹치지 않는다 (`--port` 로 고정 가능). 캡처 파일은 `Read` 로 열어 본다.
- **기본으로 GET 이 아닌 `/api` 요청은 가짜 200 `{}` 로 막는다** — 실제 세션 터미널 탭을 열면 화면 폭으로 pty resize 가 POST 되고, 보내기·종료 버튼이 실제로 실행되기 때문이다. 쓰기까지 보려면 `--allow-writes`(실제 서버에 대고 쓰지 않는다. 시험 서버에 대고 쓴다).
- 콘솔 오류·예외는 끝에 목록으로 나온다 (종료 코드는 0). 실패(잘못된 URL·eval 예외)는 종료 코드 1.
- **정리는 스크립트가 한다**: 성공·실패·Ctrl+C·예외 어디서든 띄운 Chrome 의 PID 트리(`taskkill /PID <pid> /T /F`)만 끄고 임시 `--user-data-dir`(`%TEMP%\pray-shot-*`)를 지운다. **관리자 권한이면 Chrome 이 일반 권한으로 자기를 다시 띄우고(`--do-not-de-elevate` 가 붙는다) 처음 PID 는 바로 끝난다** — 그 PID 로는 못 끄므로, 띄운 프로세스가 이미 끝났으면 `--user-data-dir` 값이 이 실행의 임시 프로필과 정확히 같은 chrome.exe 만 찾아 끈다 (`scripts/shotChrome.mjs`, 테스트는 `host/src/shotChrome.test.mjs`). Chrome 을 직접 띄울 때도 관리자 권한이면 `spawn` 의 PID 를 믿지 않는다. 새 프로필은 하나에 수백 MB 라 안 지워서 `%TEMP%` 에 30GB 넘게·headless 프로세스 수백 개가 쌓인 적이 있고, `taskkill /IM chrome.exe`·`Stop-Process -Name chrome` 처럼 **이름으로 꺼서 사용자 Chrome 창까지 닫은 사고**가 있었다. 그래서 Chrome 을 직접 띄워야 할 때도 그 PID 만 끈다 (이름·`--user-data-dir` 경로가 든 명령줄 패턴 외로 끄지 않는다). 스크립트가 강제로 죽어(작업 관리자 등) 남은 `pray-shot-*` 는 그 폴더의 Chrome 이 없는 것을 확인하고 지운다.
- Vite dev 페이지는 SSE 때문에 `--virtual-time-budget` 방식이 멈추므로 쓰지 않는다 (shot 은 CDP 로 N초 뒤 캡처). dev 모드의 터미널 탭에서 나는 xterm `reading 'dimensions'` 예외는 StrictMode 이중 마운트 탓이고 빌드 결과에서는 안 난다. Vite 는 IPv6 `localhost:4711` 로 열린다.

## 시험 서버·시험 호스트

새 서버 API 는 실행 중인 서버를 재시작하지 않고 시험 서버로 확인한다: 임시 홈(`USERPROFILE`·`HOME`)과 가짜 호스트 pipe 로 다른 포트에 띄운다. **`index.ts` 의 PORT 는 고치지 않는다** (고친 사이 트레이가 서버를 재시작하면 그 포트로 뜬다) — preload(`--import`)로 `net.Server.prototype.listen` 의 4710 과 `net.connect` 의 `\\.\pipe\pray-host` 를 바꾼다. 시험 **호스트**를 띄울 때는 listen 하는 `\\.\pipe\pray-host` 와, 시작 때 connect 해 보는 옛 pipe `\\.\pipe\jk-corp-host` 도 가짜 이름으로 돌린다 — 안 돌리면 옛 이름의 실제 호스트가 떠 있을 때 거기에 붙어 "옛 호스트가 떠 있음" 으로 끝난다. 비교가 어긋나면 시험 서버가 실제 호스트에 붙으므로 가짜 pipe 에 연결된 것을 확인한 뒤 시작한다. **`net.connect` 를 바꾼 뒤 `syncBuiltinESMExports()`(`node:module`)를 불러야 한다** — `hostClient.ts` 는 `import { connect } from 'node:net'` 라 안 부르면 바꾼 것이 안 걸려 실제 호스트에 붙는다 (실제로 붙었다). 백슬래시가 든 스크립트는 Bash heredoc 으로 쓰지 않는다 (`\\` 가 `\` 로 줄어 pipe 이름이 깨진다). 화면에서 새 API 를 볼 때는 CDP `Fetch.continueRequest` 의 `url` 로 그 경로만 시험 서버로 돌린다

## 규칙 문서 검사

`server/src/rulesDocs.test.ts`(문서를 보지만 `npm test` 에 넣으려고 server 에 둔다): `.claude/rules/*.md` 가 4만 자 이하(CR 제외)·frontmatter `paths:` 가 있고 글롭마다 실제 파일에 닿음(node_modules·.git·dist·release·build·.gradle 은 안 훑는다)·CLAUDE.md 문서 지도 표 = 실제 rules 파일 목록·CLAUDE.md 와 rules 가 가리키는 rules 이름이 있음(가리킴 = 앞에 글자·숫자·`_`·`/`·역슬래시·`.`·`<`·`>`·`-` 가 없는 소문자 kebab `이름.md`, 자리표시 `xxx.md` 제외)을 본다. rules 를 나누거나 이름을 바꾸면 이 테스트로 확인한다

## 실제 claude 재기

실제 claude 동작은 node-pty 로 claude 를 직접 띄워 잰다 (Pray 호스트를 거치지 않는다. `CLAUDECODE`·`CLAUDE_*` 를 지운 env, 신뢰된 이 저장소 폴더, `--model haiku`). **훅이 실제 4710 서버로 가지 않게** `--setting-sources project,local`(사용자 settings.json 의 훅을 뺀다)에 `--settings <파일>` 로 http 훅을 기록 서버로 보내고 `--strict-mcp-config` 를 준다 (실제 서버 `/api/sessions` 에서 그 세션이 `unknown` 으로 남는 것으로 확인). `--permission-mode default` 를 준다 — 기본값이 auto mode 면 차례가 끝날 때 "Auto mode works better…" 창이 떠 다음 입력을 먹는다(그 창에서 Enter 가 들어가 `~/.claude.json` 의 `autoModeEnvSetup` 이 지워진 적이 있다). 오래 걸리는 명령은 `node -e "setTimeout(…, 45000)"` (Bash 도구가 `sleep 45` 단독 명령을 막는다). SessionStart http 훅은 오지 않아 입력칸(`❯`)이 그려지기를 기다린다. 화면은 `@xterm/headless` 로 그려 본다. 이 claude 도 `~/.claude/sessions` pid 기록을 남겨 실제 서버 목록에 외부 세션으로 잠깐 보인다
