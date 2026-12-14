/**
 * 전역 SSE(`/api/events`) 를 언제 새로 열지 (App.tsx). 순수 함수만.
 * 끊긴 TCP 위의 EventSource 는 RST 가 안 오면 OPEN 그대로라 화면이 멈춘 줄 모른다 (폰 앱을 뒤로 보냈다 돌아올 때).
 * 그래서 ① 앞으로 돌아오면 새로 열고 ② 서버가 15초마다 보내는 `ping` 이벤트가 끊기면 새로 연다.
 * ②는 이 연결에서 ping 을 한 번이라도 받은 뒤에만 켠다 — ping 을 안 보내는 옛 서버에 붙으면 조용한 동안 계속 다시 열게 되므로
 */

/** 이만큼 아무 이벤트도 없으면 죽은 연결로 본다 (서버 ping 15초의 세 배) */
export const STREAM_SILENCE_MS = 45_000
/** 조용한지 보는 간격 */
export const STREAM_CHECK_MS = 5_000

/** 연결 하나의 감시 상태. 새 연결마다 새로 만든다 */
export interface StreamWatch {
  /** 이 연결에서 ping 이벤트를 받았나 (받은 뒤에만 조용함을 본다) */
  hasPing: boolean
  /** 마지막으로 무엇이든 받은 시각 (연 시각부터) */
  lastEventAt: number
}

export function freshWatch(now: number): StreamWatch {
  return { hasPing: false, lastEventAt: now }
}

/** 이벤트를 받음 (ping 이면 감시를 켠다) */
export function noteStreamEvent(watch: StreamWatch, now: number, isPing: boolean): StreamWatch {
  return { hasPing: watch.hasPing || isPing, lastEventAt: now }
}

/** 죽은 연결로 보고 새로 열어야 하나 */
export function isStreamSilent(watch: StreamWatch, now: number): boolean {
  return watch.hasPing && now - watch.lastEventAt > STREAM_SILENCE_MS
}

/**
 * 화면이 앞으로 돌아온 이벤트인가: 보이게 됨(visibilitychange → visible)·bfcache 에서 되살아남(pageshow persisted)·네트워크가 돌아옴(online).
 * 첫 로딩의 pageshow(persisted false)는 아니다
 */
export function isComeBack(type: string, visibilityState: string, isPersisted: boolean): boolean {
  if (type === 'visibilitychange') return visibilityState === 'visible'
  if (type === 'pageshow') return isPersisted
  return type === 'online'
}
