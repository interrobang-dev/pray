import { describe, expect, it } from 'vitest'
import { freshnessNotes, parseSourceStatus, RESTART_HINT_HOST, RESTART_HINT_SERVER } from './codeFreshness'

const clean = { server: false, host: false, web: false, tray: null }

describe('parseSourceStatus', () => {
  it('reads the status and treats an installed app or a bad shape as nothing', () => {
    expect(parseSourceStatus({ status: { server: true, host: null, web: false, tray: 'build' } })).toEqual({ server: true, host: null, web: false, tray: 'build' })
    expect(parseSourceStatus({ status: null })).toBeNull()
    expect(parseSourceStatus({ status: { server: 'yes', host: false, web: false, tray: null } })).toBeNull()
    expect(parseSourceStatus({ status: { server: true, host: false, web: false, tray: 'later' } })).toBeNull()
    expect(parseSourceStatus('<html>')).toBeNull()
  })
})

describe('freshnessNotes', () => {
  it('shows nothing without a status (installed app), even if the page is old', () => {
    expect(freshnessNotes(null, true)).toEqual({ server: null, host: null, web: null, tray: null })
  })

  it('marks server and host restarts, not an unknown host', () => {
    expect(freshnessNotes({ ...clean, server: true, host: true }, false)).toMatchObject({ server: RESTART_HINT_SERVER, host: RESTART_HINT_HOST })
    expect(freshnessNotes({ ...clean, host: null }, false).host).toBeNull()
  })

  it('asks for a build before a reload, and a reload once the build is newer than the page', () => {
    expect(freshnessNotes({ ...clean, web: true }, true).web?.kind).toBe('build')
    expect(freshnessNotes(clean, true).web).toMatchObject({ kind: 'reload', label: 'Reload' })
    expect(freshnessNotes(clean, false).web).toBeNull()
  })

  it('tells the tray to build or to restart', () => {
    expect(freshnessNotes({ ...clean, tray: 'build' }, false).tray?.label).toBe('Tray: build')
    expect(freshnessNotes({ ...clean, tray: 'restart' }, false).tray?.label).toBe('Tray: restart')
  })
})
