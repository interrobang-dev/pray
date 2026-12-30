import { useEffect, useState } from 'react'
import { FETCH_TIMEOUT_MS, timeoutSignal } from './fetchTimeout'

/**
 * PC 조작 중 비서가 보는 화면 그림 받기 (다른 기기의 카드·크게 보기). 규칙 → .claude/rules/screen-control.md "화면 그림"
 */

/** 받은 그림 하나. url 은 이 페이지 메모리의 blob 주소다 */
export interface ScreenFrame {
  url: string
  width: number
  height: number
}

/**
 * 번호가 바뀔 때마다 받되 한 번에 하나씩: 받는 사이 여러 번 바뀌면 끝난 뒤 마지막 것만 받는다 (느린 폰 회선에서 밀리지 않고, 받던 것을 끊지도 않아 늘 무언가 보인다).
 * 번호가 null 이 되면 바로 비우고, 그 전에 받기 시작한 것은 버린다. 못 받으면 앞 그림을 그대로 둔다
 */
export class LatestLoader<T> {
  private wanted: string | null = null
  private isLoading = false
  /** 비울 때마다 늘어난다 */
  private generation = 0

  constructor(
    private readonly load: () => Promise<T>,
    private readonly onValue: (value: T | null) => void,
    private readonly discard: (value: T) => void,
  ) {}

  want(id: string | null): void {
    if (id === this.wanted) return
    this.wanted = id
    if (id === null) {
      this.generation += 1
      this.onValue(null)
    } else if (!this.isLoading) void this.run()
  }

  private async run(): Promise<void> {
    this.isLoading = true
    let tried: string | null = null
    while (this.wanted !== null && this.wanted !== tried) {
      tried = this.wanted
      const { generation } = this
      const value = await this.load().catch(() => null)
      if (value === null) continue
      if (generation === this.generation) this.onValue(value)
      else this.discard(value)
    }
    this.isLoading = false
  }
}

async function loadFrame(): Promise<ScreenFrame> {
  const { signal, clear } = timeoutSignal(FETCH_TIMEOUT_MS)
  let blob: Blob
  try {
    const response = await fetch('/api/screen-control/frame', { signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    blob = await response.blob()
  } finally {
    clear()
  }
  const url = URL.createObjectURL(blob)
  try {
    // 다 푼 뒤 바꿔 끼워 바뀔 때 깜박이지 않는다
    const image = new Image()
    image.src = url
    await image.decode()
    return { url, width: image.naturalWidth, height: image.naturalHeight }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

/** frameId(상태의 그림 번호)에 맞는 최근 그림. null 을 주면 받지 않는다 (이 PC 화면·그림 없음) */
export function useScreenFrame(frameId: string | null): ScreenFrame | null {
  const [frame, setFrame] = useState<ScreenFrame | null>(null)
  const [loader] = useState(() => new LatestLoader(loadFrame, setFrame, ({ url }) => URL.revokeObjectURL(url)))
  useEffect(() => loader.want(frameId), [loader, frameId])
  useEffect(() => () => loader.want(null), [loader])
  // 다음 그림으로 바뀌었거나 비운 뒤 앞 그림을 메모리에서 놓는다
  useEffect(() => {
    if (frame) return () => URL.revokeObjectURL(frame.url)
  }, [frame])
  return frame
}
