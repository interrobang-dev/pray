// Files 탭 미리보기 확대·이동의 순수 함수 (ZoomStage — 그림·동영상. 휠·핀치 배율은 PagedView 도 쓴다).
// ZoomStage 좌표는 칸 가운데가 (0, 0) 인 px. 내용은 배율 1 일 때 칸 가운데에 맞춰 있고 `translate(x, y) scale(scale)`(기준점 가운데)로 그린다

export type View = { scale: number; x: number; y: number }
export type Point = { x: number; y: number }
export type Size = { width: number; height: number }

/** 칸에 맞춤 (100%) */
export const FIT: View = { scale: 1, x: 0, y: 0 }

/** 막대 − + 단계. 끝 값이 최대 배율이다 */
export const IMAGE_ZOOM_STEPS = [1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16]
export const VIDEO_ZOOM_STEPS = [1, 1.25, 1.5, 2, 3, 4, 5]

/** 손가락을 뗐을 때 이보다 작으면 100% 로 본다 (막대는 100% 인데 조금 커진 상태로 남지 않게) */
const SNAP_SCALE = 1.02

export function clampScale(scale: number, max: number): number {
  return Math.min(Math.max(scale, 1), max)
}

export function snapScale(scale: number): number {
  return scale < SNAP_SCALE ? 1 : scale
}

/** 휠 한 번의 배율. 줄 단위(deltaMode 1)는 px 로 고치고, Ctrl+휠은 터치패드 핀치(작은 값)도 있어 세게 잡되 마우스 한 칸(100)은 묶는다 */
export function wheelFactor({ deltaY, deltaMode, ctrlKey }: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const delta = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 400 : deltaY
  return ctrlKey ? Math.exp(-Math.min(Math.max(delta, -25), 25) * 0.01) : Math.exp(-Math.min(Math.max(delta, -200), 200) * 0.002)
}

/** `point` 아래 내용이 그 자리에 남게 확대한다 */
export function zoomAt(view: View, point: Point, scale: number): View {
  const ratio = scale / view.scale
  return { scale, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }
}

export function midpoint([a, b]: readonly [Point, Point]): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** 두 손가락 사이 거리가 몇 배가 됐는지 */
export function pinchRatio([a, b]: readonly [Point, Point], [c, d]: readonly [Point, Point]): number {
  return Math.max(Math.hypot(d.x - c.x, d.y - c.y), 1) / Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1)
}

/** 핀치: 시작할 때 중점 아래 있던 내용이 지금 중점을 따라간다 */
export function pinch(start: View, from: readonly [Point, Point], to: readonly [Point, Point], max: number): View {
  const startMid = midpoint(from)
  const mid = midpoint(to)
  const zoomed = zoomAt(start, startMid, clampScale(start.scale * pinchRatio(from, to), max))
  return { ...zoomed, x: zoomed.x + mid.x - startMid.x, y: zoomed.y + mid.y - startMid.y }
}

/** 칸의 점(가운데 기준 px)이 내용의 어디인지 (왼쪽 위 0 ~ 오른쪽 아래 1). 내용 밖이면 null. `content` 는 배율 1 일 때 크기 */
export function contentRatio(point: Point, view: View, content: Size): Point | null {
  const x = (point.x - view.x) / (content.width * view.scale) + 0.5
  const y = (point.y - view.y) / (content.height * view.scale) + 0.5
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null
}

/** 이동 범위 제한: 칸보다 작은 방향은 가운데, 큰 방향은 가장자리가 칸 안으로 들어오지 않게. `content` 는 배율 1 일 때 크기 */
export function clampView(view: View, content: Size, stage: Size): View {
  const clamp = (offset: number, contentLength: number, stageLength: number) => {
    const limit = Math.max(0, (contentLength * view.scale - stageLength) / 2)
    // 0 을 더해 -0 을 없앤다
    return Math.min(Math.max(offset, -limit), limit) + 0
  }
  return { scale: view.scale, x: clamp(view.x, content.width, stage.width), y: clamp(view.y, content.height, stage.height) }
}
