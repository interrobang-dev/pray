import { useEffect, useRef } from 'react'
import { FETCH_TIMEOUT_MS, timeoutSignal } from './fetchTimeout'

/** load 에 넘기는 것: fetch 에 걸 signal(시간 제한·그만둠)과 결과를 버려야 하는지 (그만둔 뒤면 state 를 건드리지 않는다) */
export interface PollRequest {
  signal: AbortSignal
  isStopped: () => boolean
}

/**
 * 상태 표시줄 폴링: 바로 한 번 받고, 앞 요청이 끝난 뒤 intervalMs 를 쉬고 다음을 받는다 (끊긴 연결 위에 요청이 쌓이지 않게).
 * 요청마다 FETCH_TIMEOUT_MS 시간 제한. wake 가 바뀌면(화면이 앞으로 돌아옴) 하던 것을 끊고 바로 다시 받는다.
 * load 는 스스로 오류를 잡는다 (던지면 다음 회차가 없다)
 */
export function usePoll(load: (request: PollRequest) => Promise<void>, intervalMs: number, wake: number): void {
  const loadRef = useRef(load)
  loadRef.current = load
  useEffect(() => {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function run() {
      const timeout = timeoutSignal(FETCH_TIMEOUT_MS, stop.signal)
      try {
        await loadRef.current({ signal: timeout.signal, isStopped: () => stop.signal.aborted })
      } finally {
        timeout.clear()
      }
      if (!stop.signal.aborted) timer = setTimeout(() => void run(), intervalMs)
    }
    void run()
    return () => {
      stop.abort()
      clearTimeout(timer)
    }
  }, [intervalMs, wake])
}
