import { useEffect, useRef, useState, type RefObject } from 'react'
import { mediaTime } from './filePreview'
import { ZoomStage } from './ZoomStage'
import { VIDEO_ZOOM_STEPS } from './zoomPan'

/**
 * Files 탭 동영상 미리보기. 100% 는 브라우저 기본 controls, 확대하면 controls 를 끄고 칸 아래 자체 막대를 쓴다
 * (기본 controls 는 영상과 같이 커져 화면 밖으로 나간다). video 요소는 그대로라 확대해도 재생이 끊기지 않는다
 */
export function VideoPreview({ url }: { url: string }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  return (
    <ZoomStage
      steps={VIDEO_ZOOM_STEPS}
      resetKey={url}
      className="ws-video"
      isVideo
      onZoomedTap={() => togglePlay(videoRef.current)}
      footer={(isZoomed) => <VideoBar videoRef={videoRef} isShown={isZoomed} />}
    >
      {(isZoomed) => <video ref={videoRef} src={url} controls={!isZoomed} />}
    </ZoomStage>
  )
}

function togglePlay(video: HTMLVideoElement | null) {
  if (!video) return
  if (video.paused) void video.play().catch(() => {})
  else video.pause()
}

const VIDEO_EVENTS = ['play', 'pause', 'ended', 'timeupdate', 'seeking', 'durationchange', 'volumechange', 'emptied']

/** 확대한 동안의 재생 막대. 100% 에서도 자리는 지킨다 (나타날 때 칸 크기가 바뀌면 핀치 중에 영상이 튄다) */
function VideoBar({ videoRef, isShown }: { videoRef: RefObject<HTMLVideoElement | null>; isShown: boolean }) {
  const [state, setState] = useState({ isPaused: true, time: 0, duration: NaN, isMuted: false })

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const update = () => setState({ isPaused: video.paused, time: video.currentTime, duration: video.duration, isMuted: video.muted })
    update()
    for (const name of VIDEO_EVENTS) video.addEventListener(name, update)
    return () => {
      for (const name of VIDEO_EVENTS) video.removeEventListener(name, update)
    }
  }, [videoRef])

  // 길이를 모르는 동영상(머리에 길이가 없는 webm)은 탐색할 수 없다
  const hasDuration = Number.isFinite(state.duration)
  const seek = (time: number) => {
    if (videoRef.current) videoRef.current.currentTime = time
    setState((previous) => ({ ...previous, time }))
  }
  const toggleMuted = () => {
    if (videoRef.current) videoRef.current.muted = !videoRef.current.muted
  }
  const playLabel = state.isPaused ? 'Play' : 'Pause'
  const soundLabel = state.isMuted ? 'Unmute' : 'Mute'
  return (
    <div className="ws-paged-bar ws-video-bar" data-hidden={!isShown || undefined}>
      <button type="button" onClick={() => togglePlay(videoRef.current)} title={playLabel} aria-label={playLabel}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d={state.isPaused ? 'M7 4l13 8-13 8z' : 'M6 4h4v16H6zM14 4h4v16h-4z'} fill="currentColor" />
        </svg>
      </button>
      <span className="ws-video-time">{hasDuration ? `${mediaTime(state.time)} / ${mediaTime(state.duration)}` : mediaTime(state.time)}</span>
      <input
        type="range"
        min={0}
        max={hasDuration ? state.duration : 0}
        step="any"
        value={hasDuration ? state.time : 0}
        disabled={!hasDuration}
        onChange={(event) => seek(Number(event.target.value))}
        aria-label="Seek"
        aria-valuetext={mediaTime(state.time)}
      />
      <button type="button" onClick={toggleMuted} title={soundLabel} aria-label={soundLabel}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" strokeLinejoin="round" />
          <path d={state.isMuted ? 'M16 9.5l5 5M21 9.5l-5 5' : 'M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11'} />
        </svg>
      </button>
    </div>
  )
}
