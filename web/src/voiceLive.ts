/**
 * Live 음성 입력(계속 듣기 → 말 감지 → 받아쓰기 → 카운트다운 → 자동 보내기)의 순수 함수.
 * 말소리 감지(VAD) 상태 기계 `LiveVad`(끼어들기 문턱 포함), 부분 자막 요청 판정, 끼어든 말의 되울림 판정 `isEchoOfReply`. 규칙 → .claude/rules/voice-live.md
 * 마이크·브리지·요청은 voiceLiveInput.ts
 */
import { SPEECH_RMS, VOICE_SAMPLE_RATE } from './voice'

/** VAD 한 칸 = 50ms (hasSpeech 의 칸과 같다) */
export const LIVE_FRAME_SAMPLES = 800
const FRAME_MS = (LIVE_FRAME_SAMPLES / VOICE_SAMPLE_RATE) * 1000
/** 말 시작: 최근 6칸(300ms) 중 SPEECH_RMS 이상인 칸이 4개(200ms) — hasSpeech 의 0.015·200ms 와 같은 기준 */
export const LIVE_START_WINDOW = 6
export const LIVE_START_LOUD = 4
/** 말 끝: 조용한 칸이 20개(1초) 이어지면 */
export const LIVE_END_QUIET = 20
/** 앞 여유: 시작 판정 칸(6) 앞으로 10칸(500ms)을 더 붙인다 — 첫 음절(특히 약한 자음)이 잘리지 않게 */
export const LIVE_PREROLL = 10
/** 뒤 여유: 마지막 큰 칸 뒤 조용한 칸은 6칸(300ms)만 남긴다 (긴 무음 꼬리에 whisper 가 글을 지어내지 않게) */
export const LIVE_TAIL = 6
/** 한 조각 최대 길이(초). 서버 상한 60초보다 짧게 끊어 보낸다 */
export const LIVE_MAX_SECONDS = 55
const LIVE_MAX_FRAMES = (LIVE_MAX_SECONDS * 1000) / FRAME_MS
/** 부분 자막: 말이 1.5초 넘게 이어지면 1초마다 (앞 요청이 안 끝났으면 건너뛴다). 첫 자막을 1초 분량으로 받으면 whisper 가 엉뚱한 글을 내기도 해서 1.5초부터 */
export const LIVE_FIRST_PARTIAL_MS = 1500
export const LIVE_PARTIAL_INTERVAL_MS = 1000

/**
 * 끼어들기(비서 답을 읽는 중 사람이 말함)의 시작 판정 — 보통보다 높게·길게 (스피커 소리가 브라우저 에코 제거를 지나 남은 것을 말로 보지 않게).
 * RMS 0.03(보통 0.015 의 2배, +6dB) 이상인 칸이 최근 8칸(400ms) 중 6칸(300ms). 끝 판정·앞 여유(시작 판정 칸 앞 500ms)·뒤 여유는 보통과 같다
 */
export const BARGE_RMS = 0.03
export const BARGE_START_WINDOW = 8
export const BARGE_START_LOUD = 6
/** 읽기가 저절로 끝난 뒤에도 이만큼은 끼어들기 문턱을 쓴다 (마이크가 열린 채 이어지므로 스피커 꼬리·울림을 말로 보지 않게) */
export const BARGE_TAIL_GUARD_MS = 500

/** 50ms 칸 하나의 RMS (0~1) */
export function frameRms(samples: Int16Array, start = 0, length = samples.length - start): number {
  if (length <= 0) return 0
  let sum = 0
  for (let i = start; i < start + length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / length) / 32768
}

export type VadEvent =
  /** 말 시작 (앞 여유를 붙인 조각이 시작됐다) */
  | { type: 'start' }
  /** 최대 길이라 끊었다. 말은 이어지고 다음 조각이 바로 시작된다 */
  | { type: 'cut'; samples: Int16Array }
  /** 말 끝 (1초 조용). samples = 앞 여유 + 말 + 뒤 여유 300ms */
  | { type: 'end'; samples: Int16Array }

function concat(frames: Int16Array[]): Int16Array {
  const out = new Int16Array(frames.length * LIVE_FRAME_SAMPLES)
  frames.forEach((frame, index) => out.set(frame, index * LIVE_FRAME_SAMPLES))
  return out
}

/** 16kHz 16bit 소리를 조금씩 넣으면 말 시작·끊기·끝을 알린다 */
export class LiveVad {
  private rest = new Int16Array(0)
  /** 조용할 때 최근 칸 (앞 여유 + 시작 판정 칸) */
  private history: { frame: Int16Array; rms: number }[] = []
  /** 말하는 중인 조각의 칸. null = 조용 */
  private utterance: Int16Array[] | null = null
  private quietRun = 0
  /** 끼어들기 문턱 (BARGE_*). 말하는 중에 바뀌어도 그 말은 그대로 이어진다 */
  isStrict = false

  get isSpeaking(): boolean {
    return this.utterance !== null
  }

  /** 지금 조각의 길이(ms). 조용하면 0 */
  get utteranceMs(): number {
    return (this.utterance?.length ?? 0) * FRAME_MS
  }

  /** 지금 조각의 소리 (부분 자막용). 조용하면 null */
  current(): Int16Array | null {
    return this.utterance ? concat(this.utterance) : null
  }

  /** 버리고 처음부터 (쉬었다 다시 들을 때) */
  reset(): void {
    this.rest = new Int16Array(0)
    this.history = []
    this.utterance = null
    this.quietRun = 0
  }

  push(samples: Int16Array): VadEvent[] {
    const events: VadEvent[] = []
    const all = new Int16Array(this.rest.length + samples.length)
    all.set(this.rest)
    all.set(samples, this.rest.length)
    let offset = 0
    for (; offset + LIVE_FRAME_SAMPLES <= all.length; offset += LIVE_FRAME_SAMPLES) {
      const frame = all.slice(offset, offset + LIVE_FRAME_SAMPLES)
      this.pushFrame(frame, frameRms(frame), events)
    }
    this.rest = all.slice(offset)
    return events
  }

  private pushFrame(frame: Int16Array, rms: number, events: VadEvent[]): void {
    const isLoud = rms >= SPEECH_RMS
    if (!this.utterance) {
      const [threshold, size, needed] = this.isStrict ? [BARGE_RMS, BARGE_START_WINDOW, BARGE_START_LOUD] : [SPEECH_RMS, LIVE_START_WINDOW, LIVE_START_LOUD]
      this.history.push({ frame, rms })
      // 앞 여유(LIVE_PREROLL)는 어느 문턱이든 시작 판정 칸 앞에 붙인다
      while (this.history.length > LIVE_PREROLL + size) this.history.shift()
      const loud = this.history.slice(-size).filter((item) => item.rms >= threshold).length
      if (loud < needed) return
      this.utterance = this.history.map((item) => item.frame)
      this.history = []
      this.quietRun = 0
      events.push({ type: 'start' })
      return
    }
    this.utterance.push(frame)
    this.quietRun = isLoud ? 0 : this.quietRun + 1
    if (this.quietRun >= LIVE_END_QUIET) {
      const keep = this.utterance.length - (this.quietRun - LIVE_TAIL)
      events.push({
        type: 'end',
        samples: concat(this.utterance.slice(0, keep)),
      })
      this.utterance = null
      this.quietRun = 0
      return
    }
    if (this.utterance.length >= LIVE_MAX_FRAMES) {
      events.push({ type: 'cut', samples: concat(this.utterance) })
      this.utterance = []
    }
  }
}

/** 부분 자막을 지금 요청할지: 말하는 중, 앞 요청이 없고, 조각이 1.5초 넘었고, 지난 요청에서 1초 지났을 때 */
export function shouldRequestPartial(input: { isSpeaking: boolean; isInFlight: boolean; utteranceMs: number; lastPartialAt: number | null; now: number }): boolean {
  if (!input.isSpeaking || input.isInFlight || input.utteranceMs < LIVE_FIRST_PARTIAL_MS) return false
  return input.lastPartialAt === null || input.now - input.lastPartialAt >= LIVE_PARTIAL_INTERVAL_MS
}

/** 받아쓴 말을 넘길 때: 받은 글이 있고, 말하는 중이 아니고, 받아쓰기를 기다리는 조각이 없을 때 (이어서 말한 것까지 한 번에) */
export function isReadyToSend(input: { hasText: boolean; isSpeaking: boolean; pendingFinals: number }): boolean {
  return input.hasText && !input.isSpeaking && input.pendingFinals === 0
}

/** 비교용: 소문자, 글자·숫자만 */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * 끼어들어 받아쓴 말이 읽던 답의 되울림(스피커 소리를 다시 받아씀)인지 (순수). 받아쓴 글(글자·숫자만)이 4자 이상이고
 * 그 두 글자 묶음의 60% 이상이 읽던 답에 있으면 되울림으로 본다 — whisper 는 들은 답을 거의 그대로 적어 80~100% 가 겹치고,
 * 사람이 끼어든 말("잠깐 그거 말고 Andrew 한테")은 답과 겹치는 묶음이 적다. 4자 미만("네"·"잠깐")은 가르지 못해 되울림으로 보지 않는다
 */
export const ECHO_MIN_CHARS = 4
export const ECHO_OVERLAP = 0.6
export function isEchoOfReply(transcript: string, reply: string): boolean {
  const said = squash(transcript)
  if (said.length < ECHO_MIN_CHARS) return false
  const read = squash(reply)
  const readPairs = new Set<string>()
  for (let i = 0; i + 1 < read.length; i++) readPairs.add(read.slice(i, i + 2))
  let shared = 0
  for (let i = 0; i + 1 < said.length; i++) if (readPairs.has(said.slice(i, i + 2))) shared += 1
  return shared / (said.length - 1) >= ECHO_OVERLAP
}

/** 자막 줄에 보일 글: 길면 끝부분만 "…" + 뒤 n자 */
export function captionTail(text: string, max = 80): string {
  return text.length <= max ? text : `…${text.slice(text.length - max)}`
}
