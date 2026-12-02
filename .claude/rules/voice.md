---
paths:
  - "server/src/voice*.ts"
  - "server/src/whisperServer*.ts"
  - "server/src/config.ts"
  - "web/src/voice*.ts"
---

# 음성 입력 (눌러서 말하기)

대화 탭 입력 상자의 마이크 버튼 → 녹음 → 이 PC 의 whisper-server 로 받아쓰기 → 입력칸 커서 자리에 글 넣기(보내지 않는다). 1단계는 눌러서 말하기뿐이다 (말하는 동안 글이 나오는 스트리밍·음성 명령·자동 보내기는 없다). 안드로이드 앱 쪽 녹음은 android.md, 입력 상자 전체 규칙은 chat.md. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

## 구조

- `server/src/voice.ts` — 순수 함수 (`voice.test.ts`): config `voice` 해석 `parseVoiceConfig`, 받은 wav 꼴 검사 `wavPcmBytes`(RIFF·WAVE, fmt 가 PCM·mono·16000Hz·16bit 일 때만 data 바이트 수. chunk 를 차례로 넘겨 LIST 등이 끼어도 된다, data 길이가 파일보다 크면 파일 끝까지), 힌트 `buildVoicePrompt`, 받은 글 정리 `cleanTranscript`, 상한 `MAX_VOICE_SECONDS`(60)·`MAX_VOICE_BYTES`(60초 × 32,000 + 4KB)
- `server/src/whisperServer.ts` — whisper-server 하나의 수명과 요청 줄 세우기 `WhisperServer`(spawn·fetch·시계를 주입, `whisperServer.test.ts`), 서버가 쓰는 하나를 만드는 `makeWhisperServer`(config 가 없으면 null, 로그 `~/.claude/pray/logs/whisper.log` 에 whisper-server stdout·stderr 를 붙인다, `process.on('exit')` 로 끈다). 화면에 보낼 실패는 `VoiceError`(영어 문구)
- `server/src/index.ts` 의 `/api/voice`·`/api/voice/transcribe` 와 `voiceContextOf`(힌트용 세션 정보), `sessionCwdOf`(세션 cwd, realpath 전 — 작업 폴더 API 의 `workspaceRootOf` 도 이것을 쓴다)
- `web/src/voice.ts` — 순수 함수 (`voice.test.ts`): 16kHz 로 줄이기 `resampleTo16k`(출력 칸에 드는 입력 칸 평균, 16kHz 미만은 선형 보간)·`toInt16`·wav 만들기 `encodeWav`(44바이트 머리)·읽기 `wavSamples`·말소리 판정 `hasSpeech`·`base64ToBytes`·입력칸에 끼우기 `insertTranscript`·`formatRecordTime`
- `web/src/voiceInput.ts` — 녹음 경로 고르기 `voiceKind`, 두 녹음기(브라우저·앱), 훅 `useVoiceInput(sessionId, onText)` → `{ isVisible, state: idle·starting·recording·transcribing, note, startedAt, toggle }`
- `web/src/Composer.tsx` — 마이크 버튼(`.voice`, 곁가지 질문 버튼 오른쪽·입력칸 왼쪽, 폰은 아래 줄 [첨부][곁가지][마이크][예약])·알림 줄 `VoiceNote`(`.voice-note`, 상자 안 위쪽 한 줄)·받은 글 넣기 `insertVoiceText`. `PrayApp` 의 voice 메서드 타입은 `AppearanceModal.tsx` 의 `declare global` 에 있다 (Window 선언은 한 곳이어야 한다)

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
- `POST /api/voice/transcribe?sessionId=<id>` 본문 = 16kHz mono 16bit PCM wav 바이트 그대로(Content-Type `audio/wav`. 본문 파서는 이 라우트 안의 `express.raw` — 전역 JSON 파서는 `application/json` 만 읽어 그대로 지나간다) → `{ text }` (빈 글일 수 있다). 거절 순서: 꺼짐 404 "Voice input isn't set up on this PC" → sessionId 꼴 400(빼면 힌트에 세션 정보 없이) → 60초 분량 초과 413 "Recording is over 60 seconds" → wav 꼴 400 "Recording must be a 16 kHz mono 16-bit WAV" → 0.1초 미만은 whisper 에 보내지 않고 `{ text: '' }` → whisper 실패 502 `{ message }`(`VoiceError` 문구 그대로, 그 밖은 "Transcription failed"). Origin 검사는 전역 미들웨어(→ security.md). 성공 로그 "받아쓰기 7.3초 → 41자, 134ms"
- **힌트(prompt)를 요청마다 서버가 만든다** — 힌트가 있으면 영어 낱말·경로 표기가 크게 좋아진다 (0단계 CER 36% → 15%). 그 세션의 이름(`sessionNames`)·역할(`positions`)·팀 이름·파트 이름(cwd 로 `teamOf`·`partOfSession`) + 고정 낱말 `VOICE_FIXED_WORDS`(Pray·팀원·팀장·파트장·커밋·푸시·빌드·릴리즈·npm·npm test·GitHub·PR·승인·취소·중지·Lead·Opus·Sonnet)를 ", " 로 잇고, 빈 것·같은 낱말(대소문자 무시)은 빼고 400자에서 자른다. hq 를 못 읽으면 고정 낱말만 (로그). 실측: 같은 녹음 "Andrew 한테 npm test 돌리라고 해" 가 힌트 없이 "앤드루한테 npm 테스트…", 세션 이름 Andrew 인 세션으로 보내면 "Andrew한테 npm test…"
- **받은 글 정리**: 대괄호 표시(`[BLANK_AUDIO]`·`[음악]` 등 40자 이하)를 지우고 줄바꿈·연속 공백을 한 칸, 앞뒤 공백 제거. 표시뿐이면 빈 글

## whisper-server 수명

- **첫 받아쓰기 요청 때 띄우고 계속 둔다** (VRAM 약 1.3GB를 잡은 채). 인자 `-m <model> -l ko --host 127.0.0.1 --port <port>` — 서버 VAD 는 켜지 않는다 (켜면 힌트 있을 때 CER 15% → 22%), `windowsHide`. 띄운 뒤 `/health` 를 250ms 마다 보고 200 이면 준비, 60초(`WHISPER_START_TIMEOUT_MS`) 넘으면 "The speech server didn't start within 60s"
- **먼저 `/health` 를 본다**: 200 이면 누가 띄운 것이든 그대로 쓴다(서버 재시작 전 고아·사람이 띄운 것), 200 아닌 응답(로드 중 503)이면 띄우지 않고 기다린다, 연결이 안 되면 띄운다. 띄운 것이 준비 전에 끝났고 포트에 아무도 없으면 "The speech server stopped while starting (exit code N)". exe·모델이 없으면 띄우지 않고 "whisper-server not found (check voice.whisperServer in config.json)"·"Speech model not found (…)". 그 포트에 whisper 가 아닌 프로그램이 200 을 주면 그것을 whisper 로 믿는다 (막지 않았다)
- **요청은 한 번에 하나씩** (promise 체인 `queue`). `/inference` 에 multipart(file·`response_format=json`·`temperature=0.0`·`prompt`), 30초(`WHISPER_REQUEST_TIMEOUT_MS`) 넘으면 "Transcription timed out after 30s", 연결이 안 되면(그 사이 죽음) 한 번 다시 띄우고 다시 보낸다. 실측(시험 서버): 띄운 직후 첫 요청 3.4초, 그 뒤 0.1~0.2초, 도중에 죽인 뒤 다음 요청 1.3초(다시 띄움)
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

## 확인하지 못한 것

- 실제 마이크·실제 사람 목소리는 보지 못했다: 경로 A 는 headless Chrome 가짜 마이크(`--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<bench wav>`, shot 사본)로 녹음 → 멈춤 → Transcribing → 글 넣기·Esc 멈춤·공백 띄우기까지, 경로 B 는 headless 에서 `navigator.mediaDevices` 를 지우고 가짜 `PrayApp`(이벤트를 흉내)로 시작·멈춤·`voiceTakeWav`·무음 "No speech detected"·busy 오류까지 봤다. 실제 안드로이드 앱(권한 창·denied 이벤트)·트레이 창(Electron 의 마이크 권한 처리 — 권한 요청을 거절하는 설정이 있으면 denied 가 된다)·실제 폰 브라우저는 보지 못했다
- 말소리 판정 기준(0.015·200ms)은 bench TTS 음성과 합성 사인파로만 정했다. 실제 마이크(자동 이득·잡음 억제 뒤)에서 작게 말한 짧은 말이 걸러지는지는 모른다
- whisper-server 는 시험 서버(임시 홈·가짜 pipe·포트 4791, whisper 포트 18179)로만 띄웠다: bench wav 로 글이 돌아옴(sapi_s01 "Commit 푸시 빌드", s03 "승인", s07 "Andrew한테 npm test 돌리라고 해.", s09 긴 문장, onecore_s11), 400·413·다른 Origin 403·JSON 본문 400, 사람이 먼저 띄운 whisper 다시 쓰기, 죽인 뒤 다시 띄우기. 실행 중인 서버(트레이)에서 8178 로 띄우는 것, 트레이 Quit·서버 ↻ 때 같이 꺼지는지, 로드 중(503) 기다리기는 단위 테스트로만 봤다
- 다른 기기에서 실제로 쓰는 것: serve 리스너의 받아쓰기는 시험 서버(curl 로 https 흉내, bench `sapi_s03.wav` → "승인")로만 봤고, 실제 `tailscale serve` 주소에서 다른 기기 브라우저의 보안 컨텍스트·마이크 권한·버튼은 보지 못했다. 동시에 여러 화면이 받아쓰기를 보낼 때의 줄 세우기 대기 시간도 보지 못했다
