import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { StopButton } from './AssistantCard'
import { CallCaptions, CallNote, CallStage, MuteButton, useCallView, Wave } from './LiveCall'
import { Modal } from './Modal'
import { screenControlView, type ScreenControlState } from './screenControl'
import { ScreenStage, screenHint, usePoint } from './ScreenControlCard'
import { useScreenFrame } from './screenFrame'
import { isScreenShared } from './screenFull'
import type { AssistantLive } from './useAssistantLive'

interface Props {
  live: AssistantLive
  control: ScreenControlState
  onControl: (state: ScreenControlState) => void
  name: string
  onClose: () => void
}

/** 폰의 PC 화면 전체보기: 화면 가득한 PC 화면 위에 통화 팝업과 버튼. 규칙 → .claude/rules/live-call.md "전체보기" */
export function ScreenFullView({ live, control, onControl, name, onClose }: Props) {
  const { frame, cursor, isStalled } = useScreenFrame(true, true)
  const { point, setPoint } = usePoint(control, onControl)
  const call = useCallView(live)
  const view = screenControlView(control, null)
  const note = view?.kind === 'active' ? (view.main?.text ?? null) : null

  // 되는 브라우저에서만 가로로 돌린다 (안드로이드 WebView·아이폰은 없거나 거절한다 — 사람이 폰을 돌린다)
  useEffect(() => {
    const orientation = window.screen.orientation as (ScreenOrientation & { lock?: (kind: 'landscape') => Promise<void> }) | undefined
    try {
      orientation?.lock?.('landscape').catch(() => undefined)
    } catch {
      // 거절이면 그대로 둔다
    }
    return () => {
      try {
        orientation?.unlock?.()
      } catch {
        // 잠근 적이 없다
      }
    }
  }, [])

  return createPortal(
    <Modal title={`${name} · PC screen`} onClose={onClose} className="screen-full" hasCloseButton={false}>
      {frame ? (
        <ScreenStage frame={frame} cursor={cursor} point={point} onPoint={setPoint} />
      ) : (
        <div className="screen-full-empty" role="status">
          {isStalled ? "Couldn't load the screen" : 'Loading screen…'}
        </div>
      )}
      <div className="screen-full-talk">
        {live.isOn && (
          <div className="live-call-head">
            <CallStage view={call} />
            <Wave mode={call.stage.wave} levelRef={live.listen.levelRef} />
          </div>
        )}
        {live.isOn && <CallCaptions live={live} view={call} name={name} isBrief />}
        <CallNote live={live} />
        {frame && <span className="screen-viewer-note">{screenHint({ isStalled, point, name, note })}</span>}
      </div>
      <div className="screen-full-buttons">
        <button type="button" className="live-call-button screen-full-close" onClick={onClose} title="Close" aria-label="Close">
          ×
        </button>
        {live.isOn && <MuteButton live={live} />}
        <StopButton live={live} isControlling={isScreenShared(control)} onControl={onControl} keepsMode />
      </div>
    </Modal>,
    document.body,
  )
}
