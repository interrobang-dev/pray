import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { VoiceError, WhisperServer, type WhisperDeps } from './whisperServer.js'

/** 가짜 whisper-server: health 상태를 바꿀 수 있고, spawn 하면 정한 만큼 뒤에 ok 가 된다 */
function fakeWorld(opts: { initial: 'ok' | 'loading' | 'down'; readyAfterSpawnMs?: number | null; inferenceText?: string; inferenceDelayMs?: number }) {
  let clock = 0
  let health = opts.initial
  let spawnedAt: number | null = null
  const spawns: string[][] = []
  const inferences: { prompt: string | null; startedAt: number }[] = []
  const child = Object.assign(new EventEmitter(), { pid: 1234, exitCode: null as number | null, kill: () => true })
  const deps: Partial<WhisperDeps> = {
    exists: () => true,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms
      if (spawnedAt !== null && opts.readyAfterSpawnMs != null && clock - spawnedAt >= opts.readyAfterSpawnMs) health = 'ok'
    },
    spawn: ((_cmd: string, args: string[]) => {
      spawns.push(args)
      spawnedAt = clock
      if (opts.readyAfterSpawnMs === null) queueMicrotask(() => child.emit('exit', 1, null))
      return child
    }) as unknown as WhisperDeps['spawn'],
    fetch: (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/health')) {
        if (health === 'down') throw new TypeError('fetch failed')
        return new Response('{}', { status: health === 'ok' ? 200 : 503 })
      }
      const form = init?.body as FormData
      inferences.push({ prompt: form.get('prompt') as string | null, startedAt: clock })
      if (opts.inferenceDelayMs) await new Promise((r) => setTimeout(r, opts.inferenceDelayMs))
      return Response.json({ text: opts.inferenceText ?? ' 승인\n' })
    }) as typeof fetch,
  }
  return { deps, spawns, inferences }
}

const config = { whisperServer: 'C:/w/whisper-server.exe', model: 'C:/m.bin', port: 18999 }
const wav = Buffer.alloc(100)

describe('WhisperServer', () => {
  it('이미 떠 있으면(고아 포함) 띄우지 않고 그대로 쓴다', async () => {
    const world = fakeWorld({ initial: 'ok' })
    const server = new WhisperServer(config, world.deps)
    expect(await server.transcribe(wav, '힌트')).toBe(' 승인\n')
    expect(world.spawns).toEqual([])
    expect(world.inferences[0].prompt).toBe('힌트')
  })
  it('없으면 -l ko 로 127.0.0.1:<port> 에 띄우고 ok 를 기다린다', async () => {
    const world = fakeWorld({ initial: 'down', readyAfterSpawnMs: 1500 })
    const server = new WhisperServer(config, world.deps)
    await server.transcribe(wav, '')
    expect(world.spawns).toEqual([['-m', 'C:/m.bin', '-l', 'ko', '--host', '127.0.0.1', '--port', '18999']])
    expect(world.inferences[0].prompt).toBeNull()
  })
  it('로드 중(503)이면 띄우지 않고 기다린다', async () => {
    const world = fakeWorld({ initial: 'loading' })
    const server = new WhisperServer(config, world.deps)
    // 로드 중인 채 끝나지 않으면 시간 초과
    await expect(server.transcribe(wav, '')).rejects.toThrow("didn't start within 60s")
    expect(world.spawns).toEqual([])
  })
  it('띄운 것이 바로 끝나고 포트에 아무도 없으면 영어 오류', async () => {
    const world = fakeWorld({ initial: 'down', readyAfterSpawnMs: null })
    const server = new WhisperServer(config, world.deps)
    const error = await server.transcribe(wav, '').catch((e) => e)
    expect(error).toBeInstanceOf(VoiceError)
    expect(error.message).toBe('The speech server stopped while starting (exit code 1)')
  })
  it('파일이 없으면 띄우지 않는다', async () => {
    const world = fakeWorld({ initial: 'down', readyAfterSpawnMs: 0 })
    const server = new WhisperServer(config, { ...world.deps, exists: (p) => p !== config.model })
    await expect(server.transcribe(wav, '')).rejects.toThrow('Speech model not found')
    expect(world.spawns).toEqual([])
  })
  it('요청은 한 번에 하나씩', async () => {
    const world = fakeWorld({ initial: 'ok', inferenceDelayMs: 20 })
    let active = 0
    let maxActive = 0
    const origFetch = world.deps.fetch!
    world.deps.fetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/health')) return origFetch(url, init)
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        return await origFetch(url, init)
      } finally {
        active -= 1
      }
    }) as typeof fetch
    const server = new WhisperServer(config, world.deps)
    await Promise.all([server.transcribe(wav, 'a'), server.transcribe(wav, 'b'), server.transcribe(wav, 'c')])
    expect(maxActive).toBe(1)
    expect(world.inferences.map((i) => i.prompt)).toEqual(['a', 'b', 'c'])
  })

  it('차례가 왔을 때 끊긴 요청(Live 부분 자막)은 whisper 에 보내지 않고 null', async () => {
    const world = fakeWorld({ initial: 'ok', inferenceDelayMs: 20 })
    const server = new WhisperServer(config, world.deps)
    let isCancelled = false
    const first = server.transcribe(wav, 'a')
    const partial = server.transcribe(wav, 'partial', () => isCancelled)
    const last = server.transcribe(wav, 'final')
    isCancelled = true
    expect(await partial).toBeNull()
    await Promise.all([first, last])
    expect(world.inferences.map((i) => i.prompt)).toEqual(['a', 'final'])
  })
})

describe('hasSpeech (VAD)', () => {
  const vadModel = 'C:/ggml-silero.bin'
  /** speechMs = 소리에 있는 가장 긴 말. isVadLoaded false = -vm 없이 뜬 서버 (VAD 요청이 늘 500) */
  function vadWorld(opts: { speechMs: number; isVadLoaded?: boolean; initial?: 'ok' | 'down' }) {
    const world = fakeWorld({ initial: opts.initial ?? 'ok', readyAfterSpawnMs: 500 })
    const origFetch = world.deps.fetch!
    const asked: number[] = []
    world.deps.vadModel = vadModel
    world.deps.fetch = (async (url: string, init?: RequestInit) => {
      const form = init?.body as FormData | undefined
      if (!form?.has('vad')) return origFetch(url, init)
      expect(Number(form.get('audio_ctx'))).toBeGreaterThan(1500)
      const minMs = Number(form.get('vad_min_speech_duration_ms'))
      const isProbe = (form.get('file') as File).size > wav.length
      if (!isProbe) asked.push(minMs)
      const isSpeech = opts.isVadLoaded === false || (!isProbe && opts.speechMs >= minMs)
      return isSpeech ? Response.json({ error: 'failed to process audio' }, { status: 500 }) : Response.json({ text: '' })
    }) as typeof fetch
    return { ...world, asked }
  }
  it('500 이면 말이 있고 200 빈 글이면 없다', async () => {
    const world = vadWorld({ speechMs: 150 })
    const server = new WhisperServer(config, world.deps)
    expect(await server.hasSpeech(wav, 100)).toBe(true)
    expect(await server.hasSpeech(wav, 400)).toBe(false)
    expect(world.asked).toEqual([100, 400])
    expect(world.inferences).toEqual([])
  })
  it('무음에도 500 이면(VAD 없이 뜬 서버) 판정하지 않는다', async () => {
    const world = vadWorld({ speechMs: 0, isVadLoaded: false })
    expect(await new WhisperServer(config, world.deps).hasSpeech(wav, 100)).toBeNull()
    expect(world.asked).toEqual([])
  })
  it('모델이 없으면 묻지 않고 null, 요청이 실패해도 null', async () => {
    const none = vadWorld({ speechMs: 500 })
    expect(await new WhisperServer(config, { ...none.deps, vadModel: null }).hasSpeech(wav, 100)).toBeNull()
    const broken = vadWorld({ speechMs: 500 })
    const okFetch = broken.deps.fetch!
    broken.deps.fetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/inference')) throw new TypeError('fetch failed')
      return okFetch(url, init)
    }) as typeof fetch
    expect(await new WhisperServer(config, broken.deps).hasSpeech(wav, 100)).toBeNull()
  })
  it('띄울 때 -vm 만 주고 --vad 는 켜지 않는다', async () => {
    const world = vadWorld({ speechMs: 0, initial: 'down' })
    expect(await new WhisperServer(config, world.deps).hasSpeech(wav, 100)).toBe(false)
    expect(world.spawns[0].slice(-2)).toEqual(['-vm', vadModel])
    expect(world.spawns[0]).not.toContain('--vad')
  })
  it('끊긴 요청은 보내지 않고 null', async () => {
    const world = vadWorld({ speechMs: 500 })
    expect(await new WhisperServer(config, world.deps).hasSpeech(wav, 100, () => true)).toBeNull()
    expect(world.asked).toEqual([])
  })
})
