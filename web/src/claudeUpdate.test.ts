import { describe, expect, it } from 'vitest'
import { claudeUpdateNote, claudeUpdateRows } from './claudeUpdate'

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

describe('claudeUpdateRows', () => {
  const base = { attendance: 'present' as const, claudeUpdate: update, status: 'idle' as const, pendingTool: null, shells: [] }
  it('lists outdated sessions in order with whether each can restart now', () => {
    const rows = claudeUpdateRows(
      [
        { ...base, id: 'a', kind: 'web' },
        { ...base, id: 'b', kind: 'web', status: 'working' },
        { ...base, id: 'c', kind: 'external' },
        { ...base, id: 'd', kind: 'web', claudeUpdate: null },
        { ...base, id: 'e', kind: 'web', attendance: 'break' },
        { ...base, id: 'f', kind: 'web' },
      ],
      'f',
    )
    expect(rows.map((row) => [row.sessionId, row.canRestart, row.reason])).toEqual([
      ['a', true, null],
      ['b', false, 'Wait until claude finishes'],
      ['c', false, 'Restart it in its terminal'],
      ['f', false, 'Cancel or wait for the queued message'],
    ])
    expect(rows[0]).toMatchObject({ runningVersion: '2.1.336', installedVersion: '2.1.339' })
  })
})
