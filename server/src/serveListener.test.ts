import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isServeSocket, markServeSocket, parseServeListenerConfig, requestSource, SERVE_SESSION_COOKIE } from './serveListener.js'

describe('parseServeListenerConfig', () => {
  it('port 가 1~65535 정수이고 4710 이 아니면 켠다', () => {
    expect(parseServeListenerConfig({ port: 4712 }, 4710)).toEqual({ port: 4712 })
    expect(parseServeListenerConfig({ port: 1 }, 4710)).toEqual({ port: 1 })
  })
  it('없거나 꼴이 틀리거나 4710 과 같으면 null (열지 않는다)', () => {
    expect(parseServeListenerConfig(undefined, 4710)).toBeNull()
    expect(parseServeListenerConfig(true, 4710)).toBeNull()
    expect(parseServeListenerConfig({}, 4710)).toBeNull()
    expect(parseServeListenerConfig({ port: '4712' }, 4710)).toBeNull()
    expect(parseServeListenerConfig({ port: 4712.5 }, 4710)).toBeNull()
    expect(parseServeListenerConfig({ port: 0 }, 4710)).toBeNull()
    expect(parseServeListenerConfig({ port: 65536 }, 4710)).toBeNull()
    expect(parseServeListenerConfig({ port: 4710 }, 4710)).toBeNull()
  })
})

describe('requestSource', () => {
  it('serve 리스너는 소켓이 loopback 이고 머리가 없어도 늘 serve (이 PC 가 아니다)', () => {
    expect(requestSource({ isServe: true, remoteAddress: '127.0.0.1', headers: {} })).toBe('serve')
    expect(requestSource({ isServe: true, remoteAddress: '::1', headers: {} })).toBe('serve')
    expect(requestSource({ isServe: true, remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '100.64.0.2' } })).toBe('serve')
  })
  it('4710 리스너: loopback 이고 프록시 머리가 없을 때만 this-pc', () => {
    expect(requestSource({ isServe: false, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4710' } })).toBe('this-pc')
    expect(requestSource({ isServe: false, remoteAddress: '::ffff:127.0.0.1', headers: {} })).toBe('this-pc')
  })
  it('4710 리스너: loopback 인데 프록시 머리가 있으면 proxied (tailscale serve 대상을 4710 으로 준 경우)', () => {
    expect(requestSource({ isServe: false, remoteAddress: '127.0.0.1', headers: { 'x-forwarded-for': '100.64.0.2', 'x-forwarded-host': 'a.ts.net' } })).toBe('proxied')
    expect(requestSource({ isServe: false, remoteAddress: '127.0.0.1', headers: { 'tailscale-user-login': 'me@example.com' } })).toBe('proxied')
  })
  it('4710 리스너: 다른 주소는 머리와 상관없이 network', () => {
    expect(requestSource({ isServe: false, remoteAddress: '100.64.0.2', headers: {} })).toBe('network')
    expect(requestSource({ isServe: false, remoteAddress: '192.168.0.10', headers: { 'x-forwarded-for': '127.0.0.1' } })).toBe('network')
    expect(requestSource({ isServe: false, remoteAddress: undefined, headers: {} })).toBe('network')
  })
})

describe('리스너 구분 (실제 서버 두 개)', () => {
  /** 받은 요청의 판정을 그대로 돌려주는 서버 — index.ts 의 sourceOf 와 같은 입력 */
  function makeServer(isServe: boolean): Server {
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ source: requestSource({ isServe: isServeSocket(req.socket), remoteAddress: req.socket.remoteAddress, headers: req.headers }) }))
    })
    if (isServe) server.prependListener('connection', markServeSocket)
    return server
  }
  function listen(server: Server): Promise<string> {
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))
  }
  async function sourceAt(url: string, headers: Record<string, string> = {}): Promise<string> {
    const response = await fetch(url, { headers })
    return ((await response.json()) as { source: string }).source
  }

  const main = makeServer(false)
  const serve = makeServer(true)
  let mainUrl = ''
  let serveUrl = ''
  beforeAll(async () => {
    mainUrl = await listen(main)
    serveUrl = await listen(serve)
  })
  afterAll(() => {
    for (const server of [main, serve]) {
      server.closeAllConnections()
      server.close()
    }
  })

  it('serve 리스너로 받은 요청은 소켓이 127.0.0.1 이어도 serve, 4710 쪽은 this-pc', async () => {
    expect(await sourceAt(mainUrl)).toBe('this-pc')
    expect(await sourceAt(serveUrl)).toBe('serve')
  })
  it('같은 연결을 다시 써도(keep-alive) 판정이 그대로다', async () => {
    for (let i = 0; i < 3; i++) {
      expect(await sourceAt(serveUrl)).toBe('serve')
      expect(await sourceAt(mainUrl)).toBe('this-pc')
    }
  })
  it('4710 쪽 loopback 에 tailscale serve 머리가 오면 proxied, serve 쪽은 머리와 상관없이 serve', async () => {
    const forged = { 'Tailscale-User-Login': 'me@example.com', 'X-Forwarded-For': '100.64.0.2' }
    expect(await sourceAt(mainUrl, forged)).toBe('proxied')
    expect(await sourceAt(serveUrl, forged)).toBe('serve')
  })
})

describe('index.ts 의 이 PC 판정', () => {
  it('라우트가 소켓 주소로 loopback 을 따로 보지 않는다 — 모두 sourceOf·isThisPcRequest (serve 리스너를 이 PC 로 착각하지 않게)', () => {
    const source = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/\bisLoopback\b/)
    expect(source).toMatch(/isServe: isServeSocket\(req\.socket\)/)
  })
  it('serve 쿠키 이름은 __Host- 로 시작한다 (Secure·Path=/·Domain 없음일 때만 브라우저가 받는다)', () => {
    expect(SERVE_SESSION_COOKIE.startsWith('__Host-')).toBe(true)
  })
})
