/**
 * system 글 안의 Claude Code 주입 글을 알림 한 줄로 나눈다 (순수 함수, Chat.tsx 가 그린다).
 * - `<task-notification>`: 백그라운드 작업(명령·MCP 호출·에이전트·모니터)이 끝나면 오는 알림. 120초를 넘긴 팀 대기 도구(team_wait·옛 jk_wait)도
 *   백그라운드로 넘어가 결과가 이 알림으로 온다
 * - `<cross-session-message …>`·`<agent-message …>`: 다른 세션의 SendMessage 글·백그라운드 에이전트 글. Claude Code 가 사람 쪽 입력으로 넣는다
 */

const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

/** 한 번에 바꿔 `&amp;lt;` 가 두 번 풀리지 않게 */
function decodeEntities(text: string): string {
  return text.replace(/&(lt|gt|amp|quot|apos);/g, (_, entity: string) => XML_ENTITIES[entity])
}

export interface TaskNotification {
  kind: 'task'
  /** 원문 그대로 (펼치면 보인다) */
  raw: string
  status: string | null
  summary: string
  result: string | null
}

export interface InjectedMessage {
  kind: 'message'
  /** 원문 그대로 (펼치면 보인다) */
  raw: string
  tag: 'agent-message' | 'cross-session-message'
  /** 보낸 쪽 이름 (from-name·name 속성). 모르면 null */
  sender: string | null
  /** 본문의 빈 줄이 아닌 첫 줄, 마크다운 제목 `#` 은 뺀다 (없으면 '') */
  firstLine: string
}

export type NoticePart = string | TaskNotification | InjectedMessage

/** 태그 안에서 같은 태그를 다시 열지 않는다고 보고 가장 가까운 닫는 태그까지 */
const NOTICE = /<task-notification>[\s\S]*?<\/task-notification>|<(agent-message|cross-session-message)(?=[\s>])([^>]*)>([\s\S]*?)<\/\1>/g

/** 알림 안의 태그 값. Claude Code 가 값 안의 `<`·`>` 를 엔티티로 바꿔 넣으므로 되돌린다 */
function notificationField(raw: string, tag: string): string | null {
  const value = raw.match(new RegExp(`<${tag}>\\n?([\\s\\S]*?)\\n?</${tag}>`))?.[1]
  return value === undefined ? null : decodeEntities(value)
}

/** 여는 태그의 속성 값. 실측 cross-session-message 는 `from`(pipe 주소)·`from-session`·`from-name`·`from-mode` 등 */
function attribute(attrs: string, name: string): string | null {
  const value = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1]?.trim()
  return value ? decodeEntities(value) : null
}

function injectedMessage(raw: string, tag: InjectedMessage['tag'], attrs: string, body: string): InjectedMessage {
  const sender = attribute(attrs, 'from-name') ?? attribute(attrs, 'name')
  // 에이전트 보고는 마크다운이라 첫 줄이 제목(`## Report`)이면 `#` 는 뺀다
  const firstLine = body.split('\n').map((line) => line.trim().replace(/^#{1,6}\s+/, '')).find(Boolean) ?? ''
  return { kind: 'message', raw, tag, sender, firstLine: decodeEntities(firstLine) }
}

/** system 글을 알림·주입 글과 그 앞뒤 글로 나눈다. 하나도 없으면 null */
export function splitNotices(text: string): NoticePart[] | null {
  const parts: NoticePart[] = []
  let end = 0
  for (const match of text.matchAll(NOTICE)) {
    const before = text.slice(end, match.index).trim()
    if (before) parts.push(before)
    const raw = match[0]
    const tag = match[1] as InjectedMessage['tag'] | undefined
    parts.push(
      tag
        ? injectedMessage(raw, tag, match[2], match[3])
        : { kind: 'task', raw, status: notificationField(raw, 'status'), summary: notificationField(raw, 'summary') ?? '', result: notificationField(raw, 'result') },
    )
    end = match.index + raw.length
  }
  if (end === 0) return null
  const after = text.slice(end).trim()
  if (after) parts.push(after)
  return parts
}

/** "Message from Lead · 첫 줄". 보낸 쪽을 모르면 "Agent message"·"Session message" */
export function injectedMessageTitle(message: InjectedMessage): string {
  const heading = message.sender ? `Message from ${message.sender}` : message.tag === 'agent-message' ? 'Agent message' : 'Session message'
  return message.firstLine ? `${heading} · ${message.firstLine}` : heading
}
