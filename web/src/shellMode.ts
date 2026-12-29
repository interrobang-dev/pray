/** Claude Code 셸 모드(`!` 로 시작하는 입력. 명령을 바로 실행한다)의 화면 쪽 순수 함수. 실측·규칙은 server/src/shellMode.ts */

/** 보낼 글(앞뒤 공백을 뗀 것)이 셸 모드인지. `!` 만 있어도 true — 입력 상자 표시용 */
export function isShellMode(text: string): boolean {
  return text.startsWith('!')
}

/** 실행할 명령이 있는지. `!` 만 보내면 터미널 입력칸이 셸 모드로 남아 다음 글이 명령으로 실행되므로 보내지 않는다 */
export function hasShellCommand(text: string): boolean {
  return isShellMode(text) && text.slice(1).trim() !== ''
}

/** 접지 않고 보이는 출력의 최대 줄 수·글자 수 */
export const SHELL_OUTPUT_LINES = 10
export const SHELL_OUTPUT_CHARS = 1_000

/** 출력이 길면 접힌 줄에 쓸 제목 "Output · 300 lines", 그대로 보일 만큼 짧으면 null */
export function shellOutputTitle(output: string): string | null {
  const count = output.split('\n').length
  if (count <= SHELL_OUTPUT_LINES && output.length <= SHELL_OUTPUT_CHARS) return null
  return `Output · ${count} ${count === 1 ? 'line' : 'lines'}`
}
