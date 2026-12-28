import { unwrapPastes, type ChatMessage } from './messages.js'

/** PC 조작 카드에 보이는 말 (사람의 말·비서의 말). 순수 함수. 규칙 → .claude/rules/screen-control.md */

/** 카드에 싣는 글 상한 (넘으면 끝에 …) */
export const MAX_TALK = 2000

export interface ScreenTalk {
  at: string
  text: string
}

/**
 * 마크다운 → 보여 줄 글. web/src/speechText.ts 의 speakableText 와 같은 뜻이지만 소리가 아니라 눈으로 보는 글이라
 * 인라인 코드와 경로는 줄이지 않는다. 코드 블록·표·그림·HTML 태그·URL 은 빼고, 링크는 글자만, 강조·제목·목록·인용 기호는 떼고,
 * 줄바꿈은 살린다. 보일 것이 없으면 null
 */
export function talkText(markdown: string): string | null {
  const text = unwrapPastes(markdown.replace(/\r\n?/g, '\n'))
    // 코드 블록 (``` 또는 ~~~, 닫히지 않았으면 끝까지)
    .replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm, '\n')
  const lines: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    // 표 줄 (| 로 시작하거나 구분 줄)·가로줄
    if (/^\|/.test(line) || /^:?-{3,}:?(\s*\|\s*:?-{3,}:?)+\s*\|?$/.test(line) || /^([-*_])(\s*\1){2,}$/.test(line)) continue
    const shown = inlineText(line.replace(/^(>\s*)+/, '').replace(/^#{1,6}\s+/, '').replace(/^([-*+]|\d{1,3}[.)])\s+(\[[ xX]\]\s+)?/, ''))
    if (/[\p{L}\p{N}]/u.test(shown)) lines.push(shown)
  }
  return lines.length > 0 ? clipTalk(lines.join('\n')) : null
}

function inlineText(line: string): string {
  // 인라인 코드 속 글자(`__init__`·`a*b*c`·`<div>`)는 기호로 읽지 않게 잠시 빼 둔다
  const codes: string[] = []
  return line
    .replace(/\0/g, '')
    .replace(/`([^`]+)`/g, (_match, code: string) => `\0${codes.push(code) - 1}\0`)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/\bhttps?:\/\/[^\s<>)]+|\bwww\.[^\s<>)]+/gi, ' ')
    .replace(/(\*\*|__|~~)(?=\S)(.+?)\1/g, '$2')
    .replace(/(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?!\s)([^_]+?)_(?![\w_])/g, '$1')
    .replace(/\0(\d+)\0/g, (_match, index: string) => codes[Number(index)])
    .replace(/[ \t]+/g, ' ')
    .replace(/ ([.,!?])(?=\s|$)/g, '$1')
    .trim()
}

function clipTalk(text: string): string {
  if (text.length <= MAX_TALK) return text
  // 이모지 같은 두 칸 글자의 가운데를 자르지 않는다
  return `${text.slice(0, MAX_TALK - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`
}

/**
 * sinceMs 뒤에 비서가 마지막으로 한 말. 도구를 부르기 전에 한 말(원문 없이 요약만 남은 isUpdate 포함)도 말이다.
 * 아직 없으면 null, 마지막 말이 코드·표뿐이면 text 가 null
 */
export function lastSaidOf(messages: readonly ChatMessage[], sinceMs: number): { at: string; text: string | null } | null {
  const last = messages.filter((message) => message.role === 'assistant' && message.text.trim() !== '').at(-1)
  if (!last || !(Date.parse(last.timestamp) > sinceMs)) return null
  return { at: last.timestamp, text: talkText(last.text) }
}
