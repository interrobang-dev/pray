import { useEffect, useState } from 'react'
import { alertDialog } from './Dialog'
import { formatElapsed, parseScreenControl, screenControlView, type ScreenControlState, type ScreenControlView } from './screenControl'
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

/** 화면 안의 마우스 화살표 */
function ScreenControlIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="13" rx="2.5" />
      <path d="M8 21h8" />
      <path d="m10 7.5 5.5 2.6-2.4.8-1 2.3z" fill="currentColor" />
    </svg>
  )
}

/** PC 조작 카드: 지금 하는 일 요약과 Stop, 끝난 뒤 결과. 그림은 없다. 규칙 → .claude/rules/screen-control.md "웹 화면" */
export function ScreenControlCard({ state, onState }: { state: ScreenControlState | null; onState: (state: ScreenControlState) => void }) {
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
  return <Card key={view.id} state={state} view={view} onState={onState} onDismiss={() => dismiss(view.id)} />
}

function Card({ state, view, onState, onDismiss }: { state: ScreenControlState; view: ScreenControlView; onState: (state: ScreenControlState) => void; onDismiss: () => void }) {
  const [isOpen, setIsOpen] = useState(false)
  const [isStopping, setIsStopping] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const isActive = view.kind === 'active'
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), isActive ? 1000 : 30_000)
    return () => clearInterval(timer)
  }, [isActive])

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
  return (
    <section className={`screen-control ${view.kind}${isOpen ? ' open' : ''}`} aria-label="PC control">
      <div className="screen-control-head">
        <span className="screen-control-icon">
          <ScreenControlIcon />
        </span>
        <div className="screen-control-title">
          <strong>{view.title}</strong>
          <span className="screen-control-time">{time}</span>
        </div>
        {!isActive && (
          <button type="button" className="modal-close" onClick={onDismiss} title="Close" aria-label="Close">
            ×
          </button>
        )}
      </div>
      <div className="screen-control-body">
        <div className="screen-control-goal">{view.goal}</div>
        <div className="screen-control-now" role="status">
          {view.message && <div className={`screen-control-message${view.isError ? ' error' : ''}`}>{view.message}</div>}
          {view.main && (
            <div className="screen-control-main">
              {view.main.label && <span className="screen-control-label">{view.main.label}</span>}
              {view.main.text}
            </div>
          )}
        </div>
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
    </section>
  )
}
