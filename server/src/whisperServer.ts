import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import type { VoiceConfig } from './voice.js'

/** 띄운 뒤 /health 가 ok 가 될 때까지 기다리는 상한 (GPU 첫 로드 1~3초, 첫 Vulkan 셰이더 준비 포함) */
export const WHISPER_START_TIMEOUT_MS = 60_000
/** 받아쓰기 한 번의 상한 (GPU 로 0.1~0.2초. CPU 빌드라면 수 초) */
export const WHISPER_REQUEST_TIMEOUT_MS = 30_000
const HEALTH_POLL_MS = 250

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
}

const defaultDeps = (logPath: string | null): WhisperDeps => ({
  spawn: nodeSpawn,
  fetch,
  exists: existsSync,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: Date.now,
  logPath,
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
  const server = new WhisperServer(config, { logPath })
  process.on('exit', () => server.stop())
  return server
}
