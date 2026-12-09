import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import * as pty from 'node-pty'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addWebSession, discardWebSession, listWebSessions, moveToOffDuty, pruneOffDuty, renameSessionId, setWebSessionArgs } from './hq.js'
import { offDutyReason, PtyPool, type SpawnOptions } from './ptyPool.js'

// 실제 claude 를 띄우지 않고 넘어간 인자만 본다
vi.mock('node-pty', () => ({
  spawn: vi.fn(() => ({ pid: 1, onData: vi.fn(), onExit: vi.fn(), kill: vi.fn() })),
}))

// spawn·exit 가 hq.json 에 기록한다. 실제 ~/.claude/pray/hq.json 대신 가짜로 바꾼다
vi.mock('./hq.js', () => ({
  addWebSession: vi.fn(),
  discardWebSession: vi.fn(),
  listWebSessions: vi.fn(() => []),
  moveToOffDuty: vi.fn(),
  pruneOffDuty: vi.fn(() => []),
  setWebSessionArgs: vi.fn(() => true),
  renameSessionId: vi.fn(() => true),
}))

// Focus Zone 판정이 설정 폴더를 본다. 실제 ~/.claude 를 찾거나 옮기지 않게 가짜 폴더로
vi.mock('./dataDir.js', () => ({ dataDir: () => 'C:/fake/.claude/pray' }))

// 모킹이 안 먹었으면 실제 기록을 건드리게 되므로 시작하지 않는다
if (!vi.isMockFunction(addWebSession)) throw new Error('hq.js 가 모킹되지 않음')

const SESSION_ID = '00000000-0000-0000-0000-000000000001'
const PROMPT = '첫 지시'
const EXTRA_ARGS = [
  '--name',
  '개발 팀장',
  '--permission-mode',
  'bypassPermissions',
  '--append-system-prompt',
  '지침',
  '--mcp-config',
  '{"mcpServers":{}}',
]

function spawnedArgs(options: Omit<SpawnOptions, 'sessionId' | 'cwd'>): string[] | string {
  new PtyPool().spawn({ sessionId: SESSION_ID, cwd: 'D:/repo', ...options })
  return vi.mocked(pty.spawn).mock.lastCall![1]
}

describe('PtyPool.spawn args', () => {
  beforeEach(() => vi.mocked(pty.spawn).mockClear())

  it('puts the first instruction before extraArgs so --mcp-config does not read it as a config file', () => {
    const args = spawnedArgs({ prompt: PROMPT, extraArgs: EXTRA_ARGS })
    expect(args.indexOf(PROMPT)).toBeLessThan(args.indexOf('--mcp-config'))
    expect(args).toEqual(['--session-id', SESSION_ID, PROMPT, ...EXTRA_ARGS])
  })

  it('passes extraArgs as is without a prompt', () => {
    expect(spawnedArgs({ extraArgs: EXTRA_ARGS })).toEqual(['--session-id', SESSION_ID, ...EXTRA_ARGS])
  })

  it('passes extraArgs as is on resume', () => {
    expect(spawnedArgs({ resume: true, extraArgs: EXTRA_ARGS })).toEqual(['--resume', SESSION_ID, ...EXTRA_ARGS])
  })
})

describe('PtyPool child env', () => {
  it('loads the repo mod/ through CLAUDE_CODE_PLUGIN_DIRS, set after dropping inherited CLAUDE* variables', () => {
    vi.stubEnv('CLAUDE_CODE_PLUGIN_DIRS', 'D:/elsewhere')
    vi.stubEnv('CLAUDECODE', '1')
    try {
      new PtyPool().spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
      const env = vi.mocked(pty.spawn).mock.lastCall![2].env as Record<string, string>
      const modDir = resolve(import.meta.dirname, '..', '..', 'mod')
      expect(env.CLAUDE_CODE_PLUGIN_DIRS).toBe(modDir)
      expect(isAbsolute(env.CLAUDE_CODE_PLUGIN_DIRS)).toBe(true)
      expect(existsSync(join(modDir, '.claude-plugin', 'plugin.json'))).toBe(true)
      expect(env.CLAUDECODE).toBeUndefined()
      expect(env.PRAY_SESSION).toBe(SESSION_ID)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('PtyPool shell reaping off', () => {
  function spawnedEnv(): Record<string, string> {
    return vi.mocked(pty.spawn).mock.lastCall![2].env as Record<string, string>
  }

  it('sets CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1 only when asked, even though inherited CLAUDE* are dropped', () => {
    vi.stubEnv('CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP', '1')
    try {
      new PtyPool().spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
      expect(spawnedEnv().CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP).toBeUndefined()
      new PtyPool().spawn({ sessionId: SESSION_ID, cwd: 'D:/repo', resume: true, isShellReapOff: true })
      expect(spawnedEnv().CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP).toBe('1')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('records it on a new spawn only when on', () => {
    vi.mocked(addWebSession).mockClear()
    new PtyPool().spawn({ sessionId: SESSION_ID, cwd: 'D:/repo', isShellReapOff: true })
    expect(addWebSession).toHaveBeenLastCalledWith(expect.objectContaining({ isShellReapOff: true }))
    new PtyPool().spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
    expect(vi.mocked(addWebSession).mock.lastCall![0].isShellReapOff).toBeUndefined()
  })
})

describe('PtyPool.resize', () => {
  it('does not throw when the pty has already exited', () => {
    const exitedPty = {
      pid: 1,
      onData: vi.fn(),
      onExit: vi.fn(),
      resize: vi.fn(() => {
        throw new Error('Cannot resize a pty that has already exited')
      }),
    }
    vi.mocked(pty.spawn).mockReturnValueOnce(exitedPty as unknown as pty.IPty)
    const pool = new PtyPool()
    pool.spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
    expect(() => pool.resize(SESSION_ID, 80, 24)).not.toThrow()
    expect(exitedPty.resize).toHaveBeenCalledWith(80, 24)
  })
})

describe('offDutyReason', () => {
  it('drops a session without a transcript since it cannot be resumed', () => {
    expect(offDutyReason({ killReason: 'dismissed', exitCode: 1, hasTranscript: false })).toBeNull()
    expect(offDutyReason({ killReason: 'released', exitCode: 1, hasTranscript: false })).toBeNull()
    expect(offDutyReason({ killReason: null, exitCode: 0, hasTranscript: false })).toBeNull()
  })

  it('uses the kill reason whatever the exit code (kill exits with 1)', () => {
    expect(offDutyReason({ killReason: 'dismissed', exitCode: 1, hasTranscript: true })).toBe('dismissed')
    expect(offDutyReason({ killReason: 'dismissed', exitCode: null, hasTranscript: true })).toBe('dismissed')
    expect(offDutyReason({ killReason: 'released', exitCode: 1, hasTranscript: true })).toBe('released')
    expect(offDutyReason({ killReason: 'released', exitCode: 0, hasTranscript: true })).toBe('released')
  })

  it('tells a clean exit (0) from an error', () => {
    expect(offDutyReason({ killReason: null, exitCode: 0, hasTranscript: true })).toBe('exit')
    expect(offDutyReason({ killReason: null, exitCode: 1, hasTranscript: true })).toBe('error')
    expect(offDutyReason({ killReason: null, exitCode: null, hasTranscript: true })).toBe('error')
  })

  it('drops a Focus Zone folder session however it ends (throwaway)', () => {
    expect(offDutyReason({ killReason: 'dismissed', exitCode: 1, hasTranscript: true, isFocus: true })).toBeNull()
    expect(offDutyReason({ killReason: 'released', exitCode: 1, hasTranscript: true, isFocus: true })).toBeNull()
    expect(offDutyReason({ killReason: null, exitCode: 0, hasTranscript: true, isFocus: true })).toBeNull()
    expect(offDutyReason({ killReason: null, exitCode: 1, hasTranscript: true, isFocus: true })).toBeNull()
    expect(offDutyReason({ killReason: 'dismissed', exitCode: 1, hasTranscript: true, isFocus: false })).toBe('dismissed')
  })
})

describe('PtyPool exit records', () => {
  beforeEach(() => {
    vi.mocked(pty.spawn).mockClear()
    vi.mocked(moveToOffDuty).mockClear()
    vi.mocked(discardWebSession).mockClear()
    vi.mocked(pruneOffDuty).mockClear()
  })

  /** 마지막으로 띄운 가짜 pty 의 onExit 처리기를 부른다 */
  function exitLast(exitCode: number): void {
    const fake = vi.mocked(pty.spawn).mock.results.at(-1)!.value as { onExit: ReturnType<typeof vi.fn> }
    fake.onExit.mock.calls[0][0]({ exitCode })
  }

  it('moves the record to off duty with the reason and exit code, then prunes expired ones', () => {
    const pool = new PtyPool(() => true)
    pool.spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
    exitLast(0)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'exit', exitCode: 0 }))
    expect(pruneOffDuty).toHaveBeenCalled()
    expect(pool.has(SESSION_ID)).toBe(false)
  })

  it('records a kill request as dismissed even though the exit code is 1', () => {
    const pool = new PtyPool(() => true)
    pool.spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
    pool.kill(SESSION_ID)
    exitLast(1)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'dismissed', exitCode: 1 }))
  })

  it('discards the record of a session that never talked (no jsonl)', () => {
    const pool = new PtyPool(() => false)
    pool.spawn({ sessionId: SESSION_ID, cwd: 'D:/repo', resume: true })
    exitLast(1)
    expect(discardWebSession).toHaveBeenCalledWith(SESSION_ID)
    expect(moveToOffDuty).not.toHaveBeenCalled()
  })

  it('records a kill by the lead as released', () => {
    const pool = new PtyPool(() => true)
    pool.spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
    pool.kill(SESSION_ID, 'released')
    exitLast(1)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'released', exitCode: 1 }))
  })

  it('moves a record without a process straight to dismissed off duty on kill', () => {
    new PtyPool(() => true).kill(SESSION_ID)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'dismissed', exitCode: null }))
  })

  it('moves a record without a process straight to released off duty on a kill by the lead', () => {
    new PtyPool(() => true).kill(SESSION_ID, 'released')
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'released', exitCode: null }))
  })

  it('discards a Focus Zone folder session instead of moving it to off duty', () => {
    const pool = new PtyPool(() => true)
    pool.spawn({ sessionId: SESSION_ID, cwd: String.raw`C:\fake\.claude\pray\focus\2026-12-04-1530-a3f9` })
    pool.kill(SESSION_ID)
    exitLast(1)
    expect(discardWebSession).toHaveBeenCalledWith(SESSION_ID)
    expect(moveToOffDuty).not.toHaveBeenCalled()
  })

  it('discards a Focus Zone record without a process on kill (cwd from the record)', () => {
    vi.mocked(listWebSessions).mockReturnValueOnce([{ sessionId: SESSION_ID, cwd: 'C:/fake/.claude/pray/focus/x', createdAt: '' }])
    new PtyPool(() => true).kill(SESSION_ID, 'released')
    expect(discardWebSession).toHaveBeenCalledWith(SESSION_ID)
    expect(moveToOffDuty).not.toHaveBeenCalled()
  })

  it('still moves a session in a sibling folder like focus-old to off duty', () => {
    const pool = new PtyPool(() => true)
    pool.spawn({ sessionId: SESSION_ID, cwd: 'C:/fake/.claude/pray/focus-old' })
    exitLast(0)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'exit' }))
  })
})

describe('PtyPool.restart', () => {
  const NEW_ARGS = ['--name', '개발 팀장', '--model', 'opus', '--effort', 'max']

  beforeEach(() => {
    vi.mocked(pty.spawn).mockClear()
    vi.mocked(moveToOffDuty).mockClear()
    vi.mocked(discardWebSession).mockClear()
    vi.mocked(addWebSession).mockClear()
    vi.mocked(setWebSessionArgs).mockClear()
  })

  type FakePty = { pid: number; cols?: number; rows?: number; onData: ReturnType<typeof vi.fn>; onExit: ReturnType<typeof vi.fn>; kill: ReturnType<typeof vi.fn> }

  /** n 번째(0부터)로 띄운 가짜 pty */
  function spawned(index: number): FakePty {
    return vi.mocked(pty.spawn).mock.results[index].value as FakePty
  }

  function exit(fake: FakePty, exitCode: number): void {
    fake.onExit.mock.calls[0][0]({ exitCode })
  }

  function startPool(): PtyPool {
    vi.mocked(pty.spawn).mockReturnValueOnce({ pid: 1, cols: 90, rows: 40, onData: vi.fn(), onExit: vi.fn(), kill: vi.fn() } as unknown as pty.IPty)
    const pool = new PtyPool(() => true)
    pool.spawn({ sessionId: SESSION_ID, cwd: 'D:/repo', extraArgs: EXTRA_ARGS })
    return pool
  }

  it('saves the new args, kills claude and resumes it with them instead of moving it off duty', () => {
    const pool = startPool()
    const events: string[] = []
    pool.on('exit', () => events.push('exit'))
    pool.on('change', () => events.push('change'))
    pool.restart(SESSION_ID, NEW_ARGS)
    expect(setWebSessionArgs).toHaveBeenCalledWith(SESSION_ID, NEW_ARGS, false)
    expect(spawned(0).kill).toHaveBeenCalledTimes(1)

    exit(spawned(0), 1)
    expect(vi.mocked(pty.spawn).mock.calls[1][1]).toEqual(['--resume', SESSION_ID, ...NEW_ARGS])
    expect(vi.mocked(pty.spawn).mock.calls[1][2]).toMatchObject({ cwd: 'D:/repo', cols: 90, rows: 40 })
    expect(moveToOffDuty).not.toHaveBeenCalled()
    expect(discardWebSession).not.toHaveBeenCalled()
    // resume 은 기록을 새로 만들지 않는다 (처음 spawn 의 한 번뿐)
    expect(addWebSession).toHaveBeenCalledTimes(1)
    expect(pool.has(SESSION_ID)).toBe(true)
    expect(events).toEqual(['change', 'exit', 'change'])
  })

  it('ends the resumed process normally afterwards', () => {
    const pool = startPool()
    pool.restart(SESSION_ID, NEW_ARGS)
    exit(spawned(0), 1)
    exit(spawned(1), 0)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'exit', exitCode: 0 }))
    expect(pool.has(SESSION_ID)).toBe(false)
  })

  it('throws and changes nothing for a session without a process', () => {
    expect(() => new PtyPool(() => true).restart(SESSION_ID, NEW_ARGS)).toThrow('Not running')
    expect(setWebSessionArgs).not.toHaveBeenCalled()
  })

  it('throws and does not kill when there is no web session record', () => {
    const pool = startPool()
    vi.mocked(setWebSessionArgs).mockReturnValueOnce(false)
    expect(() => pool.restart(SESSION_ID, NEW_ARGS)).toThrow('No web session record')
    expect(spawned(0).kill).not.toHaveBeenCalled()
  })

  it('does not kill when hq.json cannot be written', () => {
    const pool = startPool()
    vi.mocked(setWebSessionArgs).mockImplementationOnce(() => {
      throw new Error('hq.json 을 읽을 수 없어 읽기·저장을 막음')
    })
    expect(() => pool.restart(SESSION_ID, NEW_ARGS)).toThrow('hq.json')
    expect(spawned(0).kill).not.toHaveBeenCalled()
  })

  it('lets a kill request win over a restart in progress', () => {
    const pool = startPool()
    pool.restart(SESSION_ID, NEW_ARGS)
    pool.kill(SESSION_ID)
    exit(spawned(0), 1)
    expect(vi.mocked(pty.spawn)).toHaveBeenCalledTimes(1)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'dismissed', exitCode: 1 }))
  })

  it('refuses to restart a session that is being killed', () => {
    const pool = startPool()
    pool.kill(SESSION_ID)
    expect(() => pool.restart(SESSION_ID, NEW_ARGS)).toThrow('Ending')
    expect(setWebSessionArgs).not.toHaveBeenCalled()
  })

  it('takes the latest args when asked again while restarting, killing only once', () => {
    const pool = startPool()
    const latest = ['--name', '개발 팀장', '--model', 'sonnet']
    pool.restart(SESSION_ID, NEW_ARGS)
    pool.restart(SESSION_ID, latest)
    expect(spawned(0).kill).toHaveBeenCalledTimes(1)
    expect(setWebSessionArgs).toHaveBeenLastCalledWith(SESSION_ID, latest, false)
    exit(spawned(0), 1)
    expect(vi.mocked(pty.spawn).mock.calls[1][1]).toEqual(['--resume', SESSION_ID, ...latest])
  })

  it('turns shell reaping off (and back on) with the same args, and keeps it when not given', () => {
    const pool = startPool()
    pool.restart(SESSION_ID, EXTRA_ARGS, true)
    expect(setWebSessionArgs).toHaveBeenLastCalledWith(SESSION_ID, EXTRA_ARGS, true)
    exit(spawned(0), 1)
    expect((vi.mocked(pty.spawn).mock.calls[1][2].env as Record<string, string>).CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP).toBe('1')
    // 모델 바꾸기는 값을 안 준다 → 그대로 켜 둔다
    pool.restart(SESSION_ID, NEW_ARGS)
    expect(setWebSessionArgs).toHaveBeenLastCalledWith(SESSION_ID, NEW_ARGS, true)
    exit(spawned(1), 1)
    expect((vi.mocked(pty.spawn).mock.calls[2][2].env as Record<string, string>).CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP).toBe('1')
    pool.restart(SESSION_ID, NEW_ARGS, false)
    exit(spawned(2), 1)
    expect((vi.mocked(pty.spawn).mock.calls[3][2].env as Record<string, string>).CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP).toBeUndefined()
  })

  it('moves the session off duty as an error when it cannot be started again', () => {
    const pool = startPool()
    pool.restart(SESSION_ID, NEW_ARGS)
    vi.mocked(pty.spawn).mockImplementationOnce(() => {
      throw new Error('spawn failed')
    })
    exit(spawned(0), 1)
    expect(moveToOffDuty).toHaveBeenCalledWith(SESSION_ID, expect.objectContaining({ reason: 'error', exitCode: null }))
    expect(pool.has(SESSION_ID)).toBe(false)
  })
})

describe('PtyPool.syncSessionIds (/clear)', () => {
  const NEW_ID = '00000000-0000-0000-0000-0000000000c1'

  beforeEach(() => {
    vi.mocked(pty.spawn).mockClear()
    vi.mocked(moveToOffDuty).mockClear()
    vi.mocked(renameSessionId).mockClear()
    vi.mocked(renameSessionId).mockImplementation(() => true)
  })

  function startPool(pid = 7): { pool: PtyPool; fake: { onData: ReturnType<typeof vi.fn>; onExit: ReturnType<typeof vi.fn> } } {
    const fake = { pid, cols: 100, rows: 30, onData: vi.fn(), onExit: vi.fn(), kill: vi.fn() }
    vi.mocked(pty.spawn).mockReturnValueOnce(fake as unknown as pty.IPty)
    const pool = new PtyPool(() => true)
    pool.spawn({ sessionId: SESSION_ID, cwd: 'D:/repo' })
    return { pool, fake }
  }

  it('renames the hq records and the key when the pid record shows a new session ID, keeping the launch ID for the mod', () => {
    const { pool, fake } = startPool()
    const renames: unknown[] = []
    pool.on('rename', (rename) => renames.push(rename))
    const outputs: string[] = []
    pool.on('output', (id: string) => outputs.push(id))

    expect(pool.syncSessionIds((pid) => (pid === 7 ? NEW_ID : null))).toEqual([{ from: SESSION_ID, to: NEW_ID }])
    expect(renameSessionId).toHaveBeenCalledWith(SESSION_ID, NEW_ID)
    expect(renames).toEqual([{ from: SESSION_ID, to: NEW_ID }])
    expect(pool.has(SESSION_ID)).toBe(false)
    expect(pool.list()).toEqual([{ sessionId: NEW_ID, cwd: 'D:/repo', pid: 7, launchId: SESSION_ID }])

    // 그 뒤 출력·종료는 새 ID 로
    fake.onData.mock.calls[0][0]('x')
    expect(outputs).toEqual([NEW_ID])
    fake.onExit.mock.calls[0][0]({ exitCode: 0 })
    expect(moveToOffDuty).toHaveBeenCalledWith(NEW_ID, expect.objectContaining({ reason: 'exit' }))
  })

  it('does nothing when the pid record is missing or shows the same ID', () => {
    const { pool } = startPool()
    expect(pool.syncSessionIds(() => null)).toEqual([])
    expect(pool.syncSessionIds(() => SESSION_ID)).toEqual([])
    expect(renameSessionId).not.toHaveBeenCalled()
    expect(pool.has(SESSION_ID)).toBe(true)
  })

  it('keeps the old key when hq.json cannot be written or refuses the rename, so the record and the key stay together', () => {
    const { pool } = startPool()
    vi.mocked(renameSessionId).mockImplementationOnce(() => {
      throw new Error('hq.json 을 읽을 수 없어')
    })
    expect(pool.syncSessionIds(() => NEW_ID)).toEqual([])
    vi.mocked(renameSessionId).mockImplementationOnce(() => false)
    expect(pool.syncSessionIds(() => NEW_ID)).toEqual([])
    expect(pool.has(SESSION_ID)).toBe(true)
    // 다음 회차에 쓸 수 있으면 바꾼다
    expect(pool.syncSessionIds(() => NEW_ID)).toEqual([{ from: SESSION_ID, to: NEW_ID }])
  })

  it('skips a session that is being killed', () => {
    const { pool } = startPool()
    pool.kill(SESSION_ID)
    expect(pool.syncSessionIds(() => NEW_ID)).toEqual([])
  })

  it('resumes with the new ID (and PRAY_SESSION) after a model change restart', () => {
    const { pool, fake } = startPool()
    pool.syncSessionIds(() => NEW_ID)
    pool.restart(NEW_ID, ['--model', 'opus'])
    fake.onExit.mock.calls[0][0]({ exitCode: 1 })
    const [, args, options] = vi.mocked(pty.spawn).mock.lastCall!
    expect(args).toEqual(['--resume', NEW_ID, '--model', 'opus'])
    expect((options.env as Record<string, string>).PRAY_SESSION).toBe(NEW_ID)
  })
})
