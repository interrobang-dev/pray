/**
 * 이 PC 를 사람이 쓰는 중인지 (트레이가 알린 Windows 유휴 시간으로). 쓰는 중이면 알림 이벤트 스트림(폰)에 알림을 보내지 않는다 — PC 에서는 트레이 토스트로 안다.
 * 트레이가 `PUT /api/notifications/pc-activity` 로 5초마다 알린다 (desktop/src/pcActivity.ts). 신호가 없거나 오래됐으면 모른다 = 쓰는 중이 아니다 (폰에 보낸다)
 */

/** 마지막 키보드·마우스 입력이 이 안이면 쓰는 중 */
export const PC_IN_USE_MS = 2 * 60_000
/** 트레이 신호가 이보다 오래되면 모른다 (트레이가 꺼졌거나 옛 트레이). 트레이는 5초마다 알린다 */
export const PC_ACTIVITY_STALE_MS = 30_000

export interface PcActivity {
  /** 서버가 받은 시각 (ms) */
  receivedAtMs: number
  /** 받을 때의 Windows 유휴 시간 (ms) */
  idleMs: number
  /** 화면 잠김이면 쓰는 중이 아니다 */
  isLocked: boolean
}

/** 쓰는 중인지: 신호가 있고, 오래되지 않았고, 잠기지 않았고, 지금 기준 마지막 입력이 2분 안 */
export function isPcInUse(activity: PcActivity | null, nowMs: number): boolean {
  if (!activity || activity.isLocked) return false
  const age = nowMs - activity.receivedAtMs
  if (age < 0 || age > PC_ACTIVITY_STALE_MS) return false
  return age + activity.idleMs < PC_IN_USE_MS
}

/** 요청 본문 `{ idleSeconds: number(0 이상), isLocked: boolean }` → 받은 시각을 붙인 값, 꼴이 틀리면 null */
export function parsePcActivity(body: unknown, nowMs: number): PcActivity | null {
  if (typeof body !== 'object' || body === null) return null
  const { idleSeconds, isLocked } = body as { idleSeconds?: unknown; isLocked?: unknown }
  if (typeof idleSeconds !== 'number' || !Number.isFinite(idleSeconds) || idleSeconds < 0) return null
  if (typeof isLocked !== 'boolean') return null
  return { receivedAtMs: nowMs, idleMs: idleSeconds * 1000, isLocked }
}
