import { describe, expect, it } from 'vitest'
import { LiveShowHub, sendNowWithShow, SHOW_MAX_MS, showTiming, type SendNowDeps } from './liveShow.js'

/** 가짜 시계 + 예약 메시지 저장소 + 회차. tick 은 시각이 된 pending 을 sent 로 바꾸고 보낸 횟수를 센다 */
function harness(options: { decision?: ReturnType<SendNowDeps['decide']>; isWorking?: boolean } = {}) {
  let clock = 1_000_000
  const messages = new Map<string, { at: number; status: string }>()
  const sent: string[] = []
  const sleeps: number[] = []
  const hub = new LiveShowHub()
  const deps: SendNowDeps = {
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms)
      clock += ms
    },
    hub,
    decide: () => options.decision ?? { kind: 'send' },
    add: (at) => {
      const id = `m${messages.size + 1}`
      messages.set(id, { at: Date.parse(at), status: 'pending' })
      return id
    },
    isTargetWorking: () => options.isWorking ?? false,
    tick: async () => {
      if ((options.decision ?? { kind: 'send' }).kind !== 'send') return
      for (const [id, message] of messages) {
        if (message.status !== 'pending' || message.at > clock) continue
        message.status = 'sent'
        sent.push(id)
      }
    },
    statusOf: (id) => messages.get(id) ?? null,
    resultWaitMs: 25_000,
  }
  return {
    deps,
    hub,
    messages,
    sent,
    sleeps,
    start: clock,
    now: () => clock,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

function follower() {
  const chunks: string[] = []
  return { chunks, writer: { write: (chunk: string) => void chunks.push(chunk) } }
}

describe('showTiming', () => {
  it('글 길이에 따라 치는 시간이 늘고 상한을 넘지 않는다', () => {
    expect(showTiming('네').typingMs).toBe(500)
    expect(showTiming('a'.repeat(40)).typingMs).toBe(1400)
    expect(showTiming('a'.repeat(5000)).totalMs).toBe(SHOW_MAX_MS)
    expect(SHOW_MAX_MS).toBeLessThanOrEqual(5000)
  })
})

describe('sendNowWithShow', () => {
  it('따라가는 화면이 없으면 기다리지 않고 지금 시각으로 바로 보낸다', async () => {
    const h = harness()
    const result = await sendNowWithShow('npm test 돌려 주세요', 's1', 'Andrew', 'Amy', h.deps)
    expect(result).toEqual({ outcome: 'sent', isQueued: false })
    expect(h.sleeps).toEqual([])
    expect(h.messages.get('m1')!.at).toBe(h.start)
    expect(h.sent).toEqual(['m1'])
  })

  it('따라가는 화면이 있으면 show 를 먼저 보내고 연출이 끝난 뒤 한 번 보낸다', async () => {
    const h = harness()
    const screen = follower()
    h.hub.add(screen.writer)
    const text = 'npm test 돌려 주세요'
    const result = await sendNowWithShow(text, 's1', 'Andrew', 'Amy', h.deps)
    const timing = showTiming(text)
    expect(result.outcome).toBe('sent')
    expect(h.now() - h.start).toBe(timing.totalMs)
    expect(h.messages.get('m1')!.at).toBe(h.start + timing.totalMs)
    expect(h.sent).toEqual(['m1'])
    expect(screen.chunks[0]).toMatch(/^event: show\n/)
    const show = JSON.parse(screen.chunks[0].split('data: ')[1])
    expect(show).toEqual({ id: 'm1', sessionId: 's1', targetName: 'Andrew', fromName: 'Amy', text, openMs: timing.openMs, typingMs: timing.typingMs, holdMs: timing.holdMs })
    expect(screen.chunks[1]).toBe('event: show-end\ndata: {"id":"m1","outcome":"sent"}\n\n')
  })

  it('연출 중 화면이 닫혀도 그대로 기다렸다 한 번만 보낸다', async () => {
    const h = harness()
    const screen = follower()
    const remove = h.hub.add(screen.writer)
    const sleep = h.deps.sleep
    h.deps.sleep = async (ms) => {
      remove()
      await sleep(ms)
    }
    const result = await sendNowWithShow('보내', 's1', 'Andrew', 'Amy', h.deps)
    expect(result.outcome).toBe('sent')
    expect(h.sent).toEqual(['m1'])
    expect(screen.chunks).toHaveLength(1)
  })

  it('타이머가 일찍 깨도 예약 시각까지 다시 기다린다', async () => {
    const h = harness()
    h.hub.add(follower().writer)
    let isFirst = true
    h.deps.sleep = async (ms) => {
      h.sleeps.push(ms)
      // 첫 잠은 1ms 일찍 깬다
      h.advance(isFirst ? ms - 1 : ms)
      isFirst = false
    }
    const result = await sendNowWithShow('보내', 's1', 'Andrew', 'Amy', h.deps)
    expect(result.outcome).toBe('sent')
    expect(h.sleeps.length).toBe(2)
  })

  it('지금 보낼 수 없으면(미룸) 연출 없이 지금 시각으로 만들고 deferred', async () => {
    const h = harness({ decision: { kind: 'defer', reason: 'needs-approval' } })
    const screen = follower()
    h.hub.add(screen.writer)
    const result = await sendNowWithShow('보내', 's1', 'Andrew', 'Amy', h.deps)
    expect(result).toEqual({ outcome: 'deferred', reason: 'needs-approval' })
    expect(screen.chunks).toEqual([])
    expect(h.sleeps).toEqual([])
  })

  it('받는 세션이 차례 중이면 isQueued', async () => {
    const h = harness({ isWorking: true })
    expect(await sendNowWithShow('보내', 's1', 'Andrew', 'Amy', h.deps)).toEqual({ outcome: 'sent', isQueued: true })
  })
})

describe('LiveShowHub', () => {
  it('쓰다 던지는 연결은 빼고 나머지에 보낸다', () => {
    const hub = new LiveShowHub()
    const good = follower()
    hub.add({
      write: () => {
        throw new Error('closed')
      },
    })
    hub.add(good.writer)
    expect(hub.announce({ id: 'a', sessionId: 's', targetName: 'A', fromName: 'Amy', text: 't', openMs: 1, typingMs: 1, holdMs: 1 })).toBe(true)
    expect(hub.followerCount).toBe(1)
    expect(good.chunks).toHaveLength(1)
  })

  it('따라가는 화면이 없으면 알리지 않는다', () => {
    expect(new LiveShowHub().announce({ id: 'a', sessionId: 's', targetName: 'A', fromName: 'Amy', text: 't', openMs: 1, typingMs: 1, holdMs: 1 })).toBe(false)
  })
})
