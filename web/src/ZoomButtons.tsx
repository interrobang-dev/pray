import { nextZoom, zoomLabel } from './pageLayout'

/** 확대 막대(`.ws-paged-bar`) 오른쪽 − · 100%(누르면 맞춤) · + (PagedView·ZoomStage 공용). `onZoom` 에 지금 배율 → 다음 배율 함수를 준다 */
export function ZoomButtons({
  zoom,
  steps,
  fitTitle,
  onZoom,
}: {
  zoom: number
  steps: number[]
  fitTitle: string
  onZoom: (pick: (current: number) => number) => void
}) {
  return (
    <>
      <button type="button" onClick={() => onZoom((current) => nextZoom(current, -1, steps))} disabled={zoom === steps[0]} title="Zoom out" aria-label="Zoom out">
        −
      </button>
      <button type="button" className="ws-paged-zoom" onClick={() => onZoom(() => steps[0])} disabled={zoom === steps[0]} title={fitTitle}>
        {zoomLabel(zoom)}
      </button>
      <button
        type="button"
        onClick={() => onZoom((current) => nextZoom(current, 1, steps))}
        disabled={zoom === steps[steps.length - 1]}
        title="Zoom in"
        aria-label="Zoom in"
      >
        +
      </button>
    </>
  )
}
