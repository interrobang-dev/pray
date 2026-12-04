import { useEffect, useState } from 'react'
import { showDoneAt, showStageAt, type LiveShow } from './liveShow'

/**
 * 비서 보내기 연출: 대화 탭 입력칸 자리에 비서가 글을 한 글자씩 치는 모습 (규칙 → .claude/rules/live-call.md).
 * 보이기만 한다 — 입력칸의 글(사람이 쓰던 것)은 건드리지 않고 그 위를 덮었다가 거둔다. 실제 보내기는 서버가 한다
 */
export function LiveTyping({ show }: { show: LiveShow }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (current >= showDoneAt(show)) clearInterval(timer)
    }, 40)
    return () => clearInterval(timer)
  }, [show])
  const { stage, typed } = showStageAt(show, now)
  if (stage === 'done' || stage === 'opening') return null
  return (
    <div className={`live-typing ${stage}`} role="status" aria-label={`${show.fromName} is typing to ${show.targetName}`}>
      <span className="live-typing-label">{stage === 'sending' ? `${show.fromName} · Sending…` : `${show.fromName} is typing`}</span>
      <span className="live-typing-text">
        {typed}
        {stage === 'typing' && <span className="live-typing-caret" aria-hidden="true" />}
      </span>
    </div>
  )
}
