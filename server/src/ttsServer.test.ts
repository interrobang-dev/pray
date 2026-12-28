import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { TTS_IDLE_MS, TTS_REQUEST_TIMEOUT_MS, TtsError, TtsServer, type TtsDeps } from './ttsServer.js'

type Sent = { type: string; id: number; text: string }

/** 가짜 워커: send 를 받아 두고, 시험이 ready·audio·error·exit 를 보낸다. 타이머는 손으로 돌린다 */
function fakeWorld(opts: { autoReady?: boolean; autoAudio?: boolean } = {}) {
  const children: (EventEmitter & { pid: number; sent: Sent[]; killed: boolean; send: (m: Sent) => boolean; kill: () => boolean })[] = []
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let nextTimer = 1
  const deps: TtsDeps = {
    fork: ((_file: string, args: string[]) => {
      expect(args).toEqual(['C:/model'])
      const child = Object.assign(new EventEmitter(), {
        pid: 100 + children.length,
        sent: [] as Sent[],
        killed: false,
        send(message: Sent) {
          child.sent.push(message)
          if (opts.autoAudio) queueMicrotask(() => child.emit('message', { type: 'audio', id: message.id, wav: new TextEncoder().encode(message.text) }))
          return true
        },
        kill() {
          child.killed = true
          queueMicrotask(() => child.emit('exit', null, 'SIGTERM'))
          return true
        },
      })
      children.push(child)
      if (opts.autoReady) queueMicrotask(() => child.emit('message', { type: 'ready' }))
      return child
    }) as unknown as TtsDeps['fork'],
    setTimer: (fn, ms) => {
      const id = nextTimer++
      timers.set(id, { fn, ms })
      return id
    },
    clearTimer: (id) => {
      timers.delete(id as number)
    },
  }
  /** ms 짜리 타이머를 모두 울린다 */
  const fire = (ms: number) => {
    for (const [id, timer] of [...timers]) {
      if (timer.ms !== ms) continue
      timers.delete(id)
      timer.fn()
    }
  }
  return { deps, children, timers, fire }
}

const request = (text: string) => ({ text, voice: 'F1' as const, speed: 0.85 })
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('TtsServer', () => {
  it('첫 요청 때 띄우고 ready 뒤에 보낸다. 다음 요청은 같은 워커', async () => {
    const world = fakeWorld({ autoAudio: true })
    const server = new TtsServer('C:/model', world.deps)
    const first = server.synthesize(request('하나'))
    await tick()
    expect(world.children).toHaveLength(1)
    expect(world.children[0].sent).toHaveLength(0)
    world.children[0].emit('message', { type: 'ready' })
    expect((await first)?.toString()).toBe('하나')
    expect((await server.synthesize(request('둘')))?.toString()).toBe('둘')
    expect(world.children).toHaveLength(1)
    expect(server.isRunning()).toBe(true)
  })

  it('한 번에 하나씩: 앞 요청이 끝나야 다음을 보낸다', async () => {
    const world = fakeWorld({ autoReady: true })
    const server = new TtsServer('C:/model', world.deps)
    const a = server.synthesize(request('a'))
    const b = server.synthesize(request('b'))
    await tick()
    await tick()
    const child = world.children[0]
    expect(child.sent.map((m) => m.text)).toEqual(['a'])
    child.emit('message', { type: 'audio', id: child.sent[0].id, wav: new Uint8Array([1]) })
    await a
    await tick()
    expect(child.sent.map((m) => m.text)).toEqual(['a', 'b'])
    child.emit('message', { type: 'audio', id: child.sent[1].id, wav: new Uint8Array([2]) })
    expect([...(await b)!]).toEqual([2])
  })

  it('차례가 왔을 때 끊긴 요청은 보내지 않고 null', async () => {
    const world = fakeWorld({ autoReady: true, autoAudio: true })
    const server = new TtsServer('C:/model', world.deps)
    const a = server.synthesize(request('a'))
    let isClosed = false
    const b = server.synthesize(request('b'), () => isClosed)
    isClosed = true
    await a
    expect(await b).toBeNull()
    expect(world.children[0].sent.map((m) => m.text)).toEqual(['a'])
  })

  it('10분 쉬면 끄고, 다음 요청 때 다시 띄운다', async () => {
    const world = fakeWorld({ autoReady: true, autoAudio: true })
    const server = new TtsServer('C:/model', world.deps)
    await server.synthesize(request('a'))
    world.fire(TTS_IDLE_MS)
    expect(world.children[0].killed).toBe(true)
    expect(server.isRunning()).toBe(false)
    await tick()
    await server.synthesize(request('b'))
    expect(world.children).toHaveLength(2)
  })

  it('요청 중에 워커가 죽으면 그 요청은 실패, 다음 요청은 새 워커', async () => {
    const world = fakeWorld({ autoReady: true })
    const server = new TtsServer('C:/model', world.deps)
    const a = server.synthesize(request('a'))
    await tick()
    await tick()
    world.children[0].emit('exit', 3221225477, null)
    await expect(a).rejects.toThrow(new TtsError('The PC voice stopped (exit code 3221225477)'))
    const world2 = world
    const b = server.synthesize(request('b'))
    await tick()
    await tick()
    expect(world2.children).toHaveLength(2)
    world2.children[1].emit('message', { type: 'audio', id: world2.children[1].sent[0].id, wav: new Uint8Array([9]) })
    expect([...(await b)!]).toEqual([9])
  })

  it('모델을 못 읽으면 실패 문구', async () => {
    const world = fakeWorld()
    const server = new TtsServer('C:/model', world.deps)
    const a = server.synthesize(request('a'))
    await tick()
    world.children[0].emit('message', { type: 'failed', message: 'bad onnx' })
    await expect(a).rejects.toThrow("Couldn't load the PC voice model")
  })

  it('시간 초과면 실패하고 워커를 버린다', async () => {
    const world = fakeWorld({ autoReady: true })
    const server = new TtsServer('C:/model', world.deps)
    const a = server.synthesize(request('a'))
    await tick()
    await tick()
    world.fire(TTS_REQUEST_TIMEOUT_MS)
    await expect(a).rejects.toThrow('The PC voice timed out after 30s')
    expect(world.children[0].killed).toBe(true)
  })

  it('같은 짧은 글은 워커에 다시 보내지 않고, 앞 요청이 만드는 중이어도 바로 준다', async () => {
    const world = fakeWorld({ autoReady: true })
    const server = new TtsServer('C:/model', world.deps)
    const first = server.synthesize(request('네'))
    await tick()
    await tick()
    const child = world.children[0]
    child.emit('message', { type: 'audio', id: child.sent[0].id, wav: new Uint8Array([7]) })
    await first
    void server.synthesize(request('다른 말'))
    expect([...(await server.synthesize(request('네')))!]).toEqual([7])
    await tick()
    expect(child.sent.map((m) => m.text)).toEqual(['네', '다른 말'])
  })

  it('목소리·속도가 다르거나 긴 글이면 다시 만든다', async () => {
    const world = fakeWorld({ autoReady: true, autoAudio: true })
    const server = new TtsServer('C:/model', world.deps)
    const long = '가'.repeat(31)
    await server.synthesize(request('네'))
    await server.synthesize({ ...request('네'), voice: 'M1' })
    await server.synthesize({ ...request('네'), speed: 0.95 })
    await server.synthesize(request(long))
    await server.synthesize(request(long))
    expect(world.children[0].sent).toHaveLength(5)
  })

  it('담아 둔 소리로 답해도 꺼진 워커를 깨우고, 다시 쉬면 끈다', async () => {
    const world = fakeWorld({ autoReady: true, autoAudio: true })
    const server = new TtsServer('C:/model', world.deps)
    await server.synthesize(request('네'))
    world.fire(TTS_IDLE_MS)
    await tick()
    expect((await server.synthesize(request('네')))?.toString()).toBe('네')
    expect(world.children).toHaveLength(2)
    expect(world.children[1].sent).toHaveLength(0)
    world.fire(TTS_IDLE_MS)
    expect(world.children[1].killed).toBe(true)
  })

  it('실패한 요청은 담지 않는다', async () => {
    const world = fakeWorld({ autoReady: true })
    const server = new TtsServer('C:/model', world.deps)
    const a = server.synthesize(request('네'))
    await tick()
    await tick()
    const child = world.children[0]
    child.emit('message', { type: 'error', id: child.sent[0].id, message: 'bad' })
    await expect(a).rejects.toThrow("Couldn't make the PC voice")
    void server.synthesize(request('네'))
    await tick()
    expect(child.sent).toHaveLength(2)
  })
})
