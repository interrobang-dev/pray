import { describe, expect, it } from 'vitest'
import { freshWatch, isComeBack, isStreamSilent, noteStreamEvent, STREAM_SILENCE_MS } from './eventStream'

describe('isStreamSilent', () => {
  it('ping 을 받기 전에는 오래 조용해도 다시 열지 않는다 (옛 서버)', () => {
    const watch = noteStreamEvent(freshWatch(0), 1_000, false)
    expect(isStreamSilent(watch, 1_000 + STREAM_SILENCE_MS * 10)).toBe(false)
  })

  it('ping 을 받은 뒤 45초 넘게 아무것도 없으면 다시 연다', () => {
    const watch = noteStreamEvent(freshWatch(0), 1_000, true)
    expect(isStreamSilent(watch, 1_000 + STREAM_SILENCE_MS)).toBe(false)
    expect(isStreamSilent(watch, 1_000 + STREAM_SILENCE_MS + 1)).toBe(true)
  })

  it('ping 이 아닌 이벤트도 조용함을 끝낸다 (감시는 켜진 채)', () => {
    const pinged = noteStreamEvent(freshWatch(0), 1_000, true)
    const later = noteStreamEvent(pinged, 40_000, false)
    expect(later.hasPing).toBe(true)
    expect(isStreamSilent(later, 1_000 + STREAM_SILENCE_MS + 1)).toBe(false)
    expect(isStreamSilent(later, 40_000 + STREAM_SILENCE_MS + 1)).toBe(true)
  })

  it('새 연결은 감시가 꺼진 채 시작한다', () => {
    expect(freshWatch(5)).toEqual({ hasPing: false, lastEventAt: 5 })
  })
})

describe('isComeBack', () => {
  it('보이게 될 때만 (숨을 때는 아니다)', () => {
    expect(isComeBack('visibilitychange', 'visible', false)).toBe(true)
    expect(isComeBack('visibilitychange', 'hidden', false)).toBe(false)
  })

  it('pageshow 는 bfcache 에서 되살아날 때만', () => {
    expect(isComeBack('pageshow', 'visible', true)).toBe(true)
    expect(isComeBack('pageshow', 'visible', false)).toBe(false)
  })

  it('online', () => {
    expect(isComeBack('online', 'hidden', false)).toBe(true)
    expect(isComeBack('offline', 'visible', false)).toBe(false)
  })
})
