import { createHash } from 'node:crypto'
import { createWriteStream, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { TTS_MODEL_FILES, TTS_MODEL_NAME, ttsFileUrl, type TtsModelFile } from './tts.js'

/** 화면에 보일 모델 상태. received·total = 받은 바이트 (받는 중일 때) */
export type TtsModelState =
  | { state: 'missing'; error: string | null }
  | { state: 'downloading'; received: number; total: number }
  | { state: 'ready' }

export interface TtsModelDeps {
  fetch: typeof fetch
  /** 받을 파일 (테스트가 작은 목록을 준다) */
  files: readonly TtsModelFile[]
}

/**
 * PC 목소리 모델 폴더(`~/.claude/pray/tts/supertonic-3/`)와 받기. 사람이 Voice 탭 [Download] 를 눌러야만 받는다 (자동으로 받지 않는다).
 * 고정 revision 의 파일을 `<폴더>.partial/` 에 받고 파일마다 크기·sha256 을 확인한 뒤 폴더 이름을 바꿔 끼운다 —
 * 그래서 모델 폴더가 있으면 다 받은 것이다 (있는지는 파일마다 크기로만 본다)
 */
export class TtsModel {
  private download: { received: number } | null = null
  private lastError: string | null = null
  private readonly deps: TtsModelDeps

  constructor(
    readonly dir: string,
    deps: Partial<TtsModelDeps> = {},
  ) {
    this.deps = { fetch, files: TTS_MODEL_FILES, ...deps }
  }

  isReady(): boolean {
    return this.deps.files.every((file) => {
      try {
        return statSync(join(this.dir, file.path)).size === file.size
      } catch {
        return false
      }
    })
  }

  status(): TtsModelState {
    if (this.download) return { state: 'downloading', received: this.download.received, total: this.deps.files.reduce((sum, file) => sum + file.size, 0) }
    if (this.isReady()) return { state: 'ready' }
    return { state: 'missing', error: this.lastError }
  }

  /** 받기 시작 (이미 받는 중이거나 다 있으면 아무것도 안 한다). 끝은 기다리지 않는다 — 화면은 GET /api/voice 로 본다 */
  start(): void {
    if (this.download || this.isReady()) return
    this.lastError = null
    const progress = { received: 0 }
    this.download = progress
    void this.fetchAll(progress)
      .then(() => console.log('PC 목소리 모델을 받았다'))
      .catch((error: Error) => {
        this.lastError = error instanceof TtsDownloadError ? error.message : 'Download failed'
        console.error(`PC 목소리 모델 받기 실패: ${error.message}`)
      })
      .finally(() => {
        this.download = null
      })
  }

  private async fetchAll(progress: { received: number }): Promise<void> {
    const partial = `${this.dir}.partial`
    rmSync(partial, { recursive: true, force: true })
    for (const file of this.deps.files) await this.fetchFile(file, join(partial, file.path), progress)
    rmSync(this.dir, { recursive: true, force: true })
    renameSync(partial, this.dir)
  }

  private async fetchFile(file: TtsModelFile, target: string, progress: { received: number }): Promise<void> {
    mkdirSync(dirname(target), { recursive: true })
    let response: Response
    try {
      response = await this.deps.fetch(ttsFileUrl(file.path), { redirect: 'follow' })
    } catch {
      throw new TtsDownloadError("Couldn't reach Hugging Face")
    }
    if (!response.ok || !response.body) throw new TtsDownloadError(`Download failed (HTTP ${response.status})`)
    const hash = createHash('sha256')
    let size = 0
    const count = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk)
        size += chunk.length
        progress.received += chunk.length
        callback(null, chunk)
      },
    })
    try {
      await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), count, createWriteStream(target))
    } catch {
      throw new TtsDownloadError('Download was interrupted')
    }
    if (size !== file.size || hash.digest('hex') !== file.sha256) throw new TtsDownloadError(`Downloaded file doesn't match (${file.path})`)
  }
}

/** 화면에 그대로 보이는 받기 실패 (영어) */
export class TtsDownloadError extends Error {}

export function ttsModelDir(dataDir: string): string {
  return join(dataDir, 'tts', TTS_MODEL_NAME)
}

