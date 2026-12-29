import { instructionKey } from './messages.js'

/**
 * Claude Code 셸 모드 (`!` 로 시작하는 입력)의 서버 쪽 순수 함수·저장소. 실측 (Claude Code 2.1.358, Haiku, node-pty + mod 사본 + 기록 서버):
 * - 글 전체를 한 번에 쓰고 300ms 뒤 Enter 하는 지금 보내기 그대로 셸 모드로 돈다 (여러 줄·5,000자도. 앞에 공백이 있으면 보통 프롬프트)
 * - UserPromptSubmit 훅이 오지 않는다. 끝나면 claude 가 출력에 답하고 Stop 이 온다. 설정 `respondToBashCommands: false` 면 답도 Stop 도 없다
 * - jsonl 의 `<bash-input>`·`<bash-stdout>` 줄은 명령이 끝나야 한꺼번에 적힌다. 도는 동안은 pid 기록의 status 만 busy 다
 * - 도는 중 Esc 는 jsonl·훅 없이 명령을 멈추고 명령 글을 `!` 없이 입력칸(셸 모드)에 되돌린다. mod 가 '' 로 비우면 셸 모드도 풀린다
 * - 작업 중에 보내면 대기열에 들어가 차례가 끝난 뒤 돈다. enqueue 의 글에는 `!` 가 없다. ↑ 는 같은 모드의 것만 꺼낸다
 */

/** 셸 모드로 실행될 글이면 `!` 를 뗀 명령, 아니면 null. 화면 web/src/shellMode.ts 와 같은 규칙 */
export function shellCommandOf(text: string): string | null {
  return text.startsWith('!') && text.slice(1).trim() ? text.slice(1) : null
}

/** 세션마다 기억하는 최근 명령 수 */
const MAX_COMMANDS = 20

/**
 * 대화 입력 상자가 보낸 셸 명령 (메모리에만). Claude Code 가 대기열 기록·입력칸에 되돌린 글에서 `!` 를 빼서, 보통 글과 가리려고 기억한다.
 * 서버를 재시작하면 잊어 그때 대기 중이던 명령은 `!` 없이 보인다
 */
export class ShellCommands {
  /** 글은 썼고 Enter 를 기다리는 명령 */
  private readonly typed = new Map<string, string>()
  private readonly sent = new Map<string, string[]>()

  /** /input 하나. 셸 명령을 쓴 뒤의 Enter 면 그 명령을 기억하고 true */
  onInput(sessionId: string, data: string): boolean {
    const typed = this.typed.get(sessionId)
    this.typed.delete(sessionId)
    if (data === '\r') {
      if (typed === undefined) return false
      this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), instructionKey(typed)].slice(-MAX_COMMANDS))
      return true
    }
    const command = shellCommandOf(data)
    if (command !== null) this.typed.set(sessionId, command)
    return false
  }

  /** `!` 가 빠진 글이 보낸 셸 명령이면 `!` 를 되돌린 글, 아니면 그대로 */
  restore(sessionId: string, text: string): string {
    return this.sent.get(sessionId)?.includes(instructionKey(text)) ? `!${text}` : text
  }

  delete(sessionId: string): void {
    this.typed.delete(sessionId)
    this.sent.delete(sessionId)
  }

  clear(): void {
    this.typed.clear()
    this.sent.clear()
  }
}
