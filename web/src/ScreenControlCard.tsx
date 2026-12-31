import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CornerToggle, tapToFold, type CornerFold } from './CornerCards'
import { Modal } from './Modal'
import { formatElapsed, isOnPin, letterSteps, revealScrollTop, screenControlBrief, screenControlCardKey, screenControlMotion, screenControlView, type ScreenControlState, type ScreenControlView, type ScreenPoint } from './screenControl'
import { postScreenControl, sendPoint } from './ScreenControlMode'
import { useScreenFrame, type FrameState, type ScreenFrame } from './screenFrame'
import { formatAgo } from './types'
import { IMAGE_ZOOM_STEPS } from './zoomPan'
import { ZoomStage } from './ZoomStage'

/** 이 화면(브라우저)에서 닫은 마지막 조작 ID */
const DISMISSED_KEY = 'pray.screenControlDismissed'
/** 목표가 이보다 길면 두 줄에 안 들어갈 수 있어, 앞의 메모가 없어도 Details 를 둔다 */
const LONG_GOAL_LENGTH = 40

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

/** 처음 뜨는 움직임(style.css .screen-control.appear)이 끝나는 때. 글자까지 나온 뒤다 */
const APPEAR_MS = 1800
/** 앞 문구가 사라지는 시간 (style.css .screen-control-say 의 transition 과 같이) */
const SAY_OUT_MS = 150
/** 마지막 글자가 나오기 시작할 때까지. 이 PC 화면은 비서가 화면이 멈추기를 기다리므로 짧게 (글자 하나가 0.4초) */
const LETTER_SPREAD_MS = { local: 200, remote: 620 }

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

/** 카드 가운데(스크롤하는 곳)를 새 글이 보이는 자리로 옮긴다. 이 PC 화면에 움직임을 더하지 않게 바로 옮긴다 */
function reveal(element: HTMLElement) {
  const body = element.closest('.screen-control-body')
  if (!body) return
  const top = element.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop
  body.scrollTop = revealScrollTop({ top, height: element.offsetHeight }, { top: body.scrollTop, height: body.clientHeight })
}

interface SayProps {
  text: string
  /** 비서의 대답 (굵게 하지 않는다) */
  isReply?: boolean
  isError?: boolean
  spreadMs: number
  /** 카드가 처음 뜨는 중 — 그때 함께 나온 글에는 끄덕이지 않는다 */
  isAppearing: boolean
  onSpeak: () => void
}

/** 비서의 한마디: 문구가 바뀌면 앞 문구가 사라진 뒤 새 문구가 글자 차례로 나타난다 (낱말은 묶어 줄바꿈이 낱말 사이에서만 나게) */
function Say({ text, isReply = false, isError = false, spreadMs, isAppearing, onSpeak }: SayProps) {
  const [shown, setShown] = useState(text)
  const rootRef = useRef<HTMLDivElement>(null)
  const onSpeakRef = useRef(onSpeak)
  onSpeakRef.current = onSpeak
  useEffect(() => {
    if (!isAppearing) onSpeakRef.current()
    // 새로 생긴 때만 (바뀐 때는 아래)
  }, [])
  useLayoutEffect(() => {
    if (rootRef.current) reveal(rootRef.current)
  }, [shown])
  useEffect(() => {
    if (shown === text) return
    const timer = setTimeout(() => {
      setShown(text)
      onSpeakRef.current()
    }, SAY_OUT_MS)
    return () => clearTimeout(timer)
  }, [text, shown])
  const { lines, stepMs } = letterSteps(shown, spreadMs)
  return (
    <div ref={rootRef} className={`screen-control-say${shown === text ? '' : ' out'}${isReply ? ' reply' : ''}${isError ? ' error' : ''}`} role="status">
      <span className="screen-control-say-text">{text}</span>
      <span key={shown} aria-hidden="true" style={{ '--sc-step': `${stepMs}ms` } as CSSProperties}>
        {lines.map((words, lineIndex) => (
          <span key={lineIndex} className="sc-line">
            {words.map((letters, wordIndex) => (
              <span key={wordIndex}>
                {wordIndex > 0 && ' '}
                <span className="sc-word">
                  {letters.map(({ letter, index }) => (
                    <span key={index} className="sc-letter" style={{ '--sc-index': index } as CSSProperties}>
                      {letter}
                    </span>
                  ))}
                </span>
              </span>
            ))}
          </span>
        ))}
      </span>
    </div>
  )
}

/** 마우스 커서 (늘 화살표). 화살표 끝이 요소의 왼쪽 위 = 그 자리다 */
function Cursor({ at }: { at: ScreenPoint }) {
  return (
    <svg className="screen-cursor" viewBox="0 0 14 21" style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }} aria-hidden="true">
      <path d="M0 0v16.5l3.9-3.7 2.7 6.4 3-1.3-2.7-6.2h5.4z" />
    </svg>
  )
}

/** 화면 그림과 그 위의 핀·커서. 남은 자리에 비율대로 맞춘다 */
function Shot({ frame, cursor, point, alt }: { frame: ScreenFrame; cursor: ScreenPoint | null; point: ScreenPoint | null; alt: string }) {
  return (
    <span className="screen-shot" style={{ '--shot-ratio': frame.width / frame.height } as CSSProperties}>
      <img src={frame.url} alt={alt} draggable={false} />
      {point && <i className="screen-pin" style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} aria-hidden="true" />}
      {cursor && <Cursor at={cursor} />}
    </span>
  )
}

/** 짚은 자리: 누르면 서버 답을 기다리지 않고 바로 보이고, 마지막에 누른 것의 답만 쓴다 */
function usePoint(state: ScreenControlState, onState: (state: ScreenControlState) => void) {
  const [draft, setDraft] = useState<{ point: ScreenPoint | null } | null>(null)
  const lastRef = useRef(0)
  async function setPoint(point: ScreenPoint | null) {
    lastRef.current += 1
    const id = lastRef.current
    setDraft({ point })
    const next = await sendPoint(point)
    if (id !== lastRef.current) return
    if (next) onState(next)
    setDraft(null)
  }
  return { point: draft ? draft.point : state.point, setPoint: (point: ScreenPoint | null) => void setPoint(point) }
}

interface FrameProps {
  screen: FrameState<ScreenFrame>
  /** 크게 보기의 제목 (카드의 제목과 같은 말) */
  title: string
  name: string
  /** 지금 하는 일. 하는 일이 없으면 null */
  note: string | null
  point: ScreenPoint | null
  onPoint: (point: ScreenPoint | null) => void
  isOpen: boolean
  onOpen: (isOpen: boolean) => void
  isStopping: boolean
  onStop: () => void
  call: ReactNode
}

/** 이 PC 의 지금 화면. 누르면 크게 보기: 한 번 탭하면 핀을 놓고 다음 말과 함께 비서에게 간다. 그림이 없어지면 함께 닫힌다 */
function Frame({ screen, title, name, note, point, onPoint, isOpen, onOpen, isStopping, onStop, call }: FrameProps) {
  const { frame, cursor, isPending, isStalled } = screen
  if (!frame) return isPending ? <div className="screen-control-frame pending">Loading screen…</div> : null
  const hint = isStalled ? "Screen isn't updating" : point ? `Pointed here. Tell ${name} what to do` : (note ?? 'Tap the screen to point at something')
  return (
    <>
      <button type="button" className="screen-control-frame" onClick={() => onOpen(true)} title="View screen" aria-label="View screen">
        <Shot frame={frame} cursor={cursor} point={point} alt="" />
      </button>
      {isOpen &&
        createPortal(
          <Modal title={title} onClose={() => onOpen(false)} className="image-viewer screen-viewer">
            {/* 그림이 바뀌어도 확대·자리는 그대로 두고, 해상도가 바뀌면 맞춤으로 */}
            <ZoomStage steps={IMAGE_ZOOM_STEPS} resetKey={`${frame.width}x${frame.height}`} className="screen-viewer-stage" onTap={(at, shown) => onPoint(isOnPin(at, point, shown) ? null : at)}>
              {() => <Shot frame={frame} cursor={cursor} point={point} alt="Screen of the controlled PC" />}
            </ZoomStage>
            {/* 창이 통화 카드를 덮으므로 여기에도 둔다 */}
            {call}
            <div className="screen-viewer-foot">
              <span className="screen-viewer-note" role="status">
                {hint}
              </span>
              {point && (
                <button type="button" className="screen-viewer-clear" onClick={() => onPoint(null)}>
                  Clear
                </button>
              )}
              <button type="button" className="screen-control-stop" onClick={onStop} disabled={isStopping}>
                {isStopping ? 'Stopping…' : 'Stop'}
              </button>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}

interface CardProps {
  state: ScreenControlState
  onState: (state: ScreenControlState) => void
  /** 이 PC 에서 연 화면인지 (움직임을 줄인다 → screenControlMotion) */
  isLocal: boolean
  /** 비서의 이름과 머리 그림 (설정에서 고른 인물. 그림을 못 읽었으면 null — 로고) */
  name: string
  faceUrl: string | null
  /** 크게 보기 안에도 보일 Live 통화 카드 (통화 중이 아니면 아무것도 그리지 않는다) */
  call: ReactNode
  /** 모드 켜기 효과가 도는 중 — 조준 틀이 카드 자리로 모일 때까지 자리만 차지하고 숨어 있다 */
  isWaiting: boolean
  fold: CornerFold
}

/** PC 조작 카드: 내 말 → 지금 하는 일 → 비서의 대답과 Stop, 끝난 뒤 결과. 다른 기기에는 이 PC 의 지금 화면도. 규칙 → .claude/rules/screen-control.md "웹 화면" */
export function ScreenControlCard({ state, isNarrow, ...rest }: Omit<CardProps, 'state'> & { state: ScreenControlState | null; isNarrow: boolean }) {
  const [dismissedId, setDismissedId] = useState(readDismissed)
  const view = screenControlView(state, dismissedId)
  const [isViewing, setIsViewing] = useState(false)
  // 이 PC 화면에는 보이지 않는다: 제 화면을 찍은 그림이고, 다음 그림에 다시 찍힌다
  const isWanted = !rest.isLocal && (view?.kind === 'active' || view?.kind === 'ready')
  // 폰에서 접혀 있으면 그림이 보이지 않아 받지 않는다
  const screen = useScreenFrame(isWanted && (!isNarrow || rest.fold.isExpanded || isViewing), isViewing)
  useEffect(() => {
    if (!isWanted) setIsViewing(false)
  }, [isWanted])
  const isShown = view !== null
  // 다음에 뜰 때는 접힌 채 시작한다
  useEffect(() => {
    if (!isShown) rest.fold.onExpand(false)
  }, [isShown])
  if (!state || !view) return null
  function dismiss(id: string | null) {
    if (!id) return
    setDismissedId(id)
    try {
      localStorage.setItem(DISMISSED_KEY, id)
    } catch {
      // 저장하지 못하면 이 페이지에서만 닫힌다
    }
  }
  // key: 다음 조작(모드에서는 다음 모드)이 시작되면 새 카드로
  return <Card key={screenControlCardKey(state)} state={state} view={view} screen={isWanted ? screen : null} isViewing={isViewing} onViewing={setIsViewing} {...rest} onDismiss={() => dismiss(view.id)} />
}

interface InnerProps extends CardProps {
  view: ScreenControlView
  /** 화면 그림을 보이지 않는 카드면 null */
  screen: FrameState<ScreenFrame> | null
  isViewing: boolean
  onViewing: (isViewing: boolean) => void
  onDismiss: () => void
}

function Card({ state, view, screen, isViewing, onViewing, onState, isLocal, name, faceUrl, call, isWaiting, fold, onDismiss }: InnerProps) {
  /** Details 를 펼친 조작 (모드에서는 카드가 이어져 다음 조작은 접힌 채 시작한다) */
  const [openId, setOpenId] = useState<string | null>(null)
  const [isStopping, setIsStopping] = useState(false)
  const { point, setPoint } = usePoint(state, onState)
  const [now, setNow] = useState(() => Date.now())
  const [isAppearing, setIsAppearing] = useState(true)
  const faceRef = useRef<HTMLSpanElement>(null)
  const headRef = useRef<HTMLElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const goalRef = useRef<HTMLDivElement>(null)
  const isActive = view.kind === 'active'
  const isReady = view.kind === 'ready'
  const isOpen = !isReady && openId !== null && openId === view.id
  const { isThinking, isLooping } = screenControlMotion(state, isLocal)
  useEffect(() => {
    if (isWaiting) return
    const timer = setTimeout(() => setIsAppearing(false), APPEAR_MS)
    return () => clearTimeout(timer)
  }, [isWaiting])
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), isActive ? 1000 : 30_000)
    return () => clearInterval(timer)
  }, [isActive])

  const heardAt = view.heard ? state.heard?.at : null
  // 새 말은 맨 위다. 이미 대답이 있으면(페이지를 열 때) 대답이 보이는 자리를 지킨다
  useLayoutEffect(() => {
    if (heardAt && !view.reply && bodyRef.current) bodyRef.current.scrollTop = 0
  }, [heardAt])
  // 긴 대답을 보던 중에 Details 를 펴면 펼친 곳이 위로 벗어나 있어 그리로 옮긴다
  useLayoutEffect(() => {
    if (isOpen && view.reply && goalRef.current) reveal(goalRef.current)
  }, [isOpen])
  // 접힌 동안 온 긴 대답은 펼치면 그 자리부터 보인다
  useLayoutEffect(() => {
    const reply = bodyRef.current?.querySelector<HTMLElement>('.screen-control-say.reply')
    if (fold.isExpanded && reply) reveal(reply)
  }, [fold.isExpanded])

  function nod() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    faceRef.current?.animate(NOD, 600)
    headRef.current?.animate(NOD, 600)
  }

  async function stop() {
    setIsStopping(true)
    await postScreenControl('stop', onState)
    setIsStopping(false)
  }

  const elapsed = formatElapsed(state.startedAt, state.endedAt ? Date.parse(state.endedAt) : now)
  const time = [elapsed, state.endedAt ? formatAgo(state.endedAt, now) : null].filter(Boolean).join(' · ')
  const hasDetails = view.earlier.length > 0 || view.goal.length > LONG_GOAL_LENGTH
  const className = ['screen-control', view.kind, isOpen && 'open', fold.isExpanded && 'expanded', isWaiting ? 'waiting' : isAppearing && 'appear', isLocal && 'local', isThinking && 'thinking', isLooping && 'looping'].filter(Boolean).join(' ')
  // 멈춤은 이유를 크게, 마지막으로 하던 일은 그 아래 작게
  const headline = view.message ?? view.main?.text ?? ''
  const sayProps = { spreadMs: isLocal ? LETTER_SPREAD_MS.local : LETTER_SPREAD_MS.remote, isAppearing, onSpeak: nod }
  return (
    <section className={className} aria-label="PC control" onClick={tapToFold(fold)}>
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
      <span ref={faceRef} className="sc-face" aria-hidden="true">
        <span className="sc-disc">{faceUrl ? <span className="sc-art" style={{ backgroundImage: `url(${faceUrl})` }} /> : <img src="/logo.svg" alt="" />}</span>
        {view.kind === 'finished' && (
          <span className="sc-badge">
            <CheckIcon />
          </span>
        )}
      </span>
      <div className="screen-control-content">
        <div className="screen-control-head">
          <div className="screen-control-title">
            <strong>{isReady ? `${name} ${view.title}` : name}</strong>
            {!isReady && <span className="screen-control-time">{[view.title, time].filter(Boolean).join(' · ')}</span>}
            <span className="screen-control-brief" role="status">
              {screenControlBrief(view)}
            </span>
          </div>
          <CornerToggle isExpanded={fold.isExpanded} label="PC control details" />
          {!isActive && !isReady && (
            <button type="button" className="modal-close" onClick={onDismiss} title="Close" aria-label="Close">
              ×
            </button>
          )}
        </div>
        {screen && (
          <Frame
            screen={screen}
            title={isReady ? `${name} ${view.title}` : `${name} · ${view.title}`}
            name={name}
            note={isActive ? headline : null}
            point={point}
            onPoint={setPoint}
            isOpen={isViewing}
            onOpen={onViewing}
            isStopping={isStopping}
            onStop={() => void stop()}
            call={call}
          />
        )}
        <div ref={bodyRef} className="screen-control-body">
          {view.heard && (
            <div className="screen-control-heard">
              <span className="screen-control-label">You</span>
              {view.heard}
            </div>
          )}
          {!isReady && (
            <div ref={goalRef} className="screen-control-goal">
              {view.goal}
            </div>
          )}
          {headline && <Say text={headline} isError={view.isError} {...sayProps} />}
          {view.previous && <div className="screen-control-previous">{view.previous}</div>}
          {view.message && view.main && (
            <div>
              <span className="screen-control-label">{view.main.label}</span>
              {view.main.text}
            </div>
          )}
          {isOpen && view.earlier.length > 0 && (
            <ol className="screen-control-steps" aria-label="Earlier steps">
              {view.earlier.map((note, index) => (
                <li key={view.earlier.length - index}>
                  <span className="screen-control-step-time">{formatElapsed(state.startedAt, Date.parse(note.at))}</span>
                  <span>{note.text}</span>
                </li>
              ))}
            </ol>
          )}
          {view.reply && <Say text={view.reply} isReply {...sayProps} />}
        </div>
        {(isActive || isReady || hasDetails) && (
          <div className="screen-control-actions">
            {hasDetails && (
              <button type="button" onClick={() => setOpenId(isOpen ? null : view.id)} aria-expanded={isOpen}>
                {isOpen ? 'Hide details' : 'Details'}
              </button>
            )}
            {(isActive || isReady) && (
              <button type="button" className="screen-control-stop" onClick={() => void stop()} disabled={isStopping}>
                {isStopping ? 'Stopping…' : 'Stop'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
