import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { clampScroll, pageAt, pageLabel, ZOOM_STEPS, zoomedOffset } from './pageLayout'
import { ZoomButtons } from './ZoomButtons'
import { clampScale, midpoint, pinchRatio, snapScale, wheelFactor, type Point } from './zoomPan'

export type PageSize = { width: number; height: number }

/**
 * 쪽 하나 그리기: `holder` 에 그림을 다 만든 뒤 바꿔 끼우고(그리는 동안 앞 그림이 남는다), 알게 된 쪽 크기를 `onSize` 로 알린다.
 * 돌려준 함수는 그리기를 그만둔다 (멀어지거나 폭이 바뀌어 다시 그릴 때)
 */
export type DrawPage = (job: { pageNumber: number; width: number; holder: HTMLDivElement; onSize: (size: PageSize) => void }) => () => void

/** 쪽 사이·칸 가장자리 여백 (CSS `.ws-paged-pages` padding·`.ws-paged-page` margin 과 같다) */
const PAGE_GAP = 8

const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1]

/** Ctrl+휠이 이만큼 멈추면 실제 확대로 확정한다 */
const WHEEL_COMMIT_MS = 180

/** 확대해도 지킬 자리: 쪽 안의 점(쪽 크기에 대한 비율)과 그 점이 보일 보기 안 자리(px) */
type ZoomAnchor = { page: number; fraction: Point; view: Point }

/** 핀치·Ctrl+휠로 미리 보이는 확대. `content` 는 잡은 점의 쪽 목록 안 자리(px, 실제 확대 기준) */
type ZoomPreview = { zoom: number; content: Point; anchor: ZoomAnchor }

/**
 * 쪽 단위 미리보기 공용 틀 (폰 PDF·hwp·hwpx): 위 막대 "Page N of M"·− 100% +, 아래 쪽 목록. 쪽은 칸 폭에 맞추고(×확대),
 * 보기 위아래 한 화면 안의 쪽만 `drawPage` 로 그리고 멀어지면 비우고 `releasePage` 를 부른다.
 * 핀치·Ctrl+휠은 하는 동안 `.ws-paged-pages` 의 transform 으로만 보이고, 끝나면 실제 확대로 확정해 한 번 다시 그린다.
 * `drawPage`·`releasePage` 는 바뀌지 않는 함수여야 한다 (바뀌면 보이는 쪽을 다시 그린다).
 * `isScalable` 이면(SVG 그림처럼 늘려도 선명한 것) 확대·폭이 바뀌어도 다시 그리지 않는다
 */
export function PagedView({
  pageCount,
  firstSize,
  drawPage,
  releasePage,
  isScalable,
}: {
  pageCount: number
  firstSize: PageSize
  drawPage: DrawPage
  releasePage?: (pageNumber: number) => void
  isScalable: boolean
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const [availableWidth, setAvailableWidth] = useState(0)
  const [zoom, setZoom] = useState(ZOOM_STEPS[0])
  const [currentPage, setCurrentPage] = useState(1)
  // 그려 본 쪽의 크기. 아직 모르는 쪽은 첫 쪽 비율로 자리를 잡는다
  const [sizes, setSizes] = useState<Record<number, PageSize>>({ 1: firstSize })
  const [nearPages, setNearPages] = useState<ReadonlySet<number>>(() => new Set())
  // 확대를 바꾸기 직전 잡은 자리 (바꾼 뒤 그 자리로 되돌린다)
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null)
  const previewRef = useRef<ZoomPreview | null>(null)
  // 미리 보는 동안 막대에 보일 배율
  const [previewZoom, setPreviewZoom] = useState<number | null>(null)
  // 손짓 리스너가 보는 지금 확대 (리스너를 다시 달지 않게)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const cssWidth = Math.max(0, availableWidth * zoom)

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const measure = () => setAvailableWidth(Math.max(0, scroller.clientWidth - PAGE_GAP * 2))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  // 보기 위아래 한 화면 안에 걸친 쪽만 그린다
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const observer = new IntersectionObserver(
      (entries) => {
        setNearPages((previous) => {
          const next = new Set(previous)
          for (const entry of entries) {
            const page = Number((entry.target as HTMLElement).dataset.page)
            if (entry.isIntersecting) next.add(page)
            else next.delete(page)
          }
          return next
        })
      },
      { root: scroller, rootMargin: '100% 0px' },
    )
    for (const element of scroller.querySelectorAll('.ws-paged-page')) observer.observe(element)
    return () => observer.disconnect()
  }, [pageCount])

  const updateCurrentPage = useCallback(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const tops = Array.from(scroller.querySelectorAll<HTMLElement>('.ws-paged-page'), (element) => element.offsetTop)
    setCurrentPage(pageAt(tops, scroller.scrollTop + scroller.clientHeight / 2))
  }, [])

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        updateCurrentPage()
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [updateCurrentPage])

  /** 보기 안 자리 아래의 쪽과 쪽 안 비율 */
  const anchorAt = useCallback((view: Point): ZoomAnchor | null => {
    const scroller = scrollRef.current
    if (!scroller) return null
    const elements = Array.from(scroller.querySelectorAll<HTMLElement>('.ws-paged-page'))
    const page = pageAt(
      elements.map((element) => element.offsetTop),
      scroller.scrollTop + view.y,
    )
    const origin = scroller.getBoundingClientRect()
    const rect = elements[page - 1].getBoundingClientRect()
    return {
      page,
      fraction: { x: (view.x - (rect.left - origin.left)) / rect.width, y: (view.y - (rect.top - origin.top)) / rect.height },
      view,
    }
  }, [])

  /** 미리 보이던 transform 을 떼고 잡아 둔 점이 그 자리에 오게 스크롤한다 */
  const restoreAnchor = useCallback(() => {
    const scroller = scrollRef.current
    const anchor = zoomAnchorRef.current
    if (!scroller || !pagesRef.current || !anchor) return
    zoomAnchorRef.current = null
    pagesRef.current.style.transform = ''
    const origin = scroller.getBoundingClientRect()
    const rect = pagesRef.current.children[anchor.page - 1].getBoundingClientRect()
    scroller.scrollTop += rect.top - origin.top + anchor.fraction.y * rect.height - anchor.view.y
    scroller.scrollLeft += rect.left - origin.left + anchor.fraction.x * rect.width - anchor.view.x
    updateCurrentPage()
  }, [updateCurrentPage])

  useLayoutEffect(restoreAnchor, [zoom, restoreAnchor])

  /** 보기 안 `view` 자리를 잡고 미리 보기를 시작한다 */
  const startPreview = useCallback(
    (view: Point) => {
      const scroller = scrollRef.current
      const anchor = anchorAt(view)
      if (!scroller || !anchor) return
      previewRef.current = { zoom: zoomRef.current, content: { x: view.x + scroller.scrollLeft, y: view.y + scroller.scrollTop }, anchor }
    },
    [anchorAt],
  )

  /** 잡은 점을 `view` 로 옮기며 `nextZoom` 으로 보인다. 확정할 때 스크롤이 닿지 않아 튀지 않게, 확정 뒤 배치의 스크롤 범위 안으로 묶는다 */
  const movePreview = useCallback((nextZoom: number, view: Point) => {
    const scroller = scrollRef.current
    const pages = pagesRef.current
    const preview = previewRef.current
    if (!scroller || !pages || !preview) return
    const ratio = nextZoom / zoomRef.current
    const { content, anchor } = preview
    const x = zoomedOffset(content.x, PAGE_GAP, ratio)
    const y = zoomedOffset(content.y, PAGE_GAP * anchor.page, ratio)
    const width = zoomedOffset(pages.offsetWidth, PAGE_GAP * 2, ratio)
    const height = zoomedOffset(pages.offsetHeight, PAGE_GAP * (pages.childElementCount + 1), ratio)
    anchor.view = { x: x - clampScroll(x - view.x, width, scroller.clientWidth), y: y - clampScroll(y - view.y, height, scroller.clientHeight) }
    preview.zoom = nextZoom
    const left = anchor.view.x + scroller.scrollLeft - content.x * ratio
    const top = anchor.view.y + scroller.scrollTop - content.y * ratio
    pages.style.transform = `translate(${left}px, ${top}px) scale(${ratio})`
    setPreviewZoom(nextZoom)
  }, [])

  const commitPreview = useCallback(() => {
    const preview = previewRef.current
    if (!preview) return
    previewRef.current = null
    zoomAnchorRef.current = preview.anchor
    setPreviewZoom(null)
    const next = snapScale(preview.zoom)
    // 배율이 그대로면(옮기기만 함) 다시 그리지 않아 여기서 맞춘다
    if (next === zoomRef.current) restoreAnchor()
    else setZoom(next)
  }, [restoreAnchor])

  // 두 손가락 핀치·Ctrl+휠. 한 손가락 스크롤은 브라우저가 한다 (CSS touch-action: pan-x pan-y). 막아야 해서 passive 가 아니다
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let timer = 0
    let pinchStart: { zoom: number; points: [Point, Point] } | null = null
    const pointOf = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => {
      const rect = scroller.getBoundingClientRect()
      return { x: clientX - rect.left, y: clientY - rect.top }
    }
    const pointsOf = (event: TouchEvent): [Point, Point] => [pointOf(event.touches[0]), pointOf(event.touches[1])]
    const commit = () => {
      window.clearTimeout(timer)
      pinchStart = null
      commitPreview()
    }
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      const points = pointsOf(event)
      startPreview(midpoint(points))
      pinchStart = { zoom: zoomRef.current, points }
    }
    const onTouchMove = (event: TouchEvent) => {
      if (!pinchStart || event.touches.length < 2) return
      if (event.cancelable) event.preventDefault()
      const points = pointsOf(event)
      movePreview(clampScale(pinchStart.zoom * pinchRatio(pinchStart.points, points), MAX_ZOOM), midpoint(points))
    }
    const onTouchEnd = (event: TouchEvent) => {
      if (pinchStart && event.touches.length < 2) commit()
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) {
        commit()
        return
      }
      event.preventDefault()
      if (!previewRef.current) startPreview(pointOf(event))
      const preview = previewRef.current
      if (!preview) return
      // 이어지는 휠은 처음 커서 자리를 지킨다
      movePreview(clampScale(preview.zoom * wheelFactor(event), MAX_ZOOM), preview.anchor.view)
      window.clearTimeout(timer)
      timer = window.setTimeout(commit, WHEEL_COMMIT_MS)
    }
    scroller.addEventListener('touchstart', onTouchStart, { passive: false })
    scroller.addEventListener('touchmove', onTouchMove, { passive: false })
    scroller.addEventListener('touchend', onTouchEnd)
    scroller.addEventListener('touchcancel', onTouchEnd)
    scroller.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.clearTimeout(timer)
      scroller.removeEventListener('touchstart', onTouchStart)
      scroller.removeEventListener('touchmove', onTouchMove)
      scroller.removeEventListener('touchend', onTouchEnd)
      scroller.removeEventListener('touchcancel', onTouchEnd)
      scroller.removeEventListener('wheel', onWheel)
    }
  }, [startPreview, movePreview, commitPreview])

  // 그리기 전에 여러 번 눌러도 단계마다 넘어가게 앞 값에서 고른다 (자리는 처음 누를 때의 것)
  const changeZoom = (pick: (current: number) => number) => {
    const scroller = scrollRef.current
    if (!scroller || pick(zoom) === zoom) return
    commitPreview()
    zoomAnchorRef.current ??= anchorAt({ x: scroller.clientWidth / 2, y: scroller.clientHeight / 2 })
    setZoom(pick)
  }

  const onSize = useCallback((pageNumber: number, size: PageSize) => {
    setSizes((previous) => {
      const known = previous[pageNumber]
      return known && known.width === size.width && known.height === size.height ? previous : { ...previous, [pageNumber]: size }
    })
  }, [])

  const pages = []
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const size = sizes[pageNumber] ?? firstSize
    pages.push(
      <PageSlot
        key={pageNumber}
        pageNumber={pageNumber}
        width={cssWidth}
        height={(cssWidth / size.width) * size.height}
        isNear={nearPages.has(pageNumber)}
        isScalable={isScalable}
        drawPage={drawPage}
        releasePage={releasePage}
        onSize={onSize}
      />,
    )
  }

  return (
    <div className="ws-paged">
      <div className="ws-paged-bar">
        <span className="ws-paged-label">{pageLabel(currentPage, pageCount)}</span>
        <ZoomButtons zoom={previewZoom ?? zoom} steps={ZOOM_STEPS} fitTitle="Fit to width" onZoom={changeZoom} />
      </div>
      <div className="ws-paged-scroll" ref={scrollRef}>
        {/* 겉 상자는 미리 보기로 안쪽이 줄어도 스크롤 범위를 지킨다 */}
        <div className="ws-paged-canvas">
          <div className="ws-paged-pages" ref={pagesRef}>
            {pages}
          </div>
        </div>
      </div>
    </div>
  )
}

/** 쪽 자리 하나: 가까우면 그리고, 멀어지면 비운다 */
function PageSlot({
  pageNumber,
  width,
  height,
  isNear,
  isScalable,
  drawPage,
  releasePage,
  onSize,
}: {
  pageNumber: number
  width: number
  height: number
  isNear: boolean
  isScalable: boolean
  drawPage: DrawPage
  releasePage?: (pageNumber: number) => void
  onSize: (pageNumber: number, size: PageSize) => void
}) {
  const holderRef = useRef<HTMLDivElement>(null)
  const wasDrawnRef = useRef(false)
  const widthRef = useRef(width)
  widthRef.current = width
  const hasWidth = width > 0
  // 늘려도 선명한 그림은 처음 한 번만 그린다 (폭은 CSS 가 맞춘다)
  const drawWidth = isScalable ? 0 : width

  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    if (!isNear) {
      holder.replaceChildren()
      // 그린 적 없는 쪽은 놓을 것도 없다
      if (wasDrawnRef.current) {
        wasDrawnRef.current = false
        releasePage?.(pageNumber)
      }
      return
    }
    if (!hasWidth) return
    wasDrawnRef.current = true
    return drawPage({ pageNumber, width: widthRef.current, holder, onSize: (size) => onSize(pageNumber, size) })
  }, [pageNumber, isNear, hasWidth, drawWidth, drawPage, releasePage, onSize])

  return <div className="ws-paged-page" data-page={pageNumber} ref={holderRef} style={{ width, height }} role="img" aria-label={`Page ${pageNumber}`} />
}
