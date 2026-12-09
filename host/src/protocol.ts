export const PIPE_PATH = '\\\\.\\pipe\\pray-host'
/** 옛 이름(jk-corp) 호스트의 pipe. 새 호스트·트레이는 여기에 붙으면 뜨지 않는다 (옛 호스트와 같은 웹 세션을 두 번 resume 하지 않게) */
export const LEGACY_PIPE_PATH = '\\\\.\\pipe\\jk-corp-host'

export interface HostSession {
  sessionId: string
  cwd: string
  pid: number
  /** 띄울 때 넘긴 세션 ID (자식 env PRAY_SESSION = mod 가 보내는 키). `/clear` 로 sessionId 가 바뀌어도 그대로다. 옛 호스트는 없다 */
  launchId?: string
}

export type ClientMessage =
  | { type: 'list' }
  | { type: 'spawn'; sessionId: string; cwd: string; prompt?: string; resume?: boolean; extraArgs?: string[] }
  | { type: 'attach'; sessionId: string }
  | { type: 'input'; sessionId: string; data: string }
  | { type: 'resize'; sessionId: string; cols: number; rows: number }
  /** isReleased = 팀장이 정리한 팀원 (team_dismiss). 퇴근 이유가 dismissed 대신 released 가 된다 */
  | { type: 'kill'; sessionId: string; isReleased?: boolean }
  /** 퇴근 기록의 cwd·extraArgs 그대로 --resume 하고 기록을 webSessions 로 되돌린다 (다시 출근) */
  | { type: 'resume'; sessionId: string }
  /**
   * 근무 중인 웹 세션을 extraArgs 를 바꿔 다시 띄운다 (모델·effort 바꾸기): webSessions 기록을 바꾸고 claude 를 끈 뒤
   * 퇴근으로 옮기지 않고 바로 --resume 한다. 프로세스·기록이 없으면 error 만 보내고 아무것도 바꾸지 않는다.
   * isShellReapOff 를 주면 shell 거두기 끄기(env CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1)도 그 값으로 바꾸고, 빼면 지금 값 그대로 (옛 호스트는 무시한다)
   */
  | { type: 'restart-session'; sessionId: string; extraArgs: string[]; isShellReapOff?: boolean }
  /** 퇴근 기록과 그 세션 이름을 지운다 */
  | { type: 'forget'; sessionId: string }
  /** 호스트 스스로 종료 (0 이 아닌 코드). 트레이 앱이 3초 뒤 새 코드로 다시 띄운다 */
  | { type: 'restart' }

export type HostMessage =
  /** startedAt = 호스트 프로세스 시작 시각(ms). 서버가 "호스트 시작 뒤 코드가 바뀌었다" 판정에 쓴다 (sourceStatus.ts). 옛 호스트는 없다 */
  | { type: 'sessions'; sessions: HostSession[]; startedAt?: number }
  | { type: 'snapshot'; sessionId: string; data: string }
  | { type: 'output'; sessionId: string; data: string }
  | { type: 'exit'; sessionId: string; exitCode: number }
  /** `/clear` 로 그 프로세스의 세션 ID 가 바뀌었다. hq.json 은 호스트가 이미 바꿨다 (renameSessionId). 뒤이어 sessions 가 온다 */
  | { type: 'rename'; from: string; to: string }
  | { type: 'error'; sessionId?: string; message: string }

export function encode(message: ClientMessage | HostMessage): string {
  return JSON.stringify(message) + '\n'
}

/** 줄 단위 JSON 프레이밍. 불완전한 마지막 줄은 다음 chunk 까지 보관한다. */
export class LineDecoder {
  private rest = ''

  push(chunk: string): unknown[] {
    this.rest += chunk
    const lines = this.rest.split('\n')
    this.rest = lines.pop() ?? ''
    const messages: unknown[] = []
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        messages.push(JSON.parse(line))
      } catch {
        continue
      }
    }
    return messages
  }
}
