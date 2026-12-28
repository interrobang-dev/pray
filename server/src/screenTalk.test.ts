import { describe, expect, it } from 'vitest'
import type { ChatMessage } from './messages.js'
import { lastSaidOf, MAX_TALK, talkText } from './screenTalk.js'

describe('talkText', () => {
  it('강조·제목·목록·인용 기호를 떼고 줄바꿈은 살린다', () => {
    expect(talkText('## 요약\r\n- **Andrew** 는 _작업 중_ 입니다.\n1. ~~커밋~~ 끝\n- [x] 확인\n> - 인용')).toBe('요약\nAndrew 는 작업 중 입니다.\n커밋 끝\n확인\n인용')
  })

  it('코드 블록(닫히지 않은 것도)·표·가로줄을 뺀다', () => {
    expect(talkText('보세요.\n```ts\nconst a = 1\n```\n| 이름 | 상태 |\n|---|---|\n| A | 끝 |\n---\n끝.\n~~~\n열린 코드')).toBe('보세요.\n끝.')
  })

  it('그림·URL·HTML 태그를 빼고 링크는 글자만', () => {
    expect(talkText('<b>자세한 것</b>은 [설계 문서](https://example.com/a) 와 https://example.com/b 를 보세요. ![x](a.png)')).toBe('자세한 것 은 설계 문서 와 를 보세요.')
  })

  it('인라인 코드는 길어도 그대로, 경로·식별자·부등호도 그대로', () => {
    const code = 'x'.repeat(60)
    expect(talkText(`\`${code}\` 와 \`__init__\`, **\`<div>\`**, snake_case_name, C:\\a\\b\\c.txt, 1 < 2 이고 3 > 2, 2*3*4`)).toBe(`${code} 와 __init__, <div>, snake_case_name, C:\\a\\b\\c.txt, 1 < 2 이고 3 > 2, 2*3*4`)
  })

  it('붙여넣기 감싸기를 푼다', () => {
    expect(talkText('앞\n\n<pasted_content id="0a1b">\n붙인 글\n</pasted_content id="0a1b">\n\n')).toBe('앞붙인 글')
  })

  it('보일 것이 없으면 null', () => {
    for (const text of ['', '  \n', '```\ncode\n```', '![x](a.png)', '…']) expect(talkText(text)).toBeNull()
  })

  it('2,000자까지 그대로, 넘으면 … 까지 2,000자', () => {
    expect(talkText('가'.repeat(MAX_TALK))).toBe('가'.repeat(MAX_TALK))
    expect(talkText('가'.repeat(MAX_TALK + 1))).toBe(`${'가'.repeat(MAX_TALK - 1)}…`)
    expect(talkText(`${'가'.repeat(MAX_TALK - 2)}😀😀`)).toBe(`${'가'.repeat(MAX_TALK - 2)}…`)
  })
})

describe('lastSaidOf', () => {
  const at = (second: number) => new Date(second * 1000).toISOString()
  const message = (role: ChatMessage['role'], second: number, text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: `${second}`, role, timestamp: at(second), text, toolUses: [], ...extra })

  it('기준 시각 뒤의 마지막 비서 글. 글 없는 도구 호출·사람·system 줄은 건너뛴다', () => {
    const messages = [message('assistant', 1, '앞 답'), message('user', 10, '메모장 열어 줘'), message('assistant', 12, '**열어** 볼게요.'), message('assistant', 13, ''), message('system', 14, '알림')]
    expect(lastSaidOf(messages, 10_000)).toEqual({ at: at(12), text: '열어 볼게요.' })
    expect(lastSaidOf(messages, 12_000)).toBeNull()
    expect(lastSaidOf([], 0)).toBeNull()
  })

  it('요약만 남은 중간 말도 싣고, 마지막 말이 코드뿐이면 text 가 null', () => {
    expect(lastSaidOf([message('assistant', 2, '화면을 본다', { isUpdate: true })], 0)?.text).toBe('화면을 본다')
    expect(lastSaidOf([message('assistant', 2, '앞'), message('assistant', 3, '```\na\n```')], 0)).toEqual({ at: at(3), text: null })
  })
})
