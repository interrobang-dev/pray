import { copyText } from './copyText'
import { alertDialog } from './Dialog'
import { apiUrl } from './workspaceApi'

/** 세션 cwd 파일 동작 (Files 탭 위 막대·트리 메뉴, 대화 속 링크 메뉴가 같이 쓴다) */

/** 서버가 이 PC 의 클립보드에 그 파일을 넣는다 (탐색기 Ctrl+C 와 같은 파일 목록). 실패하면 서버 문구를 창으로 보이고 false */
export async function copyFileToClipboard(sessionId: string, path: string): Promise<boolean> {
  let response: Response
  try {
    response = await fetch(apiUrl(sessionId, 'file/copy', { path }), { method: 'POST' })
  } catch {
    await alertDialog("Couldn't copy the file: network error", { title: 'Copy failed' })
    return false
  }
  if (response.ok) return true
  const body = (await response.json().catch(() => null)) as { message?: string } | null
  // 재시작 전 옛 서버는 이 경로가 없어 JSON 이 아닌 404 다
  const reason = body?.message ?? (response.status === 404 ? 'the server needs a restart to support this' : `HTTP ${response.status}`)
  await alertDialog(`Couldn't copy the file: ${reason}`, { title: 'Copy failed' })
  return false
}

/** 클립보드에 글을 넣고, 못 넣으면 그 글을 알림 창으로 보인다 (트리 메뉴는 ✓·✕ 를 보일 버튼이 없다) */
export async function copyOrAlert(text: string): Promise<void> {
  if (!(await copyText(text))) await alertDialog(`Couldn't copy:
${text}`, { title: 'Copy failed' })
}

/** 서버가 이 PC 의 탐색기를 그 파일을 고른 채 연다. 실패하면 서버 문구를 창으로 보인다 */
export async function revealInExplorer(sessionId: string, path: string): Promise<void> {
  let response: Response
  try {
    response = await fetch(apiUrl(sessionId, 'file/reveal', { path }), { method: 'POST' })
  } catch {
    await alertDialog("Couldn't open the folder: network error", { title: 'Show in folder' })
    return
  }
  if (response.ok) return
  const body = (await response.json().catch(() => null)) as { message?: string } | null
  // 재시작 전 옛 서버는 이 경로가 없어 JSON 이 아닌 404 다
  const reason = body?.message ?? (response.status === 404 ? 'the server needs a restart to support this' : `HTTP ${response.status}`)
  await alertDialog(`Couldn't open the folder: ${reason}`, { title: 'Show in folder' })
}
