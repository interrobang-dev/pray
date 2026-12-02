/**
 * Live 음성 입력(계속 듣기 → 말 감지 → 받아쓰기 → 카운트다운 → 자동 보내기)의 순수 함수.
 * 말소리 감지(VAD) 상태 기계 `LiveVad`, 부분 자막 요청 판정, 카운트다운, 듣기를 쉴 이유. 규칙 → .claude/rules/voice.md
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
/** 자동 보내기 카운트다운 */
export const AUTO_SEND_MS = 3000
/** 자동 보낸 뒤 Claude 가 작업을 시작하길 기다리는 최대 시간 (그 사이 듣지 않는다. 슬래시 명령처럼 작업이 안 생기면 이 뒤 다시 듣는다) */
export const SENT_WAIT_MS = 10000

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
  private history: { frame: Int16Array; isLoud: boolean }[] = []
  /** 말하는 중인 조각의 칸. null = 조용 */
  private utterance: Int16Array[] | null = null
  private quietRun = 0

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
      this.pushFrame(frame, frameRms(frame) >= SPEECH_RMS, events)
    }
    this.rest = all.slice(offset)
    return events
  }

  private pushFrame(frame: Int16Array, isLoud: boolean, events: VadEvent[]): void {
    if (!this.utterance) {
      this.history.push({ frame, isLoud })
      if (this.history.length > LIVE_PREROLL + LIVE_START_WINDOW) this.history.shift()
      const loud = this.history.slice(-LIVE_START_WINDOW).filter((item) => item.isLoud).length
      if (loud < LIVE_START_LOUD) return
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
      events.push({ type: 'end', samples: concat(this.utterance.slice(0, keep)) })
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

/** 카운트다운 남은 ms (0 이면 보낸다) */
export function countdownLeft(startedAt: number, now: number, total = AUTO_SEND_MS): number {
  return Math.max(0, total - (now - startedAt))
}

/** 카운트다운 글자 "3" "2" "1" */
export function countdownSeconds(leftMs: number): number {
  return Math.max(1, Math.ceil(leftMs / 1000))
}

/** 카운트다운을 시작해도 되는지: 넣은 글이 있고, 말하는 중이 아니고, 받아쓰기를 기다리는 조각이 없을 때 */
export function isReadyToAutoSend(input: { hasInserted: boolean; isSpeaking: boolean; pendingFinals: number }): boolean {
  return input.hasInserted && !input.isSpeaking && input.pendingFinals === 0
}

/** 듣기를 쉬는 이유 (마이크를 닫는다). null = 듣는다 */
export type LivePause = 'working' | 'locked' | 'sent' | 'held'

/**
 * Claude 차례(작업 중·승인 대기) > 입력칸 잠금(질문·인계) > 방금 자동 보냄(작업 시작을 기다림) > 사람이 자동 보내기를 취소함(입력칸이 빌 때까지)
 */
export function livePauseOf(input: { isClaudeTurn: boolean; isLocked: boolean; sentAt: number | null; now: number; isHeld: boolean }): LivePause | null {
  if (input.isClaudeTurn) return 'working'
  if (input.isLocked) return 'locked'
  if (input.sentAt !== null && input.now - input.sentAt < SENT_WAIT_MS) return 'sent'
  if (input.isHeld) return 'held'
  return null
}

/** 자막 줄에 보일 글: 길면 끝부분만 "…" + 뒤 n자 */
export function captionTail(text: string, max = 80): string {
  return text.length <= max ? text : `…${text.slice(text.length - max)}`
}
