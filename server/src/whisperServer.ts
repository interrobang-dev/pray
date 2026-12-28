import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { VoiceConfig } from './voice.js'

/** 띄운 뒤 /health 가 ok 가 될 때까지 기다리는 상한 (GPU 첫 로드 1~3초, 첫 Vulkan 셰이더 준비 포함) */
export const WHISPER_START_TIMEOUT_MS = 60_000
/** 받아쓰기 한 번의 상한 (GPU 로 0.1~0.2초. CPU 빌드라면 수 초) */
export const WHISPER_REQUEST_TIMEOUT_MS = 30_000
const HEALTH_POLL_MS = 250
/** 말이 있는지 보기(VAD) 한 번의 상한 (실측 5~50ms, 55초 녹음 0.2초). 넘으면 판정하지 않고 받아쓴다 */
export const VAD_REQUEST_TIMEOUT_MS = 5_000
/** whisper 의 audio_ctx 상한(1500)을 넘는 값 → hasSpeech */
const OVER_AUDIO_CTX = '99999'

/** 받아쓰기 모델과 같은 폴더의 Silero VAD 모델 (`ggml-silero-*.bin`, 여럿이면 이름이 가장 뒤인 것). 없으면 null */
export function findVadModel(model: string): string | null {
  try {
    const name = readdirSync(dirname(model)).filter((file) => /^ggml-silero-.*\.bin$/i.test(file)).sort().at(-1)
    return name ? join(dirname(model), name) : null
  } catch {
    return null
  }
}

/** 0.5초 무음 wav (16kHz mono 16bit) — VAD 가 도는지 볼 때 */
function silentWav(): Buffer {
  const wav = Buffer.alloc(44 + 16_000)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + 16_000, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16_000, 24)
  wav.writeUInt32LE(32_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(16_000, 40)
  return wav
}

/** 화면에 그대로 보이는 오류 (영어) */
export class VoiceError extends Error {}

type Health = 'ok' | 'loading' | 'down'

export interface WhisperDeps {
  spawn: typeof nodeSpawn
  fetch: typeof fetch
  exists: (path: string) => boolean
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** whisper-server 의 stdout·stderr 를 붙일 로그 파일 (없으면 버린다) */
  logPath: string | null
  /** Silero VAD 모델 파일 (없으면 null = 말이 있는지 보지 않는다) */
  vadModel: string | null
}

const defaultDeps = (logPath: string | null): WhisperDeps => ({
  spawn: nodeSpawn,
  fetch,
  exists: existsSync,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: Date.now,
  logPath,
  vadModel: null,
})

/**
 * whisper-server 하나를 127.0.0.1:<port> 에 띄워 두고 받아쓰기를 한 번에 하나씩 보낸다.
 * - 첫 요청 때 띄우고 계속 둔다 (VRAM 약 1.3GB). 서버 프로세스가 끝나면(`process.on('exit')`) 끈다 — Windows 는 부모가 끝나도 자식이 남는다.
 * - 그 포트에 이미 whisper-server 가 떠 있으면(서버 재시작 전에 띄운 고아) 그것을 그대로 쓴다. 로드 중(503)이면 기다린다.
 * - 도중에 죽었으면 다음 요청 때 다시 띄운다.
 */
export class WhisperServer {
  private child: ChildProcess | null = null
  private childExit: string | null = null
  private queue: Promise<unknown> = Promise.resolve()
  /** 떠 있는 whisper-server 에서 VAD 가 도는지 (띄울 때마다 무음으로 한 번 확인. null = 아직 모름) */
  private isVadWorking: boolean | null = null
  private readonly deps: WhisperDeps
  private readonly base: string

  constructor(
    private readonly config: VoiceConfig,
    deps: Partial<WhisperDeps> & { logPath?: string | null } = {},
  ) {
    this.deps = { ...defaultDeps(deps.logPath ?? null), ...deps }
    this.base = `http://127.0.0.1:${config.port}`
  }

  /**
   * 받아쓰기 (줄 세움). 실패는 VoiceError (영어 문구).
   * isCancelled 가 차례가 왔을 때 true 면 whisper 에 보내지 않고 null (Live 부분 자막 요청을 화면이 끊었을 때 — 최종 받아쓰기가 그 뒤에 밀리지 않게)
   */
  transcribe(wav: Buffer, prompt: string, isCancelled?: () => boolean): Promise<string | null> {
    const run = () => (isCancelled?.() ? Promise.resolve(null) : this.runTranscribe(wav, prompt))
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  /**
   * 사람 말이 minSpeechMs 이상 이어지는 곳이 있는지 (Silero VAD, 줄 세움). 알 수 없으면 null (모델 없음·VAD 없이 뜬 서버·요청 실패·끊긴 요청).
   * `/inference` 는 VAD 구간을 알려주지 않아 vad 와 함께 audio_ctx 를 상한보다 크게 준다: 말이 없으면 VAD 뒤 바로 200 + 빈 글,
   * 말이 있으면 GPU 인코딩 전에 500 으로 끝난다. VAD 자체가 실패해도 500 이라 먼저 무음으로 200 이 오는지 확인한다
   */
  hasSpeech(wav: Buffer, minSpeechMs: number, isCancelled?: () => boolean): Promise<boolean | null> {
    if (!this.deps.vadModel) return Promise.resolve(null)
    const run = () => (isCancelled?.() ? Promise.resolve(null) : this.runVad(wav, minSpeechMs))
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  private async runVad(wav: Buffer, minSpeechMs: number): Promise<boolean | null> {
    await this.ensureReady()
    try {
      if (this.isVadWorking === null) {
        this.isVadWorking = (await this.postVad(silentWav(), minSpeechMs)) === false
        if (!this.isVadWorking) console.error('whisper-server 에서 VAD 가 돌지 않아 말이 있는지 보지 않는다 (-vm 없이 뜬 서버이거나 모델이 틀림)')
      }
      return this.isVadWorking ? await this.postVad(wav, minSpeechMs) : null
    } catch {
      return null // 받아쓰기가 이어서 다시 띄우거나 실패를 알린다
    }
  }

  /** true = 500(말이 있음), false = 200 + 빈 글(말이 없음), 그 밖은 null */
  private async postVad(wav: Buffer, minSpeechMs: number): Promise<boolean | null> {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'voice.wav')
    form.append('response_format', 'json')
    form.append('vad', 'true')
    form.append('vad_min_speech_duration_ms', String(minSpeechMs))
    form.append('audio_ctx', OVER_AUDIO_CTX)
    const response = await this.deps.fetch(`${this.base}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(VAD_REQUEST_TIMEOUT_MS) })
    const body = (await response.json().catch(() => null)) as { text?: unknown } | null
    if (response.status === 500) return true
    return response.ok && typeof body?.text === 'string' && !body.text.trim() ? false : null
  }

  /** 띄운 whisper-server 를 끈다 (서버 종료 때). 남의 것(고아)은 건드리지 않는다 */
  stop(): void {
    if (this.child && this.child.exitCode === null) this.child.kill()
  }

  private async runTranscribe(wav: Buffer, prompt: string): Promise<string> {
    await this.ensureReady()
    try {
      return await this.postInference(wav, prompt)
    } catch (error) {
      if (error instanceof VoiceError) throw error
      // 연결이 안 됨 = 그 사이 죽었다. 한 번 다시 띄워 본다
      await this.ensureReady()
      try {
        return await this.postInference(wav, prompt)
      } catch (retryError) {
        if (retryError instanceof VoiceError) throw retryError
        throw new VoiceError("Couldn't reach the speech server")
      }
    }
  }

  private async postInference(wav: Buffer, prompt: string): Promise<string> {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'voice.wav')
    form.append('response_format', 'json')
    form.append('temperature', '0.0')
    if (prompt) form.append('prompt', prompt)
    let response: Response
    try {
      response = await this.deps.fetch(`${this.base}/inference`, { method: 'POST', body: form, signal: AbortSignal.timeout(WHISPER_REQUEST_TIMEOUT_MS) })
    } catch (error) {
      if ((error as Error).name === 'TimeoutError') throw new VoiceError(`Transcription timed out after ${WHISPER_REQUEST_TIMEOUT_MS / 1000}s`)
      throw error
    }
    const body = (await response.json().catch(() => null)) as { text?: unknown; error?: unknown } | null
    if (!response.ok || !body || typeof body.text !== 'string') {
      throw new VoiceError(`Transcription failed (HTTP ${response.status})`)
    }
    return body.text
  }

  private async health(): Promise<Health> {
    try {
      const response = await this.deps.fetch(`${this.base}/health`, { signal: AbortSignal.timeout(1000) })
      await response.arrayBuffer().catch(() => undefined)
      return response.ok ? 'ok' : 'loading'
    } catch {
      return 'down'
    }
  }

  private async ensureReady(): Promise<void> {
    const first = await this.health()
    if (first === 'ok') return
    if (first === 'down' && !this.isChildAlive()) this.start()
    const deadline = this.deps.now() + WHISPER_START_TIMEOUT_MS
    while (this.deps.now() < deadline) {
      await this.deps.sleep(HEALTH_POLL_MS)
      const state = await this.health()
      if (state === 'ok') return
      // 우리가 띄운 것이 끝났고 그 포트에 아무도 없다 = 띄우기 실패 (로드 중인 남의 것이 있으면 loading 이라 더 기다린다)
      if (state === 'down' && !this.isChildAlive()) {
        throw new VoiceError(`The speech server stopped while starting${this.childExit ? ` (${this.childExit})` : ''}`)
      }
    }
    throw new VoiceError(`The speech server didn't start within ${WHISPER_START_TIMEOUT_MS / 1000}s`)
  }

  private isChildAlive(): boolean {
    return this.child !== null && this.childExit === null
  }

  private start(): void {
    const { whisperServer, model, port } = this.config
    if (!this.deps.exists(whisperServer)) throw new VoiceError('whisper-server not found (check voice.whisperServer in config.json)')
    if (!this.deps.exists(model)) throw new VoiceError('Speech model not found (check voice.model in config.json)')
    const args = ['-m', model, '-l', 'ko', '--host', '127.0.0.1', '--port', String(port)]
    // 모델만 알려 둔다 (--vad 는 켜지 않는다 — 받아쓰기는 원본 소리로). 요청이 vad=true 일 때만 쓴다
    if (this.deps.vadModel) args.push('-vm', this.deps.vadModel)
    let stdio: 'ignore' | ['ignore', number, number] = 'ignore'
    if (this.deps.logPath) {
      try {
        const fd = openSync(this.deps.logPath, 'a')
        stdio = ['ignore', fd, fd]
      } catch {
        // 로그를 못 열어도 띄운다
      }
    }
    let child: ChildProcess
    try {
      child = this.deps.spawn(whisperServer, args, { stdio, windowsHide: true })
    } catch (error) {
      throw new VoiceError(`Couldn't start the speech server (${(error as NodeJS.ErrnoException).code ?? 'error'})`)
    }
    this.child = child
    this.childExit = null
    this.isVadWorking = null
    console.log(`whisper-server 띄움 pid ${child.pid} port ${port}`)
    child.on('error', (error) => {
      // 안 들으면 서버가 죽는다. 띄우기 실패(ENOENT 등)도 여기로 온다
      if (this.child === child) this.childExit = (error as NodeJS.ErrnoException).code ?? 'error'
      console.error(`whisper-server 오류: ${error}`)
    })
    child.on('exit', (code, signal) => {
      if (this.child === child) this.childExit = `exit code ${code ?? signal}`
      console.log(`whisper-server 끝남 pid ${child.pid} (${code ?? signal})`)
    })
  }
}

/** 서버가 쓰는 하나. config 에 voice 가 없으면 null. 서버 프로세스가 끝나면 띄운 whisper-server 도 끈다 */
export function makeWhisperServer(config: VoiceConfig | null, logDir: string): WhisperServer | null {
  if (!config) return null
  let logPath: string | null = null
  try {
    mkdirSync(logDir, { recursive: true })
    logPath = join(logDir, 'whisper.log')
  } catch {
    // 로그 없이
  }
  const vadModel = findVadModel(config.model)
  if (!vadModel) console.log('Silero VAD 모델(ggml-silero-*.bin)이 받아쓰기 모델 폴더에 없어 말이 있는지 보지 않는다')
  const server = new WhisperServer(config, { logPath, vadModel })
  process.on('exit', () => server.stop())
  return server
}
