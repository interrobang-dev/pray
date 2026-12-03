import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * `/clear` 로 바뀐 세션 ID 찾기. `/clear` 하면 같은 claude 프로세스가 새 세션 ID 로 새 jsonl 을 쓴다 (실측 2.1.335):
 * - `~/.claude/sessions/<pid>.json` 의 sessionId 가 새 ID 로 바뀐다 → 호스트가 떠 있는 동안은 이것으로 안다 (PtyPool.syncSessionIds)
 * - 새 jsonl 앞쪽에 `{"type":"derived-from","sessions":[{"id":"<옛 ID>","via":"clear"}]}` 줄이 남는다 → 호스트가 꺼져 있던 사이
 *   (옛 호스트 코드 때 포함) 바뀐 것은 시작 때 이것으로 잇는다 (latestClearedId). `via` 가 compact·resume 인 줄은 ID 가 같다
 * - 훅: 옛 ID 로 SessionEnd(reason clear)만 오고 SessionStart(source clear) http 훅은 오지 않는다 → 훅으로는 새 ID 를 모른다
 */

const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** derived-from 줄은 파일 앞 몇 줄 안에 있다 (실측 3~5번째 줄). 첫 줄이 긴 파일도 있어 넉넉히 */
const HEAD_BYTES = 64 * 1024

export function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID_PATTERN.test(value)
}

/** 그 pid 의 claude 가 지금 쓰는 세션 ID. 기록이 없거나 못 읽으면 null */
export function pidRecordSessionId(pid: number, sessionsDir = join(homedir(), '.claude', 'sessions')): string | null {
  try {
    const record = JSON.parse(readFileSync(join(sessionsDir, `${pid}.json`), 'utf8')) as { sessionId?: unknown }
    return isSessionId(record.sessionId) ? record.sessionId : null
  } catch {
    return null
  }
}

/** jsonl 앞부분에서 이 세션이 `/clear` 로 이어받은 옛 세션 ID 들 (순수) */
export function clearedFromIds(head: string): string[] {
  const ids: string[] = []
  for (const line of head.split('\n')) {
    if (!line.includes('"derived-from"')) continue
    try {
      const entry = JSON.parse(line) as { type?: unknown; sessions?: unknown }
      if (entry.type !== 'derived-from' || !Array.isArray(entry.sessions)) continue
      for (const source of entry.sessions as { id?: unknown; via?: unknown }[]) {
        if (source?.via === 'clear' && isSessionId(source.id)) ids.push(source.id)
      }
    } catch {
      continue
    }
  }
  return ids
}

/** 옛 ID → 그것을 `/clear` 로 이어받은 세션들 */
export type ClearEdges = Map<string, { sessionId: string; mtimeMs: number }[]>

/**
 * 옛 ID 에서 `/clear` 사슬을 끝까지 따라간 ID (순수). 이어받은 것이 여럿이면 가장 최근에 쓴 것. 고리는 멈춘다. 없으면 그대로
 */
export function followClears(sessionId: string, edges: ClearEdges): string {
  const seen = new Set([sessionId])
  let current = sessionId
  for (;;) {
    const next = [...(edges.get(current) ?? [])].sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
    if (!next || seen.has(next.sessionId)) return current
    seen.add(next.sessionId)
    current = next.sessionId
  }
}

function readHead(path: string): string {
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(HEAD_BYTES)
    const size = readSync(fd, buffer, 0, HEAD_BYTES, 0)
    return buffer.toString('utf8', 0, size)
  } finally {
    closeSync(fd)
  }
}

/** 한 프로젝트 폴더의 jsonl 들에서 `/clear` 이어받기를 모은다. 못 읽는 파일은 건너뛴다 */
export function readClearEdges(projectDir: string): ClearEdges {
  const edges: ClearEdges = new Map()
  let names: string[]
  try {
    names = readdirSync(projectDir)
  } catch {
    return edges
  }
  for (const name of names) {
    const sessionId = name.endsWith('.jsonl') ? name.slice(0, -'.jsonl'.length) : ''
    if (!isSessionId(sessionId)) continue
    try {
      const path = join(projectDir, name)
      const fromIds = clearedFromIds(readHead(path))
      if (!fromIds.length) continue
      const mtimeMs = statSync(path).mtimeMs
      for (const from of fromIds) edges.set(from, [...(edges.get(from) ?? []), { sessionId, mtimeMs }])
    } catch {
      continue
    }
  }
  return edges
}

/**
 * 호스트가 시작할 때 resume 할 ID: 그 세션의 jsonl 이 있는 프로젝트 폴더에서 `/clear` 사슬을 끝까지 따라간다.
 * jsonl 을 못 찾으면 그대로. 프로젝트 폴더마다 한 번만 훑도록 edges 캐시를 받는다
 */
export function latestClearedId(
  sessionId: string,
  projectsDir = join(homedir(), '.claude', 'projects'),
  cache = new Map<string, ClearEdges>(),
): string {
  let projectNames: string[]
  try {
    projectNames = readdirSync(projectsDir)
  } catch {
    return sessionId
  }
  const projectName = projectNames.find((name) => {
    try {
      return statSync(join(projectsDir, name, `${sessionId}.jsonl`)).isFile()
    } catch {
      return false
    }
  })
  if (!projectName) return sessionId
  let edges = cache.get(projectName)
  if (!edges) {
    edges = readClearEdges(join(projectsDir, projectName))
    cache.set(projectName, edges)
  }
  return followClears(sessionId, edges)
}
