import { findHighlights } from './markdownHighlight'

/**
 * 대화 속 경로·URL 판정 (순수). 눌러 열 수 있는 경로(서버 `POST /api/sessions/:id/open-path` 가 받는 꼴)와 인라인 코드 전체가 경로·URL 인지.
 * 서버 꼴(chatImage.ts 의 chatImagePathKind)은 드라이브 절대·cwd 상대만이라 `/api/…`·`~/…`·`\\server\…` 는 눌리지 않는다
 */

const DRIVE_PATH = /^[A-Za-z]:[\\/]/

/**
 * 서버가 받는 경로 꼴인지. 끝의 `:줄`·`:줄:열` 은 서버가 떼므로 떼고 본다.
 * 구분자(`/`·`\`)가 없는 파일 이름만(`Chat.tsx`·`.gitignore`)은 누르지 않는다 — 세션 폴더 바로 아래가 아니면 어디 있는지 몰라 매번 Path not found 가 떠서
 */
export function isOpenablePath(text: string): boolean {
  if (text === '' || text.length > 2048 || /[\x00-\x1f]/.test(text)) return false
  const path = text.replace(/:\d+(?::\d+)?$/, '')
  const drive = DRIVE_PATH.exec(path)
  const rest = drive ? path.slice(drive[0].length) : path
  if (/[:<>"|?*]/.test(rest)) return false
  if (!/[\\/]/.test(path)) return false
  return drive !== null || !/^[\\/~]/.test(path)
}

export type InlineCodeTarget = { kind: 'url'; url: string } | { kind: 'path'; path: string }

/** 구분자 없는 파일 이름만인지 (`App.tsx`·`.gitignore`·`Chat.tsx:422`). 서버 미리 확인이 cwd 에 하나뿐일 때만 링크로 만든다 (pathCheck.ts) */
export function isBareFileName(text: string): boolean {
  if (text === '' || text.length > 2048) return false
  const name = text.replace(/:\d+(?::\d+)?$/, '')
  return name !== '' && name !== '.' && name !== '..' && !/[\\/:<>"|?*~\x00-\x1f]/.test(name) && !/^\s|\s$/.test(name)
}

/**
 * 인라인 코드(`…`, 코드 블록 아님) 전체가 http(s) URL 이면 url, 숫자·경로 강조(findHighlights)의 경로 규칙으로 전체가 한 경로이고
 * 열 수 있는 꼴이거나 이름만(`App.tsx`)이면 path(이름만·없는 경로는 서버 미리 확인 뒤에만 링크), 아니면 null.
 * 드라이브 절대 경로는 강조 규칙을 거치지 않는다: 강조는 붙은 조사를 떼려고 ASCII 만 받지만 코드는 어디까지가 경로인지 분명해 한글·공백이 들어도 된다
 * (경로가 아닌 `C:\a.exe --x` 도 후보가 되지만 서버 미리 확인에서 없어 링크가 안 된다).
 * 앞뒤 공백은 보지 않는다 (코드 칩 글 그대로 — 공백이 붙으면 경로가 아니다)
 */
export function inlineCodeTarget(text: string): InlineCodeTarget | null {
  if (/^https?:\/\/\S+$/i.test(text)) {
    try {
      new URL(text)
      return { kind: 'url', url: text }
    } catch {
      return null
    }
  }
  if (DRIVE_PATH.test(text) && !/\s$/.test(text) && isOpenablePath(text)) return { kind: 'path', path: text }
  const ranges = findHighlights(text, { isNumbers: false })
  if (ranges.length !== 1 || ranges[0].start !== 0 || ranges[0].end !== text.length) return null
  return isOpenablePath(text) || isBareFileName(text) ? { kind: 'path', path: text } : null
}
