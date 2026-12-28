import { describe, expect, it } from 'vitest'
import { parseKeys } from '../../server/src/screenAction'
import {
  cardHtml,
  cardPosition,
  cardViewOf,
  isInside,
  isStopTitle,
  MAX_FAILURES,
  modeAfterFailure,
  nextMode,
  parseScreenControl,
  pollDelay,
  STOP_SHORTCUT,
  type CardMode,
} from './screenControlPlan'

const NOW = 1_000_000
const raw = (patch: Record<string, unknown> = {}) => ({ id: 'a1', status: 'active', goal: '메모장 열기', notes: [], summary: null, stopReason: null, message: null, ...patch })
const control = (patch: Record<string, unknown> = {}) => parseScreenControl(raw(patch))!
const hidden: CardMode = { kind: 'hidden' }

describe('parseScreenControl', () => {
  it('마지막 메모, 없으면 시킨 일', () => {
    expect(control().note).toBe('메모장 열기')
    expect(control({ notes: [{ at: '', text: '하나' }, { at: '', text: '둘' }] }).note).toBe('둘')
  })
  it('결과는 요약 또는 멈춘 이유', () => {
    expect(control({ status: 'finished', summary: '다 했다' }).result).toBe('다 했다')
    expect(control({ status: 'stopped', message: 'Stopped' }).result).toBe('Stopped')
  })
  it('틀린 꼴은 null', () => {
    for (const value of [null, 'x', {}, raw({ status: 'paused' })]) expect(parseScreenControl(value)).toBeNull()
  })
})

describe('nextMode', () => {
  it('진행 중 → 끝나면 7초 동안 결과 → 사라진다', () => {
    const active = nextMode(hidden, control(), NOW)
    expect(active.kind).toBe('active')
    const done = control({ status: 'finished', summary: '끝' })
    const result = nextMode(active, done, NOW)
    expect(result).toMatchObject({ kind: 'result', until: NOW + 7000 })
    expect(nextMode(result, done, NOW + 6999)).toBe(result)
    expect(nextMode(result, done, NOW + 7000)).toEqual(hidden)
    expect(nextMode(result, control({ id: 'b2' }), NOW + 1).kind).toBe('active')
  })
  it('트레이가 뜨기 전에 끝난 조작의 결과는 띄우지 않고, 서버가 다시 뜨면(idle) 바로 치운다', () => {
    expect(nextMode(hidden, control({ status: 'stopped', message: 'Stopped' }), NOW)).toEqual(hidden)
    expect(nextMode(nextMode(hidden, control(), NOW), control({ id: null, status: 'idle' }), NOW)).toEqual(hidden)
  })
  it('서버에 잠깐 못 닿는 것은 봐주고 계속이면 치운다', () => {
    const active = nextMode(hidden, control(), NOW)
    expect(modeAfterFailure(active, MAX_FAILURES - 1, NOW)).toBe(active)
    expect(modeAfterFailure(active, MAX_FAILURES, NOW)).toEqual(hidden)
    expect(pollDelay(active, 1)).toBeLessThan(pollDelay(hidden, 0))
    expect(pollDelay(hidden, 1)).toBeGreaterThan(pollDelay(hidden, 0))
  })
})

describe('카드', () => {
  it('진행 중에는 메모·멈추는 법·Stop, 결과에는 Stop 이 없다', () => {
    const active = { kind: 'active', control: control() } as const
    expect(cardViewOf(active, true, false)).toEqual({ title: 'Pray is controlling this PC', body: '메모장 열기', hint: 'Press Ctrl+Alt+Esc to stop', hasStop: true })
    expect(cardViewOf(active, false, false).hint).not.toContain('Ctrl')
    expect(cardViewOf(active, true, true).hint).toContain("Couldn't stop")
    expect(cardViewOf({ kind: 'result', control: control({ status: 'finished', summary: '끝' }), until: 0 }, false, false)).toMatchObject({ body: '끝', hasStop: false })
  })
  it('토스트와 겹치지 않는 자리', () => {
    expect(cardPosition('bottom-right')).toBe('top-center')
    expect(cardPosition('top-center')).toBe('bottom-center')
  })
  it('CSP 와 Stop 신호, 버튼 자리', () => {
    expect(cardHtml({ theme: null, fontCss: '', iconDataUrl: 'data:image/png;base64,AAAA' })).toContain(`content="default-src 'none'; img-src data:;`)
    expect(isStopTitle('pray-screen:1:stop')).toBe(true)
    expect(isStopTitle('Pray')).toBe(false)
    expect(isInside({ x: 10, y: 10 }, { x: 10, y: 10, width: 5, height: 5 })).toBe(true)
    expect(isInside({ x: 15, y: 10 }, { x: 10, y: 10, width: 5, height: 5 })).toBe(false)
  })
})

it('비서는 멈춤 단축키를 누를 수 없다 (서버 규칙과 같은 조합)', () => {
  expect(parseKeys(STOP_SHORTCUT.label)).toHaveProperty('error')
})
