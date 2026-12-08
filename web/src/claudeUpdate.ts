import type { Session } from './types'
import { blockReason } from './modelSetting'

/**
 * 세션 패널 머리 아래 "새 Claude Code 가 설치됨 · 다시 띄우라" 한 줄 (App.tsx). 서버가 근무 중이고 옛 버전일 때만 claudeUpdate 를 싣는다.
 * 웹 세션은 줄의 [Restart](POST /api/sessions/:id/restart, 모델 변경과 같은 --resume 재시작)로, 외부 세션은 그 터미널에서 다시 띄운다
 */
export function claudeUpdateNote(
  session: Pick<Session, 'kind' | 'attendance' | 'claudeUpdate'>,
): { text: string; title: string; canRestart: boolean } | null {
  const update = session.claudeUpdate
  if (!update || session.attendance !== 'present') return null
  const installed = `Claude Code ${update.installedVersion} installed`
  const running = `This session runs ${update.runningVersion}`
  if (session.kind === 'web') {
    return {
      text: `${installed} · Restart this session to use it`,
      title: `${running}. Restart resumes it on the installed version`,
      canRestart: true,
    }
  }
  return { text: `${installed} · Restart it in its terminal to use it`, title: running, canRestart: false }
}

/** 상태 표시줄 "Claude update N" 창의 한 줄: 지금 재시작할 수 있는지, 아니면 그 이유 */
export interface ClaudeUpdateRow {
  sessionId: string
  runningVersion: string
  installedVersion: string
  /** 웹 세션이고 막는 이유가 없다 */
  canRestart: boolean
  /** 재시작할 수 없는 이유 (외부 세션·작업 중 등). 할 수 있으면 null */
  reason: string | null
}

/**
 * 옛 버전으로 도는 근무 세션들 (세션 패널 한 줄과 같은 claudeUpdateNote 판정). 순서는 목록 그대로.
 * 웹 세션의 막는 이유는 한 세션 [Restart] 와 같은 blockReason 이고, 외부 세션은 관찰만이라 터미널에서 다시 띄우라고 한다
 */
export function claudeUpdateRows(
  sessions: (Pick<Session, 'id' | 'kind' | 'attendance' | 'claudeUpdate'> & Parameters<typeof blockReason>[0])[],
  queuedSessionId: string | null,
): ClaudeUpdateRow[] {
  return sessions.flatMap((session) => {
    const note = claudeUpdateNote(session)
    if (!note || !session.claudeUpdate) return []
    const reason = note.canRestart ? blockReason(session, queuedSessionId === session.id) : 'Restart it in its terminal'
    return [
      {
        sessionId: session.id,
        runningVersion: session.claudeUpdate.runningVersion,
        installedVersion: session.claudeUpdate.installedVersion,
        canRestart: reason === null,
        reason,
      },
    ]
  })
}
