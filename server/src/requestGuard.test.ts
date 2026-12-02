import { describe, expect, it } from 'vitest'
import { hasProxyHeaders, isAllowedHost, isFunnelRequest, isLoopbackUrl, isSameOriginRequest, isServeHost, isServeOrigin } from './requestGuard.js'

const MACHINE = 'DESKTOP-ABC'

describe('isAllowedHost', () => {
  it('accepts IP addresses, localhost and this PC name with or without a port', () => {
    expect(isAllowedHost('127.0.0.1:4710', MACHINE)).toBe(true)
    expect(isAllowedHost('127.0.0.1', MACHINE)).toBe(true)
    expect(isAllowedHost('192.168.60.21:4710', MACHINE)).toBe(true)
    expect(isAllowedHost('[::1]:4710', MACHINE)).toBe(true)
    expect(isAllowedHost('[fe80::1234:5678]:4710', MACHINE)).toBe(true)
    expect(isAllowedHost('[::ffff:127.0.0.1]:4710', MACHINE)).toBe(true)
    expect(isAllowedHost('localhost:4711', MACHINE)).toBe(true)
    expect(isAllowedHost('LocalHost:4710', MACHINE)).toBe(true)
    expect(isAllowedHost('desktop-abc:4710', MACHINE)).toBe(true)
    expect(isAllowedHost('DESKTOP-ABC', MACHINE)).toBe(true)
  })

  it('rejects domain names (DNS rebinding) and malformed hosts', () => {
    expect(isAllowedHost('evil.com:4710', MACHINE)).toBe(false)
    expect(isAllowedHost('127.0.0.1.evil.com:4710', MACHINE)).toBe(false)
    expect(isAllowedHost('localhost.:4710', MACHINE)).toBe(false)
    expect(isAllowedHost('localhost.evil.com', MACHINE)).toBe(false)
    expect(isAllowedHost('desktop-abc.evil.com:4710', MACHINE)).toBe(false)
    expect(isAllowedHost('other-pc:4710', MACHINE)).toBe(false)
    expect(isAllowedHost('evil.com@127.0.0.1', MACHINE)).toBe(false)
    expect(isAllowedHost('127.0.0.1/x', MACHINE)).toBe(false)
    expect(isAllowedHost('::1', MACHINE)).toBe(false)
    expect(isAllowedHost('[::1', MACHINE)).toBe(false)
    expect(isAllowedHost('', MACHINE)).toBe(false)
    expect(isAllowedHost(undefined, MACHINE)).toBe(false)
  })

  it("accepts only this PC's own Tailscale names, not every ts.net name", () => {
    const tailscale = ['office.tailda52be.ts.net', 'office']
    expect(isAllowedHost('office.tailda52be.ts.net:4710', MACHINE, tailscale)).toBe(true)
    expect(isAllowedHost('Office.TailDA52BE.ts.net:4710', MACHINE, tailscale)).toBe(true)
    expect(isAllowedHost('office:4710', MACHINE, tailscale)).toBe(true)
    expect(isAllowedHost('OFFICE', MACHINE, ['Office'])).toBe(true)
    expect(isAllowedHost('desktop-abc:4710', MACHINE, tailscale)).toBe(true)
    expect(isAllowedHost('evil.ts.net:4710', MACHINE, tailscale)).toBe(false)
    expect(isAllowedHost('home.tailda52be.ts.net:4710', MACHINE, tailscale)).toBe(false)
    expect(isAllowedHost('office.tailda52be.ts.net.:4710', MACHINE, tailscale)).toBe(false)
    expect(isAllowedHost('office.evil.com:4710', MACHINE, tailscale)).toBe(false)
    expect(isAllowedHost('x.office.tailda52be.ts.net:4710', MACHINE, tailscale)).toBe(false)
    expect(isAllowedHost('office:4710', MACHINE)).toBe(false)
  })
})

describe('isSameOriginRequest', () => {
  it('passes requests without Origin (hooks, mod, MCP, curl)', () => {
    expect(isSameOriginRequest(undefined, '127.0.0.1:4710')).toBe(true)
  })

  it('accepts the same host and port', () => {
    expect(isSameOriginRequest('http://127.0.0.1:4710', '127.0.0.1:4710')).toBe(true)
    expect(isSameOriginRequest('http://192.168.60.21:4710', '192.168.60.21:4710')).toBe(true)
    expect(isSameOriginRequest('http://desktop-abc:4710', 'DESKTOP-ABC:4710')).toBe(true)
    // 기본 포트는 Origin·Host 어느 쪽에 적혀도 같다
    expect(isSameOriginRequest('http://192.168.60.21', '192.168.60.21:80')).toBe(true)
    // Tailscale MagicDNS 이름으로 연 화면 (Host 검사를 통과한 이름이면 Origin 도 같은 이름)
    expect(isSameOriginRequest('http://office.tailda52be.ts.net:4710', 'office.tailda52be.ts.net:4710')).toBe(true)
    expect(isSameOriginRequest('http://office:4710', 'office:4710')).toBe(true)
    expect(isSameOriginRequest('http://home.tailda52be.ts.net:4710', 'office.tailda52be.ts.net:4710')).toBe(false)
  })

  it('accepts loopback to loopback on another port (Vite 4711 proxy)', () => {
    expect(isSameOriginRequest('http://localhost:4711', '127.0.0.1:4710')).toBe(true)
    expect(isSameOriginRequest('http://[::1]:4711', 'localhost:4710')).toBe(true)
  })

  it('rejects other sites, other ports off loopback, null and junk', () => {
    expect(isSameOriginRequest('https://evil.com', '127.0.0.1:4710')).toBe(false)
    expect(isSameOriginRequest('http://evil.com:4710', '127.0.0.1:4710')).toBe(false)
    expect(isSameOriginRequest('http://192.168.60.21:4711', '192.168.60.21:4710')).toBe(false)
    expect(isSameOriginRequest('http://192.168.60.22:4710', '192.168.60.21:4710')).toBe(false)
    expect(isSameOriginRequest('http://localhost:4711', '192.168.60.21:4710')).toBe(false)
    expect(isSameOriginRequest('http://192.168.60.21:4710', '127.0.0.1:4710')).toBe(false)
    expect(isSameOriginRequest('null', '127.0.0.1:4710')).toBe(false)
    expect(isSameOriginRequest('file://', '127.0.0.1:4710')).toBe(false)
    expect(isSameOriginRequest('', '127.0.0.1:4710')).toBe(false)
    expect(isSameOriginRequest('http://127.0.0.1:4710', undefined)).toBe(false)
  })
})

const SERVE_NAME = '1-home.tailda52be.ts.net'

describe('isServeHost (Tailscale serve listener)', () => {
  it("accepts only this PC's full MagicDNS name, any port, any case", () => {
    expect(isServeHost(SERVE_NAME, SERVE_NAME)).toBe(true)
    expect(isServeHost('1-HOME.TailDA52BE.ts.net', SERVE_NAME)).toBe(true)
    expect(isServeHost(`${SERVE_NAME}:443`, SERVE_NAME)).toBe(true)
    expect(isServeHost(`${SERVE_NAME}:8443`, SERVE_NAME)).toBe(true)
    expect(isServeHost(SERVE_NAME, '1-Home.tailda52be.ts.net')).toBe(true)
  })

  it('rejects IPs, localhost, the short name, other names and an unknown name', () => {
    expect(isServeHost('127.0.0.1:4712', SERVE_NAME)).toBe(false)
    expect(isServeHost('100.64.0.1', SERVE_NAME)).toBe(false)
    expect(isServeHost('[::1]:4712', SERVE_NAME)).toBe(false)
    expect(isServeHost('localhost:4712', SERVE_NAME)).toBe(false)
    expect(isServeHost('1-home', SERVE_NAME)).toBe(false)
    expect(isServeHost(`${SERVE_NAME}.`, SERVE_NAME)).toBe(false)
    expect(isServeHost(`x.${SERVE_NAME}`, SERVE_NAME)).toBe(false)
    expect(isServeHost('evil.ts.net', SERVE_NAME)).toBe(false)
    expect(isServeHost('office.tailda52be.ts.net', SERVE_NAME)).toBe(false)
    expect(isServeHost(`evil.com@${SERVE_NAME}`, SERVE_NAME)).toBe(false)
    expect(isServeHost(undefined, SERVE_NAME)).toBe(false)
    expect(isServeHost(SERVE_NAME, null)).toBe(false)
  })
})

describe('isServeOrigin (Tailscale serve listener writes)', () => {
  it('needs https and the same host:port, with 443 as the default port on either side', () => {
    expect(isServeOrigin(`https://${SERVE_NAME}`, SERVE_NAME)).toBe(true)
    expect(isServeOrigin(`https://${SERVE_NAME}:443`, SERVE_NAME)).toBe(true)
    expect(isServeOrigin(`https://${SERVE_NAME}`, `${SERVE_NAME}:443`)).toBe(true)
    expect(isServeOrigin(`https://${SERVE_NAME}:8443`, `${SERVE_NAME}:8443`)).toBe(true)
    expect(isServeOrigin(`https://1-HOME.tailda52be.ts.net`, SERVE_NAME)).toBe(true)
  })

  it('rejects a missing Origin, http, other ports, other names, loopback and null', () => {
    expect(isServeOrigin(undefined, SERVE_NAME)).toBe(false)
    expect(isServeOrigin(`http://${SERVE_NAME}`, SERVE_NAME)).toBe(false)
    expect(isServeOrigin(`http://${SERVE_NAME}:443`, `${SERVE_NAME}:443`)).toBe(false)
    expect(isServeOrigin(`https://${SERVE_NAME}:8443`, SERVE_NAME)).toBe(false)
    expect(isServeOrigin(`https://${SERVE_NAME}`, `${SERVE_NAME}:8443`)).toBe(false)
    expect(isServeOrigin('https://office.tailda52be.ts.net', SERVE_NAME)).toBe(false)
    expect(isServeOrigin('https://evil.com', SERVE_NAME)).toBe(false)
    expect(isServeOrigin('http://127.0.0.1:4712', '127.0.0.1:4712')).toBe(false)
    expect(isServeOrigin('http://localhost:4711', SERVE_NAME)).toBe(false)
    expect(isServeOrigin('null', SERVE_NAME)).toBe(false)
    expect(isServeOrigin('', SERVE_NAME)).toBe(false)
    expect(isServeOrigin(`https://${SERVE_NAME}`, undefined)).toBe(false)
  })
})

describe('hasProxyHeaders', () => {
  it('finds headers that tailscale serve and other proxies add (Node lowercases names)', () => {
    expect(hasProxyHeaders({ 'x-forwarded-for': '100.64.0.2' })).toBe(true)
    expect(hasProxyHeaders({ 'x-forwarded-host': SERVE_NAME })).toBe(true)
    expect(hasProxyHeaders({ 'x-forwarded-proto': 'https' })).toBe(true)
    expect(hasProxyHeaders({ forwarded: 'for=100.64.0.2' })).toBe(true)
    expect(hasProxyHeaders({ 'tailscale-user-login': 'me@example.com' })).toBe(true)
    expect(hasProxyHeaders({ 'tailscale-funnel-request': '?1' })).toBe(true)
    expect(hasProxyHeaders({ 'tailscale-headers-info': 'https://tailscale.com/s/serve-headers' })).toBe(true)
  })

  it('passes what browsers, hooks, mod, MCP and the Vite proxy send', () => {
    expect(hasProxyHeaders({})).toBe(false)
    expect(
      hasProxyHeaders({ host: '127.0.0.1:4710', origin: 'http://localhost:4711', cookie: 'jk_session=x', 'content-type': 'application/json', 'user-agent': 'axios/1' }),
    ).toBe(false)
  })
})

describe('isFunnelRequest', () => {
  it('is true only when the Funnel header is there', () => {
    expect(isFunnelRequest({ 'tailscale-funnel-request': '?1' })).toBe(true)
    expect(isFunnelRequest({ 'tailscale-user-login': 'me@example.com' })).toBe(false)
    expect(isFunnelRequest({})).toBe(false)
  })
})

describe('isLoopbackUrl', () => {
  it('checks only the name of http(s) URLs', () => {
    expect(isLoopbackUrl('http://127.0.0.1:4710/x')).toBe(true)
    expect(isLoopbackUrl('https://LOCALHOST')).toBe(true)
    expect(isLoopbackUrl('http://[::1]:4711')).toBe(true)
    expect(isLoopbackUrl('http://127.0.0.1.evil.com')).toBe(false)
    expect(isLoopbackUrl('ftp://127.0.0.1')).toBe(false)
    expect(isLoopbackUrl('null')).toBe(false)
  })
})
