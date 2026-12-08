import { describe, expect, it } from 'vitest'
import { compareVersions, parseAppVersion } from '@pray/host/appVersion'
import { appVersionOf } from './appVersion.js'

describe('appVersionOf', () => {
  it('is null without the tray environment', () => {
    expect(appVersionOf({}, '{"version":"9.9.9"}')).toBeNull()
    expect(appVersionOf({ PRAY_APP_VERSION: 'abc' }, null)).toBeNull()
  })

  it('reads the version, repo mark and a newer downloaded update', () => {
    expect(appVersionOf({ PRAY_APP_VERSION: '0.5.7' }, null)).toEqual({ version: '0.5.7', isRepo: false, updateVersion: null })
    expect(appVersionOf({ PRAY_APP_VERSION: '0.5.7' }, '﻿{"version":"0.5.8"}')).toEqual({ version: '0.5.7', isRepo: false, updateVersion: '0.5.8' })
    expect(appVersionOf({ PRAY_APP_VERSION: '0.5.7', PRAY_APP_REPO: '1' }, '{"version":"0.5.8"}')).toEqual({ version: '0.5.7', isRepo: true, updateVersion: null })
  })

  it('drops a stale, broken or odd update file', () => {
    expect(appVersionOf({ PRAY_APP_VERSION: '0.5.8' }, '{"version":"0.5.8"}')?.updateVersion).toBeNull()
    expect(appVersionOf({ PRAY_APP_VERSION: '0.5.8' }, '{"version":"0.5.7"}')?.updateVersion).toBeNull()
    expect(appVersionOf({ PRAY_APP_VERSION: '0.5.7' }, '{broken')?.updateVersion).toBeNull()
    expect(appVersionOf({ PRAY_APP_VERSION: '0.5.7' }, '{"version":"<b>1</b>"}')?.updateVersion).toBeNull()
  })
})

describe('compareVersions', () => {
  it('compares numerically and puts pre-releases first', () => {
    expect(compareVersions('0.5.10', '0.5.9')).toBeGreaterThan(0)
    expect(compareVersions('0.5', '0.5.0')).toBe(0)
    expect(compareVersions('1.0.0-beta', '1.0.0')).toBeLessThan(0)
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.10')).toBeLessThan(0)
  })
})

describe('parseAppVersion', () => {
  it('accepts only the expected shape', () => {
    expect(parseAppVersion({ version: '0.5.7', isRepo: false, updateVersion: '0.5.8' })).toEqual({ version: '0.5.7', isRepo: false, updateVersion: '0.5.8' })
    expect(parseAppVersion({ version: '0.5.7', isRepo: true, updateVersion: '0.5.8' })?.updateVersion).toBeNull()
    expect(parseAppVersion({ version: '0.5.7', isRepo: false, updateVersion: '0.5.6' })?.updateVersion).toBeNull()
    expect(parseAppVersion({ version: '0.5.7', isRepo: false })).toEqual({ version: '0.5.7', isRepo: false, updateVersion: null })
    expect(parseAppVersion({ version: 'x'.repeat(40), isRepo: false })).toBeNull()
    expect(parseAppVersion({ version: '0.5.7' })).toBeNull()
    expect(parseAppVersion(null)).toBeNull()
    expect(parseAppVersion('0.5.7')).toBeNull()
  })
})
