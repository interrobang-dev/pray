/**
 * 폰 한 열에서 세션 패널을 오른쪽으로 밀어 목록으로 돌아가기의 판정 (순수). DOM 연결은 useSwipeBack.ts
 */

/** 이만큼 움직이기 전에는 정하지 않는다 (px) */
const DECIDE_DISTANCE = 10
/** 가로가 세로의 이 배수 이상이어야 가로로 본다 */
const HORIZONTAL_RATIO = 1.5
/** 패널 폭의 이 비율을 넘게 끌고 놓으면 닫는다 */
const CLOSE_RATIO = 1 / 3
/** 놓을 때 이보다 빠르면(px/ms) 짧아도 닫는다. 손 떨림을 튕김으로 보지 않게 끈 거리도 본다 */
const FLICK_VELOCITY = 0.5
const FLICK_DISTANCE = 30
/** 속도는 놓기 전 이 시간 안의 움직임으로 잰다 — 멈췄다 놓으면 0 (ms) */
const VELOCITY_WINDOW = 100
/** 화면 맨 왼쪽 이 폭에서 시작한 손짓은 시스템 뒤로 가기의 것이다 (px) */
const EDGE_WIDTH = 20

export interface SwipeSample {
  x: number
  at: number
}

export function isSystemEdge(x: number): boolean {
  return x < EDGE_WIDTH
}

/** 시작점에서 (dx, dy) 움직인 손짓: 아직 모름 · 밀기 · 아님(스크롤 등. 그 손짓은 끝까지 아님) */
export function swipeDecision(dx: number, dy: number): 'pending' | 'swipe' | 'ignore' {
  if (Math.hypot(dx, dy) < DECIDE_DISTANCE) return 'pending'
  return dx > 0 && dx >= Math.abs(dy) * HORIZONTAL_RATIO ? 'swipe' : 'ignore'
}

/** 가로로 스크롤되는 칸이 오른쪽 밀기를 스스로 써야 하는지 (왼쪽으로 되돌아갈 것이 남음) */
export function usesSwipe(overflowX: string, scrollLeft: number): boolean {
  return (overflowX === 'auto' || overflowX === 'scroll') && scrollLeft > 0
}

/** 놓는 순간의 가로 속도 (px/ms, 오른쪽이 +) */
export function releaseVelocity(samples: readonly SwipeSample[], releasedAt: number): number {
  const recent = samples.filter((sample) => releasedAt - sample.at <= VELOCITY_WINDOW)
  if (recent.length < 2) return 0
  const first = recent[0]
  const last = recent[recent.length - 1]
  return last.at > first.at ? (last.x - first.x) / (last.at - first.at) : 0
}

export function shouldCloseOnRelease(offset: number, width: number, velocity: number): boolean {
  return offset > width * CLOSE_RATIO || (offset >= FLICK_DISTANCE && velocity >= FLICK_VELOCITY)
}
