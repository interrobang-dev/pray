import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Claude Code 가 pid 기록에 쓰는 지금 상태 (2.1.335 바이너리: 응답을 받는 중 busy, 쉬는 중 idle, 쉬는데 백그라운드 shell 이 돎 shell,
 * 승인·질문 같은 창을 띄우고 기다림 waiting). statusUpdatedAt 은 status 가 바뀐 시각(ms). 옛 Claude Code 는 없다
 */
export type ClaudeActivityStatus = 'busy' | 'shell' | 'idle' | 'waiting'

export interface ClaudeActivity {
  status: ClaudeActivityStatus
  statusUpdatedAt: number
}

export interface LiveSession {
  sessionId: string
  cwd: string
  pid: number
  /** 기록에 status·statusUpdatedAt 이 없거나 모르는 값이면 null */
  activity: ClaudeActivity | null
  /** 이 프로세스의 Claude Code 버전 (기록의 version). 없으면 null */
  version: string | null
}

const ACTIVITY_STATUSES: readonly string[] = ['busy', 'shell', 'idle', 'waiting']

/** pid 기록의 status·statusUpdatedAt. 모르는 status·숫자가 아닌 시각이면 null */
export function activityOf(record: Record<string, unknown>): ClaudeActivity | null {
  const { status, statusUpdatedAt } = record
  if (typeof status !== 'string' || !ACTIVITY_STATUSES.includes(status)) return null
  if (typeof statusUpdatedAt !== 'number' || !Number.isFinite(statusUpdatedAt)) return null
  return { status: status as ClaudeActivityStatus, statusUpdatedAt }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function readLiveSessions(sessionsDir: string): Promise<LiveSession[]> {
  let names: string[]
  try {
    names = await readdir(sessionsDir)
  } catch {
    return []
  }
  const result: LiveSession[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const record = JSON.parse(await readFile(join(sessionsDir, name), 'utf8'))
      if (typeof record.sessionId !== 'string' || typeof record.pid !== 'number') continue
      if (!isProcessAlive(record.pid)) continue
      result.push({ sessionId: record.sessionId, cwd: record.cwd ?? '', pid: record.pid, activity: activityOf(record), version: typeof record.version === 'string' ? record.version : null })
    } catch {
      continue
    }
  }
  return result
}
