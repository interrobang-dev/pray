/**
 * 대기 메시지 지금 보내기 (CLI 의 Ctrl+X Ctrl+S, 키바인딩 액션 chat:sendNow) 의 키와 결말 판정 (순수 함수).
 * 실측 (Claude Code 2.1.339, Haiku, node-pty + 기록 서버):
 * - 작업 중 대기 말풍선 아래 힌트가 "Queued · ctrl+x ctrl+s to send now" 다. Ctrl+X 다음 Enter 는 보통 Enter(대기열에 넣기)였다
 * - 대기 메시지가 있을 때 Ctrl+X Ctrl+S: 도는 Bash 가 있으면 그것을 백그라운드로 넘기고(도구 결과 "Command was moved to the background
 *   … so that a message that arrived while it was running can reach you; it was not interrupted.", toolUseResult.backgroundedToDeliverMessage)
 *   대기 메시지를 바로 그 차례에 넣는다 (remove absorbed_mid_turn + queued_command 첨부, 약 0.8초). 끝나지 않은 도구를 기다리지 않는다
 * - 글을 쓰는 중이면 쓰던 응답을 그 자리에서 자르고(중지 줄 없음, 앞 차례 Stop 훅 없음) dequeue + 보통 user 줄로 다음 차례를 시작한다
 * - 대기 메시지가 여럿이면 전부 한 번에 간다 (하나만 고를 수 없다)
 * - 입력칸에 쓴 글이 있으면 그 글을 대기열에 넣고(UserPromptSubmit 훅) 바로 지금 보내기까지 한다 (= Enter 뒤 Ctrl+X Ctrl+S)
 * - 빈 입력칸·대기 없음이면 아무 일도 없다. 쉬는 중에 쓴 글이면 보통 보내기와 같다
 * - 두 키를 한 번에 써도(`\x18\x13`) 된다. 지금 보내기에 오는 훅은 없다 (UserPromptSubmit 은 대기열에 넣을 때 이미 왔다)
 */

/** Ctrl+X Ctrl+S (chord). 한 번에 써도 된다 (실측) */
export const SEND_NOW_KEYS = '\x18\x13'

function parseLine(line: string): Record<string, unknown> | null {
  if (!line.trim()) return null
  try {
    return JSON.parse(line) as Record<string, unknown>
  } catch {
    return null
  }
}

export type SendNowJudgement = 'sent' | 'unknown'

/**
 * 키를 보낸 뒤(fromLine 부터) jsonl 에 대기 메시지를 받아들인 기록이 있는지: 차례 중간에 받으면 remove absorbed_mid_turn,
 * 쓰던 글을 자르고 받으면 dequeue. 대기 취소의 popAll·다른 remove(취소)는 받아들인 것이 아니다
 */
export function judgeSendNow(jsonl: string, fromLine: number): SendNowJudgement {
  for (const line of jsonl.split('\n').slice(fromLine)) {
    const record = parseLine(line)
    if (!record || record.type !== 'queue-operation') continue
    if (record.operation === 'dequeue') return 'sent'
    if (record.operation === 'remove' && record.reason === 'absorbed_mid_turn') return 'sent'
  }
  return 'unknown'
}
