import { chatImageTarget, decodeSafely, imageDestinationOf } from './chatImageUrl'
import { isBareFileName, isOpenablePath } from './chatPathTarget'

/**
 * 대화 마크다운 링크의 원문 주소 (ChatLink.tsx). 그림처럼 원문에서 그 링크 자리(start·end 오프셋)를 잘라 꺼낸다 —
 * 파서는 `\` 뒤 문장 부호를 이스케이프로 먹고(`D:\workspace\@private` → `D:\workspace@private`) 주소를 퍼센트 인코딩한다.
 * 링크 글에 그림·`](` 가 들어갈 수 있어(`[![a](x.png)](C:\r.html)`) 마지막 `](` 부터 본다. 못 꺼내면(참조 링크·자동 링크) 파서가 준 주소(웹 주소가 아니면 인코딩을 풀어서)
 */
export function rawLinkUrl(markdown: string | null, start: number | undefined, end: number | undefined, parsed: string): string {
  if (markdown !== null && start !== undefined && end !== undefined) {
    const source = markdown.slice(start, end)
    const destination = imageDestinationOf(source.slice(Math.max(0, source.lastIndexOf(']('))))
    if (destination !== null) return destination
  }
  return /^(https?|mailto):/i.test(parsed) ? parsed : decodeSafely(parsed)
}

/**
 * 원문 주소가 이 PC 의 .html·.htm 파일이면 그 경로, 아니면 null (순수). 경로 꼴은 대화 속 그림과 같다:
 * 드라이브 문자 절대 경로·`file:///C:/…`(인코딩을 푼다)·세션 작업 폴더 기준 상대 경로. `#`·`?` 가 붙은 것(`a.html#x`)은 그대로 보통 링크
 */
export function localHtmlPath(raw: string): string | null {
  const path = chatImageTarget(raw, null).path
  return path !== null && !/^[#?]/.test(path) && /\.html?$/i.test(path) ? path : null
}

/**
 * 원문 주소가 .html 이 아닌 이 PC 경로면 그 경로, 아니면 null (순수). 꼴은 localHtmlPath 와 같은 이 PC 경로(드라이브 절대·`file:///C:/…`·cwd 상대)이고
 * 서버 경로 열기가 받는 꼴(isOpenablePath)이거나 이름만(`notes.md`, 서버 미리 확인에서 cwd 에 하나뿐일 때만 열린다)일 때. `#`·`?` 가 든 것(`#제목`·`a.md#x`)은 그대로 보통 링크.
 * 누르면 대화 속 경로처럼 연다 (ChatPath.tsx)
 */
export function localLinkPath(raw: string): string | null {
  const path = chatImageTarget(raw, null).path
  return path !== null && !/[#?]/.test(path) && localHtmlPath(raw) === null && (isOpenablePath(path) || isBareFileName(path)) ? path : null
}
