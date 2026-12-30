/** 슬래시 명령 기록과 보낸 글 맞추기 (순수 함수) */

const withoutSpaces = (text: string) => text.replace(/\s+/g, '')

/**
 * 보낸 글(`/impeccable init`)이 그 명령 기록인지. 플러그인 스킬은 기록 이름이 `/impeccable:impeccable` 처럼 풀리므로
 * 이름이 같거나 기록 이름이 `:<친 이름>` 으로 끝나고, 인자가 같으면(공백 무시) 같은 것이다
 */
export function isSentCommand(sentText: string, command: { name: string; args: string }): boolean {
  const match = /^\/(\S+)([\s\S]*)$/.exec(sentText)
  if (!match) return false
  const [, name, args] = match
  return (command.name === `/${name}` || command.name.endsWith(`:${name}`)) && withoutSpaces(args) === withoutSpaces(command.args)
}
