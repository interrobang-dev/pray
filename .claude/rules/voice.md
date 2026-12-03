---
paths:
  - "server/src/voice*.ts"
  - "server/src/whisperServer*.ts"
  - "server/src/config.ts"
  - "web/src/voice*.ts"
  - "web/src/speech*.ts"
  - "web/src/assistantLive*.ts"
  - "web/src/useAssistantLive.ts"
  - "web/src/sessionInput.ts"
  - "web/src/VoiceTab.tsx"
---

# 음성 입력 (눌러서 말하기·앱 전체 Live)

두 가지. **마이크**(대화 탭 입력 상자, 눌러서 말하기): 녹음 → 이 PC 의 whisper-server 로 받아쓰기 → 입력칸 커서 자리에 글 넣기(보내지 않는다). **앱 전체 Live**(헤더 Live 버튼, 아래 "앱 전체 Live"): 켜 두면 계속 듣다가 말이 끝나면(1초 조용) 받아 적어 **비서 세션**(→ assistant.md)에 바로 보내고, 비서 차례가 끝나면 마지막 답을 기기 내장 한국어 음성으로 읽은 뒤 다시 듣는다 — 어느 패널을 보든 비서하고만 말한다. 세션별 Live 는 없다. 음성 명령은 없다. 받아쓰기 엔진은 둘 다 whisper-server. 안드로이드 앱 쪽 녹음·읽기는 android.md, 입력 상자 전체 규칙은 chat.md. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

## 구조

- `server/src/voice.ts` — 순수 함수 (`voice.test.ts`): config `voice` 해석 `parseVoiceConfig`, 받은 wav 꼴 검사 `wavPcmBytes`(RIFF·WAVE, fmt 가 PCM·mono·16000Hz·16bit 일 때만 data 바이트 수. chunk 를 차례로 넘겨 LIST 등이 끼어도 된다, data 길이가 파일보다 크면 파일 끝까지), 힌트 `buildVoicePrompt`, 받은 글 정리 `cleanTranscript`, 상한 `MAX_VOICE_SECONDS`(60)·`MAX_VOICE_BYTES`(60초 × 32,000 + 4KB)
- `server/src/whisperServer.ts` — whisper-server 하나의 수명과 요청 줄 세우기 `WhisperServer`(spawn·fetch·시계를 주입, `whisperServer.test.ts`), 서버가 쓰는 하나를 만드는 `makeWhisperServer`(config 가 없으면 null, 로그 `~/.claude/pray/logs/whisper.log` 에 whisper-server stdout·stderr 를 붙인다, `process.on('exit')` 로 끈다). 화면에 보낼 실패는 `VoiceError`(영어 문구)
- `server/src/index.ts` 의 `/api/voice`·`/api/voice/transcribe` 와 `voiceContextOf`(힌트용 세션 정보), `sessionCwdOf`(세션 cwd, realpath 전 — 작업 폴더 API 의 `workspaceRootOf` 도 이것을 쓴다)
- `web/src/voice.ts` — 순수 함수 (`voice.test.ts`): 16kHz 로 줄이기 `resampleTo16k`(출력 칸에 드는 입력 칸 평균, 16kHz 미만은 선형 보간)·`toInt16`·wav 만들기 `encodeWav`(44바이트 머리)·읽기 `wavSamples`·말소리 판정 `hasSpeech`·`base64ToBytes`·입력칸에 끼우기 `insertTranscript`·`formatRecordTime`
- `web/src/voiceInput.ts` — 녹음 경로 고르기 `voiceKind`, 두 녹음기(브라우저·앱), 훅 `useVoiceInput(sessionId, onText)` → `{ isVisible, state: idle·starting·recording·transcribing, note, startedAt, toggle }`. Live 도 쓰는 것: 마이크 열기 `openMicrophone`·실패 문구 `micFailure`·`GET /api/voice` 한 번 묻기 `fetchVoiceAvailable`·받아쓰기 요청 `transcribe(wav, sessionId, signal, isPartial)`
- `web/src/voiceLive.ts` — Live 순수 함수 (`voiceLive.test.ts`): 말소리 감지 상태 기계 `LiveVad`(`push(samples)` → start·cut·end 이벤트), 부분 자막 요청 판정 `shouldRequestPartial`, 받아쓴 말을 넘길 때 `isReadyToSend`, 자막 끝부분 `captionTail`, 값 상수(아래)
- `web/src/voiceLiveInput.ts` — Live 듣기 엔진: 경로 고르기 `liveKind`, 계속 듣는 두 스트림(브라우저 `startBrowserStream`·앱 `startAppStream`), 훅 `useLiveListen({ isActive, sessionId, onUtterance, onNote, onFailure })` → `{ kind, state: starting·listening·speaking·transcribing, caption }` (isActive 동안만 마이크를 연다)
- `web/src/assistantLive.ts` — 앱 전체 Live 순수 함수 (`assistantLive.test.ts`): 상태 전이 `liveReducer`(아래 단계), 비서 상태 줄이기 `assistantStateOf`(missing·break·idle·busy, 인계 중은 busy)·Hand over 따라가기 `liveTargetOf`(→ assistant.md "Hand over"), 차례의 마지막 답 `lastReplyOf`, `SENT_WAIT_MS`·`WAKE_TIMEOUT_MS`
- `web/src/useAssistantLive.ts` — 앱 전체 Live 훅 (App 이 하나 둔다): 전이 돌리기·받아쓴 말 보내기·답 받기·읽기·끄는 조건, 음소거·따라가기·자막·보내기 연출 받기(→ live-call.md). 헤더 Live 버튼·통화 카드 `LiveCall.tsx`·단계 글자 `callStage.ts` → live-call.md
- `web/src/speechText.ts` — 읽을 글 다듬기 순수 함수 (`speechText.test.ts`): `speakableText`·`speechChunks`(180자)·고를 수 있는 음성 `onDeviceKoreanVoices`·음성 고르기 `pickSpeechVoice(voices, chosen)`. `web/src/speech.ts` — 읽기 경로 `speechKind`(app·browser)·`speak(text, onEnd)` → `{ stop }`(고른 음성·속도를 읽을 때마다 본다)·설정 창 목록 `listSpeechVoices`. `web/src/speechSettings.ts` — 읽기 설정(고른 음성·속도 칸) 저장·해석 (`speechSettings.test.ts`). `web/src/VoiceTab.tsx` — 설정 창 Voice 탭 (아래 "목소리·속도")
- `web/src/sessionInput.ts` — 세션 입력 보내기 줄 하나(`enqueueInput`·`submitInput`·`SUBMIT_ENTER_DELAY_MS`). 대화 탭 보내기·곁가지 질문·Live 가 같은 줄을 써서 쓰기·Enter 가 섞이지 않는다
- `web/src/Composer.tsx` — 마이크 버튼(`.voice`, 곁가지 질문 버튼 오른쪽·입력칸 왼쪽, 폰은 아래 줄 [첨부][곁가지][마이크][예약])·알림 줄 `VoiceNote`(`.voice-note`, 상자 안 위쪽 한 줄)·받은 글 넣기 `insertVoiceText`. `PrayApp` 의 voice·tts 메서드 타입은 `AppearanceModal.tsx` 의 `declare global` 에 있다 (Window 선언은 한 곳이어야 한다)

## 설정 (켜기)

`~/.claude/pray/config.json` 에 `voice` 가 있을 때만 켠다:

```json
{ "voice": { "whisperServer": "C:/Programs/whisper.cpp/vulkan/Release/whisper-server.exe", "model": "C:/Programs/whisper.cpp/models/ggml-large-v3-turbo-q8_0.bin", "port": 8178 } }
```

- 두 경로는 빈 글이 아닌 문자열, `port` 는 1~65535 정수(빼면 8178). 꼴이 틀리면 꺼진다. config 는 서버가 시작할 때 한 번 읽으므로 바꾸면 서버 ↻
- 없으면(설치판·다른 PC) 기능이 없다: `GET /api/voice` 가 false 라 버튼이 안 보인다. exe·모델 파일이 지금 없어도 false (요청마다 `existsSync`)
- 이 PC 0단계 측정(`C:\Programs\whisper.cpp\bench\results\gpu_compare.md`): Vulkan 빌드 + large-v3-turbo q8_0, 한국어 받아쓰기 GPU 약 0.12초, 첫 로드 1~3초(첫 Vulkan 실행은 셰이더 준비로 더), VRAM 약 1.3GB

## API

- `GET /api/voice` → `{ isAvailable }` (`Cache-Control: no-store`). 인증은 다른 `/api` 와 같다 (로그인한 다른 PC 도 받아쓰기를 쓴다 — 녹음은 그 기기, 받아쓰기는 이 PC GPU)
- `POST /api/voice/transcribe?sessionId=<id>[&partial=1]` 본문 = 16kHz mono 16bit PCM wav 바이트 그대로(Content-Type `audio/wav`. 본문 파서는 이 라우트 안의 `express.raw` — 전역 JSON 파서는 `application/json` 만 읽어 그대로 지나간다) → `{ text }` (빈 글일 수 있다). 거절 순서: 꺼짐 404 "Voice input isn't set up on this PC" → sessionId 꼴 400(빼면 힌트에 세션 정보 없이) → 60초 분량 초과 413 "Recording is over 60 seconds" → wav 꼴 400 "Recording must be a 16 kHz mono 16-bit WAV" → 0.1초 미만은 whisper 에 보내지 않고 `{ text: '' }` → whisper 실패 502 `{ message }`(`VoiceError` 문구 그대로, 그 밖은 "Transcription failed"). Origin 검사는 전역 미들웨어(→ security.md). 성공 로그 "받아쓰기 7.3초 → 41자, 134ms"(부분 자막은 남기지 않는다). **`partial=1`**(Live 부분 자막): 줄에서 차례가 왔을 때 요청 연결이 이미 닫혔으면(화면이 abort) whisper 에 보내지 않고 응답 없이 끝낸다 — 말이 끝나면 화면이 기다리던 부분 요청을 끊어 최종 받아쓰기가 그 뒤에 밀리지 않게
- **힌트(prompt)를 요청마다 서버가 만든다** — 힌트가 있으면 영어 낱말·경로 표기가 크게 좋아진다 (0단계 CER 36% → 15%). 그 세션의 이름(`sessionNames`)·역할(`positions`)·팀 이름·파트 이름(cwd 로 `teamOf`·`partOfSession`) + **비서 세션이면 근무 중 세션(호스트 목록 + 살아 있는 pid 기록, 비서 자신 빼고)의 이름 모두 → 팀 이름 → 역할**(`onDutyVoiceWords`, `extraWords` — 사람이 비서에게 다른 세션을 부르므로. 많으면 400자에서 잘려 고정 낱말이 빠진다) + 고정 낱말 `VOICE_FIXED_WORDS`(Pray·팀원·팀장·파트장·커밋·푸시·빌드·릴리즈·npm·npm test·GitHub·PR·승인·취소·중지·Lead·Opus·Sonnet)를 ", " 로 잇고, 빈 것·같은 낱말(대소문자 무시)은 빼고 400자에서 자른다. hq 를 못 읽으면 고정 낱말만 (로그). 실측: 같은 녹음 "Andrew 한테 npm test 돌리라고 해" 가 힌트 없이 "앤드루한테 npm 테스트…", 세션 이름 Andrew 인 세션으로 보내면 "Andrew한테 npm test…"
- **받은 글 정리**: 대괄호 표시(`[BLANK_AUDIO]`·`[음악]` 등 40자 이하)를 지우고 줄바꿈·연속 공백을 한 칸, 앞뒤 공백 제거. 표시뿐이면 빈 글

## whisper-server 수명

- **첫 받아쓰기 요청 때 띄우고 계속 둔다** (VRAM 약 1.3GB를 잡은 채). 인자 `-m <model> -l ko --host 127.0.0.1 --port <port>` — 서버 VAD 는 켜지 않는다 (켜면 힌트 있을 때 CER 15% → 22%), `windowsHide`. 띄운 뒤 `/health` 를 250ms 마다 보고 200 이면 준비, 60초(`WHISPER_START_TIMEOUT_MS`) 넘으면 "The speech server didn't start within 60s"
- **먼저 `/health` 를 본다**: 200 이면 누가 띄운 것이든 그대로 쓴다(서버 재시작 전 고아·사람이 띄운 것), 200 아닌 응답(로드 중 503)이면 띄우지 않고 기다린다, 연결이 안 되면 띄운다. 띄운 것이 준비 전에 끝났고 포트에 아무도 없으면 "The speech server stopped while starting (exit code N)". exe·모델이 없으면 띄우지 않고 "whisper-server not found (check voice.whisperServer in config.json)"·"Speech model not found (…)". 그 포트에 whisper 가 아닌 프로그램이 200 을 주면 그것을 whisper 로 믿는다 (막지 않았다)
- **요청은 한 번에 하나씩** (promise 체인 `queue`). `transcribe(wav, prompt, isCancelled?)` 의 `isCancelled` 가 차례가 왔을 때 true 면 보내지 않고 null. `/inference` 에 multipart(file·`response_format=json`·`temperature=0.0`·`prompt`), 30초(`WHISPER_REQUEST_TIMEOUT_MS`) 넘으면 "Transcription timed out after 30s", 연결이 안 되면(그 사이 죽음) 한 번 다시 띄우고 다시 보낸다. 실측(시험 서버): 띄운 직후 첫 요청 3.4초, 그 뒤 0.1~0.2초, 도중에 죽인 뒤 다음 요청 1.3초(다시 띄움)
- **끄기**: 서버 프로세스가 끝나면(`process.on('exit')`) 띄운 것을 kill 한다. 실측: Node 가 띄운 자식은 libuv job object 에 들어가 **서버를 `taskkill /F` 로 강제 종료해도 whisper-server 가 같이 끝났다** (accountLogin.ts 주석의 "부모가 끝나도 자식이 남는다" 와 다르다). 그래서 고아는 드물고, 생겨도 위 `/health` 확인으로 다시 쓴다

## 녹음 두 경로 (화면)

- **버튼은 `GET /api/voice` 가 true 이고 녹음 경로가 있을 때만** 보인다 (`/api/voice` 는 페이지마다 한 번. 실패하면 다음 마운트 때 다시 묻는다). 경로 고르기 `voiceKind`: `navigator.mediaDevices.getUserMedia`·`AudioContext` 가 있으면 A(browser), 없고 `window.PrayApp.voiceStart` 가 함수면 B(app), 둘 다 없으면 버튼 없음. **getUserMedia 는 보안 컨텍스트(localhost·127.0.0.1·https)에만 있다** — 다른 PC 브라우저의 `http://<IP>:4710` 은 경로가 없어 버튼이 안 보이고, Tailscale serve 의 `https://<MagicDNS 이름>`(→ security.md "Tailscale serve 리스너")으로 열면 A 다. 안드로이드 앱 WebView 는 http 라 B 로 간다
- **경로 A**: `getUserMedia({ audio: { channelCount: 1, echoCancellation, noiseSuppression, autoGainControl } })` → `AudioContext`(기기 샘플레이트 그대로) → `ScriptProcessorNode(4096)` 로 Float32 조각을 모은다 (worklet 파일 없이 어디서나 돌아서. 낡은 API). 멈추면 트랙·컨텍스트를 닫고 `resampleTo16k` → `toInt16` → `encodeWav`. 60초(`MAX_RECORD_SECONDS`)가 차면 저절로 멈추고 보낸다. 권한 거절(NotAllowedError·SecurityError) "Microphone access was denied", 마이크 없음 "No microphone found", 그 밖 "Couldn't start the microphone (<이름>)"
- **경로 B — 안드로이드 앱 브리지 계약** (안드로이드 팀원과 같은 계약. 바꾸면 양쪽을 같이 바꾼다):
  - `PrayApp.voiceStart()` → 문자열 `"ok"` | `"busy"` | `"unsupported"`. 권한이 없으면 앱이 권한을 묻고 결과는 이벤트로 온다. ok 가 아니면 화면은 "The app is already recording"(busy)·"This app version can't record"(그 밖·던짐)
  - `PrayApp.voiceStop()` → 녹음을 멈춘다 (결과는 "stopped" 이벤트)
  - `PrayApp.voiceCancel()` → 멈추고 버린다 (세션을 바꾸거나 입력 상자가 사라질 때, 시작 중 다시 누름·Esc)
  - `PrayApp.voiceTakeWav()` → 마지막 녹음의 16kHz mono 16bit PCM wav 를 base64 문자열로(없으면 ""). 한 번 가져가면 비운다
  - 앱 → 웹: `window.dispatchEvent(new CustomEvent('pray-voice', { detail: { type, message? } }))`, type = `started` | `stopped`(녹음 끝, voiceTakeWav 로 가져갈 수 있다. 앱이 스스로 멈춘 것도) | `denied`(마이크 권한 거부) | `error`(message 영어, 없으면 "Recording failed")
  - 화면은 voiceStart 직전에 `pray-voice` 를 듣기 시작하고 stopped·denied·error 에서 그친다. stopped 면 voiceTakeWav → `base64ToBytes` → 경로 A 와 같은 판정·API. 빈 글이면 "Nothing was recorded", base64 가 깨졌으면 "Couldn't read the recording"
- **보내기 전 말소리 판정** `hasSpeech` (두 경로 모두, wav 를 다시 읽어서): 50ms(800샘플) 칸마다 RMS(0~1)를 재 0.015 이상인 칸이 4개(200ms) 이상이어야 보낸다. 아니면 보내지 않고 "No speech detected" — whisper 는 무음에 "감사합니다."·"Thank you." 를 지어낸다(실측: 무음 wav 를 API 로 보내면 "감사합니다."). bench 음성 기준 가장 짧은 "승인"·"취소"(1.3초)도 7~8칸, 무음 0칸. 고른 잡음·험(RMS 0.02~0.05)은 못 가른다. 받아 적은 글이 빈 글이어도 "No speech detected"
- **상태·모양**: 누르면 starting("Starting the microphone…", 권한 창을 기다리는 중 다시 누르면 취소) → recording(버튼 채운 빨강 `--red-fill`·`--on-red` + 번지는 `--red-line` 고리, reduced-motion 이면 고정 고리, `aria-pressed`, title "Voice input: stop (Esc)", 알림 줄 빨강 "Recording 0:05 · Press the mic or Esc to stop" — 이 줄만 1초마다 다시 그린다) → 다시 누르거나 Esc → transcribing(버튼 비활성, "Transcribing…") → 받은 글을 넣고 idle. 실패·"No speech detected" 는 알림 줄(실패는 `--error`, `role="alert"`)에 6초. title·aria-label "Voice input". 새 색 변수는 없다
- **Esc**: 녹음 중(시작 중 포함)에만 window **capture 단계** keydown 에서 받아 `preventDefault` + `stopPropagation` 한다 — 대화 탭의 Esc(작업 중지 [Stop]·대기 취소)·승인 막대 Esc(Deny)·모달 닫기로 가지 않게. 한글 조합 중은 넘긴다
- **글 넣기** `insertTranscript`: 입력칸의 지금 선택 자리(입력칸이 없으면 `composerDraft.selection`, 그것도 없으면 끝)에 넣고 선택이 있으면 바꾼다. 앞뒤가 공백이 아닌 글자면 한 칸씩 띄운다. 커서는 넣은 글 바로 뒤, 마우스 기기면 포커스 (터치 기기는 키보드가 떠서 안 준다). 보내지 않는다
- **막히는 때**: 질문 중·인계 중(입력칸 잠금)이면 새 녹음을 시작할 수 없고(녹음 중이던 것은 멈출 수 있다), 받아쓰는 중에는 버튼 비활성. 세션을 바꾸거나 입력 상자가 사라지면(휴식·탭 이동) 녹음은 버리고 기다리던 받아쓰기 결과도 버린다 (요청은 abort)
- 입력칸 placeholder 는 한 줄 말줄임이다 (`.composer textarea::placeholder`) — 마이크 버튼이 더해져 좁은 패널(입력칸 266px)에서 두 줄로 넘어가 반쯤 잘려 보였다

## 앱 전체 Live (비서와 말로 대화)

사람이 정한 것: 세션별 Live 는 없애고(입력 상자에는 마이크만), Live 는 앱 전체 기능으로 비서하고만 말한다. 받아쓰기 오류(힌트 있어도 CER 약 15%)가 그대로 비서에게 가지만 카운트다운 없이 바로 보낸다 — 비서가 다른 세션에 보내기 전에 되묻고 확인 2단계를 지난다(→ assistant.md).

- **켜기**: 헤더 Live 버튼(`LiveButton`, `.live-button`, 다섯 막대 아이콘, aria-label "Live with the assistant", `aria-pressed`). 데스크톱은 사이드바 위 아이콘 줄(트레이 창은 제목 띠), 폰은 목록 화면 헤더. 보이는 조건 = `GET /api/voice` true + `liveKind`(getUserMedia·AudioContext → browser, 없고 `PrayApp.voiceLiveStart` → app, 아니면 버튼 없음 — 옛 앱 0.2.6 이하). 누르면 `ensureAssistant`(퇴근 아닌 `isAssistant` 세션, 없으면 `POST /api/assistant` 로 만들거나 깨움)로 비서 ID 를 잡고 그 비서와 묶인다. 다시 누르거나 통화 카드의 끊기 버튼으로 끈다. 패널·탭을 바꿔도 계속된다 (App 에 하나뿐인 훅이라)
- **단계 (`liveReducer`) — 마이크는 listening 에서만 연다** (스피커 소리가 다시 받아써지지 않게, 비서 일 중 새 말이 끼지 않게. 음소거면 listening 에서도 닫는다 → live-call.md). 카드에 보이는 글자는 `callStage.ts`(→ live-call.md): waking(비서가 목록에 근무로 보일 때까지. 90초 `WAKE_TIMEOUT_MS` 넘으면 끄고 "The assistant didn't start") → listening(안쪽은 듣기 엔진: 마이크 켜는 중 → 듣기 → 말하면 부분 자막 → 받아쓰기) → 받아쓴 말이 오면 sent(카드 자막에 You 줄) → 비서가 working·needs-approval 이면 working → 사람 차례(my-turn·done·waiting·idle·unknown)가 되면 fetching → reading(카드 자막에 Pray 줄) → 다 읽으면 listening. 보냈는데 10초(`SENT_WAIT_MS`) 안에 비서 차례가 안 보이면(슬래시 명령·목록 사이에 끝난 짧은 차례) 답을 한 번 찾아본다. 듣는 중·읽는 중에도 비서 차례가 시작되면(사람이 화면에서 직접 보냄) working 으로 가고 읽기를 멈춘다. 비서가 휴식(호스트 재시작)이면 waking 으로 돌아가 마이크를 닫고 기다린다
- **보내기**: 받아쓴 말은 카운트다운 없이 `submitInput`(`sessionInput.ts`) — 대화 탭 보내기와 **같은 줄**에서 글 전체를 한 번에 쓰고 300ms 뒤 `\r`(→ queue-interrupt.md "보내기의 함정"). 줄에서 차례가 왔을 때 **대상이 아직 그 비서이고 근무 중인지 다시 보고** 아니면 보내지 않는다. 실패는 카드에 빨강 "Couldn't send · <서버 문구>" 이고 바로 다시 듣는다. 말과 받아쓰기가 다 끝난 뒤(`isReadyToSend`) 끊어 받아쓴 긴 말·이어 한 말을 한 번에 보낸다. 받아쓰기 힌트 세션은 비서다 (위 API "힌트")
- **답 고르기**: 차례가 끝나면 `GET /api/sessions/<비서>/messages` 에서 `lastReplyOf` — 마지막 사람 말(대기 중 것은 건너뜀) 뒤 마지막 claude 글, **보낸 시각 2초 전 뒤에 쓴 것만** (앞 차례 답을 다시 읽지 않게). 없으면 읽지 않고 듣는다. 읽기 전에 `speakableText`: 코드 블록(닫히지 않은 것도)·표 줄·가로줄·그림·HTML 태그·URL 을 빼고, 링크는 글자만, 강조·제목·목록·인용 기호를 떼고, 인라인 코드는 30자까지만 읽고, 경로는 마지막 이름만(`C:\…\Chat.tsx` → Chat.tsx), 글자 없는 줄은 버린다
- **읽기 (TTS) — 기기 내장 한국어 음성만** (클라우드 음성은 답 글을 밖으로 보낸다): 브라우저·트레이 창은 `speechSynthesis` 의 `localService === true` 이고 lang 이 `ko`(`ko-KR`·`ko_KR`) 인 음성(기본 음성이 그중이면 그것, `pickSpeechVoice`). 목록이 비면 `voiceschanged` 를 1.5초 기다린다. 없으면 읽지 않고 글만 두고 "Not read aloud · No on-device Korean voice" (Chrome 의 "Google 한국의" 는 localService false 라 안 고른다. Windows 는 한국어 음성 Heami 를 깔아야 한다). 글은 180자 안 문장 단위 조각(`speechChunks`)으로 나눠 차례로 넣는다 (긴 utterance 를 Chrome 이 도중에 끊는 문제를 피하려고). 음성·속도는 아래 "목소리·속도". 안드로이드 앱 0.2.8+ 은 `PrayApp.ttsSpeak` 이 있으면 앱의 네이티브 TextToSpeech 로 읽는다 (아래 브리지·android.md). 앱인데 `ttsSpeak` 이 없으면(옛 앱) WebView 의 `speechSynthesis` 를 같은 규칙으로 쓴다. **읽는 동안 마이크는 닫혀 있다.** 카드의 [Skip] 이나 Esc(window capture 단계, 읽는 중에만 `preventDefault`·`stopPropagation`, 한글 조합 중은 넘긴다)면 읽기를 멈추고 바로 듣는다. 단계를 떠나면(끄기·비서 차례 시작) 읽기를 멈춘다
- **목소리·속도** (설정 창 Voice 탭 `VoiceTab.tsx`, 탭 줄 App · Chat · Voice · Notifications): **탭은 헤더 Live 버튼이 보이는 때만**(`GET /api/voice` true + `liveKind`) 있다 — 음성 입력이 꺼진 PC·Live 경로가 없는 기기에는 고를 것이 없어서. 칸: Voice `<select>`(첫 줄 "Auto (<Auto 가 고를 음성>)" + 고를 수 있는 음성 이름, 목록을 받기 전 "Loading voices…"), Speed 세그먼트 Slower·Slow·Normal·Fast, [Test](짧은 한국어 문장을 같은 `speak` 로 읽는다, 읽는 중 [Stop], 실패는 옆에 `--error` "Not read aloud · <이유>"), 아래 회색 "Live reads the assistant's replies with an on-device voice. Saved on this device.". **고를 수 있는 음성 = 자동 판정을 통과하는 기기 내장 한국어 음성만** (클라우드 음성은 목록에도 없다). **Live 가 켜져 있으면 [Test] 를 막는다**(title "Turn off Live to test", 켜지면 시험 읽기를 멈춘다) — 같은 읽기 엔진이라 Live 의 읽기를 끊고(Live 가 reading 에서 멈춘다), 듣는 중이면 시험 소리를 받아 적는다. 경우: 기기 내장 한국어 음성이 없으면 select·[Test] 비활성 + "No on-device Korean voice · Replies are shown but not read aloud", 읽기 경로가 없으면 "This browser can't read aloud", 옛 앱(0.2.8, `ttsVoices` 없음)이면 Auto 만(select 비활성)·Speed 숨김·"Update the Pray app to choose a voice and speed"(Test 는 된다). **저장**: 이 기기 localStorage `pray.liveVoice` `{ voice: 이름|null(Auto), rate: 'slower'|'slow'|'normal'|'fast' }`(`speechSettings.ts`, try/catch, 모르는 칸만 기본값) — 음성 목록이 기기마다 달라 서버에 두지 않는다. 고른 음성이 목록에 없으면(지운 음성·다른 기기 이름) 읽기는 Auto 로 하고 select 도 Auto 로 보이지만 저장 값은 그대로 둔다(음성이 돌아오면 다시 쓴다). **속도 값** 0.63·0.79·1·1.26, **기본 Slow(0.79)**: 전에는 rate 를 정하지 않아 엔진 기본값(브라우저 1.0, 안드로이드 시스템 TTS 속도)이었고 사람이 "엄청 빠르다" 했다. **Windows 의 Chrome·트레이 창(Electron)은 rate 를 SAPI 정수 `trunc(10·log10(rate))`(Chromium `tts_win.cc`)로 바꿔 0.8~1.25 가 모두 0(그대로)이다** — 그래서 칸 값을 SAPI -2·-1·0·+1 이 되게 골랐다(테스트가 본다. 0.8·0.9 를 쓰면 Windows 에서 안 바뀐다). Heami 실측(SAPI 로 wav 합성, 45음절 문장, 쉼 포함): 0 → 4.30음절/초, -1 → 3.85(0.89배), -2 → 3.45(0.80배). 안드로이드 `setSpeechRate` 는 배수 그대로라 같은 칸이 더 느리다(0.79배)
- **끄기**: 사람이 버튼·[Turn off], 마이크 오류(거부 "Microphone access was denied", 앱이 멈춤 "Live listening stopped" 등 → "Live turned off · <이유>"), 비서가 퇴근·사라짐("Live turned off · The assistant ended". Hand over 로 바뀐 것은 끄지 않고 새 비서로 옮긴다 → assistant.md), 비서 만들기 실패(서버 문구), 깨우기 시간 초과, **폰 앱이 화면을 떠남** — 앱 0.2.8+ 은 `onPause` 에 `pray-app` `{type: 'pause'}` 를 먼저 보내고(웹이 조용히 끈다), 옛 앱은 `pray-voice-live` stopped(위 이유 문구), 그리고 app 경로에서 `visibilitychange` hidden 도 끈다. 끄면 읽기도 멈춘다. 꺼진 뒤 이유는 작은 카드로 6초 남는다. 돌아와도 저절로 다시 켜지지 않는다
- **버튼·통화 카드 모양** → live-call.md
- **VAD (`LiveVad`, 50ms 칸 = 800샘플, RMS 는 `hasSpeech` 와 같은 0.015)**: 시작 = 최근 6칸(300ms) 중 4칸(200ms)이 0.015 이상 — 눌러서 말하기 `hasSpeech` 의 "200ms 이상" 기준과 같게. 끝 = 조용한 칸 20개(1초) 연속. 앞 여유 = 시작 판정 6칸 앞으로 10칸(500ms)을 더 붙인다(약한 첫 자음이 잘리지 않게). 뒤 여유 = 마지막 큰 칸 뒤 6칸(300ms)만 남긴다(긴 무음 꼬리에 whisper 가 "감사합니다." 를 지어내지 않게). 1초 안의 쉼은 한 말. 최대 55초(`LIVE_MAX_SECONDS`, 서버 상한 60초보다 짧게)가 차면 거기까지 끊어 받아쓰기에 보내고 이어서 듣는다(cut). 끝난 조각도 `hasSpeech` 를 다시 통과해야 보낸다. 브라우저 4096 조각·앱 100ms 조각 어느 경계로 들어와도 칸 단위로 같다 (테스트)- **부분 자막**: 말이 1.5초 넘게 이어지면 1초마다 지금까지의 조각 전체를 `?partial=1` 로 보낸다 (`shouldRequestPartial`). **앞 요청이 안 끝났으면 건너뛴다** (요청이 쌓이지 않게). 말이 끝나면 기다리던 부분 요청을 abort 하고(서버도 차례가 오면 건너뛴다 — 위 API) 최종 받아쓰기를 보낸다 — 최종이 부분 요청 뒤에 밀리지 않게. 늦게 온 부분 결과는 같은 말·아직 말하는 중일 때만 보인다. 자막은 보이기만 하고 입력칸에는 최종 글만 들어간다. 실측(시험 서버, TTS 7초 문장): 부분 자막 약 1초 간격, 말 끝 → 입력칸 0.2~0.3초. 첫 부분 자막을 1초 분량으로 받으면 whisper 가 엉뚱한 글("지금 시작합니다.")을 내기도 해서 첫 자막은 1.5초부터 (`LIVE_FIRST_PARTIAL_MS`)- **받아쓰기는 차례대로**: 끊어 보낸 긴 말·연달아 한 말이 뒤섞이지 않게 promise 체인으로 받은 순서대로 모은다. 받아쓰는 중에 다시 말하기 시작하면 기다렸다가 말과 받아쓰기가 다 끝난 뒤 한 번에 넘긴다
- **앱 경로(B) 브리지 계약 — Live** (앱 0.2.7 부터. 안드로이드 쪽 → android.md "음성 입력"):
  - `PrayApp.voiceLiveStart()` → `"ok"` | `"busy"`(눌러서 말하기·Live 중·권한 창) | `"unsupported"`. 권한이 없으면 앱이 묻고 결과는 이벤트. ok 가 아니면 화면은 "The app is already recording"(busy)·"This app version can't listen live"(그 밖·던짐) 으로 Live 를 끈다
  - `PrayApp.voiceLiveStop()` → 멈춘다 (이벤트 없음). 화면은 쉬기·끄기마다 부르고 다시 들을 때 `voiceLiveStart` 를 다시 부른다
  - 앱 → 웹: `window.dispatchEvent(new CustomEvent('pray-voice-live', { detail: { type, pcm?, message? } }))` — 눌러서 말하기의 `pray-voice` 와 다른 이름이라 옛 웹·새 앱이 섞여도 서로 안 걸린다. type = `started` | `pcm`(`pcm` = 16kHz mono 16bit little-endian PCM 의 base64, 100ms = 1600샘플씩. wav 머리 없음) | `denied` | `error`(message 영어) | `stopped`(앱이 스스로 멈춤 — 화면을 떠남. 화면은 Live 를 끈다)
- **앱 경로 브리지 계약 — 읽기 (TTS)** (앱 0.2.8 부터. 안드로이드 쪽 → android.md "음성 입력"):
  - `PrayApp.ttsSpeak(text, id)` → `"ok"` | `"unsupported"`(저장한 PC 가 아닌 페이지). 앞의 읽기를 멈추고(그 id 의 이벤트는 오지 않는다) 기기 안 한국어 음성으로 읽는다. 웹은 ok 가 아니거나 던지면 "This app version can't read aloud"
  - **0.2.9 부터** `PrayApp.ttsVoices()` → JSON `{ ready, voices: [이름] }`(고를 수 있는 기기 안 한국어 음성, 처음 것이 Auto). 엔진 준비 전이면 `ready: false` 이고 준비되면 `pray-tts` `{ type: 'voices', id: '' }` — 웹은 5초까지 기다렸다 다시 부른다. 그리고 `PrayApp.ttsSpeak(text, id, voiceName, rate)`(voiceName "" = Auto, rate 숫자 — 앱이 0.5~2 로 자른다). **웹은 `ttsVoices` 가 함수일 때만 인자 넷으로 부른다** — 옛 앱의 Java 브리지는 이름과 인자 수로 메서드를 찾아 인자 넷이면 던진다. 앱은 인자 둘(옛 웹)이면 Auto·속도 1.0(전에 정한 적이 있을 때만 되돌림)
  - `PrayApp.ttsStop()` → 멈춘다 (이벤트 없음)
  - 앱 → 웹: `pray-tts` `{ type: 'done' | 'error', id, message? }` — 다른 id 는 무시. error 의 message(영어)를 웹이 "Not read aloud · <message>" 로 보인다 (기기 안 한국어 음성이 없으면 "No on-device Korean voice")
  - 앱 → 웹: `pray-app` `{ type: 'pause' }` (onPause). 옛 웹은 이 이벤트를 모르고 그 뒤 오는 `pray-voice-live` stopped 로 끈다
  - 조합: 옛 앱 + 새 웹 = 읽기는 WebView `speechSynthesis`(내장 한국어 음성이 없으면 글만), 끄기는 stopped·visibilitychange. 새 앱 + 옛 웹 = 옛 웹은 `ttsSpeak` 을 부르지 않고 세션별 Live 그대로 (`pray-app` 은 무시된다)

## 확인하지 못한 것

- 실제 마이크·실제 사람 목소리는 보지 못했다: 경로 A 는 headless Chrome 가짜 마이크(`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<bench wav>`, shot 사본)로 녹음 → 멈춤 → Transcribing → 글 넣기·Esc 멈춤·공백 띄우기까지, 경로 B 는 headless 에서 `navigator.mediaDevices` 를 지우고 가짜 `PrayApp`(이벤트를 흉내)로 시작·멈춤·`voiceTakeWav`·무음 "No speech detected"·busy 오류까지 봤다. 실제 안드로이드 앱(권한 창·denied 이벤트)·트레이 창(Electron 의 마이크 권한 처리 — 권한 요청을 거절하는 설정이 있으면 denied 가 된다)·실제 폰 브라우저는 보지 못했다
- **목소리·속도**: 단위 테스트와 시험 서버(임시 홈·가짜 pipe·4793, config `voice` 있음)의 headless Chrome 으로만 봤다. headless Chrome 에는 기기 내장 음성이 없어(Google 클라우드 음성만) `speechSynthesis`·`SpeechSynthesisUtterance` 를 가짜로 덮었다: 클라우드 음성은 목록에서 빠짐, 고른 음성·rate 0.79 로 utterance, 저장, 음성 없음·옛 앱(가짜 `PrayApp` 0.2.8 — 인자 둘로 부름, Speed 숨김)·새 앱(가짜 `ttsVoices` 준비 전 → `voices` 이벤트 → 목록, 인자 넷 `"", 0.79`) 문구, 데스크톱 라이트·다크·폰. `/api/voice` false 일 때 탭이 숨는 것은 코드로만. 실제 Chrome·트레이 창에서 rate 0.79 가 SAPI -1 로 느려지는지(Chromium 소스와 SAPI 합성 실측으로만 정했다), 실제 폰 TTS 엔진의 음성 이름(`ko-kr-x-…-local` 같은 날 이름이 그대로 보인다)·0.79 가 알맞은지, 사람이 빠르다고 한 기기가 무엇인지는 모른다
- **앱 전체 Live** 는 단위 테스트와 시험 서버(임시 홈·가짜 pipe·4791·whisper 18179)로만 확인했다: 가짜 호스트에 비서(hq `assistant`)와 Andrew 두 웹 세션, 비서 입력의 `\r` 1초 뒤 jsonl 에 마크다운 답(제목·굵게·코드 블록·표·URL·긴 경로)을 쓴다. headless Chrome 가짜 마이크(SAPI 한국어 문장 wav 반복) + 가짜 `speechSynthesis`(클라우드·기기 안 한국어 두 음성, 소리 없이 글만 기록)로 Andrew 패널을 보는 중 Live 켜기 → 듣기 → 부분 자막 → 비서에게만 글과 300ms 뒤 `\r`(Andrew 는 입력 0건) → 훅 UserPromptSubmit 으로 쉬기 → Stop 으로 답 찾기 → 기기 안 음성(Heami)으로 다듬은 글 읽기 → 다시 듣기, Esc·띠 누르기로 읽기 멈춤, [Turn off], 데스크톱·폰·라이트·다크 (그때는 맨 위 띠였다. 통화 카드로 바꾼 뒤 확인 → live-call.md). 콘솔 오류 없음. 앱 경로(`PrayApp.ttsSpeak`·`pray-app` pause)는 웹 쪽도 시험하지 않았다(단위 테스트·코드만). 실제 마이크·사람 목소리, 실제 claude 비서의 차례·확인 2단계, 실제 Windows·안드로이드 TTS 음성(Heami 미설치 PC 의 문구, Chrome 의 voiceschanged 시점), 스피커 소리가 다시 받아써지는지(읽는 동안 마이크를 닫아 두지만 꼬리 소리), 비서 퇴근·사라짐·휴식·깨우기 시간 초과·만들기(코드·단위 테스트만), 트레이 창, 오래 켜 둘 때의 메모리·whisper 부하는 보지 못했다. 다듬은 글에서 URL 을 빼면 "자세한 것은 와 Chat.tsx" 처럼 조사가 남는다 (지침이 URL 을 쓰지 않게 해 두었다)
- 말소리 판정 기준(0.015·200ms)은 bench TTS 음성과 합성 사인파로만 정했다. 실제 마이크(자동 이득·잡음 억제 뒤)에서 작게 말한 짧은 말이 걸러지는지는 모른다
- whisper-server 는 시험 서버(임시 홈·가짜 pipe·포트 4791, whisper 포트 18179)로만 띄웠다: bench wav 로 글이 돌아옴(sapi_s01 "Commit 푸시 빌드", s03 "승인", s07 "Andrew한테 npm test 돌리라고 해.", s09 긴 문장, onecore_s11), 400·413·다른 Origin 403·JSON 본문 400, 사람이 먼저 띄운 whisper 다시 쓰기, 죽인 뒤 다시 띄우기. 실행 중인 서버(트레이)에서 8178 로 띄우는 것, 트레이 Quit·서버 ↻ 때 같이 꺼지는지, 로드 중(503) 기다리기는 단위 테스트로만 봤다
- 다른 기기에서 실제로 쓰는 것: serve 리스너의 받아쓰기는 시험 서버(curl 로 https 흉내, bench `sapi_s03.wav` → "승인")로만 봤고, 실제 `tailscale serve` 주소에서 다른 기기 브라우저의 보안 컨텍스트·마이크 권한·버튼은 보지 못했다. 동시에 여러 화면이 받아쓰기를 보낼 때의 줄 세우기 대기 시간도 보지 못했다
