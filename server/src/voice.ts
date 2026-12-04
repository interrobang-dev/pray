/**
 * 음성 입력(눌러서 말하기)의 순수 함수: config.json `voice` 해석, 받은 wav 꼴 검사, whisper 힌트(prompt) 만들기, 받아 적은 글 정리.
 * whisper-server 를 띄우고 부르는 쪽은 whisperServer.ts
 */

export interface VoiceConfig {
  /** whisper-server.exe 절대 경로 */
  whisperServer: string
  /** ggml 모델 파일 절대 경로 */
  model: string
  /** whisper-server 가 127.0.0.1 에서 열 포트 */
  port: number
}

export const DEFAULT_WHISPER_PORT = 8178

/** config.json 의 `voice`. 두 경로가 빈 글이 아닌 문자열일 때만 켠다. port 는 1~65535 정수(빼면 8178), 틀리면 끈다 */
export function parseVoiceConfig(raw: unknown): VoiceConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const { whisperServer, model, port } = raw as Record<string, unknown>
  if (typeof whisperServer !== 'string' || !whisperServer.trim()) return null
  if (typeof model !== 'string' || !model.trim()) return null
  if (port !== undefined && (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)) return null
  return { whisperServer: whisperServer.trim(), model: model.trim(), port: (port as number | undefined) ?? DEFAULT_WHISPER_PORT }
}

/**
 * config.json 의 `voice.remote`: 받아쓰기·PC 목소리를 넘길 다른 PC 의 Pray 주소 (예 `http://1-home:4710`).
 * http(s) 이고 사용자 정보·경로·쿼리·# 가 없을 때만 origin 으로 (끝 슬래시는 뗀다). 없거나 틀리면 null
 */
export function parseVoiceRemote(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null
  const { remote } = raw as Record<string, unknown>
  if (typeof remote !== 'string' || !remote.trim()) return null
  let url: URL
  try {
    url = new URL(remote.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password || url.search || url.hash || url.pathname.replace(/\/+$/, '') !== '') return null
  return url.origin
}

/** 녹음 길이 상한(초). 화면도 이 길이에서 저절로 멈춘다 (web/src/voice.ts MAX_RECORD_SECONDS) */
export const MAX_VOICE_SECONDS = 60
/** 16kHz mono 16bit = 초당 32,000바이트. 머리·덧붙은 chunk 몫으로 4KB 를 더 받는다 */
export const MAX_VOICE_BYTES = MAX_VOICE_SECONDS * 32_000 + 4096

/**
 * 받은 본문이 16kHz mono 16bit PCM wav 인지 보고 PCM 바이트 수를 준다 (아니면 null).
 * chunk 를 차례로 넘겨 fmt·data 를 찾는다 (LIST 같은 덧붙은 chunk 가 있어도 된다)
 */
export function wavPcmBytes(wav: Buffer): number | null {
  if (wav.length < 12 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') return null
  let offset = 12
  let isFormatOk = false
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4)
    const size = wav.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > wav.length) return null
      const format = wav.readUInt16LE(body)
      const channels = wav.readUInt16LE(body + 2)
      const sampleRate = wav.readUInt32LE(body + 4)
      const bits = wav.readUInt16LE(body + 14)
      isFormatOk = format === 1 && channels === 1 && sampleRate === 16000 && bits === 16
      if (!isFormatOk) return null
    } else if (id === 'data') {
      // 녹음기가 길이를 모르고 쓴 0xFFFFFFFF 등은 파일 끝까지로 본다
      return isFormatOk ? Math.min(size, wav.length - body) : null
    }
    offset = body + size + (size % 2)
  }
  return null
}

/** 요청마다 넣는 고정 낱말 (Pray 대화에 자주 나오는 영어 낱말·명령 이름). 힌트가 있으면 영어 낱말·경로 표기가 크게 좋아진다 (CER 36%→15%) */
export const VOICE_FIXED_WORDS = ['Pray', 'Amy', '팀원', '팀장', '파트장', '커밋', '푸시', '빌드', '릴리즈', 'npm', 'npm test', 'GitHub', 'PR', '승인', '취소', '중지', 'Lead', 'Opus', 'Sonnet']

/** 힌트 글 상한 (whisper 는 prompt 를 앞 224토큰 정도만 쓴다) */
export const MAX_PROMPT_CHARS = 400

export interface VoiceContext {
  sessionName: string | null
  position: string | null
  teamName: string | null
  partName: string | null
  /** 더 넣을 낱말 (비서에게 가는 받아쓰기 = 근무 중 세션 이름·팀 이름·역할 → onDutyVoiceWords). 고정 낱말보다 앞 */
  extraWords?: readonly string[]
}

/** whisper prompt: 세션 이름·역할·팀·파트 이름 + 더 넣을 낱말 + 고정 낱말을 ", " 로 잇는다. 빈 것·같은 낱말(대소문자 무시)은 빼고 400자에서 자른다 */
export function buildVoicePrompt(context: VoiceContext): string {
  const words: string[] = []
  const seen = new Set<string>()
  for (const word of [context.sessionName, context.position, context.teamName, context.partName, ...(context.extraWords ?? []), ...VOICE_FIXED_WORDS]) {
    const text = word?.replace(/\s+/g, ' ').trim()
    if (!text || seen.has(text.toLowerCase())) continue
    seen.add(text.toLowerCase())
    words.push(text)
  }
  let prompt = ''
  for (const word of words) {
    const next = prompt ? `${prompt}, ${word}` : word
    if (next.length > MAX_PROMPT_CHARS) break
    prompt = next
  }
  return prompt
}

/** 근무 중 세션들의 힌트 낱말: 이름 모두 → 팀 이름 → 역할 순 (이름이 가장 자주 불린다). 같은 낱말은 buildVoicePrompt 가 뺀다 */
export function onDutyVoiceWords(sessions: readonly { name: string | null; position: string | null; teamName: string | null }[]): string[] {
  return [...sessions.map((s) => s.name), ...sessions.map((s) => s.teamName), ...sessions.map((s) => s.position)].filter((word): word is string => Boolean(word))
}

/**
 * whisper 가 돌려준 글 정리: `[BLANK_AUDIO]`·`[음악]` 같은 대괄호 표시를 지우고, 줄바꿈·연속 공백을 한 칸으로, 앞뒤 공백을 뗀다.
 * 표시뿐이면 빈 글
 */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[[^\]\n]{0,40}\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
