import { describe, expect, it, vi } from 'vitest'
import { RELAY_HEADER, REMOTE_STATUS_FAILED_TTL_MS, REMOTE_STATUS_TTL_MS, remoteName, VoiceRemote, VoiceRemoteError } from './voiceRemote.js'

function setup(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  let now = 1_000
  const fetchMock = vi.fn(handler)
  const remote = new VoiceRemote('http://1-home:4710', { fetch: fetchMock as unknown as typeof fetch, now: () => now })
  return { remote, fetchMock, advance: (ms: number) => (now += ms) }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
const signal = () => new AbortController().signal

describe('remoteName', () => {
  it('주소의 이름 칸', () => {
    expect(remoteName('http://1-home:4710')).toBe('1-home')
    expect(remoteName('http://100.64.0.1:4710')).toBe('100.64.0.1')
  })
})

describe('VoiceRemote.status', () => {
  it('받는 쪽 값 그대로 + remote 이름, 30초 캐시', async () => {
    const tts = { state: 'ready', voices: ['F1'], size: 1 }
    const { remote, fetchMock, advance } = setup(async () => json({ isAvailable: true, tts }))
    expect(await remote.status()).toEqual({ isAvailable: true, tts, remote: '1-home' })
    advance(REMOTE_STATUS_TTL_MS - 1)
    await remote.status()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('http://1-home:4710/api/voice')
    expect((fetchMock.mock.calls[0][1]?.headers as Record<string, string>)[RELAY_HEADER]).toBe('1')
    advance(1)
    await remote.status()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('실패면 isAvailable false·tts 없음, 5초 뒤 다시 묻는다', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { remote, fetchMock, advance } = setup(async () => {
      throw new TypeError('fetch failed')
    })
    expect(await remote.status()).toEqual({ isAvailable: false, remote: '1-home' })
    advance(REMOTE_STATUS_FAILED_TTL_MS - 1)
    await remote.status()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    advance(1)
    await remote.status()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    error.mockRestore()
  })

  it('HTTP 오류도 실패', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { remote } = setup(async () => json({ message: 'Login required' }, 401))
    expect(await remote.status()).toEqual({ isAvailable: false, remote: '1-home' })
    error.mockRestore()
  })

  it('같이 온 요청은 한 번만 묻는다', async () => {
    const { remote, fetchMock } = setup(async () => json({ isAvailable: true }))
    await Promise.all([remote.status(), remote.status()])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('VoiceRemote.transcribe·synthesize', () => {
  it('힌트·partial 을 쿼리로, wav 를 본문 그대로 넘기고 응답을 그대로 준다', async () => {
    const { remote, fetchMock } = setup(async () => json({ text: '승인' }))
    const reply = await remote.transcribe(Buffer.from('RIFF'), 'Andrew, Pray', { isPartial: true, isLive: false }, signal())
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body.toString())).toEqual({ text: '승인' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(new URL(url).pathname).toBe('/api/voice/transcribe')
    expect(new URL(url).searchParams.get('prompt')).toBe('Andrew, Pray')
    expect(new URL(url).searchParams.get('partial')).toBe('1')
    expect(new URL(url).searchParams.get('sessionId')).toBeNull()
    expect(Buffer.from(init?.body as Uint8Array).toString()).toBe('RIFF')
  })

  it('Live 가 보낼 말이면 live=1 을 같이 넘긴다 (추임새 거르기는 받는 쪽이 한다)', async () => {
    let asked = ''
    const remote = new VoiceRemote('http://1-home:4710', {
      now: () => 0,
      fetch: (async (url: string) => {
        asked = url
        return Response.json({ text: '' })
      }) as typeof fetch,
    })
    await remote.transcribe(Buffer.alloc(0), '', { isPartial: false, isLive: true }, new AbortController().signal)
    expect(new URL(asked).searchParams.get('live')).toBe('1')
    expect(new URL(asked).searchParams.has('partial')).toBe(false)
  })
  it('받는 쪽 { message } 실패는 상태·문구 그대로', async () => {
    const { remote } = setup(async () => json({ message: "PC voice isn't downloaded" }, 404))
    const reply = await remote.synthesize({ text: '가', voice: 'F1', speed: 1 }, signal())
    expect(reply.status).toBe(404)
    expect(JSON.parse(reply.body.toString()).message).toBe("PC voice isn't downloaded")
  })

  it('wav 응답은 종류·바이트 그대로', async () => {
    const { remote } = setup(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/wav' } }))
    const reply = await remote.synthesize({ text: '가', voice: 'F1', speed: 1 }, signal())
    expect(reply.type).toBe('audio/wav')
    expect([...reply.body]).toEqual([1, 2, 3])
  })

  it('401·403 은 502 문구로 (화면이 이 PC 로그인으로 읽지 않게)', async () => {
    const { remote } = setup(async () => json({ message: 'Login required' }, 401))
    await expect(remote.transcribe(Buffer.alloc(0), '', { isPartial: false, isLive: false }, signal())).rejects.toThrow(new VoiceRemoteError('The voice PC (1-home) refused the request (HTTP 401)'))
  })

  it('message 없는 실패는 영어 문구로', async () => {
    const { remote } = setup(async () => new Response('<html>', { status: 500, headers: { 'content-type': 'text/html' } }))
    await expect(remote.transcribe(Buffer.alloc(0), '', { isPartial: false, isLive: false }, signal())).rejects.toThrow('Transcription failed on 1-home (HTTP 500)')
  })

  it('연결 실패·시간 초과', async () => {
    const unreachable = setup(async () => {
      throw new TypeError('fetch failed')
    })
    await expect(unreachable.remote.transcribe(Buffer.alloc(0), '', { isPartial: false, isLive: false }, signal())).rejects.toThrow("Couldn't reach the voice PC (1-home)")
    const slow = setup(async () => {
      throw new DOMException('timed out', 'TimeoutError')
    })
    await expect(slow.remote.synthesize({}, signal())).rejects.toThrow('The voice PC (1-home) took too long')
  })

  it('화면이 끊으면 넘긴 요청도 끊고 AbortError 그대로', async () => {
    const controller = new AbortController()
    const { remote } = setup(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    )
    const pending = remote.transcribe(Buffer.alloc(0), '', { isPartial: true, isLive: false }, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})
