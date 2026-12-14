import { useContext, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { defaultUrlTransform } from 'react-markdown'
import { ChatImageSession, MarkdownSource } from './ChatImage'
import { isWebUrl, workspacePathOf, type ChatLinkMenuTarget } from './linkMenu'
import { useChatLinkMenu } from './ChatLinkMenu'
import { localHtmlPath, localLinkPath, rawLinkUrl } from './chatLinkUrl'
import { ChatSessionCwd, IsLocalPage, OpenChatPath, useOpenPathProps } from './ChatPath'
import { openInChrome } from './openPath'

interface Props {
  /** 마크다운 원문에서 이 링크 자리 (react-markdown 이 넘긴 hast node 의 position) */
  start?: number
  end?: number
  /** 파서가 준 주소. 대화 urlTransform 이 지우지 않고 넘기므로 보통 링크는 여기서 기본 변환을 한다 */
  href?: string
  title?: string
  children?: ReactNode
}

/**
 * 대화 마크다운의 a: 이 PC 의 .html 파일 링크면 누를 때 서버가 이 PC 의 Chrome 으로 연다 (브라우저는 http 페이지에서 로컬 파일을 못 연다).
 * 다른 PC 화면·세션을 모르는 곳은 흐리게 보이고 눌러도 아무것도 안 한다. .html 이 아닌 이 PC 경로 링크는 경로 열기(ChatPath.tsx),
 * 그 밖의 링크는 기본 변환한 주소로 새 탭 (지금까지와 같다).
 * 로컬 링크는 href 가 없는 a 라 키보드는 tabIndex·Enter 로 받는다. 우클릭 메뉴(ChatLinkMenu.tsx)는 경로 링크·.html 링크·http(s) 링크에만 (색만인 없는 경로는 브라우저 기본)
 */
export function ChatLink({ start, end, href, title, children }: Props) {
  const sessionId = useContext(ChatImageSession)
  const markdown = useContext(MarkdownSource)
  const isLocal = useContext(IsLocalPage)
  const raw = rawLinkUrl(markdown, start, end, href ?? '')
  const path = localHtmlPath(raw)
  const canOpenPaths = useContext(OpenChatPath) !== null
  // .html 이 아닌 이 PC 경로 링크: 대화 속 경로처럼 연다 (Files 탭·작업 파일 창·탐색기. 세션을 모르는 곳은 보통 링크로 둔다)
  const linkPath = path === null ? localLinkPath(raw) : null
  const openable = useOpenPathProps(linkPath)
  const cwd = useContext(ChatSessionCwd)
  const webUrl = defaultUrlTransform(href ?? '')
  const canChrome = path !== null && isLocal && sessionId !== null
  const menuTarget: ChatLinkMenuTarget | null =
    path !== null
      ? { kind: 'path', click: canChrome ? 'chrome' : 'none', path, workspacePath: sessionId !== null ? workspacePathOf(path, cwd) : null, isLocal }
      : linkPath === null && isWebUrl(webUrl)
        ? { kind: 'url', url: webUrl }
        : null
  const linkMenu = useChatLinkMenu(menuTarget, { open: () => sessionId !== null && path !== null && void openInChrome(sessionId, path), sessionId, cwd })
  if (openable) {
    return (
      <>
        <a className="local-link is-openable" {...openable.props}>
          {children}
        </a>
        {openable.menu}
      </>
    )
  }
  // 서버 미리 확인에서 없거나(이름만은 cwd 에 하나뿐이 아니거나) 아직 모르는 이름만: 링크 색만 두고 누를 수 없다
  if (linkPath !== null && canOpenPaths) {
    return (
      <a className="local-link is-plain" title={linkPath}>
        {children}
      </a>
    )
  }
  if (path === null) {
    return (
      <>
        <a
          href={webUrl}
          title={title}
          target="_blank"
          rel="noreferrer"
          onContextMenu={linkMenu.onContextMenu}
          onKeyDown={linkMenu.onMenuKey}
          onClick={(event) => {
            // 길게 누르기 메뉴 뒤 손을 뗀 click
            if (linkMenu.isClickGuarded()) event.preventDefault()
          }}
        >
          {children}
        </a>
        {linkMenu.menu}
      </>
    )
  }
  if (!canChrome) {
    return (
      <>
        <a
          className="local-link is-disabled"
          aria-disabled="true"
          tabIndex={0}
          title={isLocal ? path : 'Opens in Chrome only on this PC'}
          onContextMenu={linkMenu.onContextMenu}
          onKeyDown={linkMenu.onMenuKey}
        >
          {children}
        </a>
        {linkMenu.menu}
      </>
    )
  }
  const open = (event: MouseEvent) => {
    if (linkMenu.isClickGuarded()) return
    event.preventDefault()
    void openInChrome(sessionId, path)
  }
  const openByKey = (event: KeyboardEvent<HTMLElement>) => {
    if (linkMenu.onMenuKey(event) || event.key !== 'Enter') return
    event.preventDefault()
    void openInChrome(sessionId, path)
  }
  return (
    <>
      <a className="local-link" role="link" tabIndex={0} title={`Open in Chrome · ${path}`} onClick={open} onKeyDown={openByKey} onContextMenu={linkMenu.onContextMenu}>
        {children}
      </a>
      {linkMenu.menu}
    </>
  )
}
