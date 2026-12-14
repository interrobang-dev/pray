import { describe, expect, it } from 'vitest'
import { injectedMessageTitle, splitNotices, type InjectedMessage } from './chatNotices'

/** 실측 꼴 (내용은 바꿈): Claude Code 가 queued_command 첨부로 넣은 다른 세션의 SendMessage 글 */
const CROSS = '<cross-session-message from="uds:\\\\.\\pipe\\LOCAL\\cc-msg-0123" from-name="Tavern 팀장" from-mode="bypass">\n지휘(Jieun): 사용량을 확인하세요.\n둘째 줄\n</cross-session-message>'
const AGENT = '<agent-message name="Explore">\n## Report\n\n- a &lt; b\n</agent-message>'
const TASK = '<task-notification>\n<task-id>t1</task-id>\n<status>completed</status>\n<summary>Done &lt;x&gt;</summary>\n</task-notification>'

describe('splitNotices', () => {
  it('없으면 null', () => {
    expect(splitNotices('<local-command-stdout>hi</local-command-stdout>')).toBeNull()
    expect(splitNotices('<agent-message-x>hi</agent-message-x>')).toBeNull()
  })

  it('cross-session-message: from-name 이 보낸 쪽, 본문 첫 줄', () => {
    const [part] = splitNotices(CROSS)!
    expect(part).toEqual({ kind: 'message', raw: CROSS, tag: 'cross-session-message', sender: 'Tavern 팀장', firstLine: '지휘(Jieun): 사용량을 확인하세요.' })
    expect(injectedMessageTitle(part as InjectedMessage)).toBe('Message from Tavern 팀장 · 지휘(Jieun): 사용량을 확인하세요.')
  })

  it('agent-message: 빈 줄을 건너뛴 첫 줄, 엔티티를 푼다', () => {
    const part = splitNotices('<agent-message>\n\n a &amp;lt; b \n</agent-message>')![0] as InjectedMessage
    expect(part.sender).toBeNull()
    expect(part.firstLine).toBe('a &lt; b')
    expect(injectedMessageTitle(part)).toBe('Agent message · a &lt; b')
    expect(splitNotices(AGENT)![0]).toMatchObject({ sender: 'Explore', firstLine: 'Report' })
  })

  it('보낸 쪽·본문이 없으면 머리말만', () => {
    expect(injectedMessageTitle(splitNotices('<cross-session-message from="uds:x">\n\n</cross-session-message>')![0] as InjectedMessage)).toBe('Session message')
    expect(injectedMessageTitle(splitNotices('<agent-message></agent-message>')![0] as InjectedMessage)).toBe('Agent message')
  })

  it('여럿·앞뒤 글이 섞이면 순서대로 나눈다', () => {
    const parts = splitNotices(`앞 글\n${AGENT}\n${TASK}\n${CROSS}\n뒤 글`)!
    expect(parts.map((part) => (typeof part === 'string' ? part : part.kind))).toEqual(['앞 글', 'message', 'task', 'message', '뒤 글'])
    expect(parts[2]).toMatchObject({ status: 'completed', summary: 'Done <x>' })
  })

  it('본문 안의 task-notification 은 감싼 글의 일부다', () => {
    const text = `<agent-message name="a">\n${TASK}\n</agent-message>`
    expect(splitNotices(text)).toEqual([expect.objectContaining({ kind: 'message', raw: text })])
  })

  it('닫는 태그가 없으면 나누지 않는다', () => {
    expect(splitNotices('<agent-message name="a">\n잘린 글')).toBeNull()
  })
})
