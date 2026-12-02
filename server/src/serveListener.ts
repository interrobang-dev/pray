import type { IncomingHttpHeaders } from 'node:http'
import type { Socket } from 'node:net'
import { isLoopback } from './auth.js'
import { hasProxyHeaders } from './requestGuard.js'

/**
 * Tailscale serve 전용 리스너 (config.json `tailscaleServe: { port }`) — `tailscale serve --bg --https=443 http://127.0.0.1:<port>` 의 대상.
 * tailscaled 가 원격 기기의 요청을 이 PC 안에서 다시 보내므로 소켓 주소는 늘 loopback 이다. 그래서 신뢰는 소켓 주소·머리가 아니라
 * **어느 리스너가 받았는지**로 정한다: 이 리스너로 받은 요청은 늘 원격(serve)이고 이 PC 전용 기능·무인증·훅을 받지 않는다.
 * 4710 을 serve 대상으로 주면 모든 원격 요청이 이 PC 로 보이므로 4710 은 프록시 머리가 붙은 loopback 요청을 거절한다 (requestSource 의 proxied)
 */

export interface ServeListenerConfig {
  port: number
}

/** config `tailscaleServe` 해석. 없거나 꼴이 틀리면(port 가 1~65535 정수가 아니거나 mainPort 와 같으면) null — 리스너를 열지 않는다 */
export function parseServeListenerConfig(raw: unknown, mainPort: number): ServeListenerConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const { port } = raw as Record<string, unknown>
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535 || port === mainPort) return null
  return { port }
}

/** serve 리스너는 127.0.0.1 에만 연다 (config `bind` 를 따르지 않는다 — LAN·Tailscale 기기가 이 포트에 바로 닿으면 안 된다) */
export const SERVE_LISTENER_HOST = '127.0.0.1'

/**
 * serve 리스너의 로그인 쿠키 이름. `__Host-` 라 브라우저는 https 응답이 Secure·Path=/·Domain 없음으로 줄 때만 받는다 →
 * 4710 의 http 쿠키(jk_session)와 이름이 달라 서로 덮어쓰지 않고(같은 이름이면 https 의 Secure 쿠키가 있는 동안 http 로그인 쿠키를 브라우저가 버린다),
 * http 화면이나 같은 tailnet 의 다른 기기(`ts.net` 이 공개 접미사라 `*.<tailnet>.ts.net` 은 모두 같은 site)가 이 이름으로 쿠키를 심지 못한다
 */
export const SERVE_SESSION_COOKIE = '__Host-pray_session'

/**
 * tailscaled 의 serve 프록시가 이 리스너로 연결을 놓아두는 시간(90초, serve.go `IdleConnTimeout`)보다 길게 둔다 —
 * Node 기본 5초면 프록시가 막 닫힌 연결에 POST 를 실어 502 가 날 수 있다 (본문이 있는 요청은 다시 보내지 않는다)
 */
export const SERVE_KEEP_ALIVE_MS = 100_000

const serveSockets = new WeakSet<Socket>()

/** serve 리스너가 받은 소켓 표시. 그 서버의 'connection' 에 prependListener 로 단다 (요청을 읽기 전에) */
export function markServeSocket(socket: Socket): void {
  serveSockets.add(socket)
}

export function isServeSocket(socket: Socket): boolean {
  return serveSockets.has(socket)
}

/**
 * 요청이 온 곳.
 * - serve: serve 리스너로 받음 — 소켓 주소·머리와 상관없이 원격. 로그인 쿠키(SERVE_SESSION_COOKIE)로만 들어온다
 * - proxied: 4710 리스너, loopback 소켓인데 프록시 머리(hasProxyHeaders)가 있음 — 이 PC 의 프록시가 원격 요청을 다시 보낸 것이라 모두 거절한다
 * - this-pc: 4710 리스너, loopback 소켓, 프록시 머리 없음 — 무인증·이 PC 전용 기능·훅
 * - network: 4710 리스너, 다른 주소(LAN·Tailscale 기기) — 로그인 쿠키(jk_session) 또는 같은 Tailscale 계정 기기
 */
export type RequestSource = 'serve' | 'proxied' | 'this-pc' | 'network'

export function requestSource(input: { isServe: boolean; remoteAddress: string | undefined; headers: IncomingHttpHeaders }): RequestSource {
  if (input.isServe) return 'serve'
  if (!isLoopback(input.remoteAddress)) return 'network'
  return hasProxyHeaders(input.headers) ? 'proxied' : 'this-pc'
}
