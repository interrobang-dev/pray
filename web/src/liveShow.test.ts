import { describe, expect, it } from 'vitest'
import { parseLiveShow, parseShowEnd, SHOW_SEND_GRACE_MS, showDoneAt, showEndText, showStageAt, type LiveShow } from './liveShow'

const show: LiveShow = { id: 'm1', sessionId: 's1', targetName: 'Andrew', fromName: 'Pray', text: '테스트 돌려', openMs: 900, typingMs: 600, holdMs: 500, receivedAt: 10_000 }

describe('parseLiveShow', () => {
  it('서버 show 꼴을 읽고 받은 시각을 붙인다', () => {
    const data = JSON.stringify({ id: 'm1', sessionId: 's1', targetName: 'Andrew', fromName: 'Pray', text: '테스트 돌려', openMs: 900, typingMs: 600, holdMs: 500 })
    expect(parseLiveShow(data, 10_000)).toEqual(show)
  })

  it('꼴이 틀리면 null, 이름이 없으면 ID 앞 8자리, 보내는 이름이 없으면(옛 서버) Amy', () => {
    expect(parseLiveShow(JSON.stringify({ id: 'a', sessionId: 's', text: 't', openMs: 1, typingMs: 1, holdMs: 1 }), 0)?.fromName).toBe('Amy')
    expect(parseLiveShow('{', 0)).toBeNull()
    expect(parseLiveShow(JSON.stringify({ id: 'a', sessionId: 's', text: 't', openMs: -1, typingMs: 1, holdMs: 1 }), 0)).toBeNull()
    expect(parseLiveShow(JSON.stringify({ id: 'a', sessionId: 'abcdefghij', text: 't', openMs: 1, typingMs: 1, holdMs: 1 }), 0)?.targetName).toBe('abcdefgh')
  })

  it('show-end', () => {
    expect(parseShowEnd('{"id":"m1","outcome":"sent"}')).toEqual({ id: 'm1', outcome: 'sent' })
    expect(parseShowEnd('{"id":1}')).toBeNull()
  })
})

describe('showStageAt', () => {
  it('opening → typing(한 글자씩) → sending → done', () => {
    expect(showStageAt(show, 10_000)).toEqual({ stage: 'opening', typed: '' })
    expect(showStageAt(show, 10_899).stage).toBe('opening')
    expect(showStageAt(show, 10_900)).toEqual({ stage: 'typing', typed: '' })
    // 6글자를 600ms 에: 300ms 면 3글자
    expect(showStageAt(show, 11_200)).toEqual({ stage: 'typing', typed: '테스트' })
    expect(showStageAt(show, 11_500)).toEqual({ stage: 'sending', typed: '테스트 돌려' })
    expect(showStageAt(show, 12_000 + SHOW_SEND_GRACE_MS - 1).stage).toBe('sending')
    expect(showStageAt(show, showDoneAt(show)).stage).toBe('done')
  })

  it('이모지·결합 문자를 반쪽으로 자르지 않는다 (코드 포인트 단위)', () => {
    const emoji = { ...show, text: '👍👍', typingMs: 200 }
    expect(showStageAt(emoji, 11_000).typed).toBe('👍')
  })
})

describe('showEndText', () => {
  it('결과 문구', () => {
    expect(showEndText('Andrew', 'sent')).toEqual({ text: 'Instruction sent to Andrew', isError: false })
    expect(showEndText('Andrew', 'deferred').isError).toBe(false)
    expect(showEndText('Andrew', 'failed').isError).toBe(true)
  })
})
