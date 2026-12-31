import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { callStageOf, latestCaptions, type CaptionLine, type WaveMode } from './callStage'
import { showDoneAt, showStageAt, type ShowStage } from './liveShow'
import { ScreenControlModeButton, type ScreenControlMode } from './ScreenControlMode'
import type { AssistantLive } from './useAssistantLive'
import { captionTail } from './voiceLive'

/**
 * 앱 전체 Live 의 헤더 버튼과, 비서 카드(AssistantCard.tsx)의 통화 구역을 이루는 조각들. 규칙 → .claude/rules/live-call.md
 */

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
  const title = live.isOn ? `Live with the assistant: on${live.isMicOpen ? ' · Microphone in use' : ''} · Click to end` : 'Live: talk with the assistant hands-free'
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

/** 파형 막대 높이 배수 (가운데가 높다) */
const BAR_SHAPE = [0.45, 0.7, 1, 0.8, 0.55, 0.9, 0.6]

/**
 * 소리 파형: mic 는 마이크 레벨(levelRef)을 rAF 로 읽어 막대 높이를 직접 바꾼다 (React 로 다시 그리지 않는다).
 * speak 는 CSS 로 출렁이고(읽기 레벨은 얻지 못한다), rest 는 낮게 멈춘다
 */
export function Wave({ mode, levelRef }: { mode: WaveMode; levelRef: RefObject<number> }) {
  const barsRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const bars = barsRef.current ? [...barsRef.current.children] as HTMLElement[] : []
    if (mode !== 'mic') {
      for (const bar of bars) bar.style.transform = ''
      return
    }
    let frame = 0
    let smooth = 0
    const draw = () => {
      const level = levelRef.current ?? 0
      // 올라갈 때는 빠르게, 내려갈 때는 천천히
      smooth = level > smooth ? smooth + (level - smooth) * 0.6 : smooth + (level - smooth) * 0.15
      const time = performance.now() / 160
      bars.forEach((bar, index) => {
        const wobble = 0.75 + 0.25 * Math.sin(time + index * 1.7)
        bar.style.transform = `scaleY(${Math.max(0.12, Math.min(1, smooth * BAR_SHAPE[index] * wobble * 1.4))})`
      })
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [mode, levelRef])
  return (
    <span ref={barsRef} className={`live-wave ${mode}`} aria-hidden="true">
      {BAR_SHAPE.map((_, index) => (
        <span key={index} style={{ animationDelay: `${index * -0.13}s` }} />
      ))}
    </span>
  )
}

/** 보내기 연출의 지금 단계 (연출 중에만 1초에 몇 번 다시 그린다) */
function useShowStage(live: AssistantLive): ShowStage | null {
  const { show } = live
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!show) return
    setNow(Date.now())
    const timer = setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (current >= showDoneAt(show)) clearInterval(timer)
    }, 200)
    return () => clearInterval(timer)
  }, [show])
  return show ? showStageAt(show, now).stage : null
}

function MicIcon({ isOff }: { isOff: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
      <path d="M12 17.5V21" />
      {isOff && <path d="M4 3.5 20 20.5" />}
    </svg>
  )
}

/** 따라가기 아이콘: 화면 틀 안으로 들어가는 화살표 */
function FollowIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="14" rx="2.5" />
      <path d="M8 21h8" />
      <path d="m10 8.5 4 2.5-4 2.5z" fill="currentColor" />
    </svg>
  )
}

/** 끊기 아이콘: 내려놓은 수화기 */
function HangUpIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor">
      <path d="M12 9.2c-2.6 0-5.1.5-7.4 1.5-.9.4-1.5 1.3-1.4 2.3l.1 1.6c.1.8.8 1.4 1.6 1.3l2.7-.4c.7-.1 1.2-.7 1.2-1.4v-1.6c1-.3 2.1-.4 3.2-.4s2.2.1 3.2.4v1.6c0 .7.5 1.3 1.2 1.4l2.7.4c.8.1 1.5-.5 1.6-1.3l.1-1.6c.1-1-.5-1.9-1.4-2.3-2.3-1-4.8-1.5-7.4-1.5Z" />
    </svg>
  )
}

/** 통화의 지금 모습 (카드와 PC 화면 크게 보기가 같이 쓴다) */
export function useCallView(live: AssistantLive) {
  const showStage = useShowStage(live)
  const { phase, show, listen } = live
  const stage = callStageOf({ phase, listenState: listen.state, isMuted: live.isMuted, showStage, targetName: show?.targetName ?? null, canInterrupt: live.canInterrupt, canTalk: live.canTalk })
  return {
    stage,
    show: showStage !== null && showStage !== 'done' ? show : null,
    isHearing: stage.wave === 'mic' && phase.kind === 'listening' && listen.state === 'speaking',
    partial: phase.kind === 'listening' && listen.caption ? captionTail(listen.caption) : null,
  }
}
export type CallView = ReturnType<typeof useCallView>

export function CallStage({ view }: { view: CallView }) {
  return (
    <span className={`live-call-stage${view.stage.isPaused ? ' paused' : ''}${view.show ? ' instructing' : ''}`} role="status" aria-live="polite">
      {view.stage.label}
    </span>
  )
}

/** 알림·오류 한 줄 (Live 가 꺼진 이유도) */
export function CallNote({ live }: { live: AssistantLive }) {
  const { detail } = live
  if (!detail) return null
  return (
    <div className={`live-call-note ${detail.kind}`} role={detail.kind === 'error' ? 'alert' : live.isOn ? undefined : 'status'}>
      {detail.text}
    </div>
  )
}

/** 자막 줄. partial = 아직 말하는 중인 내 말 */
export function CaptionList({ lines, partial = null, name, isInstructing = false }: { lines: readonly CaptionLine[]; partial?: string | null; name: string; isInstructing?: boolean }) {
  if (lines.length === 0 && !partial) return null
  return (
    <ol className={`live-call-captions${isInstructing ? ' instructing' : ''}`} aria-label="Captions">
      {lines.map((line) => (
        <li key={line.id} className={line.who}>
          <span className="live-call-speaker">{line.who === 'you' ? 'You' : name}</span>
          <span className="live-call-caption-text">{line.text}</span>
        </li>
      ))}
      {partial && (
        <li className="you partial">
          <span className="live-call-speaker">You</span>
          <span className="live-call-caption-text">{partial}</span>
        </li>
      )}
    </ol>
  )
}

/** 지시하는 중인 글과 자막. hasTalk = 같은 말을 PC 조작 구역이 보이고 있어 말하는 중인 자막만 보인다. isBrief = 내 말·답을 한 줄씩만 (전체보기) */
export function CallCaptions({ live, view, name, hasTalk = false, isBrief = false }: { live: AssistantLive; view: CallView; name: string; hasTalk?: boolean; isBrief?: boolean }) {
  const { show, partial } = view
  const lines = hasTalk ? [] : isBrief ? latestCaptions(live.captions, partial !== null) : live.captions
  return (
    <>
      {show && (
        <div className="live-call-instruct">
          <span className="live-call-instruct-who" aria-label={`${name} is instructing ${show.targetName}`}>
            {name} <span aria-hidden="true">→</span> <b>{show.targetName}</b> · Instructing
          </span>
          <span className="live-call-instruct-text">{show.text}</span>
        </div>
      )}
      <CaptionList lines={lines} partial={partial} name={name} isInstructing={show !== null} />
    </>
  )
}

export function MuteButton({ live }: { live: AssistantLive }) {
  return (
    <button
      type="button"
      className={`live-call-button mute${live.isMuted ? ' on' : ''}`}
      onClick={live.toggleMute}
      aria-pressed={live.isMuted}
      aria-label="Mute microphone"
      title={live.isMuted ? 'Unmute microphone' : 'Mute microphone'}
    >
      <MicIcon isOff={live.isMuted} />
    </button>
  )
}

/** 통화 버튼 줄: 음소거 · 따라가기 · PC 조작 모드 · (폰) 전체보기 · (읽는 중) Skip … 끊기 */
export function CallActions({ live, controlMode, fullScreenButton }: { live: AssistantLive; controlMode: ScreenControlMode | null; fullScreenButton?: ReactNode }) {
  return (
    <div className="live-call-actions">
      <MuteButton live={live} />
      <button
        type="button"
        className={`live-call-button${live.isFollowing ? ' on' : ''}`}
        onClick={live.toggleFollow}
        aria-pressed={live.isFollowing}
        aria-label="Follow the assistant"
        title={live.isFollowing ? 'Follow: on · Opens the session the assistant instructs' : 'Follow: off · Stay on this screen'}
      >
        <FollowIcon />
      </button>
      {controlMode && <ScreenControlModeButton mode={controlMode} className={`live-call-button${controlMode.isOn ? ' on' : ''}`} size={18} />}
      {fullScreenButton}
      {live.isReading && (
        <button type="button" className="live-call-skip" onClick={live.stopReading} title="Stop reading (Esc)">
          Skip
        </button>
      )}
      <button type="button" className="live-call-end" onClick={() => void live.toggle()} aria-label="End Live" title="End Live">
        <HangUpIcon />
      </button>
    </div>
  )
}

/** PC 화면 크게 보기 안의 통화 줄 (창이 카드를 덮는다). 이름은 창 제목에 있어 단계부터 보인다 */
export function CallStrip({ live, view, name }: { live: AssistantLive; view: CallView; name: string }) {
  return (
    <section className="live-call" aria-label="Live call with the assistant">
      <div className="live-call-head">
        <CallStage view={view} />
        <Wave mode={view.stage.wave} levelRef={live.listen.levelRef} />
      </div>
      <CallCaptions live={live} view={view} name={name} />
      <CallNote live={live} />
      <CallActions live={live} controlMode={null} />
    </section>
  )
}
