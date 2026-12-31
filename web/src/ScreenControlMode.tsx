import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { alertDialog } from './Dialog'
import { modeTransition, parseScreenControl, type ModeTransition, type ScreenControlState, type ScreenPoint } from './screenControl'

/** PC 조작 모드: 켜고 끄는 버튼과 전환 효과·테두리 빛. 규칙 → .claude/rules/screen-control.md "웹 화면" */

/** 상태를 바꾸는 요청. 받은 상태를 바로 넣고(SSE 보다 먼저 올 수 있다) 돌려준다. 실패하면 알리고 null */
export async function postScreenControl(action: 'mode' | 'stop', onState: (state: ScreenControlState) => void): Promise<ScreenControlState | null> {
  const prefix = action === 'stop' ? "Couldn't stop" : "Couldn't turn on PC control"
  try {
    const response = await fetch(`/api/screen-control/${action}`, { method: 'POST' })
    const body = (await response.json().catch(() => ({}))) as { state?: unknown; message?: string }
    if (!response.ok) {
      // 켜기 거절은 서버 문구가 한 문장이라 그대로 보인다
      void alertDialog(action === 'mode' && body.message ? body.message : `${prefix}: ${body.message ?? `HTTP ${response.status}`}`)
      return null
    }
    const next = parseScreenControl(body.state)
    if (next) onState(next)
    return next
  } catch {
    void alertDialog(`${prefix}: Network error`)
    return null
  }
}

/** 화면에서 한 곳 짚기 (null 이면 지우기). 받은 상태를 준다. 실패하면 알리고 null */
export async function sendPoint(point: ScreenPoint | null): Promise<ScreenControlState | null> {
  const init = point ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(point) } : { method: 'DELETE' }
  let reason = 'Network error'
  try {
    const response = await fetch('/api/screen-control/point', init)
    const body = (await response.json().catch(() => ({}))) as { state?: unknown; message?: string }
    if (response.ok) return parseScreenControl(body.state)
    reason = body.message ?? `HTTP ${response.status}`
  } catch {
    // 아래에서 알린다
  }
  void alertDialog(`${point ? "Couldn't point" : "Couldn't clear the point"}: ${reason}`)
  return null
}

export interface ScreenControlMode {
  isOn: boolean
  isBusy: boolean
  toggle: () => void
}

/** 모드 버튼의 상태. 서버가 모드를 모르면(옛 서버) null — 버튼을 그리지 않는다 */
export function useScreenControlMode(state: ScreenControlState | null, onState: (state: ScreenControlState) => void): ScreenControlMode | null {
  const [isBusy, setIsBusy] = useState(false)
  const isOn = state?.isMode ?? null
  if (isOn === null) return null
  async function toggle() {
    setIsBusy(true)
    await postScreenControl(isOn ? 'stop' : 'mode', onState)
    setIsBusy(false)
  }
  return { isOn, isBusy, toggle: () => void toggle() }
}

/** 모드 버튼: 누르는 마우스 화살표 (모니터 그림은 Live 카드의 따라가기와 헷갈린다). 대화 입력 상자와 Live 통화 카드가 같이 쓴다 */
export function ScreenControlModeButton({ mode, className, size }: { mode: ScreenControlMode; className: string; size: number }) {
  return (
    <button type="button" className={className} disabled={mode.isBusy} onClick={mode.toggle} aria-pressed={mode.isOn} aria-label="PC control mode" title="PC control mode">
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="m9.5 9.5 11 4.2-4.9 1.9-1.9 4.9z" />
        <path d="M8 3v2.5M3 8h2.5M4.5 4.5l1.8 1.8M11.5 4.5l-1.3 1.3M4.5 11.5l1.3-1.3" />
      </svg>
    </button>
  )
}

/** 효과 길이 (style.css .sc-fx 의 animation 과 같이) */
const FX_MS: Record<ModeTransition, number> = { enter: 2100, exit: 1500 }
/** 켜기 효과에서 카드가 뜨는 때 */
const CARD_AT_MS = 1750
/** 움직임을 줄인 화면은 글자만 이만큼 보인다 */
const REDUCED_FX_MS = 1200

export interface ModeFx {
  kind: ModeTransition
  /** 효과마다 다른 값 (효과 층을 새로 그려 처음부터 돌린다) */
  id: number
  isCardWaiting: boolean
}

/**
 * 모드가 바뀌는 것을 본 때의 효과. 이 PC 화면(isLocal)은 늘 null — 트레이가 모니터 전체에 그린다.
 * 카드가 한 번 보였다 숨지 않게 그리기 전에(layout effect) 정한다
 */
export function useModeFx(state: ScreenControlState | null, isLocal: boolean): ModeFx | null {
  const [fx, setFx] = useState<ModeFx | null>(null)
  const prevRef = useRef<ScreenControlState | null>(null)
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([])
  useLayoutEffect(() => {
    const kind = isLocal ? null : modeTransition(prevRef.current, state)
    prevRef.current = state
    if (!kind) return
    timersRef.current.forEach(clearTimeout)
    const isReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    setFx((prev) => ({ kind, id: (prev?.id ?? 0) + 1, isCardWaiting: kind === 'enter' && !isReduced }))
    timersRef.current = [
      setTimeout(() => setFx((prev) => prev && { ...prev, isCardWaiting: false }), CARD_AT_MS),
      setTimeout(() => setFx(null), isReduced ? REDUCED_FX_MS : FX_MS[kind]),
    ]
  }, [state, isLocal])
  return fx
}

function Letters({ text }: { text: string }) {
  return (
    <div className="sc-fx-title">
      {[...text].map((letter, index) => (
        <span key={index} style={{ '--sc-index': index } as CSSProperties}>
          {letter === ' ' ? '\u00a0' : letter}
        </span>
      ))}
    </div>
  )
}

/** 조준 틀이 모이는 카드 자리: 화면 가장자리에서의 거리와, 화면 가운데에서 카드 가운데까지 */
function cardLock(): CSSProperties | null {
  const rect = document.querySelector('.screen-control')?.getBoundingClientRect()
  if (!rect) return null
  const { innerWidth, innerHeight } = window
  return {
    '--sc-lock': `${rect.top}px ${innerWidth - rect.right}px ${innerHeight - rect.bottom}px ${rect.left}px`,
    '--sc-tx': `${rect.left + rect.width / 2 - innerWidth / 2}px`,
    '--sc-ty': `${rect.top + rect.height / 2 - innerHeight / 2}px`,
  } as CSSProperties
}

/** 화면 전체의 전환 효과와 모드 중 테두리 빛. 누르는 것을 막지 않는다. 이 PC 화면에서는 App 이 그리지 않는다 */
export function ScreenControlFx({ state, fx, name, isCardExpanded }: { state: ScreenControlState | null; fx: ModeFx | null; name: string; isCardExpanded: boolean }) {
  const [lock, setLock] = useState<CSSProperties | null>(null)
  const isMode = state?.isMode === true
  const fxId = fx?.id ?? null
  // 끌 때는 카드가 이미 사라졌을 수 있어 모드 중에 잰 마지막 자리를 쓴다
  useLayoutEffect(() => {
    if (isMode) setLock((prev) => cardLock() ?? prev)
  }, [isMode, state, fxId, isCardExpanded])
  return (
    <>
      {(isMode || fx?.kind === 'exit') && <div className={`sc-edge${fx ? ` ${fx.kind}` : ''}`} aria-hidden="true" />}
      {fx && (
        <div key={fx.id} className={`sc-fx ${fx.kind}`} style={lock ?? undefined} aria-hidden="true">
          <div className="sc-fx-dim" />
          <div className="sc-fx-band">
            <div className="sc-fx-streak" />
          </div>
          <div className="sc-fx-text">
            <div className="sc-fx-tilt">
              <div className="sc-fx-sub">{fx.kind === 'enter' ? `${name.toUpperCase()} · PC CONTROL` : 'PC CONTROL OFF'}</div>
              <Letters text={fx.kind === 'enter' ? 'I HAVE CONTROL' : 'YOU HAVE CONTROL'} />
              {fx.kind === 'enter' && <div className="sc-fx-rule" />}
            </div>
          </div>
          <div className="sc-fx-frame">
            <i />
            <i />
            <i />
            <i />
          </div>
        </div>
      )}
    </>
  )
}
