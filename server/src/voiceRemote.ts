import { TTS_REQUEST_TIMEOUT_MS, TTS_START_TIMEOUT_MS } from './ttsServer.js'
import { WHISPER_REQUEST_TIMEOUT_MS, WHISPER_START_TIMEOUT_MS } from './whisperServer.js'

/**
 * 받아쓰기·PC 목소리를 다른 PC 의 Pray 로 넘기기 (config `voice.remote`, 규칙 → .claude/rules/voice.md "다른 PC 로 넘기기").
 * 넘기는 요청은 서버끼리 Node fetch 라 Origin 이 없어 받는 쪽 Origin 검사를 지나고, 인증은 받는 쪽의 같은 Tailscale 계정 기기 무인증에 기댄다.
 */

/** 받는 쪽 GET /api/voice 상태를 다시 묻는 간격 (실패는 짧게) */
export const REMOTE_STATUS_TTL_MS = 30_000
export const REMOTE_STATUS_FAILED_TTL_MS = 5_000
/** 상태 묻기 상한 (화면이 페이지를 열 때 기다린다) */
export const REMOTE_STATUS_TIMEOUT_MS = 3_000
/** 받아쓰기 상한 = 받는 쪽이 whisper 를 띄우는 시간 + 한 번 받아쓰기 */
export const REMOTE_TRANSCRIBE_TIMEOUT_MS = WHISPER_START_TIMEOUT_MS + WHISPER_REQUEST_TIMEOUT_MS
/** PC 목소리 상한 = 받는 쪽이 워커를 띄우는 시간 + 한 번 만들기 */
export const REMOTE_TTS_TIMEOUT_MS = TTS_START_TIMEOUT_MS + TTS_REQUEST_TIMEOUT_MS
/** 넘긴 요청에 붙이는 머리. 받는 쪽도 remote 모드면 508 로 거절한다 (서로·자기를 가리키는 설정이 끝없이 돌지 않게) */
export const RELAY_HEADER = 'x-pray-voice-relay'

/** 화면에 그대로 보일 실패 (영어, 502) */
export class VoiceRemoteError extends Error {}

/** 넘긴 요청의 응답: 받는 쪽 상태·종류·본문 그대로 */
export interface RemoteReply {
  status: number
  type: string
  body: Buffer
}

/** 화면에 보일 받는 PC 이름: 주소의 이름 칸 (`http://1-home:4710` → `1-home`) */
export function remoteName(origin: string): string {
  return new URL(origin).hostname
}

/** GET /api/voice 의 몸 (remote 모드). 받는 쪽 값 그대로 + remote 이름. 못 읽으면 isAvailable false·tts 없음 */
export interface RemoteVoiceStatus {
  isAvailable: boolean
  tts?: unknown
  remote: string
}

export interface VoiceRemoteDeps {
  fetch: typeof fetch
  now: () => number
}

export class VoiceRemote {
  readonly name: string
  private cached: { status: RemoteVoiceStatus; until: number } | null = null
  private pending: Promise<RemoteVoiceStatus> | null = null

  constructor(
    readonly origin: string,
    private readonly deps: VoiceRemoteDeps = { fetch, now: Date.now },
  ) {
    this.name = remoteName(origin)
  }

  /** 받는 쪽 상태 (30초 캐시, 실패는 5초). 같이 온 요청은 한 번만 묻는다 */
  async status(): Promise<RemoteVoiceStatus> {
    if (this.cached && this.deps.now() < this.cached.until) return this.cached.status
    this.pending ??= this.readStatus().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  private async readStatus(): Promise<RemoteVoiceStatus> {
    let status: RemoteVoiceStatus = { isAvailable: false, remote: this.name }
    let isOk = false
    try {
      const response = await this.deps.fetch(`${this.origin}/api/voice`, { headers: { [RELAY_HEADER]: '1' }, signal: AbortSignal.timeout(REMOTE_STATUS_TIMEOUT_MS) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = (await response.json()) as { isAvailable?: unknown; tts?: unknown }
      status = { isAvailable: body.isAvailable === true, ...(body.tts && typeof body.tts === 'object' ? { tts: body.tts } : {}), remote: this.name }
      isOk = true
    } catch (error) {
      console.error(`음성 PC(${this.origin}) 상태 읽기 실패: ${error}`)
    }
    this.cached = { status, until: this.deps.now() + (isOk ? REMOTE_STATUS_TTL_MS : REMOTE_STATUS_FAILED_TTL_MS) }
    return status
  }

  /** 받아쓰기 넘기기: 이 PC 가 만든 힌트를 ?prompt= 로 (받는 쪽 세션 목록에는 이 PC 의 세션이 없다) */
  transcribe(wav: Buffer, prompt: string, { isPartial, isLive }: { isPartial: boolean; isLive: boolean }, signal: AbortSignal): Promise<RemoteReply> {
    const query = new URLSearchParams({ prompt })
    if (isPartial) query.set('partial', '1')
    if (isLive) query.set('live', '1')
    return this.forward(`/api/voice/transcribe?${query}`, { 'content-type': 'audio/wav' }, wav, REMOTE_TRANSCRIBE_TIMEOUT_MS, signal, 'Transcription failed')
  }

  /** PC 목소리 넘기기: 이 PC 에서 검사한 `{ text, voice, speed }` */
  synthesize(request: unknown, signal: AbortSignal): Promise<RemoteReply> {
    return this.forward('/api/voice/tts', { 'content-type': 'application/json' }, Buffer.from(JSON.stringify(request)), REMOTE_TTS_TIMEOUT_MS, signal, "Couldn't make the PC voice")
  }

  /**
   * 받는 쪽 응답을 그대로 돌려준다. 단 401·403(받는 쪽이 이 PC 를 들이지 않음)과 `{ message }` 없는 실패는 502 + 영어 문구로 바꾼다
   * (401 을 그대로 넘기면 화면은 이 PC 에 로그인이 필요한 것으로 읽는다). 연결 실패·시간 초과는 VoiceRemoteError. 화면이 끊으면(signal) AbortError 를 그대로 던진다
   */
  private async forward(path: string, headers: Record<string, string>, body: Buffer, timeoutMs: number, signal: AbortSignal, fallback: string): Promise<RemoteReply> {
    let response: Response
    let bytes: Buffer
    try {
      response = await this.deps.fetch(`${this.origin}${path}`, {
        method: 'POST',
        headers: { ...headers, [RELAY_HEADER]: '1' },
        body: new Uint8Array(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      })
      bytes = Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (signal.aborted) throw error
      if ((error as Error).name === 'TimeoutError') throw new VoiceRemoteError(`The voice PC (${this.name}) took too long`)
      throw new VoiceRemoteError(`Couldn't reach the voice PC (${this.name})`)
    }
    const type = response.headers.get('content-type') ?? 'application/octet-stream'
    if (response.status === 401 || response.status === 403) {
      throw new VoiceRemoteError(`The voice PC (${this.name}) refused the request (HTTP ${response.status})`)
    }
    if (!response.ok && !hasMessage(type, bytes)) throw new VoiceRemoteError(`${fallback} on ${this.name} (HTTP ${response.status})`)
    return { status: response.status, type, body: bytes }
  }
}

function hasMessage(type: string, body: Buffer): boolean {
  if (!type.includes('application/json')) return false
  try {
    return typeof (JSON.parse(body.toString('utf8')) as { message?: unknown }).message === 'string'
  } catch {
    return false
  }
}
