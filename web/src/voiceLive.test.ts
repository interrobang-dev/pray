import { describe, expect, it } from 'vitest'
import {
  AUTO_SEND_MS,
  captionTail,
  countdownLeft,
  countdownSeconds,
  frameRms,
  isReadyToAutoSend,
  LIVE_FRAME_SAMPLES,
  LIVE_MAX_SECONDS,
  LiveVad,
  livePauseOf,
  SENT_WAIT_MS,
  shouldRequestPartial,
  type VadEvent,
} from './voiceLive'

/** 50ms 칸 n개: 크기 amp(0~1) 사인파, 0 이면 무음 */
function frames(count: number, amp: number): Int16Array {
  const out = new Int16Array(count * LIVE_FRAME_SAMPLES)
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.sin((i / 16000) * 2 * Math.PI * 220) * amp * 32767)
  return out
}
const LOUD = 0.1
const quiet = (n: number) => frames(n, 0)
const loud = (n: number) => frames(n, LOUD)

function feed(vad: LiveVad, ...parts: Int16Array[]): VadEvent[] {
  return parts.flatMap((part) => vad.push(part))
}

describe('frameRms', () => {
  it('무음 0, 사인파는 진폭/√2', () => {
    expect(frameRms(quiet(1))).toBe(0)
    expect(frameRms(loud(1))).toBeCloseTo(LOUD / Math.SQRT2, 2)
  })
})

describe('LiveVad', () => {
  it('조용하면 아무 일도 없다', () => {
    const vad = new LiveVad()
    expect(feed(vad, quiet(100))).toEqual([])
    expect(vad.isSpeaking).toBe(false)
  })

  it('큰 칸 3개(150ms)는 말로 보지 않는다 (hasSpeech 의 200ms 와 같은 기준)', () => {
    const vad = new LiveVad()
    expect(feed(vad, quiet(20), loud(3), quiet(30))).toEqual([])
  })

  it('큰 칸 4개면 시작, 1초 조용하면 끝 — 앞 여유 500ms + 판정 칸, 뒤 여유 300ms', () => {
    const vad = new LiveVad()
    const events = feed(vad, quiet(40), loud(30), quiet(25))
    expect(events.map((e) => e.type)).toEqual(['start', 'end'])
    const end = events[1] as { samples: Int16Array }
    // 시작 판정 때 history = 조용 12 + 큰 4 (16칸) → 큰 26칸 더 → 뒤 여유 6칸
    expect(end.samples.length / LIVE_FRAME_SAMPLES).toBe(12 + 30 + 6)
    expect(vad.isSpeaking).toBe(false)
  })

  it('조각으로 나눠 넣어도 같다 (4096 조각처럼 칸 경계와 안 맞게)', () => {
    const whole = new LiveVad()
    const all = new Int16Array([...quiet(40), ...loud(30), ...quiet(25)])
    const expected = whole.push(all)
    const split = new LiveVad()
    const got: VadEvent[] = []
    for (let i = 0; i < all.length; i += 1365) got.push(...split.push(all.slice(i, i + 1365)))
    expect(got.map((e) => e.type)).toEqual(expected.map((e) => e.type))
    expect((got[1] as { samples: Int16Array }).samples.length).toBe((expected[1] as { samples: Int16Array }).samples.length)
  })

  it('말 사이 1초 안 쉼은 한 조각', () => {
    const vad = new LiveVad()
    const events = feed(vad, loud(10), quiet(15), loud(10), quiet(25))
    expect(events.map((e) => e.type)).toEqual(['start', 'end'])
  })

  it('말하는 동안 current·utteranceMs', () => {
    const vad = new LiveVad()
    feed(vad, quiet(20), loud(24))
    expect(vad.isSpeaking).toBe(true)
    expect(vad.utteranceMs).toBe((16 + 20) * 50)
    expect(vad.current()!.length).toBe(36 * LIVE_FRAME_SAMPLES)
  })

  it('최대 길이를 넘으면 끊어 보내고 이어서 듣는다', () => {
    const vad = new LiveVad()
    const events = feed(vad, loud(LIVE_MAX_SECONDS * 20 + 40), quiet(25))
    expect(events.map((e) => e.type)).toEqual(['start', 'cut', 'end'])
    expect((events[1] as { samples: Int16Array }).samples.length).toBe(LIVE_MAX_SECONDS * 16000)
  })

  it('reset 하면 말하던 것을 버린다', () => {
    const vad = new LiveVad()
    feed(vad, loud(10))
    vad.reset()
    expect(vad.isSpeaking).toBe(false)
    expect(feed(vad, quiet(30))).toEqual([])
  })
})

describe('shouldRequestPartial', () => {
  const base = { isSpeaking: true, isInFlight: false, utteranceMs: 1500, lastPartialAt: null, now: 10000 }
  it('말 1.5초 넘으면 첫 요청', () => expect(shouldRequestPartial(base)).toBe(true))
  it('앞 요청이 안 끝났으면 건너뛴다', () => expect(shouldRequestPartial({ ...base, isInFlight: true })).toBe(false))
  it('1.5초 안 됐으면 기다린다', () => expect(shouldRequestPartial({ ...base, utteranceMs: 1400 })).toBe(false))
  it('지난 요청에서 1초', () => {
    expect(shouldRequestPartial({ ...base, lastPartialAt: 9500 })).toBe(false)
    expect(shouldRequestPartial({ ...base, lastPartialAt: 9000 })).toBe(true)
  })
  it('조용하면 안 한다', () => expect(shouldRequestPartial({ ...base, isSpeaking: false })).toBe(false))
})

describe('카운트다운', () => {
  it('남은 시간과 글자', () => {
    expect(countdownLeft(1000, 1000)).toBe(AUTO_SEND_MS)
    expect(countdownSeconds(countdownLeft(1000, 1000))).toBe(3)
    expect(countdownSeconds(countdownLeft(1000, 2100))).toBe(2)
    expect(countdownSeconds(countdownLeft(1000, 3990))).toBe(1)
    expect(countdownLeft(1000, 5000)).toBe(0)
  })
  it('넣은 글이 있고 말·받아쓰기가 다 끝났을 때만 시작', () => {
    expect(isReadyToAutoSend({ hasInserted: true, isSpeaking: false, pendingFinals: 0 })).toBe(true)
    expect(isReadyToAutoSend({ hasInserted: true, isSpeaking: true, pendingFinals: 0 })).toBe(false)
    expect(isReadyToAutoSend({ hasInserted: true, isSpeaking: false, pendingFinals: 1 })).toBe(false)
    expect(isReadyToAutoSend({ hasInserted: false, isSpeaking: false, pendingFinals: 0 })).toBe(false)
  })
})

describe('livePauseOf', () => {
  const base = { isClaudeTurn: false, isLocked: false, sentAt: null, now: 50000, isHeld: false }
  it('사람 차례면 듣는다', () => expect(livePauseOf(base)).toBeNull())
  it('작업 중이 가장 먼저', () => expect(livePauseOf({ ...base, isClaudeTurn: true, isLocked: true, isHeld: true })).toBe('working'))
  it('입력칸 잠금', () => expect(livePauseOf({ ...base, isLocked: true })).toBe('locked'))
  it('보낸 뒤 작업 시작을 기다리다 시간이 지나면 다시 듣는다', () => {
    expect(livePauseOf({ ...base, sentAt: 45000 })).toBe('sent')
    expect(livePauseOf({ ...base, sentAt: 50000 - SENT_WAIT_MS })).toBeNull()
  })
  it('취소해 잡아 둠', () => expect(livePauseOf({ ...base, isHeld: true })).toBe('held'))
})

describe('captionTail', () => {
  it('짧으면 그대로, 길면 끝부분', () => {
    expect(captionTail('승인')).toBe('승인')
    expect(captionTail('가'.repeat(100), 10)).toBe('…' + '가'.repeat(10))
  })
})
