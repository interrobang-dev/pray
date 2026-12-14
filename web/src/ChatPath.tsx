import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { ChatImageSession } from './ChatImage'
import { workspacePathOf } from './linkMenu'
import { useChatLinkMenu } from './ChatLinkMenu'
import { inlineCodeTarget } from './chatPathTarget'
import { openInChrome } from './openPath'
import { linkTargetOf, pathCandidateOf, pathChecker } from './pathCheck'

/** 이 PC 에서 연 화면인지 (`/api/auth/me` 의 isLocal, main.tsx 가 준다). 대화 속 .html 링크·경로는 이 PC 에서만 Chrome 으로 연다 */
export const IsLocalPage = createContext(false)

/**
 * 대화 속 경로를 누르면 부를 함수 (Chat 이 대화 목록에만 준다). 없으면(곁가지 질문 카드·설정 창 미리보기·세션을 모름) 경로는 눌리지 않는다
 */
export const OpenChatPath = createContext<((path: string) => void) | null>(null)

/** 대화 목록 세션의 cwd (Chat 이 보이는 메시지의 세션 것일 때만 준다). 링크 메뉴의 Copy file·Download·Show in folder·Copy full path 가 cwd 상대 경로를 만든다 */
export const ChatSessionCwd = createContext<string | null>(null)

/** 인라인 코드를 열 수 있는 자리인지 (Markdown.tsx 가 코드 블록 pre·링크 a 안에서 false 로 준다) */
export const IsPlainInlineCode = createContext(true)

/**
 * 후보 글(경로 꼴·이름만)을 서버에 미리 확인해 눌렀을 때 열 글을 준다 (pathCheck.ts). 열 수 없으면 null.
 * 확인 전·모름은 지금처럼 경로 꼴만 그 글, 있으면 찾은 글, 없으면 null. 누를 수 있는 곳(OpenChatPath 가 있는 대화 목록)에서만 묻는다
 */
function useCheckedPath(candidate: string | null): string | null {
  const open = useContext(OpenChatPath)
  const sessionId = useContext(ChatImageSession)
  const kind = candidate !== null ? pathCandidateOf(candidate) : null
  const askSession = open !== null && kind !== null ? sessionId : null
  const getCheck = useCallback(() => (askSession !== null && candidate !== null ? pathChecker.get(askSession, candidate) : undefined), [askSession, candidate])
  const check = useSyncExternalStore(pathChecker.subscribe, getCheck)
  useEffect(() => {
    if (askSession !== null && candidate !== null) pathChecker.request(askSession, candidate)
  }, [askSession, candidate])
  return kind !== null && candidate !== null ? linkTargetOf(candidate, kind, check) : null
}

/**
 * 누르면 열리는 요소에 붙일 것(props): 링크 역할·키보드(Enter)·title·우클릭 메뉴(ChatLinkMenu.tsx). 열 수 없으면(없는 경로·하나로 못 정한 이름 포함) null.
 * menu 는 그 요소 옆에 그린다 (body 로 portal).
 * candidate 는 경로 꼴(드라이브 절대·cwd 상대)이나 구분자 없는 이름만 — 서버 미리 확인 결과로 링크 여부가 정해진다 (useCheckedPath).
 * .html·.htm 경로는 이 PC 화면이면 Chrome 으로 연다 (작업 폴더·임시 폴더 밖이라 서버가 404 면 보통 경로 열기로). 다른 PC 는 보통 경로 열기
 */
export function useOpenPathProps(candidate: string | null) {
  const open = useContext(OpenChatPath)
  const isLocal = useContext(IsLocalPage)
  const sessionId = useContext(ChatImageSession)
  const cwd = useContext(ChatSessionCwd)
  const checked = useCheckedPath(candidate)
  const path = open === null ? null : checked
  const chromeSession = path !== null && isLocal && sessionId !== null && /\.html?$/i.test(path) ? sessionId : null
  const openPath = () => {
    if (open === null || path === null) return
    if (chromeSession !== null) void openInChrome(chromeSession, path, () => open(path))
    else open(path)
  }
  const linkMenu = useChatLinkMenu(
    path === null ? null : { kind: 'path', click: chromeSession !== null ? 'chrome' : 'open', path, workspacePath: workspacePathOf(path, cwd), isLocal },
    { open: openPath, sessionId, cwd },
  )
  if (path === null) return null
  const run = (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault()
    // 말풍선·작업 묶음의 클릭(여닫기·점프)으로 올라가지 않게
    event.stopPropagation()
    openPath()
  }
  return {
    menu: linkMenu.menu,
    props: {
      role: 'link' as const,
      tabIndex: 0,
      title: chromeSession !== null ? `Open in Chrome · ${path}` : `Open ${path}`,
      onContextMenu: linkMenu.onContextMenu,
      onClick: (event: MouseEvent) => {
        // 길게 누르기 메뉴 뒤 손을 뗀 click
        if (linkMenu.isClickGuarded()) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        // 글자를 끌어 고르는 중이면 열지 않는다 (경로를 복사하려는 것)
        const selection = window.getSelection()
        if (selection && !selection.isCollapsed && selection.anchorNode && event.currentTarget.contains(selection.anchorNode)) return
        run(event)
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (linkMenu.onMenuKey(event)) return
        if (event.key === 'Enter') run(event)
      },
    },
  }
}

/** 숫자·경로 강조의 `<span class="path">`: 있는 경로(이름만은 cwd 에 하나뿐인 것)면 눌린다. 색은 경로 색 그대로 */
export function ChatPathSpan({ children }: { children?: ReactNode }) {
  const text = typeof children === 'string' ? children : null
  const openable = useOpenPathProps(text)
  if (!openable) return <span className="path">{children}</span>
  return (
    <>
      <span className="path is-openable" {...openable.props}>
        {children}
      </span>
      {openable.menu}
    </>
  )
}

/** 인라인 코드: 전체가 http(s) URL 이면 새 탭 링크, 전체가 한 경로면 눌러 연다. 코드 칩 모양은 그대로다. 코드 블록·링크 안은 그대로 */
export function ChatInlineCode({ className, children }: { className?: string; children?: ReactNode }) {
  const isPlain = useContext(IsPlainInlineCode)
  const target = isPlain && typeof children === 'string' ? inlineCodeTarget(children) : null
  const openable = useOpenPathProps(target?.kind === 'path' ? target.path : null)
  const urlMenu = useChatLinkMenu(target?.kind === 'url' ? { kind: 'url', url: target.url } : null, { sessionId: null, cwd: null })
  if (target?.kind === 'url') {
    return (
      <>
        <a
          href={target.url}
          target="_blank"
          rel="noopener noreferrer"
          className="code-link"
          onContextMenu={urlMenu.onContextMenu}
          onKeyDown={urlMenu.onMenuKey}
          onClick={(event) => {
            if (urlMenu.isClickGuarded()) event.preventDefault()
          }}
        >
          <code className={className}>{children}</code>
        </a>
        {urlMenu.menu}
      </>
    )
  }
  if (!openable) return <code className={className}>{children}</code>
  return (
    <>
      <code className={className ? `${className} is-openable` : 'is-openable'} {...openable.props}>
        {children}
      </code>
      {openable.menu}
    </>
  )
}
