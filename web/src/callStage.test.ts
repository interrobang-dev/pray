import { describe, expect, it } from 'vitest'
import { callStageOf, CAPTION_LIMIT, latestCaptions, micLevel, withCaption, type CallStageInput } from './callStage'

const base: CallStageInput = { phase: { kind: 'listening' }, listenState: 'listening', isMuted: false, showStage: null, targetName: null }

describe('callStageOf', () => {
  it('Live 단계마다 글자와 파형', () => {
    expect(callStageOf({ ...base, phase: { kind: 'waking', since: 0 } })).toMatchObject({ wave: 'rest', isPaused: true })
    expect(callStageOf(base)).toEqual({ label: 'Listening', wave: 'mic', isPaused: false })
    expect(callStageOf({ ...base, listenState: 'starting' }).wave).toBe('rest')
    expect(callStageOf({ ...base, listenState: 'speaking' })).toEqual({ label: 'Listening · Hearing you', wave: 'mic', isPaused: false })
    expect(callStageOf({ ...base, listenState: 'transcribing' }).label).toBe('Transcribing…')
    expect(callStageOf({ ...base, phase: { kind: 'sent', at: 0 } }).isPaused).toBe(true)
    expect(callStageOf({ ...base, phase: { kind: 'working' } }).label).toBe('Assistant is working')
    expect(callStageOf({ ...base, phase: { kind: 'fetching', since: 0 } }).wave).toBe('rest')
    expect(callStageOf({ ...base, phase: { kind: 'reading', text: '네' } })).toEqual({ label: 'Speaking', wave: 'speak', isPaused: false })
  })

  it('끼어들 수 있으면 읽는 중 글자에 알린다', () => {
    const reading = { ...base, phase: { kind: 'reading', text: '네' } as const }
    expect(callStageOf({ ...reading, canInterrupt: true })).toEqual({ label: 'Speaking · Talk to interrupt', wave: 'speak', isPaused: false })
    expect(callStageOf({ ...base, canInterrupt: true }).label).toBe('Listening')
  })

  it('소리 없이 일하는 중 말할 수 있으면 알리고, 읽는 중에는 읽는 글자', () => {
    const working = { ...base, canTalk: true, phase: { kind: 'working' } as const }
    expect(callStageOf(working)).toEqual({ label: 'Working · Talk to add more', wave: 'mic', isPaused: false })
    expect(callStageOf({ ...working, canTalk: false }).label).toBe('Assistant is working')
  })

  it('차례 도중 말을 읽는 중이면 읽는 중 + 아직 일하는 중, 답을 받는 중이면 읽는 중', () => {
    const working = { ...base, phase: { kind: 'working', said: ['네, 메모장 열게요'] } as const }
    expect(callStageOf(working)).toEqual({ label: 'Speaking · Still working', wave: 'speak', isPaused: false })
    expect(callStageOf({ ...working, canInterrupt: true }).label).toBe('Speaking · Talk to interrupt')
    expect(callStageOf({ ...working, showStage: 'typing', targetName: 'Andrew' }).label).toBe('Instructing Andrew')
    expect(callStageOf({ ...base, phase: { kind: 'fetching', since: 0, said: ['네'] } })).toEqual({ label: 'Speaking', wave: 'speak', isPaused: false })
  })

  it('음소거면 듣는 단계여도 마이크 파형이 아니다', () => {
    expect(callStageOf({ ...base, isMuted: true })).toEqual({ label: 'Muted · Unmute to talk', wave: 'rest', isPaused: true })
    // 읽는 중에는 음소거와 상관없이 읽는다
    expect(callStageOf({ ...base, isMuted: true, phase: { kind: 'reading', text: '네' } }).wave).toBe('speak')
  })

  it('보내기 연출 중이면 지시 중, 끝나면 원래 단계', () => {
    const working = { ...base, phase: { kind: 'working' } as const, targetName: 'Andrew' }
    expect(callStageOf({ ...working, showStage: 'typing' }).label).toBe('Instructing Andrew')
    expect(callStageOf({ ...working, showStage: 'done' }).label).toBe('Assistant is working')
  })
})

describe('withCaption', () => {
  it('최근 줄만 남긴다', () => {
    let lines = withCaption([], { id: 1, who: 'you', text: 'a' })
    for (let id = 2; id <= 5; id++) lines = withCaption(lines, { id, who: 'assistant', text: String(id) })
    expect(lines).toHaveLength(CAPTION_LIMIT)
    expect(lines.at(-1)?.id).toBe(5)
  })
})

describe('latestCaptions', () => {
  const lines = [
    { id: 1, who: 'you', text: 'a' },
    { id: 2, who: 'assistant', text: 'b' },
    { id: 3, who: 'assistant', text: 'c' },
  ] as const

  it('내 말과 비서 답을 마지막 한 줄씩, 말한 차례대로', () => {
    expect(latestCaptions(lines, false).map((line) => line.id)).toEqual([1, 3])
  })

  it('말하는 중이면 앞에 한 내 말은 뺀다', () => {
    expect(latestCaptions(lines, true).map((line) => line.id)).toEqual([3])
  })
})

describe('micLevel', () => {
  it('무음 0, 큰 소리 1 에 가깝게, 작은 말소리도 보인다', () => {
    expect(micLevel(new Int16Array(800))).toBe(0)
    expect(micLevel(new Int16Array(800).fill(32000))).toBe(1)
    // RMS 0.015 (말소리 판정 문턱) 쯤이면 파형이 보일 만큼
    expect(micLevel(new Int16Array(800).fill(Math.round(0.015 * 32768)))).toBeGreaterThan(0.2)
  })
})
