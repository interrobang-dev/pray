/**
 * 대화 말풍선 속 링크의 우클릭(폰은 길게 누르기·키보드 Shift+F10·메뉴 키) 메뉴의 순수 판정 (ChatLinkMenu.tsx 가 동작을 붙인다).
 * 있는 API 만 쓴다: 경로 열기·Chrome 으로 열기(대화 속 경로), Files 탭의 Copy file·Download·Show in folder(세션 cwd 안 파일만 받는다)
 */

export type ChatLinkMenuEntry =
  | 'open'
  | 'open-in-chrome'
  | 'open-link'
  | 'copy-link'
  | 'copy-path'
  | 'copy-full-path'
  | 'copy-file'
  | 'download'
  | 'reveal'
  | 'separator'

export type ChatLinkMenuTarget =
  /** 웹 주소 (http·https 링크·URL 인라인 코드) */
  | { kind: 'url'; url: string }
  | {
      kind: 'path'
      /** 왼클릭이 하는 일: open = 경로 열기, chrome = 이 PC Chrome 으로 열기, none = 누를 수 없다(다른 PC 의 .html 링크) */
      click: 'open' | 'chrome' | 'none'
      /** 경로 (`:줄` 포함 그대로. 이름만은 찾은 cwd 상대 경로) */
      path: string
      /** 세션 cwd 기준 상대 경로(`/` 구분, `:줄` 없음) — cwd 안일 때만. 파일 동작(Copy file·Download·Show in folder)은 이것으로 */
      workspacePath: string | null
      /** 이 PC 화면 — Copy file·Show in folder 는 이때만 (서버가 이 PC 클립보드·탐색기를 쓴다) */
      isLocal: boolean
    }

/** 끝의 `:줄`·`:줄:열` 을 뗀다 (드라이브 `C:` 는 건드리지 않는다) */
export function withoutLineSuffix(path: string): string {
  return path.replace(/:\d+(?::\d+)?$/, '')
}

/** 드라이브 절대 경로인지 (`C:\…`·`C:/…`) */
function isAbsolute(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path)
}

/**
 * 대화 속 경로 → 세션 cwd 기준 상대 경로 (`/` 구분, `:줄` 없음). cwd 안(대소문자 무시)이 아니거나 `..` 로 나가면 null, cwd 자신('')도 null (파일 동작만 쓴다).
 * 상대 경로는 서버 경로 열기처럼 cwd 기준으로 본다
 */
export function workspacePathOf(path: string, cwd: string | null): string | null {
  if (cwd === null || cwd === '') return null
  const bare = withoutLineSuffix(path).replace(/\\/g, '/')
  let relative: string
  if (isAbsolute(bare)) {
    const root = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
    if (bare.length <= root.length || bare.slice(0, root.length).toLowerCase() !== root.toLowerCase() || bare[root.length] !== '/') return null
    relative = bare.slice(root.length + 1)
  } else {
    relative = bare
  }
  const parts = relative.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) return null
  return parts.join('/')
}

/** 경로가 폴더 꼴로 끝나는지 (`docs/`) — 파일 동작은 빼고 서버가 파일만 받는다 */
function looksLikeFolder(path: string): boolean {
  return /[\\/]$/.test(withoutLineSuffix(path))
}

/** 메뉴 항목 (순서·구분선 포함. 앞뒤·겹친 구분선은 뺀다) */
export function chatLinkMenuEntries(target: ChatLinkMenuTarget): ChatLinkMenuEntry[] {
  if (target.kind === 'url') return ['open-link', 'separator', 'copy-link']
  const file = target.workspacePath !== null && !looksLikeFolder(target.path)
  const entries: ChatLinkMenuEntry[] = [
    ...(target.click === 'chrome' ? (['open-in-chrome'] as const) : target.click === 'open' ? (['open'] as const) : []),
    'separator',
    'copy-path',
    ...(target.workspacePath !== null && !isAbsolute(target.path) ? (['copy-full-path'] as const) : []),
    ...(file && target.isLocal ? (['copy-file'] as const) : []),
    'separator',
    ...(file ? (['download'] as const) : []),
    ...(file && target.isLocal ? (['reveal'] as const) : []),
  ]
  const cleaned: ChatLinkMenuEntry[] = []
  for (const entry of entries) {
    if (entry === 'separator' && (cleaned.length === 0 || cleaned[cleaned.length - 1] === 'separator')) continue
    cleaned.push(entry)
  }
  if (cleaned[cleaned.length - 1] === 'separator') cleaned.pop()
  return cleaned
}

/** http(s) 주소만 메뉴를 띄운다 (mailto 등은 브라우저 기본 메뉴) */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

/**
 * contextmenu 이벤트 → 메뉴를 띄울 자리. 키보드(Shift+F10·메뉴 키)는 좌표가 0 이거나 요소 밖이라 요소 아래 왼쪽에 띄운다
 */
export function chatLinkMenuPoint(event: { x: number; y: number }, rect: { left: number; top: number; right: number; bottom: number }): { x: number; y: number } {
  const isInside = event.x >= rect.left && event.x <= rect.right && event.y >= rect.top && event.y <= rect.bottom
  return isInside && !(event.x === 0 && event.y === 0) ? event : { x: rect.left, y: rect.bottom }
}
