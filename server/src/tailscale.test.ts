import type { execFile } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  buildMachines,
  findTailscale,
  isProbeTarget,
  machineUrl,
  isOwnPeerAddress,
  parseTailscaleStatus,
  probePray,
  peerHttpsUrl,
  readServeStatus,
  readTailscaleStatus,
  selfHostNames,
  serveHttpsUrl,
  Tailscale,
  type TailscaleStatus,
} from './tailscale.js'

const SAMPLE = {
  BackendState: 'Running',
  MagicDNSSuffix: 'tailda52be.ts.net',
  CurrentTailnet: { MagicDNSSuffix: 'tailda52be.ts.net', MagicDNSEnabled: true },
  Self: { HostName: 'DESKTOP-R7FM8CI', DNSName: 'office.tailda52be.ts.net.', TailscaleIPs: ['100.89.244.81', 'fd7a:115c:a1e0::2348:f452'], OS: 'windows', Online: true, UserID: 7 },
  Peer: {
    'nodekey:b': { HostName: '준기의 S26', DNSName: 's26.tailda52be.ts.net.', TailscaleIPs: ['fd7a:115c:a1e0::9648:c54c', '100.101.197.75'], OS: 'android', Online: false, UserID: 7 },
    'nodekey:a': { HostName: 'DESKTOP-U8JGUV7', DNSName: 'home.tailda52be.ts.net.', TailscaleIPs: ['100.105.169.121'], OS: 'windows', Online: true, UserID: 7 },
  },
}

describe('parseTailscaleStatus', () => {
  it('reads self, peers and MagicDNS', () => {
    const friend = { HostName: 'FRIEND-PC', DNSName: 'friend.tailda52be.ts.net.', TailscaleIPs: ['100.77.0.9'], OS: 'windows', Online: true, UserID: 99 }
  const status = parseTailscaleStatus({ ...SAMPLE, Peer: { ...SAMPLE.Peer, 'nodekey:c': friend } })
    expect(status.state).toBe('ready')
    expect(status.isMagicDnsEnabled).toBe(true)
    expect(status.self).toEqual({ name: 'office', hostName: 'DESKTOP-R7FM8CI', dnsName: 'office.tailda52be.ts.net', ipv4: '100.89.244.81', os: 'windows', isOnline: true })
    expect(status.peers).toContainEqual({ name: 's26', hostName: '준기의 S26', dnsName: 's26.tailda52be.ts.net', ipv4: '100.101.197.75', os: 'android', isOnline: false })
  })

  it('treats anything but Running as stopped and junk as error', () => {
    expect(parseTailscaleStatus({ BackendState: 'Stopped' }).state).toBe('stopped')
    expect(parseTailscaleStatus({ BackendState: 'NeedsLogin', Self: SAMPLE.Self }).self).toBeNull()
    expect(parseTailscaleStatus(null).state).toBe('error')
    expect(parseTailscaleStatus('x').state).toBe('error')
  })

  it('falls back to the OS host name without a DNS name and skips nameless nodes', () => {
    const status = parseTailscaleStatus({ BackendState: 'Running', Self: { HostName: 'PC', TailscaleIPs: [] }, Peer: { x: {}, y: null } })
    expect(status.self).toMatchObject({ name: 'PC', dnsName: null, ipv4: null, isOnline: false })
    expect(status.peers).toEqual([])
    expect(status.isMagicDnsEnabled).toBe(false)
  })
})

describe('isOwnPeerAddress', () => {
  const status = parseTailscaleStatus(SAMPLE)

  it('trusts only peers of the same Tailscale user, IPv4 and IPv6', () => {
    expect(status.ownerPeerIps).toEqual(['fd7a:115c:a1e0::9648:c54c', '100.101.197.75', '100.105.169.121'])
    expect(isOwnPeerAddress(status, '100.105.169.121')).toBe(true)
    expect(isOwnPeerAddress(status, '::ffff:100.105.169.121')).toBe(true)
    expect(isOwnPeerAddress(status, 'FD7A:115C:A1E0::9648:C54C')).toBe(true)
  })

  it('rejects another user, this PC itself, LAN and unknown addresses', () => {
    expect(isOwnPeerAddress(status, '100.77.0.9')).toBe(false)
    expect(isOwnPeerAddress(status, '100.89.244.81')).toBe(false)
    expect(isOwnPeerAddress(status, '192.168.0.10')).toBe(false)
    expect(isOwnPeerAddress(status, undefined)).toBe(false)
  })

  it('trusts nobody when not ready or this PC has no user', () => {
    expect(isOwnPeerAddress(parseTailscaleStatus({ ...SAMPLE, BackendState: 'Stopped' }), '100.105.169.121')).toBe(false)
    const noUser = parseTailscaleStatus({ ...SAMPLE, Self: { ...SAMPLE.Self, UserID: undefined } })
    expect(noUser.ownerPeerIps).toEqual([])
    expect(isOwnPeerAddress(noUser, '100.105.169.121')).toBe(false)
  })
})

describe('selfHostNames', () => {
  it('gives the full MagicDNS name and its first label in lower case', () => {
    expect(selfHostNames(parseTailscaleStatus(SAMPLE))).toEqual(['office.tailda52be.ts.net', 'office'])
    const upper = parseTailscaleStatus({ ...SAMPLE, Self: { ...SAMPLE.Self, DNSName: 'Office.TailDA52BE.ts.net.' } })
    expect(selfHostNames(upper)).toEqual(['office.tailda52be.ts.net', 'office'])
  })

  it('is empty when not ready or without a DNS name', () => {
    expect(selfHostNames(parseTailscaleStatus({ BackendState: 'Stopped' }))).toEqual([])
    expect(selfHostNames(parseTailscaleStatus({ BackendState: 'Running', Self: { HostName: 'PC' } }))).toEqual([])
  })
})

describe('machineUrl', () => {
  const node = { name: 'home', hostName: 'H', dnsName: 'home.t.ts.net', ipv4: '100.1.2.3', os: 'windows', isOnline: true }
  it('uses the MagicDNS name when enabled, else IPv4, else null', () => {
    expect(machineUrl(node, true, 4710)).toBe('http://home.t.ts.net:4710')
    expect(machineUrl(node, false, 4710)).toBe('http://100.1.2.3:4710')
    expect(machineUrl({ ...node, dnsName: null }, true, 4710)).toBe('http://100.1.2.3:4710')
    expect(machineUrl({ ...node, ipv4: null }, false, 4710)).toBeNull()
  })
})

describe('buildMachines', () => {
  it('puts this PC first and sorts the rest by name', () => {
    const homeVersion = { version: '0.5.6', isRepo: false, updateVersion: '0.5.7' }
    const selfVersion = { version: '0.5.7', isRepo: true, updateVersion: null }
    const prays = new Map([
      ['100.105.169.121', { httpsUrl: 'https://home.tailda52be.ts.net', appVersion: homeVersion }],
      ['100.101.197.75', { httpsUrl: 'https://s26.tailda52be.ts.net', appVersion: homeVersion }],
    ])
    const payload = buildMachines(parseTailscaleStatus(SAMPLE), prays, 4710, 'https://office.tailda52be.ts.net', selfVersion)
    expect(payload).toEqual({
      tailscale: 'ready',
      machines: [
        { name: 'office', hostName: 'DESKTOP-R7FM8CI', url: 'http://office.tailda52be.ts.net:4710', isSelf: true, isOnline: true, hasPray: true, httpsUrl: 'https://office.tailda52be.ts.net', appVersion: selfVersion },
        { name: 'home', hostName: 'DESKTOP-U8JGUV7', url: 'http://home.tailda52be.ts.net:4710', isSelf: false, isOnline: true, hasPray: true, httpsUrl: 'https://home.tailda52be.ts.net', appVersion: homeVersion },
        // 꺼진 기기는 probe 결과가 있어도 hasPray false·httpsUrl·appVersion null
        { name: 's26', hostName: '준기의 S26', url: 'http://s26.tailda52be.ts.net:4710', isSelf: false, isOnline: false, hasPray: false, httpsUrl: null, appVersion: null },
      ],
    })
  })

  it('keeps a peer https address only when it is that peer\'s MagicDNS name', () => {
    const at = (reported: string | null) => buildMachines(parseTailscaleStatus(SAMPLE), new Map([['100.105.169.121', { httpsUrl: reported, appVersion: null }]]), 4710).machines.find((m) => m.name === 'home')
    expect(at(null)).toMatchObject({ hasPray: true, httpsUrl: null })
    expect(at('https://evil.example')?.httpsUrl).toBeNull()
    expect(at('https://office.tailda52be.ts.net')?.httpsUrl).toBeNull()
    expect(buildMachines(parseTailscaleStatus(SAMPLE), new Map(), 4710).machines[0].httpsUrl).toBeNull()
    // 이 PC 의 버전을 모르면 null (트레이 없이 뜬 서버)
    expect(buildMachines(parseTailscaleStatus(SAMPLE), new Map(), 4710).machines[0].appVersion).toBeNull()
  })

  it('returns no machines unless ready', () => {
    expect(buildMachines({ state: 'stopped', isMagicDnsEnabled: false, self: null, peers: [], ownerPeerIps: [] }, new Map(), 4710)).toEqual({ tailscale: 'stopped', machines: [] })
  })
})

describe('peerHttpsUrl', () => {
  const node = { name: 'home', hostName: 'H', dnsName: 'home.t.ts.net', ipv4: '100.1.2.3', os: 'windows', isOnline: true }
  it('accepts only https://<its MagicDNS name>', () => {
    expect(peerHttpsUrl(node, 'https://home.t.ts.net')).toBe('https://home.t.ts.net')
    expect(peerHttpsUrl(node, 'HTTPS://Home.T.ts.net/')).toBe('https://home.t.ts.net')
    for (const bad of ['http://home.t.ts.net', 'https://home.t.ts.net:8443', 'https://home.t.ts.net/x', 'https://a@home.t.ts.net', 'https://home', 'https://other.t.ts.net', '']) {
      expect(peerHttpsUrl(node, bad)).toBeNull()
    }
    expect(peerHttpsUrl({ ...node, dnsName: null }, 'https://home.t.ts.net')).toBeNull()
  })
})

// 이 PC(1.104.7)의 실제 `tailscale serve status --json` 꼴
const SERVE = { TCP: { '443': { HTTPS: true } }, Web: { 'office.tailda52be.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4712' } } } } }

describe('serveHttpsUrl', () => {
  const status = parseTailscaleStatus(SAMPLE)
  it('gives https://<this PC> when :443 / proxies to the serve listener', () => {
    expect(serveHttpsUrl(SERVE, status, 4712)).toBe('https://office.tailda52be.ts.net')
    const upper = { Web: { 'Office.TailDA52BE.ts.net:443': { Handlers: { '/': { Proxy: 'http://localhost:4712/' } } } } }
    expect(serveHttpsUrl(upper, status, 4712)).toBe('https://office.tailda52be.ts.net')
  })

  it('is null for other targets, ports, names or no serve', () => {
    const web = (host: string, proxy: unknown, path = '/') => ({ Web: { [host]: { Handlers: { [path]: { Proxy: proxy } } } } })
    expect(serveHttpsUrl(SERVE, status, 4713)).toBeNull()
    expect(serveHttpsUrl(web('office.tailda52be.ts.net:443', 'http://127.0.0.1:4710'), status, 4712)).toBeNull()
    expect(serveHttpsUrl(web('office.tailda52be.ts.net:8443', 'http://127.0.0.1:4712'), status, 4712)).toBeNull()
    expect(serveHttpsUrl(web('home.tailda52be.ts.net:443', 'http://127.0.0.1:4712'), status, 4712)).toBeNull()
    expect(serveHttpsUrl(web('office.tailda52be.ts.net:443', 'http://127.0.0.1:4712', '/pray'), status, 4712)).toBeNull()
    expect(serveHttpsUrl(web('office.tailda52be.ts.net:443', 'https+insecure://127.0.0.1:4712'), status, 4712)).toBeNull()
    expect(serveHttpsUrl({ TCP: { '443': { TCPForward: '127.0.0.1:4712' } } }, status, 4712)).toBeNull()
    expect(serveHttpsUrl({}, status, 4712)).toBeNull()
    expect(serveHttpsUrl(null, status, 4712)).toBeNull()
    expect(serveHttpsUrl(SERVE, parseTailscaleStatus({ BackendState: 'Stopped' }), 4712)).toBeNull()
  })
})

describe('readServeStatus', () => {
  it('runs only serve status --json without a shell and parses it', async () => {
    const { run, calls } = fakeRun(null, JSON.stringify(SERVE))
    expect(await readServeStatus(run, 'ts.exe')).toEqual(SERVE)
    expect(calls).toEqual([{ command: 'ts.exe', args: ['serve', 'status', '--json'], options: expect.objectContaining({ timeout: 5000, windowsHide: true }) }])
    expect(calls[0].options.shell).toBeUndefined()
  })

  it('is null on failure or junk', async () => {
    expect(await readServeStatus(fakeRun({ code: 'ENOENT' }, '').run, 'x')).toBeNull()
    expect(await readServeStatus(fakeRun(null, '{broken').run, 'x')).toBeNull()
  })
})

describe('findTailscale', () => {
  it('prefers Program Files and falls back to PATH', () => {
    expect(findTailscale({ ProgramFiles: 'C:\\Program Files' }, () => true)).toBe('C:\\Program Files\\Tailscale\\tailscale.exe')
    expect(findTailscale({ ProgramFiles: 'C:\\Program Files' }, () => false)).toBe('tailscale')
    expect(findTailscale({}, () => true)).toBe('tailscale')
  })
})

function fakeRun(error: Partial<NodeJS.ErrnoException> | null, stdout: string, stderr = '') {
  const calls: { command: string; args: string[]; options: Record<string, unknown> }[] = []
  const run = ((command: string, args: string[], options: Record<string, unknown>, callback: (e: unknown, out: string, err: string) => void) => {
    calls.push({ command, args, options })
    callback(error ? Object.assign(new Error('failed'), error) : null, stdout, stderr)
  }) as unknown as typeof execFile
  return { run, calls }
}

describe('readTailscaleStatus', () => {
  it('runs only status --json without a shell', async () => {
    const { run, calls } = fakeRun(null, JSON.stringify(SAMPLE))
    expect((await readTailscaleStatus(run, 'ts.exe')).state).toBe('ready')
    expect(calls).toEqual([{ command: 'ts.exe', args: ['status', '--json'], options: expect.objectContaining({ timeout: 5000, windowsHide: true }) }])
    expect(calls[0].options.shell).toBeUndefined()
  })

  it('maps failures to not-installed, stopped and error', async () => {
    expect((await readTailscaleStatus(fakeRun({ code: 'ENOENT' }, '').run, 'x')).state).toBe('not-installed')
    expect((await readTailscaleStatus(fakeRun({ code: 1 } as never, '', 'failed to connect to local Tailscale service; is Tailscale running?').run, 'x')).state).toBe('stopped')
    expect((await readTailscaleStatus(fakeRun({ code: 1 } as never, JSON.stringify({ BackendState: 'Stopped' })).run, 'x')).state).toBe('stopped')
    expect((await readTailscaleStatus(fakeRun({ killed: true } as never, '').run, 'x')).state).toBe('error')
    expect((await readTailscaleStatus(fakeRun(null, '{broken').run, 'x')).state).toBe('error')
  })
})

describe('probePray', () => {
  const respond = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  it('finds Pray only in a Pray auth/me answer and reads its https address', async () => {
    expect(await probePray('100.1.2.3', 4710, respond({ app: 'pray', isAuthenticated: false }))).toEqual({ httpsUrl: null, appVersion: null })
    expect(await probePray('100.1.2.3', 4710, respond({ app: 'pray', httpsUrl: 'https://home.t.ts.net' }))).toEqual({ httpsUrl: 'https://home.t.ts.net', appVersion: null })
    expect(await probePray('100.1.2.3', 4710, respond({ app: 'pray', appVersion: { version: '0.5.7', isRepo: false, updateVersion: '0.5.8' } }))).toEqual({
      httpsUrl: null,
      appVersion: { version: '0.5.7', isRepo: false, updateVersion: '0.5.8' },
    })
    expect(await probePray('100.1.2.3', 4710, respond({ app: 'pray', appVersion: { version: '<script>', isRepo: false } }))).toEqual({ httpsUrl: null, appVersion: null })
    expect(await probePray('100.1.2.3', 4710, respond({ app: 'pray', httpsUrl: 7 }))).toEqual({ httpsUrl: null, appVersion: null })
    expect(await probePray('100.1.2.3', 4710, respond({ isAuthenticated: false }))).toBeNull()
    expect(await probePray('100.1.2.3', 4710, respond({ app: 'pray' }, 500))).toBeNull()
    expect(await probePray('100.1.2.3', 4710, (async () => new Response('<html>')) as unknown as typeof fetch)).toBeNull()
    expect(await probePray('100.1.2.3', 4710, (async () => { throw new Error('refused') }) as unknown as typeof fetch)).toBeNull()
  })

  it('asks the IP on the given port', async () => {
    const urls: string[] = []
    await probePray('100.1.2.3', 4710, (async (url: string) => { urls.push(url); return new Response('{}') }) as unknown as typeof fetch)
    expect(urls).toEqual(['http://100.1.2.3:4710/api/auth/me'])
  })
})

describe('Tailscale', () => {
  it('probes online peers only, caches for 30s and shares one in-flight read', async () => {
    let time = 0
    let reads = 0
    const probed: string[] = []
    const tailscale = new Tailscale(4710, {
      now: () => time,
      readStatus: async () => {
        reads++
        return parseTailscaleStatus(SAMPLE)
      },
      probe: async (ip) => {
        probed.push(ip)
        return ip === '100.105.169.121' ? { httpsUrl: null, appVersion: null } : null
      },
    })
    const [a, b] = await Promise.all([tailscale.machines(), tailscale.machines()])
    expect(a).toBe(b)
    expect(reads).toBe(1)
    expect(probed).toEqual(['100.105.169.121'])
    expect(a.machines.map((m) => [m.name, m.hasPray])).toEqual([['office', true], ['home', true], ['s26', false]])
    time = 29_999
    await tailscale.machines()
    await tailscale.status()
    expect(reads).toBe(1)
    time = 30_000
    // 시간이 지나면 지난 목록을 바로 주고 뒤에서 새로 만든다
    expect(await tailscale.machines()).toBe(a)
    expect(reads).toBe(2)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(probed).toHaveLength(2)
    expect(await tailscale.machines()).not.toBe(a)
    expect(reads).toBe(2)
  })

  it('waits for the first list but serves the old one while a slow refresh runs', async () => {
    let time = 0
    let release: (() => void) | null = null
    let hasPray = false
    const tailscale = new Tailscale(4710, {
      now: () => time,
      readStatus: async () => parseTailscaleStatus(SAMPLE),
      probe: () =>
        new Promise((resolve) => {
          const answer = hasPray ? { httpsUrl: null, appVersion: null } : null
          release = () => resolve(answer)
        }),
    })
    const first = tailscale.machines()
    await new Promise((resolve) => setTimeout(resolve, 0))
    release!()
    expect((await first).machines.find((m) => m.name === 'home')?.hasPray).toBe(false)
    time = 40_000
    hasPray = true
    expect((await tailscale.machines()).machines.find((m) => m.name === 'home')?.hasPray).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 0))
    release!()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect((await tailscale.machines()).machines.find((m) => m.name === 'home')?.hasPray).toBe(true)
  })

  it('does not probe phones', async () => {
    const probed: string[] = []
    const online = { ...SAMPLE, Peer: { ...SAMPLE.Peer, 'nodekey:b': { ...SAMPLE.Peer['nodekey:b'], Online: true } } }
    const tailscale = new Tailscale(4710, {
      readStatus: async () => parseTailscaleStatus(online),
      probe: async (ip) => {
        probed.push(ip)
        return { httpsUrl: null, appVersion: null }
      },
    })
    const result = await tailscale.machines()
    expect(probed).toEqual(['100.105.169.121'])
    expect(result.machines.find((m) => m.name === 's26')).toMatchObject({ isOnline: true, hasPray: false })
  })

  it('does not probe when tailscale is not ready', async () => {
    const stopped: TailscaleStatus = { state: 'not-installed', isMagicDnsEnabled: false, self: null, peers: [], ownerPeerIps: [] }
    const tailscale = new Tailscale(4710, { readStatus: async () => stopped, probe: async () => { throw new Error('no') } })
    expect(await tailscale.machines()).toEqual({ tailscale: 'not-installed', machines: [] })
  })
})

describe('isProbeTarget', () => {
  const node = { name: 'home', hostName: 'HOME', dnsName: null, ipv4: '100.1.1.1', os: 'windows', isOnline: true }

  it('asks online PCs with an IPv4 that are not phones', () => {
    expect(isProbeTarget(node)).toBe(true)
    expect(isProbeTarget({ ...node, os: 'linux' })).toBe(true)
    expect(isProbeTarget({ ...node, os: 'android' })).toBe(false)
    expect(isProbeTarget({ ...node, os: 'iOS' })).toBe(false)
    expect(isProbeTarget({ ...node, isOnline: false })).toBe(false)
    expect(isProbeTarget({ ...node, ipv4: null })).toBe(false)
  })
})

describe('Tailscale https address', () => {
  const ready = async () => parseTailscaleStatus(SAMPLE)

  it('reads serve only when configured and available, caches 30s, and peeks without waiting', async () => {
    let time = 0
    let reads = 0
    let isAvailable = true
    const tailscale = new Tailscale(
      4710,
      { now: () => time, readStatus: ready, probe: async () => null, readServe: async () => { reads++; return SERVE } },
      { port: 4712, isAvailable: () => isAvailable },
    )
    expect(tailscale.httpsUrlNow()).toBeNull()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reads).toBe(1)
    expect(tailscale.httpsUrlNow()).toBe('https://office.tailda52be.ts.net')
    expect(await tailscale.httpsUrl()).toBe('https://office.tailda52be.ts.net')
    expect((await tailscale.machines()).machines[0].httpsUrl).toBe('https://office.tailda52be.ts.net')
    expect(reads).toBe(1)
    isAvailable = false
    expect(tailscale.httpsUrlNow()).toBeNull()
    expect(await tailscale.httpsUrl()).toBeNull()
  })

  it('never runs serve status without tailscaleServe', async () => {
    const tailscale = new Tailscale(4710, { readStatus: ready, probe: async () => null, readServe: async () => { throw new Error('no') } })
    expect(tailscale.httpsUrlNow()).toBeNull()
    expect(await tailscale.httpsUrl()).toBeNull()
    expect((await tailscale.machines()).machines[0].httpsUrl).toBeNull()
  })

  it('carries a peer https address and version from its probe, and this PC version', async () => {
    const homeVersion = { version: '0.5.6', isRepo: false, updateVersion: '0.5.7' }
    const selfVersion = { version: '0.5.7', isRepo: false, updateVersion: null }
    const tailscale = new Tailscale(4710, {
      readStatus: ready,
      probe: async () => ({ httpsUrl: 'https://home.tailda52be.ts.net', appVersion: homeVersion }),
      appVersion: () => selfVersion,
    })
    const { machines } = await tailscale.machines()
    expect(machines.find((m) => m.name === 'home')).toMatchObject({ httpsUrl: 'https://home.tailda52be.ts.net', appVersion: homeVersion })
    expect(machines[0]).toMatchObject({ isSelf: true, appVersion: selfVersion })
  })
})
