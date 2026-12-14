import { isBareFileName, isOpenablePath } from './chatPathTarget'

/**
 * 대화 속 경로를 "있을 때만" 링크로 (ChatPath.tsx·ChatLink.tsx). 그려진 경로 후보를 모아 서버 `POST /api/sessions/:id/path-check` 에 한 번에 묻고
 * 세션·경로별로 캐시한다. 확인 전에는 지금처럼 그린다 (경로 꼴 = 링크, 이름만 = 색만) — 결과가 오면 링크 여부만 바뀐다.
 */

/** 후보 종류: path = 서버가 받는 경로 꼴(isOpenablePath), name = 구분자 없는 파일 이름만 (cwd 색인에서 하나뿐일 때만 링크) */
export type PathCandidateKind = 'path' | 'name'

/** 한 요청에 묻는 후보 수 (서버 상한과 같다) */
export const MAX_BATCH = 100
/** 묻는 후보 글 길이 상한 (넘으면 묻지 않고 지금처럼 그린다) */
const MAX_CANDIDATE_LENGTH = 500
/** 세션 하나에 캐시하는 후보 수 상한 (넘으면 더 묻지 않고 지금처럼 그린다) */
const MAX_PER_SESSION = 5000
/** 다시 그려질 때 다시 묻는 시간 — 없음·모름 결과만 (그 뒤 생긴 파일이 링크가 되게) */
const RECHECK_MS = 60_000
/** 후보를 모으는 시간 */
const BATCH_DELAY_MS = 80

/** 텍스트 → 후보 종류 (순수). `:줄`·`:줄:열` 은 떼고 본다. 너무 긴 후보는 묻지 않고(request) 확인 전 모양 그대로다 */
export function pathCandidateOf(text: string): PathCandidateKind | null {
  if (isOpenablePath(text)) return 'path'
  return isBareFileName(text) ? 'name' : null
}

/** 결과: found = 이 글(open)로 열면 열린다, missing = 없음, unknown = 모름(다른 PC 의 범위 밖·요청 실패 — 지금처럼 그린다) */
export type PathCheck = { state: 'found'; open: string } | { state: 'missing' } | { state: 'unknown' }

/** 응답 → 후보별 결과 (순수). 꼴이 틀리면 모두 unknown */
export function parseCheckResponse(status: number, body: unknown, texts: readonly string[]): PathCheck[] {
  const results = status >= 200 && status < 300 && typeof body === 'object' && body !== null ? (body as { results?: unknown }).results : null
  if (!Array.isArray(results) || results.length !== texts.length) return texts.map(() => ({ state: 'unknown' }))
  return results.map((item): PathCheck => {
    const value = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
    if (value.status === 'found' && typeof value.open === 'string' && value.open !== '') return { state: 'found', open: value.open }
    if (value.status === 'missing') return { state: 'missing' }
    return { state: 'unknown' }
  })
}

/** 눌렀을 때 열 글 (순수). null = 링크 아님. 확인 전·모름은 지금처럼: 경로 꼴은 그 글, 이름만은 링크 아님 */
export function linkTargetOf(text: string, kind: PathCandidateKind, check: PathCheck | undefined): string | null {
  if (check?.state === 'found') return check.open
  if (check?.state === 'missing') return null
  return kind === 'path' ? text : null
}

type Entry = { check: PathCheck | undefined; at: number; isAsking: boolean }
type Post = (sessionId: string, paths: string[]) => Promise<{ status: number; body: unknown }>

/** 확인 저장소. 요청은 한 번에 하나, 후보는 BATCH_DELAY_MS 모아 MAX_BATCH 씩 */
export function createPathChecker({ post, now = () => Date.now(), schedule = (run: () => void) => void setTimeout(run, BATCH_DELAY_MS) }: { post: Post; now?: () => number; schedule?: (run: () => void) => void }) {
  const sessions = new Map<string, Map<string, Entry>>()
  const queue = new Map<string, Set<string>>()
  const listeners = new Set<() => void>()
  let isScheduled = false
  let isPosting = false

  function entriesOf(sessionId: string): Map<string, Entry> {
    let entries = sessions.get(sessionId)
    if (!entries) sessions.set(sessionId, (entries = new Map()))
    return entries
  }

  function kick() {
    if (isScheduled || isPosting || queue.size === 0) return
    isScheduled = true
    schedule(() => {
      isScheduled = false
      void flush()
    })
  }

  async function flush() {
    const first = queue.entries().next()
    if (first.done) return
    const [sessionId, pending] = first.value
    const paths = [...pending].slice(0, MAX_BATCH)
    for (const path of paths) pending.delete(path)
    if (pending.size === 0) queue.delete(sessionId)
    isPosting = true
    let checks: PathCheck[]
    try {
      const { status, body } = await post(sessionId, paths)
      checks = parseCheckResponse(status, body, paths)
    } catch {
      checks = paths.map(() => ({ state: 'unknown' }))
    }
    isPosting = false
    const entries = entriesOf(sessionId)
    const at = now()
    paths.forEach((path, index) => entries.set(path, { check: checks[index], at, isAsking: false }))
    for (const listener of listeners) listener()
    kick()
  }

  return {
    get(sessionId: string, text: string): PathCheck | undefined {
      return sessions.get(sessionId)?.get(text)?.check
    },
    /** 그려진 후보를 묻게 한다. 이미 결과가 있거나 묻는 중이면 아무것도 안 한다 (없음·모름은 RECHECK_MS 지나면 다시 묻는다 — 그동안 앞 결과를 그대로 보인다) */
    request(sessionId: string, text: string) {
      if (text.length > MAX_CANDIDATE_LENGTH) return
      const entries = entriesOf(sessionId)
      const entry = entries.get(text)
      if (entry) {
        if (entry.isAsking || entry.check?.state === 'found' || now() - entry.at < RECHECK_MS) return
      } else if (entries.size >= MAX_PER_SESSION) return
      entries.set(text, { check: entry?.check, at: entry?.at ?? 0, isAsking: true })
      let pending = queue.get(sessionId)
      if (!pending) queue.set(sessionId, (pending = new Set()))
      pending.add(text)
      kick()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** 화면이 쓰는 하나뿐인 저장소 */
export const pathChecker = createPathChecker({
  post: async (sessionId, paths) => {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/path-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths }),
    })
    return { status: response.status, body: await response.json().catch(() => null) }
  },
})
