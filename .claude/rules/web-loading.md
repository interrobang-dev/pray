---
paths:
  - "web/src/lazyPart.tsx"
  - "web/src/buildCheck*.ts"
  - "web/src/codeHighlight*.ts"
  - "web/src/main.tsx"
  - "web/src/App.tsx"
  - "web/vite.config.ts"
---

# 웹 첫 로딩 (첫 JS 나누기·조각 미리 받기·조각 실패)

첫 JS 에는 목록·대화(react-markdown 포함)·입력·모달만 두고 나머지는 따로 받는다. 다른 파일에 있는 항목: 사무실 그리기 → office.md, 터미널 탭 → chat-panes.md, 마크다운 → chat-markdown.md, Files 탭·CodeMirror → workspace.md, 파일 미리보기(pdf.js·docx·xlsx·rhwp 동적 import) → file-preview.md.

## 구조

- `web/src/lazyPart.tsx` — `lazyPart(load, { name, placeholder, failedClassName })` 로 만든 화면 조각. App.tsx 의 `Office`(PixiJS)·`Terminal`(xterm)·`FilesTab` 셋. 받아 둔 조각이면 기다림 없이 바로 그려 터미널 크기 측정·resize POST 시점이 정적 import 와 같다. 처음이면 `placeholder`(실제 화면과 같은 바탕·높이. 사무실은 Office.tsx 와 같은 "Loading office", 터미널·Files 는 0.3초 뒤에만 "Loading…", 폰 터미널 키 줄 자리도 남긴다), 실패하면 그 자리에만 `.part-failed`. `preloadWhenIdle` 은 미리 받기
- `web/src/buildCheck.ts` — 서버의 index.html 첫 JS 이름이 지금 화면과 다른지(`isBuildReplaced`, `buildCheck.test.ts`)
- `web/src/codeHighlight.ts` — 마크다운 코드 블록 강조(rehype-highlight)를 따로 받는 훅 `useCodeHighlight`(`codeHighlight.test.ts`). 받기 전에는 색 없이 보이고, 받으면 언어가 표시된 코드 블록이 있을 수 있는 글(`hasCodeLanguage`)만 다시 파싱한다. 실패하면 안내 없이 색 없는 채로 두고 다음에 그런 글을 그릴 때 다시 받는다

## 핵심 개념

- **나눈 조각의 컴포넌트를 App·Chat 등 첫 JS 에서 정적으로 import 하면 다시 첫 JS 에 들어간다** (type import 는 괜찮다). 조각과 첫 JS 가 같이 쓰는 순수 함수·모듈 전역 저장소(`officeLayout`·`composerDraft`·`unsavedEdits`)는 따로 있는 파일이라 한 벌이다. 대화 탭(`Chat`)은 나누지 않는다 — 세션을 고르면 바로 보여야 한다
- **크기** (gzip): 첫 HTML 이 받는 JS+CSS 560 → 282KB. 조각 Office 122KB(+ WebGLRenderer 등 Pixi 자체 조각), Terminal 74KB, 코드 강조 언어(Files 탭과 같이 쓰는 조각) 50KB, FilesTab 28KB. 확인은 scratchpad 로 `vite build --outDir` (web/dist 를 덮지 않는다)
- **받는 때**: 사무실이 보이는 화면(폰 폭 아님·숨기지 않음)은 App 모듈을 읽자마자 Office 를 받고, 세션을 바로 열 화면(알림 해시·새로고침 되살리기)은 코드 강조를 바로 받는다. 첫 목록이 온 뒤 한가할 때(`requestIdleCallback`, 없으면 2초 타이머) 코드 강조 → FilesTab → Terminal 을 차례로 미리 받는다. 폰·사무실을 숨긴 화면은 PixiJS 를 받지 않는다. **비서 전용 인물 판은 고른 인물(`office-amy-*` 또는 `office-pray-*`) 것만 본 판과 같이 받는다** (비서는 늘 떠 있다. 고른 인물은 첫 snapshot 의 `assistantCharacter` 로 안다) — 목록은 전용 머리 판(약 3KB), 사무실은 세 방향 전신 판(약 140KB, 색 마스크는 받지 않는다). 다른 인물 판은 설정 창 Assistant 탭을 열 때(머리 판만)·인물을 바꿀 때 받는다. 목록이 온 뒤 따로 받으면 대체 인물이 잠깐 보였다 (→ assistant.md "비서 인물 그림"). 데이터 절약 모드(`navigator.connection.saveData`)면 미리 받지 않는다
- **index.html 에 modulepreload 를 두지 않는다** — 조각은 폰·숨김에서 받으면 안 되는데 정적 태그는 가를 수 없고, 없어도 데스크톱 첫 사무실 그림이 나누기 전보다 빠르다 (로컬 593 → 385ms, CPU 4배·10Mbps 3.8 → 3.1초)
- **조각 실패**: 웹을 새로 빌드하면 옛 해시 파일이 사라지는데 서버는 없는 `/assets/*` 에 index.html 을 200 으로 준다 → 모듈 MIME 오류로 import 가 실패한다. 실패하면 `/` 를 다시 받아 첫 JS 이름이 다르면 "Pray was updated. Reload to continue." + Reload, 같거나 못 받으면 "Couldn't load Files." 등 + Try again · Reload. 저절로 새로고침하지 않는다. Reload 는 Files 에 저장 안 한 편집이 있으면 막고(트레이 창은 beforeunload 확인 창이 없어 눌러도 반응이 없다), 입력칸에 글이 있으면 확인 창을 띄운다. 탭을 나갔다 오면 저절로 다시 받아 본다
- **Try again 은 같은 주소를 다시 import 한다** — Chrome 158 은 실패한 동적 import 를 기억하지 않는다 (실측: 조각 자체·정적 의존 조각, HTML 200·503·연결 끊김, modulepreload 실패 뒤 모두 다시 받았다). 기억하는 브라우저를 위해 Reload 를 늘 같이 둔다
- **React.lazy 를 쓰지 않는 이유**: 받아 둔 조각도 처음 한 번은 fallback 을 거치고, 거절을 기억해 다시 받지 못하고, 오류 경계가 없으면 화면 전체가 빈다
- **xterm.css 는 main.tsx 가 import 한다** (조각 CSS 로 두면 한 번 실패했을 때 Vite 가 같은 CSS 를 다시 받지 않아 터미널이 깨진 채 뜬다)

## 확인하지 못한 것

- 트레이 창(Electron)·안드로이드 WebView·Firefox·Safari 에서 실제로 보지 않았다. Firefox·Safari 가 실패한 동적 import 를 기억하는지도 재지 않았다
- PixiJS 가 스스로 받는 조각(WebGLRenderer 등)만 실패하면 Office 는 "Loading office" 에 머문다 (`app.init` 거절을 잡지 않는다. 나누기 전과 같다)
- 이미 동적 import 인 CodeMirror·pdf.js·mammoth·xlsx·rhwp 는 실패하면 "Couldn't load the editor" 같은 자기 문구만 보이고 업데이트 안내·다시 받기 버튼이 없다 (파일을 다시 고르거나 편집을 다시 켜면 다시 받는다)
