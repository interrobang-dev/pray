---
paths:
  - "server/src/tts*.ts"
  - "web/src/pcSpeech.ts"
---

# PC 목소리 (Supertonic 3 로 답 읽기)

앱 전체 Live 가 비서 답을 읽는 엔진 둘 중 하나. **PC voice** = 이 PC 서버가 Supertonic 3(ONNX, onnxruntime-node CPU)로 만든 wav 를 화면이 받아 트는 것, **Device voice** = 지금까지의 기기 내장 음성(Web Speech·안드로이드 앱 `PrayApp.ttsSpeak` → voice-live.md "읽기 (TTS)"). 고르기는 설정 창 Voice 탭(→ voice-live.md "목소리·속도"). 받아쓰기(whisper)와 무관하다 — config `voice` 없이도 돈다. 이 영역을 고치면 이 파일의 그 줄을 고쳐 쓴다.

## 구조

- `server/src/tts.ts` — 순수 함수 (`tts.test.ts`): 모델 고정 값 `TTS_MODEL_REPO`(`supertone-oss-archive/supertonic-3`)·`TTS_MODEL_REVISION`(커밋 `aafc6e32…`)·`TTS_MODEL_FILES`(17개 파일의 경로·크기·sha256 — onnx 4개·`tts.json`·`unicode_indexer.json`·목소리 F1~M5 json·LICENSE, 합 `TTS_MODEL_BYTES` 401,291,751)·`ttsFileUrl`, 목소리 `TTS_VOICES` F1~F5·M1~M5, 요청 검사 `parseTtsRequest`(`{ text ≤300자, voice, speed 0.5~1.5 }`), 글 다듬기 `preprocessTtsText`(예제 helper.js 그대로: NFKD·이모지·기호 바꾸기·끝 마침표)·조각 `ttsTextChunks`(120자, 문장 끝)·`textToIds`(`<ko>…</ko>` 를 indexer 로, 모르는 글자는 뺀다), 잡음 `normalNoise`(mulberry32 seed 고정), 소리 `halveSampleRate`(44.1 → 22.05kHz)·`joinWithSilence`·`encodeWav16`
- `server/src/ttsWorker.ts` — fork 된 자식에서 모델 4개(`duration_predictor`·`text_encoder`·`vector_estimator`·`vocoder`)를 CPU·intraOp 4 로 읽고 IPC 요청마다 wav 를 돌려준다. 추론은 예제 `nodejs/helper.js` 를 typed array 로 옮긴 것이고 디노이즈 8단계, 잡음 seed 고정이라 **같은 글·목소리·속도면 바이트까지 같은 소리**다. 조각 사이 0.3초 무음
- `server/src/ttsServer.ts` — 워커 하나의 수명과 줄 세우기 `TtsServer`(fork·시계 주입, `ttsServer.test.ts`), `makeTtsServer`(서버 `exit` 때 끈다). 화면에 갈 실패는 `TtsError`(영어)
- `server/src/ttsCache.ts` — 짧은 글의 만든 소리를 서버 메모리에 담는 캐시 `TtsCache`·키 `ttsCacheKey` (`ttsCache.test.ts`), `TtsServer` 가 쓴다 → 아래 "짧은 글 캐시"
- `server/src/ttsModel.ts` — 모델 폴더 상태·받기 `TtsModel`(fetch 주입, `ttsModel.test.ts`), 자리 `ttsModelDir(dataDir)` = `~/.claude/pray/tts/supertonic-3/`
- `server/src/index.ts` 의 `/api/voice`(tts 칸)·`/api/voice/tts/download`·`/api/voice/tts`
- `web/src/pcSpeech.ts` — 상태 받기 `fetchPcVoiceStatus`·받기 시작 `startPcVoiceDownload`·AudioContext 열기 `primePcAudio`·읽기 `speakPc`. 엔진 고르기는 `speech.ts` 의 `speak`(설정 `engine` 이 pc 면 `speakPc`, 아니면 기기 음성 `speakDevice`), 조각은 `speechText.ts` 의 `pcSpeechChunks`

## API

- `GET /api/voice` 의 `tts` → `{ state: 'missing', error }`·`{ state: 'downloading', received, total }`·`{ state: 'ready' }` + `voices`·`size`. `isReady` 는 17개 파일이 모두 있고 크기가 맞는지만 본다 (요청마다. sha256 은 받을 때만)
- `POST /api/voice/tts/download` → 지금 상태. 이미 받는 중이거나 다 있으면 그대로. **저절로 받지 않는다** — Voice 탭 [Download] 만
- `POST /api/voice/tts` `{ text, voice, speed }`(JSON, 전역 파서) → `audio/wav`(16bit mono 22,050Hz, `no-store`). 거절: 꼴 400(`Text is required`·`Text is over 300 characters`·`Unknown voice`·`Invalid speed`) → 모델 없음 404 "PC voice isn't downloaded" → 워커 실패 502 `TtsError` 문구(그 밖 "Couldn't make the PC voice"). 차례가 왔을 때 요청 연결이 닫혔으면 만들지 않는다. 로그는 요청마다 한 줄이고 글자 수·상태·이유만 — 답 글은 남기지 않는다: 성공 "PC 목소리 24자 → 4.9초, 1315ms", 꼴 "PC 목소리 거절 400 (0자): Text is required"(글이 문자열이 아니면 "글 없음"), 고리 "… 거절 508 (…): 넘기기 고리", 모델 없음 "… 거절 404 (…): 모델 없음", 차례 전에 화면이 끊음 "PC 목소리 건너뜀 (24자): 차례 전에 화면이 요청을 끊음", 워커 실패 "PC 목소리 실패 502 (24자, 1200ms): <TtsError 문구>"(그 밖 오류는 console.error), 넘기기 "PC 목소리 넘기기 실패 <코드> (…)"·"… 건너뜀: 화면이 먼저 끊음"
- config `voice.remote` 가 있으면 셋 다 그 PC 로 넘기고(download 는 409) 이 PC 의 워커·모델은 쓰지 않는다 → voice.md "다른 PC 로 넘기기"
- 셋 다 인증·Host·Origin 은 다른 `/api` 와 같다 (→ security.md). **이 PC 전용이 아니다** — 폰·다른 PC 도 답을 읽어서다 (받기도 같다: 고정 revision·sha256 이라 받는 것을 바꿀 수 없고 모델은 이 PC 에만 놓인다)

## 워커 수명

- **첫 읽기 요청 때 fork 하고 10분(`TTS_IDLE_MS`) 쉬면 끈다** (RAM 약 0.5~0.8GB 를 돌려준다). 워커가 따로 프로세스인 이유: 네이티브 onnxruntime 이 죽어도 서버가 살고, 끄면 메모리가 확실히 돌아온다. fork 는 `serialization: 'advanced'`(wav 를 Uint8Array 그대로)·`windowsHide`. 저장소 실행은 `ttsWorker.ts` 를 서버와 같은 execArgv(`--import tsx`)로, 설치판은 옆의 `ttsWorker.mjs` 를 같은 Pray.exe(`ELECTRON_RUN_AS_NODE` 상속)로 띄운다
- 요청은 한 번에 하나씩(promise 체인). 시작 60초·요청 30초 상한(요청이 넘으면 워커를 죽이고 다음 요청 때 다시 띄운다), 워커가 죽으면 기다리던 요청은 "The PC voice stopped (…)" 이고 다음 요청이 다시 띄운다. 서버가 끝나면 IPC 가 끊겨 워커도 끝난다

## 짧은 글 캐시

- 비서 앞말("네, 확인해 볼게요")처럼 되풀이되는 **30자(`TTS_CACHE_MAX_CHARS`)까지의 글**은 만든 wav 를 서버 메모리에 담아 두고, 같은 요청이면 줄을 서지 않고 바로 준다 (로그에 0ms 안팎으로 찍힌다). 100개·16MB 를 넘으면 오래 안 쓴 것부터 버리고, 서버 ↻ 면 사라진다. 디스크에 쓰지 않는다. 화면이 아니라 서버에 두어 폰·다른 PC 가 같이 쓴다. `voice.remote` 면 받는 PC 의 캐시가 듣는다
- 키 = 목소리·속도·`preprocessTtsText` 를 지난 글 (끝 마침표·공백만 다르면 소리가 바이트까지 같아 같은 키). 언어 `ko`·디노이즈 단계·seed·모델 revision 은 코드에 고정이라 키에 없다 — **요청마다 달라지게 만들면 키에 더한다.** 저장소 실행에서 `ttsWorker.ts` 의 이 값을 고치면 서버를 ↻ 해야 옛 소리가 나오지 않는다
- **담아 둔 소리로 답할 때도 워커를 깨우고 10분을 다시 잰다** (`wake`): 앞말이 워커를 깨우는 효과가 없어지면 뒤따르는 최종 답이 2초쯤 걸린다

## 받기

- 고정 revision 의 `https://huggingface.co/<repo>/resolve/<revision>/<path>` 를 하나씩 `<폴더>.partial/` 에 받으며 sha256 을 같이 재고, 크기·해시가 모두 맞으면 옛 폴더를 지우고 이름을 바꿔 끼운다. 실패 문구(`state: missing` 의 `error`): "Couldn't reach Hugging Face"·"Download failed (HTTP n)"·"Download was interrupted"·"Downloaded file doesn't match (<path>)". 서버를 끄면 받던 것은 버려지고 다음 [Download] 가 처음부터 받는다
- **설치 파일에는 모델을 넣지 않는다** (383 MiB. 쓰는 사람만 받는다). 설치판에 들어가는 것은 `onnxruntime-node`(JS·win32-x64 `onnxruntime_binding.node`·`onnxruntime.dll`)와 `onnxruntime-common` 뿐 → tray.md "설치판·업데이트". `DirectML.dll`·`dxcompiler.dll` 은 CPU 만 써서 뺐다 (뺀 채 묶은 서버로 소리를 만들었다)

## 화면 읽기 (`speakPc`)

- 글을 `speakableText` 로 다듬은 뒤 **문장 하나씩**(`pcSpeechChunks`, 120자, 글자·숫자 없는 조각은 버림) 차례로 요청한다 — 첫 소리가 빨리 나오게. 앞 문장을 트는 동안 다음 문장을 받고 0.15초 띄워 이어 붙인다 (AudioBufferSourceNode 를 시각에 걸어 둔다). 요청마다 20초 상한
- **실패하면 남은 문장을 기기 음성으로 읽는다**: 이미 걸어 둔 소리가 끝난 뒤 `speakDevice` 로 넘기고 `onFallback(이유)` 를 한 번 부른다 → Live 카드(다음 말을 시작할 때까지 남는다 → voice-live.md "소리로 못 낸 이유")·Voice 탭 Test 옆에 "Read with device voice · <이유>"(이유 = 서버 문구·"The PC took too long"·"Couldn't reach the PC"·"Audio is blocked · Turn Live off and on" 등). 기기 음성도 실패하면 결과의 `pcReason` 으로 Live 카드에 "Not read aloud · <PC 이유> · <기기 이유>". 그러니 PC voice 를 골랐는데 모델이 없으면 기기 음성으로 읽힌다
- **멈추기**(Skip·Esc·끄기·비서 새 차례·Test Stop)는 기기 음성과 같은 `stop()` 이다: 요청 abort, 걸어 둔 소리 전부 stop, 넘어간 기기 음성도 멈춤. 마지막 문장 소리가 끝나야 `onEnd`
- **AudioContext 는 사람이 누른 순간 연다** (`primePcAudio`: Live 켜기 toggle·Voice 탭 Test). 안드로이드 WebView 는 `mediaPlaybackRequiresUserGesture` 기본 true 라 AudioContext 가 사용자 동작 안에서만 시작되고(Chromium `AudioContext::IsAllowedToStart`), 한 번 running 이 되면 그 뒤 소리는 동작 없이 튼다 — 그래서 연 것을 suspend·close 하지 않고 모듈에 하나 두고 쓴다. 그래서 **`MainActivity.kt` 를 바꾸지 않았다** (앱 릴리스 불필요). 막혀 있으면 1초 resume 해 보고 기기 음성으로 넘어간다

## 실측 (이 PC, 시험 서버·임시 홈)

- 워커 띄우기 약 1초. 한 문장(24자, 소리 4.9초): 워커가 꺼져 있을 때 첫 바이트 1.7~1.9초, 켜진 뒤 0.8~1.5초. 81자 두 문장 한 요청 2.1초(소리 10.7초). 화면 Test(두 문장): 1.4초·0.7초
- 만든 소리를 whisper large-v3-turbo 로 받아쓰면 글 그대로 나온다 ("네, 알겠습니다. 지금 바로 확인해 볼게요.", "오늘 프레이팀은 커밋 24개를…"). 영어 낱말 Pray 는 한국어 발음("프레이")으로 읽힌다
- 짧은 글(1~16자, 소리 1.6~3.3초) 만들기: 켜진 뒤 0.5~0.8초, 워커가 꺼져 있을 때 2.0~2.4초. 화면(headless Chrome)에서는 받기 0.55~0.65초에 디코딩 3ms 라 느린 곳은 합성뿐이다. 캐시에 있으면 받기 2~9ms(워커가 꺼져 있어도), 그때 깨운 워커로 2초 뒤 새 글은 0.77초
- 받기 383 MiB 약 15초 (이 PC 회선). 설치 파일 약 130 → 147MB
- 시험할 때 함정: Git Bash 의 curl `-d '<한글>'` 은 한글이 깨져 가 엉뚱한 소리가 난다 — UTF-8 파일을 `--data-binary @파일` 로 보낸다

## 확인하지 못한 것

- 실제 스피커로 들어 보지 않았다 (받아쓰기로만 알아듣는지 봤다). 목소리 10개 중 F1·M2 만 들었다(받아썼다)
- 실제 안드로이드 앱 WebView 에서 Live 켜기로 연 AudioContext 가 그 뒤 답을 소리 없이 막지 않는지(위 판단은 Chromium 코드로만), 화면이 꺼지거나 블루투스로 바뀔 때, 폰 http 로 받는 wav 크기(문장당 약 200KB)의 지연은 보지 못했다
- Live 전체 흐름의 PC voice 읽기(tts 두 문장 200)와 모델 없음 404 → 기기 음성으로 넘어가기 알림은 시험 서버 + Electron(가짜 마이크)으로 요청·카드 글자까지 봤다 (→ voice-live.md "확인하지 못한 것"). 워커 실패(502)·시간 초과 갈래·오디오 막힘은 단위 테스트·코드만. 실패 로그는 시험 서버에 curl 로 400 셋·차례 전에 끊은 요청 "건너뜀" 만 봤다 (502·508·넘기기 로그는 코드만). 실행 중인 서버(트레이)·설치판 설치는 보지 못했다 (묶은 `win-unpacked` 서버를 Pray.exe node 모드로 시험 홈에서 돌려 소리까지 봤다)
- 받는 중 화면(진행 막대)은 받기가 15초로 끝나 캡처하지 못했다. 디스크 가득·HF 가 그 revision 을 지웠을 때는 단위 테스트(가짜 fetch)로만
- 짧은 글 캐시: 실제 비서 앞말이 얼마나 되풀이되는지(맞는 비율), 폰에서 줄어드는 시간, 스피커에서 소리가 나기까지는 재지 않았다. `voice.remote` 로 받는 PC 캐시가 듣는 것은 코드로만
- 다른 PC 의 CPU(4 스레드가 맞는지)·여러 화면이 동시에 읽을 때 줄 대기
