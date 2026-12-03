/**
 * 세션 입력(터미널 키 입력 API)으로 글 보내기와 그 줄 세우기 — 대화 탭 보내기·곁가지 질문·앱 전체 Live 가 같은 줄을 쓴다.
 * 줄이 하나여야 Live 가 보낸 글과 대화 탭에서 친 글의 쓰기·Enter 가 섞이지 않는다 (→ queue-interrupt.md "보내기의 함정")
 */

/** 글을 쓰고 Enter 를 보내기까지의 간격 (짧으면 claude 가 한 read 로 받아 \r 이 줄바꿈이 된다) */
export const SUBMIT_ENTER_DELAY_MS = 300

let queue: Promise<void> = Promise.resolve()

/** 앞의 보내기(Enter 까지)가 끝난 뒤 run 을 돌린다. run 의 실패는 줄을 막지 않는다 */
export function enqueueInput(run: () => Promise<void>): Promise<void> {
  const next = queue.then(run)
  queue = next.catch(() => undefined)
  return next
}

/** 키 입력 한 번 (`POST /api/sessions/:id/input`) */
export function postInput(sessionId: string, data: string): Promise<Response> {
  return fetch(`/api/sessions/${sessionId}/input`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  })
}

/**
 * 줄에 세워 글 전체를 한 번에 쓰고 300ms 뒤 Enter. 돌기 직전 `isStillTarget` 이 false 면 보내지 않는다 (줄을 기다리는 사이 대상이 바뀜).
 * 결과: null = 보냄, 아니면 화면에 보일 실패 문구 (영어)
 */
export function submitInput(sessionId: string, text: string, isStillTarget: () => boolean = () => true): Promise<string | null> {
  let result: string | null = null
  return enqueueInput(async () => {
    if (!isStillTarget()) {
      result = 'Not sent: the assistant changed'
      return
    }
    try {
      const response = await postInput(sessionId, text)
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          message?: unknown
        } | null
        result = typeof body?.message === 'string' ? body.message : `HTTP ${response.status}`
        return
      }
      await new Promise((resolve) => setTimeout(resolve, SUBMIT_ENTER_DELAY_MS))
      const enter = await postInput(sessionId, '\r')
      if (!enter.ok) result = `Enter failed (HTTP ${enter.status})`
    } catch {
      result = 'Network error'
    }
  }).then(() => result)
}
