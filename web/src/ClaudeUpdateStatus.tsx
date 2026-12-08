import { useEffect, useRef, useState } from 'react'
import type { ClaudeUpdateRow } from './claudeUpdate'
import { useDismiss } from './Shells'

/**
 * 상태 표시줄 "Claude update N" (옛 Claude Code 로 도는 근무 세션이 있을 때만): 누르면 위로 세션마다 이름·지금 버전·재시작할 수 있는지 창.
 * [Restart N] 은 지금 재시작할 수 있는 웹 세션만 한 세션씩 차례로 재시작한다 (Lead models 창처럼 기존 POST /restart 를 차례로).
 * 막힌 세션은 건너뛰고 이유를 그 줄에 둔다. 서버 409 문구는 그 줄에 빨갛게
 */
export function ClaudeUpdateStatus({
  rows,
  nameOf,
  restartingIds,
  onRestart,
}: {
  rows: ClaudeUpdateRow[]
  nameOf: (sessionId: string) => string
  restartingIds: ReadonlySet<string>
  /** 한 세션 재시작. 받아들여지면 null, 아니면 화면에 보일 문구 */
  onRestart: (sessionId: string) => Promise<string | null>
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map())
  const rootRef = useRef<HTMLSpanElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const isShown = isOpen && rows.length > 0
  useDismiss(isShown && !isSending, rootRef, toggleRef, setIsOpen)

  // 모두 새 버전이 되면 닫는다 (다시 생겼을 때 저절로 열리지 않게)
  useEffect(() => {
    if (rows.length === 0) setIsOpen(false)
  }, [rows.length])

  if (rows.length === 0) return null
  const targets = rows.filter((row) => row.canRestart && !restartingIds.has(row.sessionId))

  async function restartAll() {
    setIsSending(true)
    setErrors(new Map())
    // 호스트가 claude 를 끄고 다시 띄우는 일이 몰리지 않게 한 세션씩
    for (const row of targets) {
      const error = await onRestart(row.sessionId)
      if (error !== null) setErrors((previous) => new Map(previous).set(row.sessionId, error))
    }
    setIsSending(false)
  }

  return (
    <span className="claude-update-status" ref={rootRef}>
      <button
        ref={toggleRef}
        className="claude-update-toggle"
        onClick={() => setIsOpen((previous) => !previous)}
        aria-expanded={isShown}
        aria-controls="claude-update-popover"
        title="Sessions running an older Claude Code"
      >
        Claude update <b>{rows.length}</b>
      </button>
      {isShown && (
        <div id="claude-update-popover" className="claude-update-popover" role="dialog" aria-label="Claude Code update">
          <div className="claude-update-popover-head">Claude Code {rows[0].installedVersion} installed</div>
          {rows.map((row) => {
            const error = errors.get(row.sessionId)
            const isRestarting = restartingIds.has(row.sessionId)
            const state = isRestarting ? 'Restarting…' : (error ?? row.reason ?? 'Ready')
            return (
              <div key={row.sessionId} className="claude-update-row">
                <span className="claude-update-name" title={nameOf(row.sessionId)}>
                  {nameOf(row.sessionId)}
                </span>
                <span className="claude-update-version">{row.runningVersion}</span>
                <span
                  className={['claude-update-state', error && !isRestarting ? 'is-error' : '', row.canRestart || isRestarting ? '' : 'is-blocked'].join(' ')}
                  title={state}
                >
                  {state}
                </span>
              </div>
            )
          })}
          <div className="claude-update-popover-foot">
            <span className="claude-update-note">Busy sessions are skipped</span>
            <button type="button" className="primary" onClick={() => void restartAll()} disabled={isSending || targets.length === 0}>
              {isSending ? 'Restarting…' : `Restart ${targets.length}`}
            </button>
          </div>
        </div>
      )}
    </span>
  )
}
