import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Segmented } from './Modal'
import { fetchPcVoiceStatus, primePcAudio, startPcVoiceDownload, type PcVoiceStatus } from './pcSpeech'
import { listSpeechVoices, speak, type SpeechJob, type SpeechVoiceList } from './speech'
import {
  PC_SPEED_OPTIONS,
  PC_VOICES,
  SPEECH_RATE_OPTIONS,
  setSpeechSettings,
  shownVoice,
  speechSettings,
  subscribeSpeechSettings,
  type PcVoice,
  type SpeechEngine,
  type SpeechRate,
} from './speechSettings'

/** [Test] 가 읽는 문장 (소리로만 나가고 화면에는 안 보인다) */
const TEST_TEXT = '안녕하세요. 이 목소리와 빠르기로 비서의 답을 읽어 드릴게요.'

/** select 의 Auto 값 (음성 이름은 빈 글이 아니다) */
const AUTO = ''

/** 받는 중 상태를 다시 묻는 주기 */
const DOWNLOAD_POLL_MS = 1000

type TestState = { kind: 'idle' } | { kind: 'playing' } | { kind: 'failed'; text: string }

const megabytes = (bytes: number) => Math.round(bytes / 1048576)

function pcVoiceLabel(voice: PcVoice): string {
  return `${voice[0] === 'F' ? 'Female' : 'Male'} ${voice[1]}`
}

/**
 * 설정 창 Assistant 탭의 Voice 구역 (AssistantTab.tsx 의 .appearance-scroll 안에 그대로 놓인다): 앱 전체 Live 가 비서 답을 읽을 엔진(PC voice·Device voice)·목소리·속도 (이 기기 localStorage, speechSettings.ts).
 * PC voice = 이 PC 서버가 만든 소리 (모델을 [Download] 로 받아야 고를 수 있다 → .claude/rules/voice-pc.md).
 * Device voice 로 고를 수 있는 음성은 기기 내장 한국어 음성뿐이다 (클라우드 음성은 답 글이 밖으로 나간다). 규칙 → .claude/rules/voice-live.md
 * Live 가 켜져 있으면 [Test] 를 막는다 — 같은 읽기 엔진이라 Live 의 읽기를 끊고, 듣는 중이면 시험 소리를 받아 적는다
 */
export function VoiceTab({ isLiveOn }: { isLiveOn: boolean }) {
  const settings = useSyncExternalStore(subscribeSpeechSettings, speechSettings)
  const [list, setList] = useState<SpeechVoiceList | null>(null)
  const [pc, setPc] = useState<PcVoiceStatus | null | undefined>(undefined)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [test, setTest] = useState<TestState>({ kind: 'idle' })
  const jobRef = useRef<SpeechJob | null>(null)

  useEffect(() => {
    let isCurrent = true
    void listSpeechVoices().then((next) => {
      if (isCurrent) setList(next)
    })
    void fetchPcVoiceStatus().then((next) => {
      if (isCurrent) setPc(next)
    })
    return () => {
      isCurrent = false
      jobRef.current?.stop()
      jobRef.current = null
    }
  }, [])

  // 받는 중이면 진행을 다시 묻는다
  const isDownloading = pc?.state === 'downloading'
  useEffect(() => {
    if (!isDownloading) return
    const timer = setInterval(() => {
      void fetchPcVoiceStatus().then((next) => {
        if (next) setPc(next)
      })
    }, DOWNLOAD_POLL_MS)
    return () => clearInterval(timer)
  }, [isDownloading])

  // Live 를 켜면 시험 읽기를 멈춘다
  useEffect(() => {
    if (!isLiveOn) return
    jobRef.current?.stop()
    jobRef.current = null
    setTest({ kind: 'idle' })
  }, [isLiveOn])

  const isPcReady = pc?.state === 'ready'
  /** 음성을 넘겨 쓰는 PC (config voice.remote). 그때는 받기 버튼 없이 그 PC 이름만 보인다 */
  const remote = pc?.remote ?? null
  const engine: SpeechEngine = settings.engine
  const isPc = engine === 'pc'
  const names = list?.names ?? []
  const hasVoice = names.length > 0
  const selected = shownVoice(settings.voice, names) ?? AUTO

  function stopTest() {
    jobRef.current?.stop()
    jobRef.current = null
    setTest({ kind: 'idle' })
  }

  function changeEngine(next: SpeechEngine) {
    stopTest()
    setSpeechSettings({ ...settings, engine: next })
  }

  function toggleTest() {
    if (jobRef.current) {
      stopTest()
      return
    }
    primePcAudio()
    setTest({ kind: 'playing' })
    let note: string | null = null
    const job = speak(
      TEST_TEXT,
      (result) => {
        if (jobRef.current !== job) return
        jobRef.current = null
        if (!result.ok) setTest({ kind: 'failed', text: `Not read aloud · ${result.reason}` })
        else setTest(note ? { kind: 'failed', text: note } : { kind: 'idle' })
      },
      (text) => {
        note = text
      },
    )
    jobRef.current = job
  }

  async function download() {
    setDownloadError(null)
    try {
      await startPcVoiceDownload()
      setPc(await fetchPcVoiceStatus())
    } catch (error) {
      setDownloadError((error as Error).message)
    }
  }

  let deviceNote: string | null = null
  if (list) {
    if (list.kind === null) deviceNote = "This browser can't read aloud"
    else if (!list.canChooseVoice) deviceNote = 'Update the Pray app to choose a voice and speed'
    else if (!hasVoice) deviceNote = 'No on-device Korean voice · Replies are shown but not read aloud'
  }

  const canTest = isPc ? isPcReady : !!list && list.kind !== null && !(list.canChooseVoice && !hasVoice)

  return (
    <>
      {pc !== null && (
        <section className="appearance-section">
          <span className="appearance-label">Engine</span>
          <Segmented<SpeechEngine>
            value={engine}
            options={[
              { value: 'pc', label: 'PC voice', isDisabled: !isPcReady && !isPc, hint: isPcReady ? `A voice made on ${remote ?? 'this PC'}` : remote ? `Not downloaded on ${remote}` : 'Download the PC voice first' },
              { value: 'device', label: 'Device voice', hint: "This device's built-in voice" },
            ]}
            onChange={changeEngine}
          />
          {remote && (
            <span className="appearance-hint">
              {pc?.state === 'ready'
                ? `Voice input and PC voice run on ${remote}`
                : `Voice input runs on ${remote} · PC voice ${pc?.state === 'downloading' ? 'is downloading' : "isn't downloaded"} there`}
            </span>
          )}
          {pc && !remote && pc.state !== 'ready' && (
            <div className="pc-voice-download">
              {pc.state === 'downloading' ? (
                <>
                  <progress className="pc-voice-progress" max={pc.total} value={pc.received} aria-label="PC voice download" />
                  <span className="appearance-hint">
                    Downloading · {megabytes(pc.received)} / {megabytes(pc.total)} MB
                  </span>
                </>
              ) : (
                <>
                  <div className="appearance-actions pc-voice-download-row">
                    <button type="button" onClick={() => void download()}>
                      {pc.error ? 'Retry download' : `Download (${megabytes(pc.size)} MB)`}
                    </button>
                    {(downloadError ?? pc.error) && (
                      <span className="voice-test-error" role="alert">
                        {downloadError ?? pc.error}
                      </span>
                    )}
                  </div>
                  <span className="appearance-hint">
                    {isPc ? "PC voice isn't downloaded · Replies use the device voice. " : 'To use the PC voice, download it first. '}
                    Supertonic 3 from Hugging Face, OpenRAIL-M license. Kept on this PC.
                  </span>
                </>
              )}
            </div>
          )}
        </section>
      )}
      {isPc ? (
        <>
          <section className="appearance-section">
            <span className="appearance-label" id="voice-select-label">
              Voice
            </span>
            <select
              className="voice-select"
              aria-labelledby="voice-select-label"
              value={settings.pcVoice}
              onChange={(event) => setSpeechSettings({ ...settings, pcVoice: event.target.value as PcVoice })}
            >
              {PC_VOICES.map((voice) => (
                <option key={voice} value={voice}>
                  {pcVoiceLabel(voice)}
                </option>
              ))}
            </select>
          </section>
          <section className="appearance-section">
            <span className="appearance-label">Speed</span>
            <Segmented<SpeechRate>
              value={settings.pcSpeed}
              options={PC_SPEED_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
              onChange={(pcSpeed) => setSpeechSettings({ ...settings, pcSpeed })}
            />
          </section>
        </>
      ) : (
        <>
          <section className="appearance-section">
            <span className="appearance-label" id="voice-select-label">
              Voice
            </span>
            <select
              className="voice-select"
              aria-labelledby="voice-select-label"
              value={selected}
              disabled={!list || !list.canChooseVoice || !hasVoice}
              onChange={(event) => setSpeechSettings({ ...settings, voice: event.target.value || null })}
            >
              <option value={AUTO}>{!list ? 'Loading voices…' : list.auto ? `Auto (${list.auto})` : 'Auto'}</option>
              {names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            {deviceNote && <span className="appearance-hint">{deviceNote}</span>}
          </section>
          {list?.canChooseRate && (
            <section className="appearance-section">
              <span className="appearance-label">Speed</span>
              <Segmented<SpeechRate>
                value={settings.rate}
                options={SPEECH_RATE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                onChange={(rate) => setSpeechSettings({ ...settings, rate })}
              />
            </section>
          )}
        </>
      )}
      <div className="appearance-actions voice-test">
        <button
          type="button"
          disabled={!canTest || isLiveOn}
          title={isLiveOn ? 'Turn off Live to test' : 'Read a short sentence aloud'}
          onClick={toggleTest}
        >
          {test.kind === 'playing' ? 'Stop' : 'Test'}
        </button>
        {test.kind === 'failed' && (
          <span className="voice-test-error" role="alert">
            {test.text}
          </span>
        )}
      </div>
      <span className="appearance-hint">
        {isPc
          ? `Live reads the assistant's replies with a voice made on ${remote ?? 'this PC'}. Saved on this device.`
          : "Live reads the assistant's replies with an on-device voice. Saved on this device."}
      </span>
    </>
  )
}
