import { describe, expect, it } from 'vitest'
import { highestVersion, machineRows, versionNote, parseMachines, selfMachine, shortcutIndexOf, shortcutLabel, shortcutMachines, switchTargets, switchUrlOf, unavailableReason, type Machine, type MachinesResponse } from './machines'

function machine(overrides: Partial<Machine> = {}): Machine {
  return { name: 'home', hostName: 'home.tail.ts.net', url: 'http://home.tail.ts.net:4710', isSelf: false, isOnline: true, hasPray: true, httpsUrl: null, appVersion: null, ...overrides }
}

const office = machine({ name: 'office', hostName: 'office.tail.ts.net', url: 'http://office.tail.ts.net:4710', isSelf: true })

function response(machines: Machine[], tailscale: MachinesResponse['tailscale'] = 'ready'): MachinesResponse {
  return { tailscale, machines }
}

describe('parseMachines', () => {
  it('reads a valid response', () => {
    expect(parseMachines({ tailscale: 'ready', machines: [office] })).toEqual(response([office]))
  })

  it('rejects other shapes (old server answers with index.html or nothing)', () => {
    expect(parseMachines(null)).toBeNull()
    expect(parseMachines('<html>')).toBeNull()
    expect(parseMachines({ tailscale: 'ready' })).toBeNull()
    expect(parseMachines({ tailscale: 'weird', machines: [] })).toBeNull()
  })

  it('drops a malformed machine and keeps the rest', () => {
    const parsed = parseMachines({ tailscale: 'ready', machines: [office, { name: 'x' }, { ...machine(), url: 5 }] })
    expect(parsed?.machines).toEqual([office])
  })

  it('reads httpsUrl, treating a missing (old server) or non-https value as none', () => {
    const at = (extra: Record<string, unknown>) => parseMachines({ tailscale: 'ready', machines: [{ ...machine(), ...extra }] })?.machines[0].httpsUrl
    expect(at({ httpsUrl: 'https://home.tail.ts.net' })).toBe('https://home.tail.ts.net')
    const { httpsUrl: _omit, ...old } = machine()
    expect(parseMachines({ tailscale: 'ready', machines: [old] })?.machines[0]).toEqual(machine())
    expect(at({ httpsUrl: 'http://home.tail.ts.net:4710' })).toBeNull()
    expect(at({ httpsUrl: 'javascript:alert(1)' })).toBeNull()
    expect(at({ httpsUrl: 5 })).toBeNull()
  })

  it('treats an empty url as no address', () => {
    expect(parseMachines({ tailscale: 'ready', machines: [{ ...machine(), url: '' }] })?.machines[0].url).toBeNull()
  })
})

describe('selfMachine', () => {
  it('is the self machine only when tailscale is ready', () => {
    expect(selfMachine(response([machine(), office]))).toEqual(office)
    expect(selfMachine(response([office], 'stopped'))).toBeNull()
    expect(selfMachine(response([machine()]))).toBeNull()
    expect(selfMachine(null)).toBeNull()
  })
})

describe('unavailableReason', () => {
  it('says why a machine cannot be opened, offline first', () => {
    expect(unavailableReason(machine())).toBeNull()
    expect(unavailableReason(machine({ isOnline: false, hasPray: false }))).toBe('Offline')
    expect(unavailableReason(machine({ hasPray: false }))).toBe('Pray not running')
    expect(unavailableReason(machine({ url: null }))).toBe('No address')
  })
})

describe('machineRows', () => {
  it('sorts self and available PCs by name together, then unavailable by name', () => {
    const rows = machineRows(
      response([
        office,
        machine({ name: 'zeta', isOnline: false }),
        machine({ name: 's26', hasPray: false }),
        machine({ name: 'laptop' }),
        machine({ name: 'Home' }),
        machine({ name: 'alpha', isOnline: false }),
      ]),
    )
    expect(rows.map((row) => [row.machine.name, row.isCurrent, row.disabledReason])).toEqual([
      ['Home', false, null],
      ['laptop', false, null],
      ['office', true, null],
      ['alpha', false, 'Offline'],
      ['s26', false, 'Pray not running'],
      ['zeta', false, 'Offline'],
    ])
  })

  it('is empty when the chip is hidden', () => {
    expect(machineRows(response([office, machine()], 'not-installed'))).toEqual([])
    expect(machineRows(null)).toEqual([])
  })
})

describe('switchTargets', () => {
  it('keeps only other machines that can be opened', () => {
    const targets = switchTargets(response([office, machine({ name: 's26', hasPray: false }), machine({ name: 'home' }), machine({ name: 'nas', url: null })]))
    expect(targets.map((target) => target.name)).toEqual(['home'])
  })

  it('is empty when tailscale is not ready', () => {
    expect(switchTargets(response([office, machine()], 'error'))).toEqual([])
  })
})

describe('shortcutMachines', () => {
  it('numbers this PC and openable PCs by name, so every PC agrees', () => {
    const list = response([machine({ name: 'zeta' }), office, machine({ name: 's26', hasPray: false }), machine({ name: 'home' }), machine({ name: 'nas', isOnline: false })])
    expect(shortcutMachines(list).map((target) => target.name)).toEqual(['home', 'office', 'zeta'])
    expect(shortcutLabel(list, office)).toBe('Shift+F2')
    expect(shortcutLabel(list, machine({ name: 's26', hasPray: false }))).toBeNull()
  })

  it('is empty when the chip is hidden', () => {
    expect(shortcutMachines(response([office, machine()], 'stopped'))).toEqual([])
  })
})

describe('shortcutIndexOf', () => {
  const keys = { shiftKey: true, ctrlKey: false, altKey: false, metaKey: false }

  it('reads Shift+F1 to Shift+F12', () => {
    expect(shortcutIndexOf({ ...keys, key: 'F1' })).toBe(0)
    expect(shortcutIndexOf({ ...keys, key: 'F12' })).toBe(11)
  })

  it('ignores other keys and modifiers', () => {
    expect(shortcutIndexOf({ ...keys, key: 'F13' })).toBeNull()
    expect(shortcutIndexOf({ ...keys, key: 'f' })).toBeNull()
    expect(shortcutIndexOf({ ...keys, shiftKey: false, key: 'F1' })).toBeNull()
    expect(shortcutIndexOf({ ...keys, ctrlKey: true, key: 'F1' })).toBeNull()
  })
})

describe('switchUrlOf', () => {
  const secure = machine({ httpsUrl: 'https://home.tail.ts.net' })
  it('prefers https in a browser and the tray', () => {
    expect(switchUrlOf(secure, false)).toBe('https://home.tail.ts.net')
  })

  it('keeps http without https (old Pray, serve off)', () => {
    expect(switchUrlOf(machine(), false)).toBe('http://home.tail.ts.net:4710')
  })

  it('keeps http in the Android app WebView', () => {
    expect(switchUrlOf(secure, true)).toBe('http://home.tail.ts.net:4710')
  })
})

describe('appVersion', () => {
  const v = (version: string, updateVersion: string | null = null, isRepo = false) => ({ version, isRepo, updateVersion })

  it('reads appVersion and treats an old server (no field) or a bad one as unknown', () => {
    const { appVersion: _omit, ...old } = machine()
    expect(parseMachines({ tailscale: 'ready', machines: [old] })?.machines[0].appVersion).toBeNull()
    expect(parseMachines({ tailscale: 'ready', machines: [{ ...old, appVersion: { version: 7 } }] })?.machines[0].appVersion).toBeNull()
    expect(parseMachines({ tailscale: 'ready', machines: [{ ...old, appVersion: v('0.5.7', '0.5.8') }] })?.machines[0].appVersion).toEqual(v('0.5.7', '0.5.8'))
    // Pray 가 없는 PC 는 버전도 없다
    expect(parseMachines({ tailscale: 'ready', machines: [{ ...old, hasPray: false, appVersion: v('0.5.7') }] })?.machines[0].appVersion).toBeNull()
  })

  it('finds the highest running version among PCs with Pray', () => {
    const list = [
      machine({ appVersion: v('0.5.7', '0.6.0') }),
      machine({ name: 'b', appVersion: v('0.5.10') }),
      machine({ name: 'c', hasPray: false, appVersion: v('9.0.0') }),
      machine({ name: 'd' }),
    ]
    expect(highestVersion(list)).toBe('0.5.10')
    expect(highestVersion([machine()])).toBeNull()
  })

  it('shows the version and flags update ready, older and unknown', () => {
    expect(versionNote(machine({ appVersion: v('0.5.7') }), '0.5.7')).toEqual({ text: '0.5.7', flag: null })
    expect(versionNote(machine({ appVersion: v('0.5.7', null, true) }), '0.5.7')).toEqual({ text: '0.5.7 · repo', flag: null })
    expect(versionNote(machine({ appVersion: v('0.5.6', '0.5.7') }), '0.5.7')).toEqual({ text: '0.5.6', flag: { kind: 'update', label: 'Update ready 0.5.7' } })
    expect(versionNote(machine({ appVersion: v('0.5.6') }), '0.5.7')).toEqual({ text: '0.5.6', flag: { kind: 'older', label: 'Older version' } })
    expect(versionNote(machine(), '0.5.7')).toEqual({ text: null, flag: { kind: 'unknown', label: 'Unknown version' } })
    expect(versionNote(machine({ hasPray: false }), '0.5.7')).toBeNull()
  })
})
