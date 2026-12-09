import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { HookState } from './hookState.js'
import type { Session } from './types.js'

// listSessions 는 홈 폴더(~/.claude/sessions·projects)를 모듈을 읽을 때 정하므로 임시 홈을 먼저 두고 불러온다
let home: string
let listSessions: typeof import('./sessions.js').listSessions

const DEAD_PID = 0x7ffffff0
const record = (sessionId: string, cwd = 'd:/repo') => ({ sessionId, cwd, createdAt: '2026-10-31T00:00:00.000Z' })

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'pray-sessions-list-'))
  const sessionsDir = join(home, '.claude', 'sessions')
  mkdirSync(sessionsDir, { recursive: true })
  mkdirSync(join(home, '.claude', 'projects', 'd--repo'), { recursive: true })
  const pidRecord = (file: string, sessionId: string, pid: number) =>
    writeFileSync(join(sessionsDir, file), JSON.stringify({ sessionId, pid, cwd: 'd:/repo' }))
  pidRecord('1.json', 'external-live', process.pid)
  pidRecord('2.json', 'external-ended', DEAD_PID)
  pidRecord('3.json', 'off-resumed-in-terminal', process.pid)
  // 끝난 외부 세션은 jsonl 이 남아 있어도 목록에 없다
  writeFileSync(join(home, '.claude', 'projects', 'd--repo', 'external-ended.jsonl'), '')
  vi.stubEnv('USERPROFILE', home)
  vi.stubEnv('HOME', home)
  vi.resetModules()
  ;({ listSessions } = await import('./sessions.js'))
})

afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

describe('listSessions attendance', () => {
  it('sorts sessions into on duty, break and off duty, and leaves out ended external and hook-only sessions', async () => {
    const hooks = new Map<string, HookState>([['hook-only', { status: 'my-turn' } as HookState]])
    const hostList = new Map([['web-present', 'd:/repo']])
    const recorded = [{ ...record('web-present'), isShellReapOff: true }, record('web-break')]
    const offDuty = [
      { ...record('web-off'), isShellReapOff: true, endedAt: '2026-10-31T01:00:00.000Z', reason: 'released' as const, exitCode: null },
      { ...record('off-resumed-in-terminal'), endedAt: '2026-10-31T01:00:00.000Z', reason: 'exit' as const, exitCode: 0 },
    ]
    const sessions = await listSessions(hooks, hostList, [], {}, new Map(), new Map(), recorded, offDuty)
    const byId = Object.fromEntries(sessions.map((s) => [s.id, s])) as Record<string, Session>
    expect(Object.keys(byId).sort()).toEqual(['external-live', 'off-resumed-in-terminal', 'web-break', 'web-off', 'web-present'])
    const view = (id: string) => {
      const { attendance, kind, isAlive, offDuty: off } = byId[id]
      return { attendance, kind, isAlive, reason: off?.reason ?? null }
    }
    expect(view('web-present')).toEqual({ attendance: 'present', kind: 'web', isAlive: true, reason: null })
    expect(view('web-break')).toEqual({ attendance: 'break', kind: 'web', isAlive: false, reason: null })
    expect(view('web-off')).toEqual({ attendance: 'off', kind: 'web', isAlive: false, reason: 'released' })
    expect(view('external-live')).toEqual({ attendance: 'present', kind: 'external', isAlive: true, reason: null })
    // 터미널에서 직접 resume 한 퇴근 세션은 근무 중인 외부 세션
    expect(view('off-resumed-in-terminal')).toEqual({ attendance: 'present', kind: 'external', isAlive: true, reason: null })
    // shell 거두기 끄기는 웹 세션 기록(근무·퇴근)에서 온다. 외부 세션이 된 퇴근 기록은 false
    expect(['web-present', 'web-break', 'web-off', 'external-live'].map((id) => byId[id].isShellReapOff)).toEqual([true, false, true, false])
  })

  it('목록의 마지막 말은 앞부분이고 상태(끝 물음표)는 전문으로 판정한다', async () => {
    const text = '가'.repeat(3000)
    const hook = (lastAssistantText: string) =>
      ({ status: 'my-turn', lastAssistantText, lastPromptAt: null, statusBeforeEnd: null, isInterrupted: false }) as unknown as HookState
    const hooks = new Map([['asks', hook(`${text}\n진행할까요?`)], ['ends', hook(text)], ['asks-first', hook(`할까요?\n${'줄\n'.repeat(3000)}`)]])
    const sessions = await listSessions(hooks, new Map([...hooks.keys()].map((id) => [id, 'd:/repo'])))
    const view = Object.fromEntries(sessions.map((s) => [s.id, [s.status, (s.lastAssistantText?.length ?? 0) < 1000]]))
    expect(view).toMatchObject({ asks: ['my-turn', true], ends: ['done', true], 'asks-first': ['done', true] })
  })

  it('쉬게 한 세션은 idle·isResting, 새 차례·작업 중·휴식이면 원래 상태 그대로', async () => {
    const restedAt = '2026-11-30T10:00:00.000Z'
    const hook = (patch: Partial<HookState>): HookState =>
      ({ status: 'my-turn', lastAssistantText: 'All done.', lastPromptAt: '2026-11-30T09:00:00.000Z', statusBeforeEnd: null, isInterrupted: false, ...patch }) as HookState
    const hooks = new Map<string, HookState>([
      ['rested', hook({})],
      ['next-turn-ended', hook({ lastPromptAt: '2026-11-30T10:00:01.000Z' })],
      ['working', hook({ status: 'working' })],
      // 호스트 재시작으로 끝났다 다시 뜬 세션
      ['restarted', hook({ status: 'ended', statusBeforeEnd: 'my-turn' })],
      ['on-break', hook({ status: 'ended', statusBeforeEnd: 'my-turn' })],
      ['not-rested', hook({})],
    ])
    const hostList = new Map(['rested', 'next-turn-ended', 'working', 'restarted', 'not-rested'].map((id) => [id, 'd:/repo']))
    const rests = Object.fromEntries(['rested', 'next-turn-ended', 'working', 'restarted', 'on-break', 'external-live'].map((id) => [id, restedAt]))
    const sessions = await listSessions(
      hooks, hostList, [], {}, new Map(), new Map(), [record('on-break')], [], {}, {}, {}, () => null, () => null, rests,
    )
    const view = Object.fromEntries(sessions.map((s) => [s.id, [s.status, s.isResting]]))
    expect(view).toMatchObject({
      rested: ['idle', true],
      'next-turn-ended': ['done', false],
      working: ['working', false],
      restarted: ['idle', true],
      'on-break': ['ended', false],
      'not-rested': ['done', false],
      'external-live': ['idle', true],
    })
  })
})
