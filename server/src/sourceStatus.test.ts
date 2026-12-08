import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { importsOf, resolveImport, sourceStatusOf, type SourceTimes } from './sourceStatus.js'

const times: SourceTimes = {
  server: 1_000_000,
  host: 1_000_000,
  webSource: 1_000_000,
  webBuilt: 1_000_000,
  traySource: 1_000_000,
  trayBuilt: 1_000_000,
}
const started = { server: 2_000_000, host: 2_000_000, tray: 2_000_000 }

describe('sourceStatusOf', () => {
  it('shows nothing when everything is older than its start or build', () => {
    expect(sourceStatusOf(times, started)).toEqual({ server: false, host: false, web: false, tray: null })
  })

  it('flags server and host code changed after they started', () => {
    expect(sourceStatusOf({ ...times, server: 2_005_000, host: 2_005_000 }, started)).toMatchObject({ server: true, host: true })
  })

  it('ignores a change within a second of the start (file time rounding)', () => {
    expect(sourceStatusOf({ ...times, server: 2_000_900 }, started).server).toBe(false)
  })

  it('does not judge the host without its start time (old host or disconnected)', () => {
    expect(sourceStatusOf({ ...times, host: 2_005_000 }, { ...started, host: null }).host).toBeNull()
  })

  it('asks for a web build when sources are newer than web/dist, never without a build to compare', () => {
    expect(sourceStatusOf({ ...times, webSource: 1_500_000 }, started).web).toBe(true)
    expect(sourceStatusOf({ ...times, webSource: 1_500_000, webBuilt: null }, started).web).toBe(false)
  })

  it('asks for a tray build first, then a tray restart when dist changed after the tray started', () => {
    expect(sourceStatusOf({ ...times, traySource: 2_500_000, trayBuilt: 2_400_000 }, started).tray).toBe('build')
    expect(sourceStatusOf({ ...times, traySource: 2_300_000, trayBuilt: 2_400_000 }, started).tray).toBe('restart')
    expect(sourceStatusOf({ ...times, trayBuilt: 2_400_000 }, { ...started, tray: null }).tray).toBeNull()
    expect(sourceStatusOf({ ...times, trayBuilt: null }, started).tray).toBeNull()
  })
})

describe('importsOf', () => {
  it('follows relative and @pray/host imports, not packages', () => {
    const text = [
      "import express from 'express'",
      "import { a } from './a.js'",
      "import type { B } from '../b.js'",
      "export { c } from './c.js'",
      "import './side.js'",
      "const d = await import('./d.js')",
      "import { readHq } from '@pray/host/hq'",
      "import { join } from 'node:path'",
      "const WORKER = new URL(isTs ? './worker.ts' : './worker.mjs', import.meta.url)",
    ].join('\n')
    expect(importsOf(text).sort()).toEqual(['../b.js', './a.js', './c.js', './d.js', './side.js', './worker.ts', '@pray/host/hq'].sort())
  })
})

describe('resolveImport', () => {
  const from = resolve('/repo/server/src/index.ts')
  const hostSrc = resolve('/repo/host/src')
  it('maps .js to .ts like tsx and host package names to host/src', () => {
    expect(resolveImport(from, './a.js', hostSrc)).toBe(resolve('/repo/server/src/a.ts'))
    expect(resolveImport(from, './worker.ts', hostSrc)).toBe(resolve('/repo/server/src/worker.ts'))
    expect(resolveImport(from, '@pray/host/hq', hostSrc)).toBe(join(hostSrc, 'hq.ts'))
  })
})
