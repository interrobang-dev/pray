---
paths:
  - "desktop/src/prayToast.ts"
  - "desktop/src/toastPlan*.ts"
  - "desktop/src/toastHtml*.ts"
  - "desktop/src/testToast.ts"
  - "server/src/toastTestRelay*.ts"
  - "web/src/NotificationsTab.tsx"
  - "web/src/notificationSettings*.ts"
---

# 트레이 알림 모양: Pray 토스트·설정 창 Notifications 탭·Test

트레이 앱이 알림을 **Pray 가 직접 그리는 토스트 창**(기본) 또는 **Windows 알림**으로 띄우는 것, 그 고르기·위치·크기·시간을 정하는 설정 창 Notifications 탭, 그 탭의 Test 버튼이 트레이에 닿는 길을 다룬다. 이 영역을 고치면 그 줄을 고쳐 쓴다.

다른 파일에 있는 항목:
- **언제·무엇을** 알리는지(세션 알림 판정·글자·인물 머리 그림·Windows 토스트 XML·묶음 `bundleToast`) → tray-app.md "세션 Windows 알림". 이 파일의 토스트는 같은 판정·같은 글자를 다른 창에 그릴 뿐이다
- 설정 파일 `notifications.json` 의 키·허용 값·기본값·해석·쓰기·API 꼴 → host.md "알림 설정"
- Reminders·예약 보내기 실패를 고르는 규칙 → reminders.md·scheduled-messages.md
- 확인 창(`confirmDialog.ts`)의 색 읽기·글꼴 → tray-app.md

## 구조

- `desktop/src/prayToast.ts` — `PrayToasts`: 카드 창 만들기·다시 그리기·없애기·자리 잡기·타이머·마우스 올림·동작 처리 (Electron 이라 테스트 없음. 규칙은 아래 순수 함수)
- `desktop/src/toastPlan.ts` — 순수 규칙 (`toastPlan.test.ts`): 키 `toastKeyOf`, 시간 `toastDurationMs`, 그림 테두리 `ringKindOf`·`urgentRingKind`, 목록 `newToastItem`·`upsertToast`, 타이머 `remainingOf`·`pauseToasts`·`resumeToasts`·`expiredToastKeys`·`nextExpiryMs`, 넘침 `planToasts`, 자리 `layoutToasts`, 원인 풀림 `isSessionToastResolved`·`isScheduledToastResolved`
- `desktop/src/toastHtml.ts` — 카드 페이지 HTML `toastHtml`(모든 글 이스케이프·CSP)과 페이지 → 트레이 신호 해석 `toastActionOf` (`toastHtml.test.ts`)
- `desktop/src/testToast.ts` — 시험 알림 고정 문구 `TEST_TOAST`·기다리기 재시도 간격 `testToastWaitDelay` (`toastHtml.test.ts` 가 같이 본다)
- `desktop/src/main.ts` 의 `showPrayToast`·`showPlainAlert`·`noticeDataUrl`·`notifySoundUrl`·`showTestToast`·`listenForTestToasts`, 그리고 `notify`·`notifyReminders`·`notifyScheduled`·훅 경고·업데이트 알림의 `toastStyle` 갈래
- `server/src/toastTestRelay.ts` — Test 요청을 기다리는 트레이에 넘기는 `ToastTestRelay` (`toastTestRelay.test.ts`, 시계 주입). 라우트는 `index.ts`
- `web/src/NotificationsTab.tsx`·`notificationSettings.ts` — 설정 창 Notifications 탭과 그 순수 함수 (`notificationSettings.test.ts`). 꼴·허용 값은 `@pray/host/notificationSettings` 를 그대로 쓴다 (`types.ts` 의 `NotificationSettings` 도 그 re-export)

## 핵심 개념

- **방식 `toastStyle`**: `pray`(기본) = Pray 토스트, `windows` = 예전 Windows 알림 그대로(코드도 그대로 — 토스트 XML·묶음 "Pray · N sessions"·Reminders 버튼·`Notification.isSupported` 확인). 위치·크기·시간은 Pray 토스트에만 걸린다. 켜기·끄기(전체·종류별)·`sound`·알릴지 판정은 두 방식이 같다
- **카드 창 = 알림 하나당 테두리 없는 BrowserWindow 하나** (`PrayToasts.createWindow`): `focusable: false`(Windows 에서 WS_EX_NOACTIVATE — 눌러도 활성 창이 되지 않는다) + 처음 보일 때 `showInactive()` + `skipTaskbar` + `alwaysOnTop`(`setAlwaysOnTop(true, 'pop-up-menu')`) + `frame: false`·`show: false`·`resizable: true`(최소·최대 크기를 그 크기로 묶는다 — 확인 창과 같은 이유로 Windows 11 둥근 모서리용). 트레이 창(`window`)과 부모 관계가 없어 트레이 창이 숨겨져 있어도 보인다. **포커스를 빼앗지 않는 것은 실측했다** (아래 확인하지 못한 것). sandbox·contextIsolation·nodeIntegration 끔·preload 없음, `will-navigate` 막기·새 창 거부, 페이지는 `toastHtml` 을 data URL 로 넣고 CSP `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src file:; media-src file:` (외부 망·다른 파일 없음). **모든 글(제목·본문·회색 줄·묶음 줄)은 이스케이프한다** — claude·사람이 쓴 글이다. 페이지 → 트레이는 확인 창처럼 `document.title` 을 `pray-toast:<번호>:<동작>`(open·close·hover-on·hover-off·done·snooze-10m·snooze-1h·snooze-tomorrow)으로 바꾸고 `page-title-updated` 로 받는다 (번호는 같은 동작이 두 번 와도 제목이 바뀌게)
- **모양 = 확인 창과 같은 테마**: 열 때마다 트레이 창 화면에서 색·글자 크기를 읽고(`readTheme` = 확인 창의 `themeScript`) 못 읽으면 `CONFIRM_COLORS` + `prefers-color-scheme`. 글꼴은 확인 창과 같은 Pretendard `@font-face`(`dialogFont`)이고 data URL 의 `baseURLForDataURL` 을 그 웹 빌드 assets 폴더(없으면 앱 데이터 폴더)로 둬 file 출처로 글꼴·소리를 읽는다. 그림은 세션 알림과 같은 `noticeIconPng`(인물 머리 + 종류 색 고리, 훅 경고·업데이트·시험은 Pray 마크/`done` 고리)를 data URL 로. **Standard**(폭 360): 그림 44px · 굵은 제목 · 본문 한 줄(말줄임) · 회색 "팀 › 파트" 줄. **Compact**(폭 300): 그림 32px · 제목 · 본문 (회색 줄 없음). 오른쪽 위 × 닫기. Reminders 카드는 아래 [Done](강조색) [Snooze] — Snooze 를 누르면 같은 자리가 [10 min] [1 hour] [Tomorrow 9:00] [←] 로 바뀐다. 높이는 글꼴을 읽은 뒤(`document.fonts.ready`) 잰 내용 높이
- **자리** (`layoutToasts`): 주 모니터의 `workArea`(DIP — 작업 표시줄 밖, 배율과 무관하게 Electron 이 DIP 로 준다) 모서리 넷 중 `toastPosition`(기본 `bottom-right`), 가장자리 12px·카드 사이 8px. **먼저 뜬 카드가 모서리에 가장 가깝고 새 카드는 바깥쪽으로 쌓인다** (아래 모서리는 위로, 위 모서리는 아래로) — 새 카드가 와도 떠 있는 카드가 움직이지 않게. 같은 키를 바꾸면 그 자리 그대로
- **키 = 같은 원인** (`toastKeyOf`): `session:<id>`·`reminder:<id>`·`scheduled:<id>`·`hook`·`update`·`test`. 같은 키의 새 알림은 앞 카드를 그 자리에서 대신한다 (내용·시간·소리가 새로)
- **시간** (`toastDurationMs`, 설정 `toastDurations` → host.md): 종류마다 "until handled"(`'until-handled'`) 또는 초. 기본은 **답을 기다리는 것만 남긴다** — My turn·Needs approval·Reminders 는 until handled, Done·Hand over·Scheduled message failed 는 7초. **Hand over 를 7초로 둔 이유**: 리드는 계속 일하고 있고 아무도 답을 기다리지 않는다 (새 리드를 띄우라는 권고일 뿐 — 사람이 안 해도 세션이 멈추지 않는다). 종류 스위치가 없는 알림(훅 경고·업데이트 받음)과 시험은 늘 7초(`FIXED_TOAST_SECONDS`)
- **원인이 풀리면 닫는다** (시간과 무관하게, 남는 카드 포함): 세션 알림은 트레이 5초 폴링마다 `isSessionToastResolved` — 세션이 목록에 없음·근무가 아님(`isAlive` false)·표시 상태가 알린 종류가 아님(다시 일함 등). Hand over 는 상태가 아니라 리드가 아니게 됐거나 문맥이 `CONTEXT_WARN_TOKENS` 아래로 내려감. Reminders 는 Done·Snooze 가 서버에 받아들여지면(`closeReminderToast`) 또는 폴링에서 더는 그 회차로 울리지 않으면(`isStillRinging` — 화면·폰에서 확인·미루기·삭제). 예약 실패는 확인됐거나·목록에서 빠졌거나·실패가 아니면(`isScheduledToastResolved`). 훅 경고는 경고가 풀리면
- **마우스를 올리면 그 카드의 시간이 멈추고** 떠나면 남은 시간부터 다시 — 단 적어도 2초(`MIN_RESUME_MS`). 페이지의 `mouseenter`·`mouseleave` 에 더해, 올라가 있는 카드가 있는 동안만 0.4초마다 `screen.getCursorScreenPoint()` 가 그 카드 밖이면 떠난 것으로 본다 (카드가 커서 밑에서 옮겨지거나 없어지면 mouseleave 가 안 온다). 멈춘 알림 키는 올릴 때의 것으로 되살린다 (그 사이 카드가 묶음으로 들어가도 멈춘 채 남지 않게). 타이머는 다음에 끝나는 알림에 맞춘 `setTimeout` 하나
- **누르기**: 본문 = 예전 Windows 알림과 같은 대상(세션 → `showWindow(sessionId)`, Reminder → 그때 `/api/office` 로 정한 지금 리드, 예약 실패 → 받을 세션, 나머지 → 창만)을 열고 닫는다. × = 닫기만. Reminders [Done]·[Snooze ▸ 선택] = 예전 버튼과 같은 `answerReminder`(PATCH) — 성공하면 닫히고 실패하면 남아 다음 회차에 다시 울린다. 눌러도 포커스는 그대로다 (창을 여는 동작만 트레이 창을 앞으로 가져온다)
- **넘침** (`planToasts`, `MAX_VISIBLE_TOASTS` 4): 4개 넘으면 따로 3장 + 묶음 카드 "Pray · N more" 1장. 따로 띄울 3장은 **남는(until handled) 알림부터** 고르고 그 안은 원래 순서 — 남는 알림이 시간 알림에 밀려 묶음에 숨지 않게. 남는 알림이 3개 넘으면 나머지는 묶음에 들고 없어지지 않는다. 묶음 카드: 그림은 Pray 마크 + 그 안 가장 급한 종류의 고리(`urgentRingKind`: 승인 대기 → 내 차례 → Reminder → 예약 실패 → 인계 → 끝남), 줄마다 그 알림의 `line`("팀 › 파트 · 제목" = 예전 `bundleLine`) 4줄 + "+N more", × = 든 알림 모두 닫기, 본문 = 창만 열고 모두 닫기. 묶음 안 알림도 자기 시간이 다 되면 빠지고, 따로 뜬 카드가 닫히면 묶음에서 하나가 따로 나온다. **예전 `bundleToast`(한 번에 3개 넘으면 한 장)는 Windows 방식에만 남는다** — Pray 방식은 알림마다 카드를 따로 넣고 넘침만 위 묶음 카드가 맡는다
- **소리** (`sound` 켜짐): 알림(카드를 새로 띄우거나 같은 키를 바꿀 때)마다 한 번, 그 카드 페이지의 `<audio autoplay>` 로 `%SystemRoot%\Media\Windows Notify System Generic.wav`(Windows 기본 알림 소리 파일 — 이 PC 레지스트리 `.Default\Notification.Default` 값) 를 file:// 로 재생한다 (창에 `autoplayPolicy: 'no-user-gesture-required'`). 파일이 없으면 `shell.beep()`. 꺼져 있으면 소리 없음. 의존성 없음. 새 알림이 바로 묶음에 들면 묶음 카드가 한 번 낸다
- **실패해도 트레이는 산다**: `sync`·타이머·커서 확인·동작 처리는 try/catch, 페이지 읽기 실패는 그 카드를 버리고(다시 그리기로 끊긴 것·카드가 묶음으로 들어가 창을 닫은 것은 실패가 아니다 — 같은 키의 새 카드를 버리지 않게 그 카드인지 본다), `render-process-gone` 은 그 카드의 알림을 닫는다. `before-quit` 에 `closeAll`(모든 창·타이머)
- **Test 버튼이 트레이에 닿는 길 = 트레이의 긴 폴링**: 트레이가 늘 `GET /api/notification-settings/test/wait` 를 붙잡아 둔다(서버가 25초 들고 있다가 `{ test: null }`, 트레이는 60초 시간 제한 뒤 바로 다시. 실패·옛 서버 404 면 3초부터 두 배·30초까지 쉰다). 화면의 `POST /api/notification-settings/test` 가 오면 서버(`ToastTestRelay`)가 기다리는 트레이 하나에 `{ test: { id } }` 로 바로 답하고 200 `{ ok: true }`. 기다리는 트레이가 없으면 3초 동안 두어 다음 기다리기가 가져가게 하고(트레이가 막 다시 붙는 사이), 그래도 없으면 409 "The tray app didn't pick up the test. Quit and reopen Pray to load the new version"(옛 트레이). 서버가 트레이 밑에서 돌지 않으면(env `PRAY_TRAY_STARTED_AT` 없음 — `npm run dev`·작업 스케줄러) 바로 409 "This server doesn't run under the Pray tray app, so there's nothing to show the test". **고른 이유**: 트레이는 GET 만 하고(서버 쪽 새 IPC·stdio 규약이 없다), 요청이 오면 바로 닿고, 트레이가 없거나 옛 것이면 화면이 그 사실을 안다. 요청 본문은 읽지 않는다 — 시험 문구는 트레이의 고정 `TEST_TOAST`("Test notification" / "This is how Pray notifications look on this PC." / "Settings › Notifications"). 시험은 전체 스위치가 꺼져 있어도 지금 방식·위치·크기·소리로 띄운다 (사람이 누른 시험이라). 기다리기는 이 PC 요청(`isThisPcRequest`)만 → security.md
- **설정 창 Notifications 탭** (설정 창 틀 → theme.md): 회색 안내 "Notifications from the Pray tray app on this PC." · 전체 스위치 "Notifications" · Style 세그먼트 [Pray toast | Windows notification] · Position 세그먼트(Top left·Top right·Bottom left·Bottom right, 폰은 2×2) · Size 세그먼트(Standard·Compact, title 에 보이는 것) · 종류 줄 Done·My turn·Needs approval·Hand over(각 회색 설명)·Reminders·Scheduled message failed 마다 스위치 + 오른쪽 시간 `<select>`("Until handled"·"5 sec"…"60 sec") · Sound · [Test] 버튼. Windows 방식이면 Position·Size 가 흐리고 잠기며(골라 둔 값은 남는다, title "Pray toast only") 그 아래 "Position, size and time apply to Pray toasts only.", 시간 고르기도 잠긴다. 시간 고르기는 전체·그 종류가 꺼져 있어도 잠긴다. 전체가 꺼지면 종류 구역이 흐리고 스위치가 잠긴다. 저장: 열 때 GET(받는 동안 "Loading…", 실패 빨강 "Couldn't load notification settings: <문구>"), 바꾸면 **그 값만 PUT 하고 화면을 먼저 바꾼다** (시간은 `{ toastDurations: { <종류>: 값 } }`) — PUT 은 한 줄(`queue` promise 체인)로 차례대로, 실패하면 그 값만 되돌리고(그 사이 다른 요청이 바꿨으면 그대로 `revertNotificationPatch`) 빨강 "Couldn't save notification settings: <문구>", 더 기다리는 PUT 이 없을 때만 응답 전체를 따른다. Test 는 같은 줄 뒤에 보내(바꾼 값이 먼저 저장되게) 누르는 동안 "Sending…", 성공이면 옆에 회색 "Sent to the tray app", 실패면 서버 `message` 를 빨강으로. 옛 서버 응답(토스트 키 없음)은 그 키만 기본값으로 읽는다(`parseNotificationSettings`). 스위치는 `.switch`, 시간 고르기 `.notification-duration`(전역 select 알약, 폰 높이 40px), 색은 변수만

## 확인하지 못한 것

- 카드 창은 빌드한 desktop 모듈(`prayToast`·`toastHtml`·`toastPlan`·`icon`·`noticeFace`·`confirmDialog`)을 다른 폴더로 컴파일해 부르는 Electron 시험 앱(electron dist 그대로, 알림 ID 없음, 주 모니터 2560×1392 배율 100%, 글에 모두 "Test")으로만 봤다: 입력칸에 포커스가 있는 창을 둔 채 띄우고 누른 뒤에도 전경 창·그 입력칸 포커스가 그대로, 카드 확장 스타일 `WS_EX_NOACTIVATE`·`WS_EX_TOPMOST`, `isFocusable` false·`isAlwaysOnTop` true, Standard·Compact × 다크·라이트, 네 모서리와 쌓이는 방향, 5초 만료·남는 카드 유지, 마우스 올림 멈춤(페이지에 합성 mouseMove, 커서 자리는 `getCursorScreenPoint` 를 바꿔 흉내 — 실제 커서는 옮기지 않았다)·떠난 뒤 2초, ×, 본문 클릭 → 열기, Reminders Done·Snooze 1 hour 신호, 원인 풀림(working) 닫힘, 6개 → 3장 + "Pray · 3 more" 와 하나 닫으면 하나가 따로 나옴, 소리 `<audio>` 재생 중(`paused` false·`currentTime` 증가 — 귀로는 못 들었다), Pretendard file:// 읽힘, `closeAll` 뒤 창 0개. `capturePage` 는 페이지만 찍혀 **둥근 모서리·그림자·작업 표시줄·Alt+Tab 에 안 보이는지는 눈으로 보지 못했다** (`skipTaskbar`·NOACTIVATE 로 빠진다고 봤다). 배율 150% 화면·여러 모니터, 실제 마우스 hover, 실제 트레이(main.ts)로 띄운 세션·Reminders·예약 실패·훅 경고·업데이트 토스트, 실제 트레이 창 테마를 읽은 색은 보지 못했다 (트레이를 다시 띄워야 해서)
- Test 길은 단위 테스트와 시험 서버(임시 홈·가짜 pipe·4796, `PRAY_TRAY_STARTED_AT` 을 줌·웹 빌드는 다른 폴더를 `PRAY_APP_WEB_DIST` 로)로만 봤다: 기다리기가 있으면 POST 200 + 기다리기 `{ test: { id } }`, 없으면 3초 뒤 409, 프록시 머리 기다리기 403. 실제 트레이의 `listenForTestToasts` 가 받아 띄우는 것은 보지 못했다
- 설정 탭은 시험 서버 화면을 headless 데스크톱 다크(Pray)·라이트(Windows — 잠김)·폰 390 다크(2×2·잠김)·폰 라이트(Compact·"Sent to the tray app")·Test 409 오류 줄로만 봤다. `<select>` 펼친 모양·키보드 조작·트레이 창(Electron)은 보지 못했다
