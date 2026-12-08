import { describe, expect, it } from 'vitest'
import { claudeUpdateNote } from './claudeUpdate'

const update = { runningVersion: '2.1.336', installedVersion: '2.1.339' }

describe('claudeUpdateNote', () => {
  it('offers Restart on a web session', () => {
    expect(claudeUpdateNote({ kind: 'web', attendance: 'present', claudeUpdate: update })).toEqual({
      text: 'Claude Code 2.1.339 installed · Restart this session to use it',
      title: 'This session runs 2.1.336. Restart resumes it on the installed version',
      canRestart: true,
    })
  })

  it('tells an external session to restart in its terminal, without a button', () => {
    expect(claudeUpdateNote({ kind: 'external', attendance: 'present', claudeUpdate: update })).toEqual({
      text: 'Claude Code 2.1.339 installed · Restart it in its terminal to use it',
      title: 'This session runs 2.1.336',
      canRestart: false,
    })
  })

  it('shows nothing without an update, off duty, or from an old server', () => {
    expect(claudeUpdateNote({ kind: 'web', attendance: 'present', claudeUpdate: null })).toBeNull()
    expect(claudeUpdateNote({ kind: 'web', attendance: 'present' })).toBeNull()
    expect(claudeUpdateNote({ kind: 'web', attendance: 'off', claudeUpdate: update })).toBeNull()
  })
})
