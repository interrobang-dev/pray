import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { alertDialog } from './Dialog'
import { formatElapsed, letterSteps, parseScreenControl, screenControlMotion, screenControlView, type ScreenControlState, type ScreenControlView } from './screenControl'
import { formatAgo } from './types'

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

/** 비서의 한마디: 문구가 바뀌면 앞 문구가 사라진 뒤 새 문구가 글자 차례로 나타난다 (낱말은 묶어 줄바꿈이 낱말 사이에서만 나게) */
function Say({ text, isError, spreadMs, onSpeak }: { text: string; isError: boolean; spreadMs: number; onSpeak: () => void }) {
  const [shown, setShown] = useState(text)
  const onSpeakRef = useRef(onSpeak)
  onSpeakRef.current = onSpeak
  useEffect(() => {
    if (shown === text) return
    const timer = setTimeout(() => {
      setShown(text)
      onSpeakRef.current()
    }, SAY_OUT_MS)
    return () => clearTimeout(timer)
  }, [text, shown])
  const { words, stepMs } = letterSteps(shown, spreadMs)
  return (
    <div className={`screen-control-say${shown === text ? '' : ' out'}${isError ? ' error' : ''}`} role="status">
      <span className="screen-control-say-text">{text}</span>
      <span key={shown} aria-hidden="true" style={{ '--sc-step': `${stepMs}ms` } as CSSProperties}>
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
    </div>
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
}

/** PC 조작 카드: 지금 하는 일 요약과 Stop, 끝난 뒤 결과. 그림은 없다. 규칙 → .claude/rules/screen-control.md "웹 화면" */
export function ScreenControlCard({ state, ...rest }: Omit<CardProps, 'state'> & { state: ScreenControlState | null }) {
  const [dismissedId, setDismissedId] = useState(readDismissed)
  const view = screenControlView(state, dismissedId)
  if (!state || !view) return null
  function dismiss(id: string) {
    setDismissedId(id)
    try {
      localStorage.setItem(DISMISSED_KEY, id)
    } catch {
      // 저장하지 못하면 이 페이지에서만 닫힌다
    }
  }
  // key: 다음 조작이 시작되면 펼침·보내는 중을 처음으로
  return <Card key={view.id} state={state} view={view} {...rest} onDismiss={() => dismiss(view.id)} />
}

function Card({ state, view, onState, isLocal, name, faceUrl, onDismiss }: CardProps & { view: ScreenControlView; onDismiss: () => void }) {
  const [isOpen, setIsOpen] = useState(false)
  const [isStopping, setIsStopping] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [isAppearing, setIsAppearing] = useState(true)
  const faceRef = useRef<HTMLSpanElement>(null)
  const headRef = useRef<HTMLElement>(null)
  const isActive = view.kind === 'active'
  const { isThinking, isLooping } = screenControlMotion(state, isLocal)
  useEffect(() => {
    const timer = setTimeout(() => setIsAppearing(false), APPEAR_MS)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), isActive ? 1000 : 30_000)
    return () => clearInterval(timer)
  }, [isActive])

  function nod() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    faceRef.current?.animate(NOD, 600)
    headRef.current?.animate(NOD, 600)
  }

  async function stop() {
    setIsStopping(true)
    try {
      const response = await fetch('/api/screen-control/stop', { method: 'POST' })
      const body = (await response.json().catch(() => ({}))) as { state?: unknown; message?: string }
      if (!response.ok) {
        void alertDialog(`Couldn't stop: ${body.message ?? `HTTP ${response.status}`}`)
        return
      }
      const next = parseScreenControl(body.state)
      if (next) onState(next)
    } catch {
      void alertDialog("Couldn't stop: Network error")
    } finally {
      setIsStopping(false)
    }
  }

  const elapsed = formatElapsed(state.startedAt, state.endedAt ? Date.parse(state.endedAt) : now)
  const time = [elapsed, state.endedAt ? formatAgo(state.endedAt, now) : null].filter(Boolean).join(' · ')
  const hasDetails = view.earlier.length > 0 || view.goal.length > LONG_GOAL_LENGTH
  const className = ['screen-control', view.kind, isOpen && 'open', isAppearing && 'appear', isLocal && 'local', isThinking && 'thinking', isLooping && 'looping'].filter(Boolean).join(' ')
  // 멈춤은 이유를 크게, 마지막으로 하던 일은 그 아래 작게
  const said = view.message ?? view.main?.text ?? ''
  return (
    <section className={className} aria-label="PC control">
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
            <strong>{name}</strong>
            <span className="screen-control-time">{[view.title, time].filter(Boolean).join(' · ')}</span>
          </div>
          {!isActive && (
            <button type="button" className="modal-close" onClick={onDismiss} title="Close" aria-label="Close">
              ×
            </button>
          )}
        </div>
        <div className="screen-control-body">
          <div className="screen-control-goal">{view.goal}</div>
          {said && <Say text={said} isError={view.isError} spreadMs={isLocal ? LETTER_SPREAD_MS.local : LETTER_SPREAD_MS.remote} onSpeak={nod} />}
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
        </div>
        {(isActive || hasDetails) && (
          <div className="screen-control-actions">
            {hasDetails && (
              <button type="button" onClick={() => setIsOpen(!isOpen)} aria-expanded={isOpen}>
                {isOpen ? 'Hide details' : 'Details'}
              </button>
            )}
            {isActive && (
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
