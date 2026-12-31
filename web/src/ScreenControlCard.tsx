import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from './Modal'
import { formatElapsed, isOnPin, letterSteps, revealScrollTop, screenControlView, type ScreenControlState, type ScreenControlView, type ScreenPoint } from './screenControl'
import { sendPoint } from './ScreenControlMode'
import { useScreenFrame, type FrameState, type ScreenFrame } from './screenFrame'
import { IMAGE_ZOOM_STEPS } from './zoomPan'
import { ZoomStage } from './ZoomStage'

/** 이 화면(브라우저)에서 닫은 마지막 조작 ID */
const DISMISSED_KEY = 'pray.screenControlDismissed'
function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

/** 앞 문구가 사라지는 시간 (style.css .screen-control-say 의 transition 과 같이) */
const SAY_OUT_MS = 150
/** 마지막 글자가 나오기 시작할 때까지. 이 PC 화면은 비서가 화면이 멈추기를 기다리므로 짧게 (글자 하나가 0.4초) */
const LETTER_SPREAD_MS = { local: 200, remote: 620 }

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
export function usePoint(state: ScreenControlState, onState: (state: ScreenControlState) => void) {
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

/** 화면 아래 안내 한 줄. note = 지금 하는 일 (없으면 null) */
export function screenHint({ isStalled, point, name, note }: { isStalled: boolean; point: ScreenPoint | null; name: string; note: string | null }): string {
  if (isStalled) return "Screen isn't updating"
  return point ? `Pointed here. Tell ${name} what to do` : (note ?? 'Tap the screen to point at something')
}

interface ScreenStageProps {
  frame: ScreenFrame
  cursor: ScreenPoint | null
  point: ScreenPoint | null
  onPoint: (point: ScreenPoint | null) => void
}

/** 확대·이동하고 한 번 탭하면 핀을 놓는 화면 (크게 보기와 폰 전체보기). 그림이 바뀌어도 확대·자리는 그대로 두고, 해상도가 바뀌면 맞춤으로 */
export function ScreenStage({ frame, cursor, point, onPoint }: ScreenStageProps) {
  return (
    <ZoomStage steps={IMAGE_ZOOM_STEPS} resetKey={`${frame.width}x${frame.height}`} className="screen-viewer-stage" onTap={(at, shown) => onPoint(isOnPin(at, point, shown) ? null : at)}>
      {() => <Shot frame={frame} cursor={cursor} point={point} alt="Screen of the controlled PC" />}
    </ZoomStage>
  )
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
  /** 아래 줄의 Interrupt·Stop */
  stopButton: ReactNode
  /** 통화 중이면 통화 줄 (창이 카드를 덮는다) */
  call: ReactNode
}

/** 이 PC 의 지금 화면. 누르면 크게 보기: 한 번 탭하면 핀을 놓고 다음 말과 함께 비서에게 간다. 그림이 없어지면 함께 닫힌다 */
function Frame({ screen, title, name, note, point, onPoint, isOpen, onOpen, stopButton, call }: FrameProps) {
  const { frame, cursor, isPending, isStalled } = screen
  if (!frame) return isPending ? <div className="screen-control-frame pending">Loading screen…</div> : null
  return (
    <>
      <button type="button" className="screen-control-frame" onClick={() => onOpen(true)} title="View screen" aria-label="View screen">
        <Shot frame={frame} cursor={cursor} point={point} alt="" />
      </button>
      {isOpen &&
        createPortal(
          <Modal title={title} onClose={() => onOpen(false)} className="image-viewer screen-viewer">
            <ScreenStage frame={frame} cursor={cursor} point={point} onPoint={onPoint} />
            {call}
            <div className="screen-viewer-foot">
              <span className="screen-viewer-note" role="status">
                {screenHint({ isStalled, point, name, note })}
              </span>
              {point && (
                <button type="button" className="screen-viewer-clear" onClick={() => onPoint(null)}>
                  Clear
                </button>
              )}
              {stopButton}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}

/** 카드에 PC 조작 구역을 보일지와 화면 그림. 닫기는 이 브라우저만 기억한다 */
export function useControlView(state: ScreenControlState | null, { isLocal, isFrameHidden }: { isLocal: boolean; isFrameHidden: boolean }) {
  const [dismissedId, setDismissedId] = useState(readDismissed)
  const [isViewing, setIsViewing] = useState(false)
  const view = screenControlView(state, dismissedId)
  // 이 PC 화면에는 보이지 않는다: 제 화면을 찍은 그림이고, 다음 그림에 다시 찍힌다
  const isWanted = !isLocal && (view?.kind === 'active' || view?.kind === 'ready')
  const screen = useScreenFrame(isWanted && (!isFrameHidden || isViewing), isViewing)
  useEffect(() => {
    if (!isWanted) setIsViewing(false)
  }, [isWanted])
  function dismiss() {
    const id = view?.id
    if (!id) return
    setDismissedId(id)
    try {
      localStorage.setItem(DISMISSED_KEY, id)
    } catch {
      // 저장하지 못하면 이 페이지에서만 닫힌다
    }
  }
  return { view, screen: isWanted ? screen : null, isViewing, setIsViewing, dismiss }
}

interface SectionProps {
  state: ScreenControlState
  view: ScreenControlView
  onState: (state: ScreenControlState) => void
  /** 이 PC 에서 연 화면인지 (움직임을 줄인다 → screenControlMotion) */
  isLocal: boolean
  name: string
  /** 화면 그림을 보이지 않으면 null */
  screen: FrameState<ScreenFrame> | null
  isViewing: boolean
  onViewing: (isViewing: boolean) => void
  /** Details 를 펼쳤다 */
  isOpen: boolean
  /** 폰에서 카드를 펼쳤다 */
  isExpanded: boolean
  isAppearing: boolean
  onSpeak: () => void
  stopButton: ReactNode
  call: ReactNode
}

/** 비서 카드의 PC 조작 구역: 화면 그림(다른 기기만) · 내 말 → 지금 하는 일 → 비서의 대답, 끝난 뒤 결과. 규칙 → .claude/rules/screen-control.md "웹 화면" */
export function ControlSection({ state, view, onState, isLocal, name, screen, isViewing, onViewing, isOpen, isExpanded, isAppearing, onSpeak, stopButton, call }: SectionProps) {
  const { point, setPoint } = usePoint(state, onState)
  const bodyRef = useRef<HTMLDivElement>(null)
  const goalRef = useRef<HTMLDivElement>(null)
  const isReady = view.kind === 'ready'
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
    if (isExpanded && reply) reveal(reply)
  }, [isExpanded])

  // 멈춤은 이유를 크게, 마지막으로 하던 일은 그 아래 작게
  const headline = view.message ?? view.main?.text ?? ''
  const sayProps = { spreadMs: isLocal ? LETTER_SPREAD_MS.local : LETTER_SPREAD_MS.remote, isAppearing, onSpeak }
  return (
    <>
      {screen && (
        <Frame
          screen={screen}
          title={isReady ? `${name} ${view.title}` : `${name} · ${view.title}`}
          name={name}
          note={view.kind === 'active' ? headline : null}
          point={point}
          onPoint={setPoint}
          isOpen={isViewing}
          onOpen={onViewing}
          stopButton={stopButton}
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
    </>
  )
}
