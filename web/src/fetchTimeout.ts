/**
 * fetch 시간 제한. 브라우저 fetch 는 끊긴 TCP 위에서 수 분 동안 안 끝날 수 있고, 그동안 연결 칸(HTTP/1.1 은 주소당 6개)을 붙들어
 * 다음 요청이 줄을 선다 (폰 앱을 뒤로 보냈다 돌아올 때). 대화 받기·상태 표시줄 폴링에 건다
 */

export const FETCH_TIMEOUT_MS = 12_000

/** ms 뒤 또는 parent 가 끊으면 끊기는 signal. 끝나면 clear 로 시계를 지운다 (AbortSignal.any 는 오래된 WebView 에 없어 직접 잇는다) */
export function timeoutSignal(ms: number, parent?: AbortSignal): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), ms)
  const onParentAbort = () => controller.abort(parent?.reason)
  if (parent?.aborted) onParentAbort()
  else parent?.addEventListener('abort', onParentAbort, { once: true })
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onParentAbort)
    },
  }
}
