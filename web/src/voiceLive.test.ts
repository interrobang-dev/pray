import { describe, expect, it } from 'vitest'
import { BARGE_RMS, captionTail, frameRms, isEchoOfReply, isReadyToSend, LIVE_FRAME_SAMPLES, LIVE_MAX_SECONDS, LiveVad, shouldRequestPartial, type VadEvent } from './voiceLive'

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
  const base = {
    isSpeaking: true,
    isInFlight: false,
    utteranceMs: 1500,
    lastPartialAt: null,
    now: 10000,
  }
  it('말 1.5초 넘으면 첫 요청', () => expect(shouldRequestPartial(base)).toBe(true))
  it('앞 요청이 안 끝났으면 건너뛴다', () => expect(shouldRequestPartial({ ...base, isInFlight: true })).toBe(false))
  it('1.5초 안 됐으면 기다린다', () => expect(shouldRequestPartial({ ...base, utteranceMs: 1400 })).toBe(false))
  it('지난 요청에서 1초', () => {
    expect(shouldRequestPartial({ ...base, lastPartialAt: 9500 })).toBe(false)
    expect(shouldRequestPartial({ ...base, lastPartialAt: 9000 })).toBe(true)
  })
  it('조용하면 안 한다', () => expect(shouldRequestPartial({ ...base, isSpeaking: false })).toBe(false))
})

describe('isReadyToSend', () => {
  it('받은 글이 있고 말·받아쓰기가 다 끝났을 때만', () => {
    expect(isReadyToSend({ hasText: true, isSpeaking: false, pendingFinals: 0 })).toBe(true)
    expect(isReadyToSend({ hasText: true, isSpeaking: true, pendingFinals: 0 })).toBe(false)
    expect(isReadyToSend({ hasText: true, isSpeaking: false, pendingFinals: 1 })).toBe(false)
    expect(isReadyToSend({ hasText: false, isSpeaking: false, pendingFinals: 0 })).toBe(false)
  })
})

describe('captionTail', () => {
  it('짧으면 그대로, 길면 끝부분', () => {
    expect(captionTail('승인')).toBe('승인')
    expect(captionTail('가'.repeat(100), 10)).toBe('…' + '가'.repeat(10))
  })
})

describe('LiveVad 끼어들기 문턱 (isStrict)', () => {
  // 보통 문턱(0.015)은 넘지만 끼어들기 문턱(0.03)은 못 넘는 크기 — 에코 제거 뒤 남은 스피커 소리 흉내
  const echo = (n: number) => frames(n, 0.03) // RMS ≈ 0.021
  const strictVad = () => {
    const vad = new LiveVad()
    vad.isStrict = true
    return vad
  }

  it('보통 문턱이면 시작하는 작은 소리도 끼어들기 문턱이면 시작하지 않는다', () => {
    expect(frameRms(echo(1))).toBeLessThan(BARGE_RMS)
    expect(feed(new LiveVad(), quiet(20), echo(20)).map((e) => e.type)).toEqual(['start'])
    expect(feed(strictVad(), quiet(20), echo(60))).toEqual([])
  })

  it('큰 칸 5개(250ms)로는 시작하지 않고 6개(300ms)면 시작한다', () => {
    expect(feed(strictVad(), quiet(20), loud(5), quiet(30))).toEqual([])
    expect(feed(strictVad(), quiet(20), loud(6), quiet(1)).map((e) => e.type)).toEqual(['start'])
  })

  it('앞 여유 500ms 는 끼어들기에서도 판정 칸(8칸) 앞에 붙는다', () => {
    const vad = strictVad()
    const events = feed(vad, quiet(40), loud(30), quiet(25))
    expect(events.map((e) => e.type)).toEqual(['start', 'end'])
    // 시작 판정 때 history = 조용 12 + 큰 6 (18칸) → 큰 24칸 더 → 뒤 여유 6칸
    expect((events[1] as { samples: Int16Array }).samples.length / LIVE_FRAME_SAMPLES).toBe(12 + 30 + 6)
  })

  it('말하는 중에 문턱이 풀려도(읽기를 멈춤) 그 말은 이어진다', () => {
    const vad = strictVad()
    expect(feed(vad, quiet(20), loud(8)).map((e) => e.type)).toEqual(['start'])
    vad.isStrict = false
    const events = feed(vad, echo(10), loud(10), quiet(25))
    expect(events.map((e) => e.type)).toEqual(['end'])
  })
})

describe('isEchoOfReply', () => {
  const reply = '네, 알겠습니다. 지금 바로 Andrew 에게 npm test 를 돌리라고 전할게요.'
  it('읽던 답을 거의 그대로 받아쓴 것은 되울림', () => {
    expect(isEchoOfReply('지금 바로 Andrew에게 npm test를 돌리라고', reply)).toBe(true)
    expect(isEchoOfReply('알겠습니다 지금 바로', reply)).toBe(true)
  })
  it('사람이 끼어든 다른 말은 되울림이 아니다', () => {
    expect(isEchoOfReply('잠깐 그거 말고 Benjamin 한테 빌드해 달라고 해', reply)).toBe(false)
    expect(isEchoOfReply('아니 취소해', reply)).toBe(false)
  })
  it('4자 미만은 가르지 못해 되울림으로 보지 않는다', () => {
    expect(isEchoOfReply('네', reply)).toBe(false)
    expect(isEchoOfReply('알겠습', reply)).toBe(false)
  })
})
