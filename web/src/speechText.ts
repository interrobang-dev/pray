/**
 * 비서 답 읽기(TTS)의 순수 함수: 마크다운 답 → 소리로 읽기 좋은 글, 끊어 읽을 조각, 기기 내장 한국어 음성 고르기.
 * 규칙 → .claude/rules/voice-live.md "앱 전체 Live". 읽기 자체는 speech.ts
 */

/** 이보다 긴 인라인 코드는 읽지 않는다 (명령·식별자 한두 낱말만 읽는다) */
const MAX_INLINE_CODE = 30

/** 경로를 이름만 남기고 줄인다: `C:\a\b\Chat.tsx` · `web/src/Chat.tsx` · `~/x/y` → 마지막 칸 */
function shortenPaths(text: string): string {
  return text.replace(/(?<![\w/\\])(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|[\\/])?(?:[\w@.-]+[\\/]){2,}([\w@.-]+)/g, '$1').replace(/(?<![\w/\\])[A-Za-z]:[\\/]([\w@.-]+)/g, '$1')
}

/**
 * 마크다운 답 → 읽을 글. 코드 블록·표·그림·URL·HTML 태그는 빼고, 링크는 글자만, 강조·제목·목록·인용 기호는 떼고,
 * 긴 경로는 마지막 이름만 남긴다. 줄은 `\n` 으로 남긴다 (조각 나누기가 문장 끝으로 본다). 읽을 것이 없으면 ''
 */
export function speakableText(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, '\n')
  // 코드 블록 (``` 또는 ~~~, 닫히지 않았으면 끝까지)
  text = text.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm, '\n')
  const lines: string[] = []
  for (const raw of text.split('\n')) {
    let line = raw.trim()
    // 표 줄 (| 로 시작하거나 구분 줄)
    if (/^\|/.test(line) || /^:?-{3,}:?(\s*\|\s*:?-{3,}:?)+\s*\|?$/.test(line)) continue
    // 가로줄
    if (/^([-*_])(\s*\1){2,}$/.test(line)) continue
    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^(>\s*)+/, '')
      .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
    line = line
      .replace(/<[^>\n]+>/g, ' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, ' ')
      .replace(/`([^`\n]*)`/g, (_match, code: string) => (code.length <= MAX_INLINE_CODE ? code : ' '))
      .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
      .replace(/(?<![\w*])\*(?!\s)([^*\n]+?)\*(?![\w*])/g, '$1')
      .replace(/(?<![\w_])_(?!\s)([^_\n]+?)_(?![\w_])/g, '$1')
    line = shortenPaths(line)
      .replace(/[ \t]+/g, ' ')
      .replace(/\s+([.,!?])/g, '$1')
      .trim()
    if (line && /[\p{L}\p{N}]/u.test(line)) lines.push(line)
  }
  return lines.join('\n')
}

/** 한 번에 읽을 조각 최대 글자 수 (Chrome speechSynthesis 는 긴 글을 중간에 멈추기도 한다) */
export const SPEECH_CHUNK_CHARS = 180

/** 문장 끝·줄바꿈에서 나눈 문장들. 한 문장이 max 보다 길면 쉼표·공백에서 자른다 (모으지 않는다) */
export function speechSentences(text: string, max: number): string[] {
  const sentences = text
    .split(/\n+|(?<=[.!?。…])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
  const pieces: string[] = []
  for (const sentence of sentences) {
    let rest = sentence
    while (rest.length > max) {
      const window = rest.slice(0, max + 1)
      let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf(' '))
      if (cut < max / 3) cut = max
      pieces.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).replace(/^[,\s]+/, '')
    }
    if (rest) pieces.push(rest)
  }
  return pieces
}

/** 문장 끝·줄바꿈에서 나누고 max 를 넘지 않게 모은다. 한 문장이 길면 쉼표·공백에서 자른다 */
export function speechChunks(text: string, max = SPEECH_CHUNK_CHARS): string[] {
  const pieces = speechSentences(text, max)
  const chunks: string[] = []
  for (const piece of pieces) {
    const last = chunks.length - 1
    if (last >= 0 && chunks[last].length + 1 + piece.length <= max) chunks[last] = `${chunks[last]} ${piece}`
    else chunks.push(piece)
  }
  return chunks
}

/** PC 목소리 한 요청 글 상한 (모델이 한국어를 한 번에 120자까지 넣는다. 서버 상한은 300자) */
export const PC_SPEECH_CHUNK_CHARS = 120

/**
 * PC 목소리로 읽을 조각: 문장 하나씩 (첫 소리가 빨리 나게 — 앞 조각을 읽는 동안 다음 조각을 만든다).
 * 글자·숫자가 없는 조각은 뺀다
 */
export function pcSpeechChunks(text: string): string[] {
  return speechSentences(text, PC_SPEECH_CHUNK_CHARS).filter((piece) => /[\p{L}\p{N}]/u.test(piece))
}

/** 고를 수 있는 음성 (SpeechSynthesisVoice 의 쓰는 칸만) */
export interface SpeechVoiceInfo {
  name: string
  lang: string
  localService: boolean
  default: boolean
}

/** 고를 수 있는 음성 = 기기 내장(localService) 한국어 음성. 클라우드 음성은 읽을 글을 밖으로 보내므로 넣지 않는다 */
export function onDeviceKoreanVoices<T extends SpeechVoiceInfo>(voices: readonly T[]): T[] {
  return voices.filter((voice) => voice.localService && /^ko(?:[-_]|$)/i.test(voice.lang))
}

/**
 * 읽을 음성. chosen(설정 창에서 고른 이름)이 고를 수 있는 음성에 있으면 그것, 없으면(Auto·없어진 음성) 기본 음성이 그중이면 그것, 아니면 처음 것. 없으면 null
 */
export function pickSpeechVoice<T extends SpeechVoiceInfo>(voices: readonly T[], chosen: string | null = null): T | null {
  const korean = onDeviceKoreanVoices(voices)
  return (chosen ? korean.find((voice) => voice.name === chosen) : undefined) ?? korean.find((voice) => voice.default) ?? korean[0] ?? null
}

/**
 * Web Speech 의 utterance 오류 코드 → 화면 이유 (영어). not-allowed = 사용자 동작 없이 읽기를 막음(Chrome 자동 재생 규칙),
 * 그 밖의 알려진 코드는 짧은 말로, 모르는 코드는 그대로 괄호에
 */
export function speechErrorText(error: string): string {
  switch (error) {
    case 'not-allowed':
      return 'Audio is blocked by the browser'
    case 'audio-busy':
    case 'audio-hardware':
      return 'The speaker is busy or missing'
    case 'synthesis-unavailable':
    case 'synthesis-failed':
    case 'voice-unavailable':
      return 'The device voice failed'
    default:
      return `Couldn't read aloud (${error})`
  }
}
