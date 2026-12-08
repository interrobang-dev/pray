import { describe, expect, it } from 'vitest'
import { claudeUpdateOf, parseVersion } from './claudeVersion.js'

describe('parseVersion', () => {
  it('reads x.y.z at the start, with or without the --version suffix', () => {
    expect(parseVersion('2.1.339')).toEqual([2, 1, 339])
    expect(parseVersion('2.1.339 (Claude Code)\n')).toEqual([2, 1, 339])
  })

  it('is null for anything else', () => {
    expect(parseVersion('')).toBeNull()
    expect(parseVersion('2.1')).toBeNull()
    expect(parseVersion('v2.1.339')).toBeNull()
    expect(parseVersion('2.1.339.4')).toBeNull()
  })
})

describe('claudeUpdateOf', () => {
  it('reports only when the running version is older', () => {
    expect(claudeUpdateOf('2.1.336', '2.1.339')).toEqual({ runningVersion: '2.1.336', installedVersion: '2.1.339' })
    expect(claudeUpdateOf('2.1.339', '2.2.0')).toEqual({ runningVersion: '2.1.339', installedVersion: '2.2.0' })
    expect(claudeUpdateOf('2.1.339', '2.1.339')).toBeNull()
    expect(claudeUpdateOf('2.1.340', '2.1.339')).toBeNull()
  })

  it('compares numbers, not text', () => {
    expect(claudeUpdateOf('2.1.99', '2.1.100')).not.toBeNull()
    expect(claudeUpdateOf('2.1.100', '2.1.99')).toBeNull()
  })

  it('is null when either version is unknown', () => {
    expect(claudeUpdateOf(null, '2.1.339')).toBeNull()
    expect(claudeUpdateOf('2.1.336', null)).toBeNull()
    expect(claudeUpdateOf('dev', '2.1.339')).toBeNull()
  })
})
