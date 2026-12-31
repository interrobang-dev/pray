import { useEffect, useRef, useState } from 'react'
import { CornerToggle, tapToFold, type CornerFold } from './CornerCards'
import { CallActions, CallCaptions, CallNote, CallStage, CallStrip, useCallView, Wave } from './LiveCall'
import { cardLine, formatElapsed, screenControlCardKey, screenControlMotion, type ScreenControlState } from './screenControl'
import { ControlSection, useControlView } from './ScreenControlCard'
import { postScreenControl, type ScreenControlMode } from './ScreenControlMode'
import { formatAgo } from './types'
import type { AssistantLive } from './useAssistantLive'

/**
 * 비서 카드: 얼굴·이름 하나에 Live 통화 구역과 PC 조작 구역. 하나만 켜져 있으면 그 구역만 있는 같은 카드다.
 * 규칙 → .claude/rules/live-call.md "카드 모양", PC 조작 구역 → screen-control.md "웹 화면"
 */

/** 목표가 이보다 길면 두 줄에 안 들어갈 수 있어, 앞의 메모가 없어도 Details 를 둔다 */
const LONG_GOAL_LENGTH = 40

/** 처음 뜨는 움직임(style.css .screen-control.appear)이 끝나는 때. 글자까지 나온 뒤다 */
const APPEAR_MS = 1800
const SOFT = 'cubic-bezier(0.22, 0.9, 0.28, 1.06)'
/** 말할 때 얼굴 방울이 살짝 눌렸다 돌아온다 */
const NOD: Keyframe[] = [
  { transform: 'none', easing: SOFT },
  { transform: 'scale(1.06, 0.95) translateY(1px)', offset: 0.35, easing: SOFT },
  { transform: 'scale(0.99, 1.02)', offset: 0.7, easing: SOFT },
  { transform: 'none' },
]

/** 방울과 말풍선을 한 덩어리로 녹인다: 번짐 → 문턱. 테두리는 같은 번짐을 더 낮은 문턱으로 잘라 어느 방향이나 두께가 같다. 카드 안에 있어야 카드의 색 변수를 읽는다 */
function LiquidFilter() {
  return (
    <svg className="screen-control-filter" width="0" height="0" aria-hidden="true">
      <filter id="screen-control-liquid" x="-15%" y="-80%" width="130%" height="260%" colorInterpolationFilters="sRGB">
        <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
        <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11" result="shape" />
        <feColorMatrix in="blur" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -8.2" result="fat" />
        <feFlood result="ink" />
        <feComposite in="ink" in2="fat" operator="in" result="ring" />
        <feMerge>
          <feMergeNode in="ring" />
          <feMergeNode in="shape" />
        </feMerge>
      </filter>
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  )
}

/** 멈추는 버튼의 네모 (폰의 접힌 카드에서는 통화 중이면 이것만 보인다) */
function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="currentColor">
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </svg>
  )
}

/** 전체보기 아이콘: 네 모서리 */
function FullScreenIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" />
    </svg>
  )
}

/** 전체보기에서 끊은 뒤 같은 자리에 나오는 Stop 을 잠그는 시간 (한 번 더 눌러 모드까지 꺼지지 않게) */
const STOP_LOCK_MS = 1000

interface StopButtonProps {
  live: AssistantLive
  isControlling: boolean
  onControl: (state: ScreenControlState) => void
  /** Interrupt 가 PC 조작 모드를 켠 채 두고, 끊은 직후 Stop 을 잠깐 잠근다 (전체보기) */
  keepsMode?: boolean
}

/** 비서가 일하는 중이면 모두 끊는 Interrupt, 아니고 PC 조작(모드)이 켜져 있으면 그것만 끝내는 Stop, 둘 다 아니면 없다 */
export function StopButton({ live, isControlling, onControl, keepsMode = false }: StopButtonProps) {
  const [isStopping, setIsStopping] = useState(false)
  const [isLocked, setIsLocked] = useState(false)
  useEffect(() => {
    if (!isLocked) return
    const timer = setTimeout(() => setIsLocked(false), STOP_LOCK_MS)
    return () => clearTimeout(timer)
  }, [isLocked])
  async function interrupt() {
    await live.interrupt(keepsMode)
    if (keepsMode) setIsLocked(true)
  }
  async function stop() {
    setIsStopping(true)
    await postScreenControl('stop', onControl)
    setIsStopping(false)
  }
  if (live.canStopTurn) {
    return (
      <button type="button" className="screen-control-stop interrupt" onClick={() => void interrupt()} disabled={live.isInterrupting} title="Stop everything the assistant is doing" aria-label="Interrupt">
        <StopIcon />
        <span>{live.isInterrupting ? 'Interrupting…' : 'Interrupt'}</span>
      </button>
    )
  }
  if (!isControlling) return null
  return (
    <button type="button" className="screen-control-stop" onClick={() => void stop()} disabled={isStopping || isLocked} title="Stop PC control" aria-label="Stop PC control">
      <StopIcon />
      <span>{isStopping ? 'Stopping…' : 'Stop'}</span>
    </button>
  )
}

interface AssistantCardProps {
  live: AssistantLive
  /** PC 조작 상태. 아직 모르거나 옛 서버면 null */
  control: ScreenControlState | null
  onControl: (state: ScreenControlState) => void
  controlMode: ScreenControlMode | null
  /** 이 PC 에서 연 화면인지 */
  isLocal: boolean
  /** 비서의 이름과 머리 그림 (설정에서 고른 인물. 그림을 못 읽었으면 null — 로고) */
  name: string
  faceUrl: string | null
  /** 모드 켜기 효과가 도는 중 — 조준 틀이 카드 자리로 모일 때까지 자리만 차지하고 숨어 있다 (통화 중이면 PC 조작 구역만) */
  isWaiting: boolean
  isNarrow: boolean
  fold: CornerFold
  /** 폰의 전체보기 열기 (ScreenFullView.tsx). 열 수 없는 화면이면 null */
  fullScreen: { isOpening: boolean; open: () => void } | null
}

export function AssistantCard({ live, control, onControl, controlMode, isLocal, name, faceUrl, isWaiting, isNarrow, fold, fullScreen }: AssistantCardProps) {
  // 폰에서 접혀 있으면 그림이 보이지 않아 받지 않는다
  const { view, screen, isViewing, setIsViewing, dismiss } = useControlView(control, { isLocal, isFrameHidden: isNarrow && !fold.isExpanded })
  const call = useCallView(live)
  /** Details 를 펼친 조작 (모드에서는 카드가 이어져 다음 조작은 접힌 채 시작한다) */
  const [openId, setOpenId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [isAppearing, setIsAppearing] = useState(true)
  const faceRef = useRef<HTMLSpanElement>(null)
  const headRef = useRef<HTMLElement>(null)
  const { isOn } = live
  const isShown = isOn || view !== null
  const isActive = view?.kind === 'active'
  const isReady = view?.kind === 'ready'
  const controlKey = control && view ? screenControlCardKey(control) : null

  // 다음에 뜰 때는 접힌 채 시작한다
  useEffect(() => {
    if (!isShown) fold.onExpand(false)
  }, [isShown])
  // 카드가 뜰 때와, 통화 없이 다음 조작이 시작될 때 솟는다. 통화 중에 조작이 시작되거나 조작 중에 통화를 켜고 끄면 그대로 이어진다
  const wasOnRef = useRef(isOn)
  useEffect(() => {
    const isCallChange = wasOnRef.current !== isOn
    wasOnRef.current = isOn
    if (!isShown) {
      setIsAppearing(true)
      return
    }
    if (!isOn && !isCallChange) setIsAppearing(true)
    if (isWaiting) return
    const timer = setTimeout(() => setIsAppearing(false), APPEAR_MS)
    return () => clearTimeout(timer)
  }, [isShown, isWaiting, isOn, controlKey])
  useEffect(() => {
    if (!view) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), isActive ? 1000 : 30_000)
    return () => clearInterval(timer)
  }, [view !== null, isActive])

  if (!isShown) {
    return live.detail ? (
      <section className="live-call ended" aria-label="Live call">
        <CallNote live={live} />
      </section>
    ) : null
  }

  function nod() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    faceRef.current?.animate(NOD, 600)
    headRef.current?.animate(NOD, 600)
  }

  const motion = control && view ? screenControlMotion(control, isLocal) : { isThinking: false, isLooping: false }
  // 이 PC 화면에서 조작이 동작하는 동안은 통화의 파형·고리도 멈춘다 (서버가 화면이 멈추기를 기다렸다 찍는다)
  const isStill = isLocal && isActive && !motion.isThinking
  const isOpen = view !== null && !isReady && openId !== null && openId === view.id
  const hasDetails = view !== null && (view.earlier.length > 0 || view.goal.length > LONG_GOAL_LENGTH)
  const elapsed = control && formatElapsed(control.startedAt, control.endedAt ? Date.parse(control.endedAt) : now)
  const time = control && [elapsed, control.endedAt ? formatAgo(control.endedAt, now) : null].filter(Boolean).join(' · ')
  const controlTitle = view && (isReady ? 'In control of this PC' : [view.title, time].filter(Boolean).join(' · '))
  const isControlling = isActive || isReady
  const stopButton = live.canStopTurn || isControlling ? <StopButton live={live} isControlling={isControlling} onControl={onControl} /> : null
  const closeButton = view && !isActive && !isReady && (
    <button type="button" className="modal-close" onClick={dismiss} title="Close" aria-label="Close">
      ×
    </button>
  )
  const className = [
    'screen-control',
    view?.kind,
    isOn && 'on-call',
    isOpen && 'open',
    fold.isExpanded && 'expanded',
    isWaiting && !isOn ? 'waiting' : isAppearing && 'appear',
    isLocal && 'local',
    motion.isThinking && 'thinking',
    motion.isLooping && 'looping',
  ]
    .filter(Boolean)
    .join(' ')
  const ring = !isOn || isStill ? '' : call.stage.wave === 'speak' ? ' speaking' : call.isHearing ? ' hearing' : ''
  return (
    <section className={className} aria-label={isOn ? (view ? 'Live call and PC control' : 'Live call with the assistant') : 'PC control'} onClick={tapToFold(fold)}>
      <LiquidFilter />
      <div className="sc-shadow" aria-hidden="true">
        <i className="sc-head" />
        <i className="sc-body" />
      </div>
      <div className="sc-liquid" aria-hidden="true">
        <i className="sc-body" />
        <i className="sc-neck a" />
        <i className="sc-neck b" />
        <i className="sc-bud a" />
        <i className="sc-bud b" />
        <i className="sc-bud c" />
        <i ref={headRef} className="sc-head" />
      </div>
      <span ref={faceRef} className={`sc-face${ring}`} aria-hidden="true">
        <span className="sc-disc">{faceUrl ? <span className="sc-art" style={{ backgroundImage: `url(${faceUrl})` }} /> : <img src="/logo.svg" alt="" />}</span>
        {view?.kind === 'finished' && (
          <span className="sc-badge">
            <CheckIcon />
          </span>
        )}
      </span>
      <div className="screen-control-content">
        <div className="screen-control-head">
          <div className="screen-control-title">
            <strong>{!isOn && isReady ? `${name} ${view.title}` : name}</strong>
            {isOn ? <CallStage view={call} /> : !isReady && <span className="screen-control-time">{controlTitle}</span>}
            <span className="screen-control-brief" role="status">{cardLine(view, isOn ? call.stage.label : null)}</span>
          </div>
          {isOn && <Wave mode={isStill ? 'rest' : call.stage.wave} levelRef={live.listen.levelRef} />}
          <CornerToggle isExpanded={fold.isExpanded} label="Assistant details" />
          {!isOn && closeButton}
        </div>
        {isOn && <CallCaptions live={live} view={call} name={name} hasTalk={(isActive || isReady) && Boolean(view.heard || view.reply)} />}
        <CallNote live={live} />
        {control && view && (
          <div className={`screen-control-section${isWaiting && isOn ? ' waiting' : ''}`}>
            {isOn && (
              <div className="screen-control-section-head">
                <span className="screen-control-time">{controlTitle}</span>
                {closeButton}
              </div>
            )}
            <ControlSection
              key={controlKey}
              state={control}
              view={view}
              onState={onControl}
              isLocal={isLocal}
              name={name}
              screen={screen}
              isViewing={isViewing}
              onViewing={setIsViewing}
              isOpen={isOpen}
              isExpanded={fold.isExpanded}
              isAppearing={isAppearing}
              onSpeak={nod}
              stopButton={stopButton}
              call={isOn && <CallStrip live={live} view={call} name={name} />}
            />
          </div>
        )}
        {(stopButton || hasDetails || (fullScreen && !isOn)) && (
          <div className={`screen-control-actions${stopButton ? '' : ' details-only'}`}>
            {hasDetails && (
              <button type="button" onClick={() => setOpenId(isOpen ? null : view.id)} aria-expanded={isOpen}>
                {isOpen ? 'Hide details' : 'Details'}
              </button>
            )}
            {fullScreen && !isOn && (
              <button type="button" onClick={fullScreen.open} disabled={fullScreen.isOpening} title="Full screen">
                Full screen
              </button>
            )}
            {stopButton}
          </div>
        )}
        {isOn && (
          <CallActions
            live={live}
            controlMode={controlMode}
            fullScreenButton={
              fullScreen && (
                <button type="button" className="live-call-button" onClick={fullScreen.open} disabled={fullScreen.isOpening} title="Full screen" aria-label="Full screen">
                  <FullScreenIcon />
                </button>
              )
            }
          />
        )}
      </div>
    </section>
  )
}
