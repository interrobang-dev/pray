import { isIP } from 'node:net'

/**
 * 요청 머리 판정 (DNS rebinding·CSRF 막기, 순수 함수). index.ts 의 미들웨어와 저장 API 의 `isLocalPageRequest`(workspaceSave.ts)가 쓴다
 */

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Host 머리 꼴: 이름 또는 `[IPv6]`, 그 뒤 `:포트`. URL 해석 전에 걸러 `a@b`·경로 같은 것이 hostname 을 바꾸지 못하게 한다 */
const HOST_HEADER = /^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i

/** Host 머리를 URL 로 (hostname 소문자, IPv4 는 점 네 칸으로 맞춰진다, 그 scheme 의 기본 포트(http 80·https 443)는 빠진다). 없거나 꼴이 틀리면 null */
function parseHost(value: string | undefined, scheme: 'http' | 'https' = 'http'): URL | null {
  if (!value || !HOST_HEADER.test(value)) return null
  try {
    return new URL(`${scheme}://${value}`)
  } catch {
    return null
  }
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** http(s) 주소의 이름이 loopback(127.0.0.1·localhost·[::1])인지. 포트는 보지 않는다 */
export function isLoopbackUrl(value: string): boolean {
  const url = parseHttpUrl(value)
  return url !== null && LOOPBACK_HOSTNAMES.has(url.hostname)
}

/**
 * Host 머리의 이름이 IP 숫자 주소·`localhost`·이 PC 이름(대소문자 무시)·extraNames(이 PC 자신의 Tailscale 이름 — 전체 MagicDNS 이름과 첫 칸, 대소문자 무시)인지 (DNS rebinding 막기).
 * rebinding 은 공격 사이트의 도메인 이름을 127.0.0.1 로 풀어 쓰므로 Host 가 그 도메인 이름이 된다. `localhost.` 처럼 끝에 점이 붙은 이름도 거절한다.
 * `*.ts.net` 처럼 접미사로 열지 않고 정확히 같은 이름만 더한다
 */
export function isAllowedHost(host: string | undefined, machineName: string, extraNames: readonly string[] = []): boolean {
  const url = parseHost(host)
  if (!url) return false
  const hostname = url.hostname
  if (isIP(hostname.replace(/^\[(.*)\]$/, '$1')) !== 0) return true
  if (hostname === 'localhost' || hostname === machineName.toLowerCase()) return true
  return extraNames.some((name) => name.toLowerCase() === hostname)
}

/**
 * 쓰기 요청(GET·HEAD·OPTIONS 밖)이 같은 출처에서 왔는지 (CSRF 막기). Origin 이 없으면 통과 — 훅·mod·MCP·curl 처럼 브라우저가 아닌 쪽은 보내지 않는다.
 * `null`(sandbox·file: 등)은 거절. 있으면 그 host:port 가 Host 와 같아야 하고, 둘 다 loopback 이름이면 포트·이름이 달라도 된다 —
 * Vite 개발 서버(4711)는 proxy 가 Host 를 `127.0.0.1:4710` 으로 바꾸고(문자열 proxy 는 changeOrigin) Origin 은 `http://localhost:4711` 그대로 넘긴다
 */
export function isSameOriginRequest(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true
  const source = parseHttpUrl(origin)
  const target = parseHost(host)
  if (!source || !target) return false
  if (source.host === target.host) return true
  return LOOPBACK_HOSTNAMES.has(source.hostname) && LOOPBACK_HOSTNAMES.has(target.hostname)
}

/**
 * Tailscale serve 리스너(serveListener.ts)의 Host: 이 PC 의 MagicDNS 전체 이름(대소문자 무시)만. 포트는 보지 않는다.
 * IP 숫자 주소·localhost·PC 이름·MagicDNS 짧은 이름·끝 점은 거절한다. serve 는 TLS 의 SNI 로 설정을 고르고 Host 머리는 클라이언트가 보낸 그대로 넘긴다
 * (tailscale `ipn/ipnlocal/serve.go` 의 `r.Out.Host = r.In.Host`). 이름을 아직 모르면(fullName null) 모두 거절
 */
export function isServeHost(host: string | undefined, fullName: string | null): boolean {
  const url = parseHost(host)
  return url !== null && fullName !== null && url.hostname === fullName.toLowerCase()
}

/**
 * Tailscale serve 리스너의 쓰기 요청(GET·HEAD·OPTIONS 밖) Origin: **있어야 하고**(serve 로 오는 쓰기는 브라우저 화면뿐이다 — 훅·mod·MCP 는 이 PC 의 4710 으로 온다),
 * https 이고, host:port 가 Host 와 같아야 한다. Host 는 https 로 해석해 기본 포트 443 은 어느 쪽에 적혀도 같다. loopback 예외는 없다.
 * Host 이름은 미들웨어가 먼저 isServeHost 로 본다
 */
export function isServeOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return false
  const source = parseHttpUrl(origin)
  const target = parseHost(host, 'https')
  return source !== null && target !== null && source.protocol === 'https:' && source.host === target.host
}

/** 프록시가 붙이는 머리 (Node 의 req.headers 는 이름이 소문자). tailscaled 의 serve 프록시는 X-Forwarded-Host·X-Forwarded-For 를 늘 붙인다 */
const PROXY_HEADERS = new Set(['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'])

/**
 * 요청이 프록시를 거쳐 왔는지: Forwarded·X-Forwarded-For·X-Forwarded-Host·X-Forwarded-Proto·`Tailscale-*` 머리가 하나라도 있으면.
 * 4710 리스너에서 loopback 소켓인데 이게 있으면 이 PC 가 아니라 이 PC 의 프록시가 원격 요청을 다시 보낸 것이다
 * (`tailscale serve` 의 대상을 serve 리스너가 아니라 4710 으로 준 경우 — serve 는 늘 X-Forwarded-Host·X-Forwarded-For 를 붙인다).
 * 브라우저·claude 훅·mod·MCP·트레이·Vite 개발 proxy(xfwd 꺼짐)는 이 머리를 보내지 않는다
 */
export function hasProxyHeaders(headers: Record<string, unknown>): boolean {
  return Object.keys(headers).some((name) => PROXY_HEADERS.has(name) || name.startsWith('tailscale-'))
}

/**
 * Tailscale Funnel(인터넷 공개)로 온 요청인지. tailscaled 의 serve 프록시는 클라이언트가 보낸 같은 이름 머리를 지우고
 * Funnel 요청에만 `Tailscale-Funnel-Request: ?1` 을 붙인다 (serve.go `addTailscaleIdentityHeaders`)
 */
export function isFunnelRequest(headers: Record<string, unknown>): boolean {
  return headers['tailscale-funnel-request'] !== undefined
}
