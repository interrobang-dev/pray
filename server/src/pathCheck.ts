import { chatImagePathKind } from './chatImage.js'
import { locateOpenPath, splitLineSuffix, type OpenPathDecision, type OtherArea } from './openPath.js'
import type { FileIndex } from './workspaceFiles.js'

/**
 * 대화 속 경로 미리 확인 (`POST /api/sessions/:id/path-check` `{ paths }`). 화면이 보이는 대화의 경로 후보를 한 번에 묻고, 있는 것만 링크로 그린다.
 * 판정은 경로 열기(openPath.ts)와 같은 순서·규칙이다 — 탐색기는 띄우지 않는다.
 * 구분자 없는 이름만(`App.tsx`)은 지금 세션 cwd 의 빠른 찾기 색인에서 파일 이름이 정확히 같은 것이 딱 하나일 때만 그 경로로 연다
 */

/** 한 요청에 묻는 경로 수 상한 */
export const MAX_PATH_CHECKS = 100

/**
 * 경로 하나의 결과. found 의 open = 경로 열기(`open-path`)에 보낼 글 (경로는 받은 그대로, 이름만은 찾은 cwd 상대 경로 + 받은 `:줄`).
 * hidden = 다른 PC 에서 열 수 있는 자리 밖이라 있는지 알려 주지 않는다 (경로 열기의 403 과 같다)
 */
export type PathCheck = { status: 'found'; open: string } | { status: 'missing' } | { status: 'hidden' }

/** 구분자(`/`·`\`)·드라이브가 없는 파일 이름만인지 (`:줄` 은 뗀 뒤) */
export function isBareFileName(path: string): boolean {
  return chatImagePathKind(path) === 'relative' && !/[\\/]/.test(path) && path !== '.' && path !== '..'
}

/** 색인(cwd 상대 `/` 구분)에서 파일 이름이 정확히(대소문자까지) 같은 것이 딱 하나면 그 경로, 아니면 null (순수) */
export function uniqueNameMatch(paths: readonly string[], name: string): string | null {
  let found: string | null = null
  for (const path of paths) {
    const slash = path.lastIndexOf('/')
    if (path.slice(slash + 1) !== name) continue
    if (found !== null) return null
    found = path
  }
  return found
}

/** 경로 열기 판정 → 미리 확인 결과 (순수). 탐색기(이 PC 의 그 밖 자리)도 있는 경로라 found */
export function checkOfDecision(decision: OpenPathDecision, input: string): PathCheck {
  if (decision.kind === 'rejected') return decision.status === 403 ? { status: 'hidden' } : { status: 'missing' }
  return { status: 'found', open: input }
}

export interface PathCheckContext {
  root: string | null
  scratchpad: string | null
  isLocal: boolean
  /** 다른 세션 자리 (요청 하나에서 한 번만 만든다) */
  listOthers: () => Promise<OtherArea[]>
  /** cwd 빠른 찾기 색인 (이름만 쓴 것이 있을 때만 부른다). cwd 가 없으면 null */
  fileIndex: (() => Promise<FileIndex>) | null
}

/** 경로들을 확인한다 (받은 순서대로). 꼴이 틀린 것은 missing. 이름만은 색인이 다 훑지 못했으면(isPartial) 딱 하나인지 몰라 missing */
export async function checkChatPaths(inputs: readonly string[], context: PathCheckContext): Promise<PathCheck[]> {
  let others: Promise<OtherArea[]> | null = null
  const listOthers = () => (others ??= context.listOthers())
  let index: Promise<FileIndex | null> | null = null
  const fileIndex = () => (index ??= context.fileIndex ? context.fileIndex().catch(() => null) : Promise.resolve(null))
  return Promise.all(
    inputs.map(async (input): Promise<PathCheck> => {
      const { path, line } = splitLineSuffix(input)
      if (isBareFileName(path)) {
        const found = await fileIndex()
        const match = found && !found.isPartial ? uniqueNameMatch(found.paths, path) : null
        return match === null ? { status: 'missing' } : { status: 'found', open: match + input.slice(path.length) }
      }
      if (!chatImagePathKind(path)) return { status: 'missing' }
      const decision = await locateOpenPath(path, line, { root: context.root, scratchpad: context.scratchpad, isLocal: context.isLocal, listOthers })
      return checkOfDecision(decision, input)
    }),
  )
}
