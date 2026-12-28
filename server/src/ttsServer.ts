import { fork as nodeFork, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { TtsRequest } from './tts.js'
import { TtsCache, ttsCacheKey } from './ttsCache.js'

/** 띄운 뒤 모델을 다 읽을 때까지의 상한 (실측 약 1초. 디스크가 느린 첫 실행 몫) */
export const TTS_START_TIMEOUT_MS = 60_000
/** 한 요청의 상한 (300자 = 조각 셋, 실측 조각마다 1초 안팎) */
export const TTS_REQUEST_TIMEOUT_MS = 30_000
/** 이만큼 요청이 없으면 워커를 끈다 (RAM 0.5~0.8GB 를 돌려준다) */
export const TTS_IDLE_MS = 10 * 60_000

/** 화면에 그대로 보이는 오류 (영어) */
export class TtsError extends Error {}

/** 저장소 실행(tsx)은 .ts 를, 설치판(esbuild 로 묶은 server.mjs)은 옆에 같이 묶은 ttsWorker.mjs 를 띄운다 */
const WORKER_FILE = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './ttsWorker.ts' : './ttsWorker.mjs', import.meta.url))

export interface TtsDeps {
  fork: typeof nodeFork
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
}

const defaultDeps: TtsDeps = {
  fork: nodeFork,
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms)
    timer.unref()
    return timer
  },
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}

type WorkerMessage =
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  | { type: 'audio'; id: number; wav: Uint8Array }
  | { type: 'error'; id: number; message: string }

interface Worker {
  child: ChildProcess
  /** 모델을 다 읽으면 풀린다. 못 읽으면 TtsError */
  ready: Promise<void>
  pending: Map<number, { resolve: (wav: Buffer) => void; reject: (error: Error) => void }>
  exit: string | null
}

/**
 * PC 목소리 워커(ttsWorker.ts) 하나의 수명과 요청 줄 세우기 (whisperServer.ts 와 같은 꼴).
 * - 첫 요청 때 띄우고, 마지막 요청 뒤 10분(TTS_IDLE_MS) 쉬면 끈다.
 * - 요청은 한 번에 하나씩. 차례가 왔을 때 isCancelled() 면 만들지 않고 null (화면이 읽기를 멈춰 연결을 닫았을 때).
 * - 도중에 죽으면 그 요청은 실패, 다음 요청 때 다시 띄운다.
 * - 짧은 글은 만든 소리를 담아 두고(ttsCache.ts) 같은 요청에 줄을 서지 않고 바로 준다. 그때도 워커는 깨워 둔다.
 */
export class TtsServer {
  private worker: Worker | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private idleTimer: unknown = null
  private nextId = 1
  private readonly cache = new TtsCache()
  private readonly deps: TtsDeps

  constructor(
    private readonly modelDir: string,
    deps: Partial<TtsDeps> = {},
  ) {
    this.deps = { ...defaultDeps, ...deps }
  }

  synthesize(request: TtsRequest, isCancelled?: () => boolean): Promise<Buffer | null> {
    const key = ttsCacheKey(request)
    const cached = key === null ? undefined : this.cache.get(key)
    if (cached) {
      this.wake()
      return Promise.resolve(cached)
    }
    const run = async () => {
      if (isCancelled?.()) return null
      const wav = await this.run(request)
      if (key !== null) this.cache.set(key, wav)
      return wav
    }
    const result = this.queue.then(run, run)
    this.queue = result.catch(() => undefined)
    return result
  }

  /** 워커가 떠 있나 (GET /api/voice 의 표시용) */
  isRunning(): boolean {
    return this.worker !== null && this.worker.exit === null
  }

  stop(): void {
    this.clearIdle()
    const worker = this.worker
    this.worker = null
    if (worker && worker.exit === null) worker.child.kill()
  }

  /** 담아 둔 소리로 답할 때도 워커를 띄우고 쉬는 시간을 다시 잰다 — 짧은 앞말 뒤에 오는 답이 워커 띄우기(약 1.5초)를 기다리지 않게 */
  private wake(): void {
    try {
      this.ensureWorker()
    } catch {
      // 못 띄운 이유는 다음에 소리를 만드는 요청이 알린다
    }
    this.armIdle()
  }

  private async run(request: TtsRequest): Promise<Buffer> {
    this.clearIdle()
    try {
      const worker = this.ensureWorker()
      await worker.ready
      return await this.request(worker, request)
    } finally {
      this.armIdle()
    }
  }

  private request(worker: Worker, request: TtsRequest): Promise<Buffer> {
    const id = this.nextId++
    return new Promise<Buffer>((resolve, reject) => {
      const timer = this.deps.setTimer(() => {
        worker.pending.delete(id)
        reject(new TtsError(`The PC voice timed out after ${TTS_REQUEST_TIMEOUT_MS / 1000}s`))
        // 멈춘 워커는 버린다 (다음 요청이 새로 띄운다)
        if (this.worker === worker) this.stop()
      }, TTS_REQUEST_TIMEOUT_MS)
      worker.pending.set(id, {
        resolve: (wav) => {
          this.deps.clearTimer(timer)
          resolve(wav)
        },
        reject: (error) => {
          this.deps.clearTimer(timer)
          reject(error)
        },
      })
      try {
        worker.child.send({ type: 'synth', id, ...request })
      } catch {
        worker.pending.get(id)?.reject(new TtsError('The PC voice stopped'))
        worker.pending.delete(id)
      }
    })
  }

  private ensureWorker(): Worker {
    if (this.worker && this.worker.exit === null) return this.worker
    let child: ChildProcess
    try {
      // execArgv 는 서버 것을 그대로 (저장소 실행은 --import tsx). 설치판은 env 의 ELECTRON_RUN_AS_NODE 로 Pray.exe 가 node 로 돈다
      child = this.deps.fork(WORKER_FILE, [this.modelDir], { serialization: 'advanced', stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true })
    } catch (error) {
      throw new TtsError(`Couldn't start the PC voice (${(error as NodeJS.ErrnoException).code ?? 'error'})`)
    }
    let markReady!: () => void
    let markFailed!: (error: Error) => void
    const ready = new Promise<void>((resolve, reject) => {
      markReady = resolve
      markFailed = reject
    })
    ready.catch(() => undefined)
    const worker: Worker = { child, ready, pending: new Map(), exit: null }
    const startTimer = this.deps.setTimer(() => {
      markFailed(new TtsError(`The PC voice didn't start within ${TTS_START_TIMEOUT_MS / 1000}s`))
      if (this.worker === worker) this.stop()
    }, TTS_START_TIMEOUT_MS)
    console.log(`PC 목소리 워커 띄움 pid ${child.pid}`)
    child.on('message', (message: WorkerMessage) => {
      if (message.type === 'ready') {
        this.deps.clearTimer(startTimer)
        markReady()
      } else if (message.type === 'failed') {
        this.deps.clearTimer(startTimer)
        console.error(`PC 목소리 모델을 못 읽음: ${message.message}`)
        markFailed(new TtsError("Couldn't load the PC voice model"))
      } else if (message.type === 'audio' || message.type === 'error') {
        const waiter = worker.pending.get(message.id)
        if (!waiter) return
        worker.pending.delete(message.id)
        if (message.type === 'audio') waiter.resolve(Buffer.from(message.wav.buffer, message.wav.byteOffset, message.wav.byteLength))
        else {
          console.error(`PC 목소리 만들기 실패: ${message.message}`)
          waiter.reject(new TtsError("Couldn't make the PC voice"))
        }
      }
    })
    const onGone = (reason: string) => {
      if (worker.exit !== null) return
      worker.exit = reason
      this.deps.clearTimer(startTimer)
      markFailed(new TtsError(`The PC voice stopped while starting (${reason})`))
      for (const waiter of worker.pending.values()) waiter.reject(new TtsError(`The PC voice stopped (${reason})`))
      worker.pending.clear()
      if (this.worker === worker) this.worker = null
    }
    child.on('error', (error) => {
      console.error(`PC 목소리 워커 오류: ${error}`)
      onGone((error as NodeJS.ErrnoException).code ?? 'error')
    })
    child.on('exit', (code, signal) => {
      console.log(`PC 목소리 워커 끝남 pid ${child.pid} (${code ?? signal})`)
      onGone(`exit code ${code ?? signal}`)
    })
    this.worker = worker
    return worker
  }

  private armIdle(): void {
    this.clearIdle()
    this.idleTimer = this.deps.setTimer(() => {
      this.idleTimer = null
      if (this.worker) console.log('PC 목소리 워커를 끈다 (10분 쉼)')
      this.stop()
    }, TTS_IDLE_MS)
  }

  private clearIdle(): void {
    if (this.idleTimer !== null) this.deps.clearTimer(this.idleTimer)
    this.idleTimer = null
  }
}

/** 서버가 쓰는 하나. 서버 프로세스가 끝나면 워커도 끈다 (IPC 가 끊겨 워커도 스스로 끝난다) */
export function makeTtsServer(modelDir: string): TtsServer {
  const server = new TtsServer(modelDir)
  process.on('exit', () => server.stop())
  return server
}
