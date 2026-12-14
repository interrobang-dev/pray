import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { chatLinkMenuEntries, chatLinkMenuPoint, type ChatLinkMenuEntry, type ChatLinkMenuTarget } from './linkMenu'
import { fullPathOf } from './codeSelection'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { copyFileToClipboard, copyOrAlert, revealInExplorer } from './fileActions'
import { downloadUrl, startDownload } from './fileDownload'

/** 길게 누르기(터치) 메뉴 뒤 이만큼은 그 링크 click 을 무시한다 (손을 떼며 열리지 않게. Files 탭 트리와 같다) */
const LONG_PRESS_CLICK_GUARD_MS = 800

export interface ChatLinkMenuActions {
  /** 왼클릭과 같은 열기 (경로 열기·Chrome) */
  open?: () => void
  sessionId: string | null
  /** 세션 cwd (Copy full path) */
  cwd: string | null
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/**
 * 대화 속 링크의 우클릭 메뉴 (linkMenu.ts 가 항목을 정한다). target 이 null 이면 브라우저 기본 메뉴.
 * 글자를 고른 채 그 링크를 우클릭하면 브라우저 기본(복사) 메뉴를 막지 않는다.
 * 돌려주는 onContextMenu 를 링크 요소에, onMenuKey 를 그 keydown 처음에, menu 를 그 옆에 그리고, 링크 click 처음에 isClickGuarded() 면 아무것도 하지 않는다
 */
export function useChatLinkMenu(target: ChatLinkMenuTarget | null, actions: ChatLinkMenuActions) {
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null)
  const touchMenuAtRef = useRef(0)

  function onContextMenu(event: MouseEvent<HTMLElement>) {
    if (target === null) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true)) return
    event.preventDefault()
    // 말풍선의 다른 contextmenu 로 올라가지 않게
    event.stopPropagation()
    const pointerType = (event.nativeEvent as PointerEvent).pointerType
    if (pointerType !== undefined && pointerType !== 'mouse' && pointerType !== '') touchMenuAtRef.current = performance.now()
    setPoint(chatLinkMenuPoint({ x: event.clientX, y: event.clientY }, event.currentTarget.getBoundingClientRect()))
  }

  /** 포커스된 링크에서 Shift+F10·메뉴 키: 링크 아래에 연다 (브라우저가 contextmenu 를 안 내는 환경이 있어 직접 받는다). 받았으면 true */
  function onMenuKey(event: KeyboardEvent<HTMLElement>): boolean {
    if (target === null || !(event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) return false
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setPoint({ x: rect.left, y: rect.bottom })
    return true
  }

  function itemOf(entry: Exclude<ChatLinkMenuEntry, 'separator'>, menuTarget: ChatLinkMenuTarget): ContextMenuItem {
    const { sessionId, cwd, open } = actions
    if (menuTarget.kind === 'url') {
      if (entry === 'open-link') return { label: 'Open link', title: menuTarget.url, onSelect: () => void window.open(menuTarget.url, '_blank', 'noopener,noreferrer') }
      return { label: 'Copy link', title: menuTarget.url, onSelect: () => void copyOrAlert(menuTarget.url) }
    }
    const workspacePath = menuTarget.workspacePath ?? ''
    switch (entry) {
      case 'open':
        return { label: 'Open', title: `Open ${menuTarget.path}`, onSelect: () => open?.() }
      case 'open-in-chrome':
        return { label: 'Open in Chrome', title: `Open in Chrome · ${menuTarget.path}`, onSelect: () => open?.() }
      case 'copy-path':
        return { label: 'Copy path', title: menuTarget.path, onSelect: () => void copyOrAlert(menuTarget.path) }
      case 'copy-full-path': {
        const full = fullPathOf(cwd ?? '', workspacePath)
        return { label: 'Copy full path', title: full, onSelect: () => void copyOrAlert(full) }
      }
      case 'copy-file':
        return { label: 'Copy file', title: 'Copy the file to paste it in Explorer or a messenger', onSelect: () => sessionId !== null && void copyFileToClipboard(sessionId, workspacePath) }
      case 'download':
        return { label: 'Download', title: `Download ${nameOf(workspacePath)}`, onSelect: () => sessionId !== null && startDownload(downloadUrl(sessionId, workspacePath), nameOf(workspacePath)) }
      case 'reveal':
        return { label: 'Show in folder', title: `Show in Explorer: ${fullPathOf(cwd ?? '', workspacePath)}`, onSelect: () => sessionId !== null && void revealInExplorer(sessionId, workspacePath) }
      default:
        return { label: entry, onSelect: () => undefined }
    }
  }

  let menu: ReactNode = null
  if (point !== null && target !== null) {
    const items = chatLinkMenuEntries(target).map((entry) => (entry === 'separator' ? entry : itemOf(entry, target)))
    menu = (
      <ContextMenu
        x={point.x}
        y={point.y}
        label={target.kind === 'url' ? 'Link' : nameOf(target.path.replace(/\\/g, '/')) || 'Path'}
        items={items}
        onClose={() => setPoint(null)}
      />
    )
  }

  return {
    onContextMenu,
    onMenuKey,
    menu,
    isMenuOpen: point !== null,
    isClickGuarded: () => performance.now() - touchMenuAtRef.current < LONG_PRESS_CLICK_GUARD_MS,
  }
}
