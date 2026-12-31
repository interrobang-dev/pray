import { useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { StopButton } from './AssistantCard'
import { composerRows } from './composerText'
import { CallCaptions, CallNote, CallStage, CaptionList, LiveButton, MuteButton, useCallView, Wave } from './LiveCall'
import { Modal } from './Modal'
import { screenControlView, type ScreenControlState } from './screenControl'
import { ScreenStage, screenHint, usePoint } from './ScreenControlCard'
import { useScreenFrame } from './screenFrame'
import { isScreenShared, typedTalk, useAreaAboveKeyboard } from './screenFull'
import type { AssistantLive } from './useAssistantLive'

interface Props {
  live: AssistantLive
  control: ScreenControlState
  onControl: (state: ScreenControlState) => void
  name: string
  onClose: () => void
}

/** 입력칸이 자라는 최대 줄 수 (style.css .screen-full-input 의 max-height 와 같이) */
const MAX_ROWS = 3

/** 글로 시키는 입력칸 (Live 가 꺼져 있을 때). 쓰던 글은 Live 를 켰다 꺼도 남게 부모가 든다 */
function TypeBar({ live, name, draft, onDraft }: { live: AssistantLive; name: string; draft: string; onDraft: (change: (draft: string) => string) => void }) {
  const text = draft.trim()

  async function submit(input: HTMLTextAreaElement | null) {
    if (!text) return
    onDraft(() => '')
    if (await live.sendText(text)) {
      // 키보드를 내려 화면이 다시 크게 보이게
      input?.blur()
      return
    }
    // 못 보낸 글은 돌려놓는다 (그 사이 새로 쓴 글이 있으면 그대로)
    onDraft((current) => current || text)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit(event.currentTarget)
  }

  return (
    <form
      className="btw-input screen-full-input"
      onSubmit={(event) => {
        event.preventDefault()
        void submit(event.currentTarget.querySelector('textarea'))
      }}
    >
      <textarea
        value={draft}
        onChange={(event) => {
          const { value } = event.target
          onDraft(() => value)
        }}
        onKeyDown={onKeyDown}
        placeholder={`Tell ${name} what to do`}
        aria-label={`Tell ${name} what to do`}
        enterKeyHint="send"
        rows={composerRows(draft, MAX_ROWS)}
      />
      <button type="submit" className="btw-send" disabled={!text} aria-label="Send" title="Send (Enter)">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M3 3.5 21.5 12 3 20.5 3 13.6 14 12 3 10.4Z" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      </button>
    </form>
  )
}

/** 폰의 PC 화면 전체보기: 화면 가득한 PC 화면 위에 대화 팝업과 버튼, Live 가 꺼져 있으면 아래에 글 입력칸. 규칙 → .claude/rules/live-call.md "전체보기" */
export function ScreenFullView({ live, control, onControl, name, onClose }: Props) {
  const { frame, cursor, isStalled } = useScreenFrame(true, true)
  const { point, setPoint } = usePoint(control, onControl)
  const call = useCallView(live)
  const area = useAreaAboveKeyboard()
  const [draft, setDraft] = useState('')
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

  const areaStyle = area ? ({ '--screen-full-height': `${area.height}px`, '--screen-full-top': `${area.top}px` } as CSSProperties) : undefined
  return createPortal(
    <div style={areaStyle}>
      <Modal title={`${name} · PC screen`} onClose={onClose} className="screen-full" hasCloseButton={false}>
        <div className="screen-full-main">
          {frame ? (
            <ScreenStage frame={frame} cursor={cursor} point={point} onPoint={setPoint} />
          ) : (
            <div className="screen-full-empty" role="status">
              {isStalled ? "Couldn't load the screen" : 'Loading screen…'}
            </div>
          )}
          <div className={`screen-full-talk${live.isOn ? '' : ' typed'}`}>
            {live.isOn && (
              <div className="live-call-head">
                <CallStage view={call} />
                <Wave mode={call.stage.wave} levelRef={live.listen.levelRef} />
              </div>
            )}
            {live.isOn ? <CallCaptions live={live} view={call} name={name} isBrief /> : <CaptionList lines={typedTalk(view)} name={name} />}
            <CallNote live={live} />
            {frame && <span className="screen-viewer-note">{screenHint({ isStalled, point, name, note })}</span>}
          </div>
        </div>
        {!live.isOn && <TypeBar live={live} name={name} draft={draft} onDraft={setDraft} />}
        <div className="screen-full-buttons">
          <button type="button" className="live-call-button screen-full-close" onClick={onClose} title="Close" aria-label="Close">
            ×
          </button>
          <LiveButton live={live} />
          {live.isOn && <MuteButton live={live} />}
          <StopButton live={live} isControlling={isScreenShared(control)} onControl={onControl} keepsMode />
        </div>
      </Modal>
    </div>,
    document.body,
  )
}
