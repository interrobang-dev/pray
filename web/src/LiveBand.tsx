import type { AssistantLive } from './useAssistantLive'
import { captionTail } from './voiceLive'

/** 앱 전체 Live 의 상태 한 줄 (띠 윗줄) */
function statusText(live: AssistantLive): string {
  const { phase, listen } = live
  switch (phase.kind) {
    case 'waking':
      return 'Live · Starting the assistant…'
    case 'listening':
      if (listen.state === 'starting') return 'Live · Starting the microphone…'
      if (listen.state === 'speaking') return listen.caption ? `Live · ${captionTail(listen.caption)}` : 'Live · Hearing you…'
      if (listen.state === 'transcribing') return listen.caption ? `Live · Transcribing · ${captionTail(listen.caption)}` : 'Live · Transcribing…'
      return 'Live · Listening · Talk to the assistant'
    case 'sent':
      return 'Live · Sent · Waiting for the assistant'
    case 'working':
      return 'Live · Assistant is working · Mic paused'
    case 'fetching':
      return 'Live · Getting the reply…'
    case 'reading':
      return 'Live · Reading the reply · Tap or press Esc to stop'
    case 'off':
      return 'Live is off'
  }
}

/** 헤더 Live 버튼 아이콘: 가운데가 높은 소리 막대 다섯 개 */
function LiveIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
      <path d="M2.5 7v2M5.25 5v6M8 3v10M10.75 5v6M13.5 7v2" />
    </svg>
  )
}

/** 헤더(사이드바 위 아이콘 줄·폰 상단·트레이 제목 띠)의 Live 버튼 */
export function LiveButton({ live }: { live: AssistantLive }) {
  if (!live.isVisible) return null
  const title = live.isOn ? `Live with the assistant: on${live.isMicOpen ? ' · Microphone in use' : ''} · Click to turn off` : 'Live: talk with the assistant hands-free'
  return (
    <button
      className={`icon live-button${live.isOn ? ' on' : ''}${live.isMicOpen ? ' mic-on' : ''}`}
      onClick={() => void live.toggle()}
      title={title}
      aria-label="Live with the assistant"
      aria-pressed={live.isOn}
    >
      <LiveIcon />
    </button>
  )
}

/** 화면 맨 위 Live 띠: 켜져 있는 동안 늘 보인다. 읽는 중이면 띠를 눌러 읽기를 멈춘다 */
export function LiveBand({ live }: { live: AssistantLive }) {
  const { phase, detail } = live
  if (!live.isOn && !detail) return null
  const isReading = phase.kind === 'reading'
  const isPaused = phase.kind === 'working' || phase.kind === 'sent' || phase.kind === 'fetching' || phase.kind === 'waking'
  const isHearing = phase.kind === 'listening' && (live.listen.state === 'speaking' || live.listen.state === 'transcribing')
  const detailText = detail ? (detail.kind === 'sent' ? `You: ${detail.text}` : detail.text) : null
  return (
    <div
      className={`live-band${isPaused ? ' paused' : ''}${isReading ? ' reading' : ''}${live.isOn ? '' : ' ended'}`}
      onClick={isReading ? live.stopReading : undefined}
      title={isReading ? 'Stop reading (Esc)' : undefined}
    >
      {live.isOn && (
        <div className="live-band-main">
          <span className={`live-dot${live.isMicOpen ? ' mic' : ''}${isHearing ? ' hearing' : ''}`} aria-hidden="true" />
          <span className="live-band-status" role="status" aria-live="polite">
            {statusText(live)}
            {live.isMicOpen && <span className="live-band-mic"> · Mic on</span>}
          </span>
          <button
            type="button"
            className="live-band-off"
            onClick={(event) => {
              event.stopPropagation()
              void live.toggle()
            }}
          >
            Turn off
          </button>
        </div>
      )}
      {detailText && (
        <div className={`live-band-detail ${detail?.kind}`} role={detail?.kind === 'error' ? 'alert' : undefined}>
          {detailText}
        </div>
      )}
    </div>
  )
}
