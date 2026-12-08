import type { Session } from './types'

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
