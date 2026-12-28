/**
 * Live 답 읽기(TTS) 설정: 엔진(PC 목소리·기기 음성)과 엔진마다 고른 음성·읽기 속도. 이 기기 localStorage `pray.liveVoice` 에 둔다 (음성 목록이 기기마다 달라서).
 * 규칙 → .claude/rules/voice-live.md "앱 전체 Live". 설정 창 Voice 탭(VoiceTab.tsx)이 바꾸고 speech.ts 가 읽을 때마다 본다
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

/** pc = 이 PC 서버가 만든 소리 (Supertonic 3, POST /api/voice/tts), device = 기기 음성 (speechSynthesis·안드로이드 앱 TTS) */
export type SpeechEngine = 'pc' | 'device'

/** PC 목소리 (서버 TTS_VOICES 와 같다) */
export const PC_VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'] as const
export type PcVoice = (typeof PC_VOICES)[number]

/**
 * PC 목소리 속도 칸 (Supertonic speed: 말 길이를 이 값으로 나눈다). 앞선 측정: 1.05 = 초당 5.4~7.0 음절, 0.9 = 4.9~5.6 —
 * 기기 음성 Slow(4.46)보다 빨라서 더 느린 칸을 둔다
 */
export const PC_SPEED_OPTIONS: readonly { value: SpeechRate; label: string; speed: number }[] = [
  { value: 'slower', label: 'Slower', speed: 0.75 },
  { value: 'slow', label: 'Slow', speed: 0.85 },
  { value: 'normal', label: 'Normal', speed: 0.95 },
  { value: 'fast', label: 'Fast', speed: 1.05 },
]

export interface SpeechSettings {
  engine: SpeechEngine
  /** 기기 음성: 고른 음성 이름. null = Auto (기기 내장 한국어 음성 중 기본·처음 것) */
  voice: string | null
  /** 기기 음성 속도 */
  rate: SpeechRate
  pcVoice: PcVoice
  pcSpeed: SpeechRate
}

/**
 * 기본은 기기 음성 (PC 목소리는 모델을 받아야 쓸 수 있다). 기본 속도는 한 칸 느리게 — 엔진 기본값(1)이 빠르다는 말을 듣고.
 * PC 목소리 기본 F1 (앞선 시험에서 F2·0.9 가 숫자를 잘못 읽은 적이 있다)
 */
export const DEFAULT_SPEECH_SETTINGS: SpeechSettings = { engine: 'device', voice: null, rate: 'slow', pcVoice: 'F1', pcSpeed: 'slow' }

export function pcSpeedValue(speed: SpeechRate): number {
  return PC_SPEED_OPTIONS.find((option) => option.value === speed)?.speed ?? 0.85
}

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
  const isRate = (value: unknown): value is SpeechRate => SPEECH_RATE_OPTIONS.some((option) => option.value === value)
  const rate = isRate(record.rate) ? record.rate : DEFAULT_SPEECH_SETTINGS.rate
  const engine = record.engine === 'pc' || record.engine === 'device' ? record.engine : DEFAULT_SPEECH_SETTINGS.engine
  const pcVoice = PC_VOICES.includes(record.pcVoice as PcVoice) ? (record.pcVoice as PcVoice) : DEFAULT_SPEECH_SETTINGS.pcVoice
  const pcSpeed = isRate(record.pcSpeed) ? record.pcSpeed : DEFAULT_SPEECH_SETTINGS.pcSpeed
  return { engine, voice, rate, pcVoice, pcSpeed }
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
