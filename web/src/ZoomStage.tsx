import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { nextZoom } from './pageLayout'
import { ZoomButtons } from './ZoomButtons'
import { clampScale, clampView, contentRatio, FIT, pinch, snapScale, wheelFactor, zoomAt, type Point, type Size, type View } from './zoomPan'

/** 더블클릭·두 번 탭의 배율·간격 */
const DOUBLE_TAP_SCALE = 2
const DOUBLE_TAP_MS = 350
const DOUBLE_TAP_DISTANCE = 30
/** 이보다 움직이거나 오래 누르면 탭이 아니다 */
const TAP_DISTANCE = 8
const TAP_MS = 500

/**
 * 그림·동영상 미리보기의 확대 칸: 위 막대 − 100% +, 아래 칸 안에서 내용(`children` 의 요소 하나)을 transform 으로 확대·이동한다.
 * 그림: 휠·핀치·더블클릭·두 번 탭·끌기·칸에 포커스가 있을 때 + − 0. 동영상(`isVideo`): 핀치·Ctrl+휠만, 100% 에서는 기본 controls 를 건드리지 않는다.
 * 손짓 동안은 DOM 에 바로 쓰고 배율이 바뀔 때만 막대를 다시 그린다. `resetKey` 가 바뀌면(다른 파일·↻) 맞춤으로.
 * will-change 를 붙이지 않는다 (확대한 SVG 가 흐려진다)
 */
export function ZoomStage({
  steps,
  resetKey,
  className,
  isVideo = false,
  onZoomedTap,
  onTap,
  footer,
  children,
}: {
  /** 막대 − + 단계 (바뀌지 않는 배열). 끝 값이 최대 배율 */
  steps: number[]
  resetKey: string
  className: string
  isVideo?: boolean
  /** 확대한 동영상을 움직이지 않고 누름 */
  onZoomedTap?: () => void
  /** 그림을 한 번 누름 (두 번 탭이 아닌 것이 정해진 뒤에). at = 그림 안의 0~1 비율, shown = 지금 보이는 그림 크기(px). 그림 밖은 부르지 않는다 */
  onTap?: (at: Point, shown: Size) => void
  footer?: (isZoomed: boolean) => ReactNode
  children: (isZoomed: boolean) => ReactNode
}) {
  const stageRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<View>(FIT)
  const [scale, setScale] = useState(FIT.scale)
  const maxScale = steps[steps.length - 1]
  // 확대했는지(동영상 controls·자체 막대). 손짓 중에는 안 바꾸고 다 뗀 뒤 바꾼다 — controls 위에서 시작한 핀치 도중에 controls 를 없애면
  // 탐색 막대가 손을 뗀 것을 못 받아 잠깐 멈춘 재생을 다시 잇지 않는다
  const [isZoomed, setIsZoomed] = useState(false)

  // 누르고 있는 손가락·마우스 (칸 가운데 기준 자리)
  const pointersRef = useRef(new Map<number, Point>())
  // 손가락 수가 바뀔 때마다 새로 잡는 손짓의 시작 (그래서 핀치에서 한 손가락을 떼도 튀지 않는다)
  const startRef = useRef<{ view: View; points: Point[] }>({ view: FIT, points: [] })
  const tapRef = useRef<{ point: Point; at: number; isTap: boolean } | null>(null)
  const lastTapRef = useRef<{ point: Point; at: number } | null>(null)
  // 한 번 누른 것인지 두 번 탭인지 기다리는 중
  const singleTapRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onTapRef = useRef(onTap)
  onTapRef.current = onTap
  useEffect(() => () => clearTimeout(singleTapRef.current), [])

  const restartGesture = useCallback(() => {
    startRef.current = { view: viewRef.current, points: [...pointersRef.current.values()] }
  }, [])

  const apply = useCallback((next: View) => {
    const stage = stageRef.current
    const content = contentRef.current
    const target = content?.firstElementChild as HTMLElement | null | undefined
    if (!stage || !content || !target) return
    const view = clampView(next, { width: target.offsetWidth, height: target.offsetHeight }, { width: stage.clientWidth, height: stage.clientHeight })
    viewRef.current = view
    content.style.transform = view.scale === 1 ? '' : `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
    // 내용 위의 표시(핀)가 함께 커지지 않게 되돌릴 때 쓴다
    content.style.setProperty('--zoom-scale', String(view.scale))
    setScale(view.scale)
    if (pointersRef.current.size === 0) setIsZoomed(view.scale > 1)
  }, [])

  const zoomTo = useCallback(
    (point: Point, nextScale: number) => {
      apply(zoomAt(viewRef.current, point, clampScale(nextScale, maxScale)))
      restartGesture()
    },
    [apply, restartGesture, maxScale],
  )

  useLayoutEffect(() => {
    pointersRef.current.clear()
    lastTapRef.current = null
    clearTimeout(singleTapRef.current)
    apply(FIT)
  }, [resetKey, apply])

  // 칸 크기가 바뀌면 이동 범위만 다시 제한한다
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const observer = new ResizeObserver(() => {
      apply(viewRef.current)
      restartGesture()
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [apply, restartGesture])

  const pointOf = useCallback((event: { clientX: number; clientY: number }): Point => {
    const rect = stageRef.current!.getBoundingClientRect()
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 }
  }, [])

  // React 의 onWheel 은 passive 라 막지 못한다
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      if (document.fullscreenElement || (isVideo && !event.ctrlKey)) return
      event.preventDefault()
      zoomTo(pointOf(event), viewRef.current.scale * wheelFactor(event))
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [isVideo, pointOf, zoomTo])

  const addPointer = (id: number, point: Point, canTap: boolean) => {
    const pointers = pointersRef.current
    pointers.set(id, point)
    if (!canTap && tapRef.current) tapRef.current.isTap = false
    restartGesture()
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current
    if (!stage || document.fullscreenElement) return
    if (event.pointerType === 'mouse') {
      // 100% 동영상의 마우스는 기본 controls 것
      if (event.button !== 0 || (isVideo && viewRef.current.scale === 1)) return
      stage.setPointerCapture(event.pointerId)
    }
    // 놓은 것을 못 받은 손가락이 남아 있으면 버린다
    if (event.isPrimary) pointersRef.current.clear()
    const point = pointOf(event)
    addPointer(event.pointerId, point, true)
    // 두 손가락이면 핀치다 — 바로 앞의 탭도 핀치를 하려던 것으로 본다
    if (pointersRef.current.size > 1) clearTimeout(singleTapRef.current)
    tapRef.current = { point, at: event.timeStamp, isTap: pointersRef.current.size === 1 }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current
    const point = pointOf(event)
    if (!pointers.has(event.pointerId)) {
      // 기본 controls 의 막대·버튼 위에서 누른 손가락은 pointerdown 이 밖으로 오지 않고 움직임만 온다
      if (event.pointerType !== 'touch' || event.buttons === 0 || document.fullscreenElement) return
      addPointer(event.pointerId, point, false)
      return
    }
    pointers.set(event.pointerId, point)
    const tap = tapRef.current
    if (tap && Math.hypot(point.x - tap.point.x, point.y - tap.point.y) > TAP_DISTANCE) tap.isTap = false
    const { view, points } = startRef.current
    const [first, second] = pointers.values()
    if (second) apply(pinch(view, [points[0], points[1]], [first, second], maxScale))
    else if (view.scale > 1) apply({ ...view, x: view.x + first.x - points[0].x, y: view.y + first.y - points[0].y })
  }

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current
    // 마우스를 칸으로 capture 할 때처럼 아직 잡고 있으면 끝난 것이 아니다 (controls 위 손가락은 pointerup 없이 이것만 온다)
    if (event.type === 'lostpointercapture' && stageRef.current?.hasPointerCapture(event.pointerId)) return
    if (!pointers.delete(event.pointerId)) return
    if (pointers.size === 1 && snapScale(viewRef.current.scale) === 1) apply(FIT)
    restartGesture()
    // controls 가 이어지는 touchend 까지 받은 다음 프레임에
    if (pointers.size === 0) requestAnimationFrame(() => setIsZoomed(viewRef.current.scale > 1))
    const tap = tapRef.current
    if (event.type !== 'pointerup' || pointers.size > 0 || !tap?.isTap || event.timeStamp - tap.at > TAP_MS) return
    if (isVideo) {
      if (viewRef.current.scale > 1) onZoomedTap?.()
      return
    }
    const last = lastTapRef.current
    const isDouble =
      last && event.timeStamp - last.at < DOUBLE_TAP_MS && Math.hypot(tap.point.x - last.point.x, tap.point.y - last.point.y) < DOUBLE_TAP_DISTANCE
    lastTapRef.current = isDouble ? null : { point: tap.point, at: event.timeStamp }
    clearTimeout(singleTapRef.current)
    if (isDouble) zoomTo(tap.point, viewRef.current.scale > 1 ? 1 : DOUBLE_TAP_SCALE)
    else if (onTapRef.current) waitSingleTap(tap.point)
  }

  /** 누른 자리는 지금 배율로 정해 두고, 두 번 탭이 될 시간이 지나면 알린다 */
  const waitSingleTap = (point: Point) => {
    const target = contentRef.current?.firstElementChild as HTMLElement | null | undefined
    if (!target) return
    const { scale } = viewRef.current
    const at = contentRatio(point, viewRef.current, { width: target.offsetWidth, height: target.offsetHeight })
    if (!at) return
    const shown = { width: target.offsetWidth * scale, height: target.offsetHeight * scale }
    singleTapRef.current = setTimeout(() => onTapRef.current?.(at, shown), DOUBLE_TAP_MS)
  }

  // 칸에 포커스가 있을 때만 (막대·다른 입력에는 걸리지 않는다)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const current = viewRef.current.scale
    if (event.key === '+' || event.key === '=') zoomTo(FIT, nextZoom(current, 1, steps))
    else if (event.key === '-') zoomTo(FIT, nextZoom(current, -1, steps))
    else if (event.key === '0') zoomTo(FIT, 1)
    else return
    event.preventDefault()
  }

  return (
    <div className="ws-paged">
      <div className="ws-paged-bar">
        <span className="ws-paged-label" />
        <ZoomButtons zoom={scale} steps={steps} fitTitle="Fit to view" onZoom={(pick) => zoomTo(FIT, pick(viewRef.current.scale))} />
      </div>
      <div
        className={`ws-zoom-stage ${className}`}
        ref={stageRef}
        data-zoomed={isZoomed || undefined}
        {...(isVideo ? {} : { tabIndex: 0, role: 'group', 'aria-label': 'Image preview', onKeyDown })}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
      >
        <div className="ws-zoom-content" ref={contentRef}>
          {children(isZoomed)}
        </div>
      </div>
      {footer?.(isZoomed)}
    </div>
  )
}
