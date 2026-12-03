/**
 * Live 답 읽기(TTS) 설정: 고른 음성·읽기 속도. 이 기기 localStorage `pray.liveVoice` 에 둔다 (음성 목록이 기기마다 달라서).
 * 규칙 → .claude/rules/voice.md "앱 전체 Live". 설정 창 Voice 탭(VoiceTab.tsx)이 바꾸고 speech.ts 가 읽을 때마다 본다
 */

export type SpeechRate = 'slower' | 'slow' | 'normal' | 'fast'

/**
 * 속도 칸. rate = SpeechSynthesisUtterance.rate·안드로이드 setSpeechRate 값.
 * Windows 의 Chrome·트레이 창(Electron)은 rate 를 SAPI 정수 `trunc(10·log10(rate))` 로 바꿔 0.8~1.25 가 모두 0(그대로)이 된다 —
 * 그래서 칸마다 SAPI -2·-1·0·+1 이 되는 값을 쓴다 (Heami 실측 말 빠르기: 기본의 0.80·0.89·1·약 1.1배)
 */
export const SPEECH_RATE_OPTIONS: readonly { value: SpeechRate; label: string; rate: number }[] = [
  { value: 'slower', label: 'Slower', rate: 0.63 },
  { value: 'slow', label: 'Slow', rate: 0.79 },
  { value: 'normal', label: 'Normal', rate: 1 },
  { value: 'fast', label: 'Fast', rate: 1.26 },
]

export interface SpeechSettings {
  /** 고른 음성 이름. null = Auto (기기 내장 한국어 음성 중 기본·처음 것) */
  voice: string | null
  rate: SpeechRate
}

/** 기본 속도는 한 칸 느리게 — 엔진 기본값(1)이 빠르다는 말을 듣고 */
export const DEFAULT_SPEECH_SETTINGS: SpeechSettings = { voice: null, rate: 'slow' }

export function speechRateValue(rate: SpeechRate): number {
  return SPEECH_RATE_OPTIONS.find((option) => option.value === rate)?.rate ?? 1
}

/** 저장한 JSON 글 → 설정. 못 읽거나 모르는 값은 그 칸만 기본값 */
export function parseSpeechSettings(raw: string | null): SpeechSettings {
  let value: unknown = null
  try {
    value = raw ? JSON.parse(raw) : null
  } catch {
    value = null
  }
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const voice = typeof record.voice === 'string' && record.voice.trim() ? record.voice : null
  const rate = SPEECH_RATE_OPTIONS.some((option) => option.value === record.rate) ? (record.rate as SpeechRate) : DEFAULT_SPEECH_SETTINGS.rate
  return { voice, rate }
}

/** 설정 창 고르기 칸의 값: 고른 음성이 지금 목록에 없으면(없어진 음성·목록을 아직 못 받음) Auto 로 보인다 (저장 값은 그대로 둔다) */
export function shownVoice(chosen: string | null, names: readonly string[]): string | null {
  return chosen && names.includes(chosen) ? chosen : null
}

const STORAGE_KEY = 'pray.liveVoice'

let current: SpeechSettings | null = null
const listeners = new Set<() => void>()

export function speechSettings(): SpeechSettings {
  if (current) return current
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    raw = null
  }
  current = parseSpeechSettings(raw)
  return current
}

export function setSpeechSettings(next: SpeechSettings): void {
  current = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 저장 못 해도 이 페이지에서는 걸린다
  }
  for (const listener of listeners) listener()
}

export function subscribeSpeechSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
