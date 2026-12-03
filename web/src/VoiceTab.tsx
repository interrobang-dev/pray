import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Segmented } from './Modal'
import { listSpeechVoices, speak, type SpeechJob, type SpeechVoiceList } from './speech'
import { SPEECH_RATE_OPTIONS, setSpeechSettings, shownVoice, speechSettings, subscribeSpeechSettings, type SpeechRate } from './speechSettings'

/** [Test] 가 읽는 문장 (소리로만 나가고 화면에는 안 보인다) */
const TEST_TEXT = '안녕하세요. 이 목소리와 빠르기로 비서의 답을 읽어 드릴게요.'

/** select 의 Auto 값 (음성 이름은 빈 글이 아니다) */
const AUTO = ''

type TestState = { kind: 'idle' } | { kind: 'playing' } | { kind: 'failed'; reason: string }

/**
 * 설정 창 Voice 탭: 앱 전체 Live 가 비서 답을 읽을 목소리·속도 (이 기기 localStorage, speechSettings.ts).
 * 고를 수 있는 음성은 기기 내장 한국어 음성뿐이다 (클라우드 음성은 답 글이 밖으로 나간다). 규칙 → .claude/rules/voice.md
 * Live 가 켜져 있으면 [Test] 를 막는다 — 같은 읽기 엔진이라 Live 의 읽기를 끊고, 듣는 중이면 시험 소리를 받아 적는다
 */
export function VoiceTab({ isLiveOn }: { isLiveOn: boolean }) {
  const settings = useSyncExternalStore(subscribeSpeechSettings, speechSettings)
  const [list, setList] = useState<SpeechVoiceList | null>(null)
  const [test, setTest] = useState<TestState>({ kind: 'idle' })
  const jobRef = useRef<SpeechJob | null>(null)

  useEffect(() => {
    let isCurrent = true
    void listSpeechVoices().then((next) => {
      if (isCurrent) setList(next)
    })
    return () => {
      isCurrent = false
      jobRef.current?.stop()
      jobRef.current = null
    }
  }, [])

  // Live 를 켜면 시험 읽기를 멈춘다
  useEffect(() => {
    if (!isLiveOn) return
    jobRef.current?.stop()
    jobRef.current = null
    setTest({ kind: 'idle' })
  }, [isLiveOn])

  const names = list?.names ?? []
  const hasVoice = names.length > 0
  const selected = shownVoice(settings.voice, names) ?? AUTO

  function toggleTest() {
    if (jobRef.current) {
      jobRef.current.stop()
      jobRef.current = null
      setTest({ kind: 'idle' })
      return
    }
    setTest({ kind: 'playing' })
    const job = speak(TEST_TEXT, (result) => {
      if (jobRef.current !== job) return
      jobRef.current = null
      setTest(result.ok ? { kind: 'idle' } : { kind: 'failed', reason: result.reason })
    })
    jobRef.current = job
  }

  let note: string | null = null
  if (list) {
    if (list.kind === null) note = "This browser can't read aloud"
    else if (!list.canChooseVoice) note = 'Update the Pray app to choose a voice and speed'
    else if (!hasVoice) note = 'No on-device Korean voice · Replies are shown but not read aloud'
  }

  return (
    <div className="appearance-scroll">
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
        {note && <span className="appearance-hint">{note}</span>}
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
      <div className="appearance-actions voice-test">
        <button
          type="button"
          disabled={!list || list.kind === null || (list.canChooseVoice && !hasVoice) || isLiveOn}
          title={isLiveOn ? 'Turn off Live to test' : 'Read a short sentence aloud'}
          onClick={toggleTest}
        >
          {test.kind === 'playing' ? 'Stop' : 'Test'}
        </button>
        {test.kind === 'failed' && (
          <span className="voice-test-error" role="alert">
            Not read aloud · {test.reason}
          </span>
        )}
      </div>
      <span className="appearance-hint">Live reads the assistant's replies with an on-device voice. Saved on this device.</span>
    </div>
  )
}
