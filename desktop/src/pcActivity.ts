/**
 * 서버에 알리는 이 PC 의 입력 상태 (`PUT /api/notifications/pc-activity`). 서버는 마지막 입력이 2분 안이고 잠기지 않았으면 폰 알림 스트림에 보내지 않는다 (server/src/pcActivity.ts).
 * main.ts 가 5초 상태 폴링마다 Electron `powerMonitor` 값으로 만들어 보낸다
 */

/** Electron `powerMonitor.getSystemIdleState()` 의 값 */
export type IdleState = 'active' | 'idle' | 'locked' | 'unknown'

export interface PcActivityReport {
  idleSeconds: number
  isLocked: boolean
}

/** 보낼 본문. 상태를 모르면(`unknown`) null — 보내지 않아 서버 신호가 오래되면 "모른다 = 폰에 보낸다" 가 된다 */
export function pcActivityReport(idleSeconds: number, idleState: IdleState): PcActivityReport | null {
  if (idleState === 'unknown' || !Number.isFinite(idleSeconds) || idleSeconds < 0) return null
  return { idleSeconds, isLocked: idleState === 'locked' }
}
