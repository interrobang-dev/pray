/**
 * 통화 카드(LiveCall.tsx)의 단계 글자와 소리 파형 모양 (순수). 규칙 → .claude/rules/live-call.md
 * Live 단계(assistantLive.ts liveReducer) + 듣기 엔진 단계 + 음소거 + 보내기 연출로 정한다
 */
import { speakingTextOf, type LivePhase } from './assistantLive'
import type { ShowStage } from './liveShow'
import type { ListenState } from './voiceLiveInput'

/** 파형: mic = 실제 마이크 레벨, speak = 읽는 동안 움직이는 연출(TTS 레벨을 얻지 못한다), rest = 낮게 멈춤 */
export type WaveMode = 'mic' | 'speak' | 'rest'

export interface CallStage {
  /** 카드 위 이름 아래 한 줄 */
  label: string
  wave: WaveMode
  /** 쉬는 단계(마이크 닫힘)면 회색 글자 */
  isPaused: boolean
}

export interface CallStageInput {
  phase: LivePhase
  listenState: ListenState
  isMuted: boolean
  /** 보내기 연출 중인 단계 (없으면 null) */
  showStage: ShowStage | null
  targetName: string | null
  /** 읽는 중 말해서 끊을 수 있다 (끼어들기 — 마이크가 높은 문턱으로 열려 있다) */
  canInterrupt?: boolean
  /** 비서가 소리 없이 일하는 중인데 마이크가 열려 있다 */
  canTalk?: boolean
}

export function callStageOf({ phase, listenState, isMuted, showStage, targetName, canInterrupt = false, canTalk = false }: CallStageInput): CallStage {
  if (showStage && showStage !== 'done' && targetName) return { label: `Instructing ${targetName}`, wave: 'rest', isPaused: true }
  // 차례 도중 말을 읽는 중: 아직 일하는 중인 것도 알린다
  if (phase.kind === 'working' && speakingTextOf(phase) !== null)
    return { label: canInterrupt ? 'Speaking · Talk to interrupt' : 'Speaking · Still working', wave: 'speak', isPaused: false }
  switch (speakingTextOf(phase) !== null ? 'reading' : phase.kind) {
    case 'off':
      return { label: 'Call ended', wave: 'rest', isPaused: true }
    case 'waking':
      return { label: 'Connecting · Starting the assistant…', wave: 'rest', isPaused: true }
    case 'listening':
      if (isMuted) return { label: 'Muted · Unmute to talk', wave: 'rest', isPaused: true }
      if (listenState === 'starting') return { label: 'Starting the microphone…', wave: 'rest', isPaused: true }
      if (listenState === 'speaking') return { label: 'Listening · Hearing you', wave: 'mic', isPaused: false }
      if (listenState === 'transcribing') return { label: 'Transcribing…', wave: 'rest', isPaused: false }
      return { label: 'Listening', wave: 'mic', isPaused: false }
    case 'sent':
      return { label: 'Sent · Waiting for the assistant', wave: 'rest', isPaused: true }
    case 'working':
      return canTalk ? { label: 'Working · Talk to add more', wave: 'mic', isPaused: false } : { label: 'Assistant is working', wave: 'rest', isPaused: true }
    case 'fetching':
      return { label: 'Getting the reply…', wave: 'rest', isPaused: true }
    case 'reading':
      return { label: canInterrupt ? 'Speaking · Talk to interrupt' : 'Speaking', wave: 'speak', isPaused: false }
  }
}

/** 자막 한 줄 (내 말·비서 답) */
export interface CaptionLine {
  id: number
  who: 'you' | 'assistant'
  text: string
}

/** 자막은 최근 몇 줄만 둔다 */
export const CAPTION_LIMIT = 3

/** 새 줄을 더하고 최근 CAPTION_LIMIT 줄만 남긴다 */
export function withCaption(lines: readonly CaptionLine[], line: CaptionLine): CaptionLine[] {
  return [...lines, line].slice(-CAPTION_LIMIT)
}

/** 전체보기 팝업의 자막: 내 말·비서 답마다 마지막 한 줄. 말하는 중이면(부분 자막이 따로 보인다) 앞에 한 내 말은 뺀다 */
export function latestCaptions(lines: readonly CaptionLine[], isTalking: boolean): CaptionLine[] {
  return lines.filter((line, index) => !(isTalking && line.who === 'you') && !lines.slice(index + 1).some((later) => later.who === line.who))
}

/** 마이크 조각 → 파형 레벨 0~1 (RMS 의 제곱근을 늘림 — 작은 말소리도 보이게) */
export function micLevel(samples: Int16Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (const sample of samples) sum += (sample / 32768) ** 2
  return Math.min(1, Math.sqrt(Math.sqrt(sum / samples.length)) * 2.2)
}
