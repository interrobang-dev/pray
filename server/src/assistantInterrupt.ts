/**
 * 비서 끊기(카드의 Interrupt)의 순수 부분. 규칙 → .claude/rules/live-call.md "끊기"
 * 멈추는 일은 기존 웹 중지 라우트(Esc 한 번)가 한다. 대기 메시지가 있으면 Claude Code 가 그 글로 바로 다음 차례를 시작하므로(continued)
 * 멈출 때까지 같은 중지를 되풀이한다 — 그래야 끊은 뒤 새로 한 말이 앞서 쌓인 말보다 먼저 처리된다
 */

/** 되풀이 상한 (대기 글은 보통 한꺼번에 꺼내져 두 번이면 멈춘다) */
export const MAX_INTERRUPTS = 5
/** 이어진 차례가 입력을 받을 때까지 */
export const NEXT_INTERRUPT_MS = 300

export interface RouteResult {
  status: number
  body: Record<string, unknown>
}

/** 멈췄거나(stopped·restored) 더 할 수 없을 때(거절·unknown)까지 중지를 되풀이하고 마지막 결과를 준다 */
export async function interruptUntilStopped(interrupt: () => Promise<RouteResult>, sleep: (ms: number) => Promise<void>): Promise<RouteResult> {
  let result = await interrupt()
  for (let count = 1; count < MAX_INTERRUPTS && result.status === 200 && result.body.outcome === 'continued'; count++) {
    await sleep(NEXT_INTERRUPT_MS)
    result = await interrupt()
  }
  return result
}

/** 끊은 뒤 사람의 첫 말에 한 번 붙는 글 (claude 가 읽는다). 이미 떠 있는 비서에게도 닿게 지침이 아니라 훅 응답으로 준다 */
export const INTERRUPTED_NOTE =
  '사람이 방금 네 일을 끊었다(Interrupt). 끊기 전에 하던 일, 대기하던 말, 확인을 기다리던 일은 모두 취소됐다. 이번 말을 새 지시로 보고 그것만 해라. 사람이 다시 시키지 않으면 앞의 일을 이어 하지 마라. 앞의 확인 ID 는 쓸 수 없고, 끝난 PC 조작을 다시 하려면 시작 도구부터 다시 불러라.'
