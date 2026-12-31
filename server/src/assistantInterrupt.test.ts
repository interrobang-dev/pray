import { describe, expect, it } from 'vitest'
import { interruptUntilStopped, MAX_INTERRUPTS, type RouteResult } from './assistantInterrupt.js'

function runWith(results: RouteResult[]) {
  let calls = 0
  const interrupt = async () => results[Math.min(calls++, results.length - 1)]
  return { run: () => interruptUntilStopped(interrupt, async () => undefined), calls: () => calls }
}
const ok = (outcome: string): RouteResult => ({ status: 200, body: { outcome } })

describe('interruptUntilStopped', () => {
  it('멈추면 한 번으로 끝난다', async () => {
    const { run, calls } = runWith([ok('stopped')])
    expect(await run()).toEqual(ok('stopped'))
    expect(calls()).toBe(1)
  })
  it('대기하던 말로 이어지면 멈출 때까지 다시 중지한다', async () => {
    const { run, calls } = runWith([ok('continued'), ok('continued'), ok('restored')])
    expect(await run()).toEqual(ok('restored'))
    expect(calls()).toBe(3)
  })
  it('이어진 차례가 승인을 기다리면 거절을 그대로 주고 더 누르지 않는다 (Esc 가 거절이 되지 않게)', async () => {
    const refused = { status: 409, body: { message: 'needs approval' } }
    const { run, calls } = runWith([ok('continued'), refused])
    expect(await run()).toEqual(refused)
    expect(calls()).toBe(2)
  })
  it('unknown 은 되풀이하지 않고, 끝없이 이어지면 상한에서 그만둔다', async () => {
    const unknown = runWith([ok('unknown')])
    await unknown.run()
    expect(unknown.calls()).toBe(1)
    const endless = runWith([ok('continued')])
    expect(await endless.run()).toEqual(ok('continued'))
    expect(endless.calls()).toBe(MAX_INTERRUPTS)
  })
})
