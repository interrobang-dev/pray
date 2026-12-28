import { describe, expect, it } from 'vitest'
import { parseKeys } from '../../server/src/screenAction'
import {
  CARD_ROOM,
  cardHtml,
  cardPosition,
  cardStepsOf,
  cardViewOf,
  isInside,
  isStopTitle,
  MAX_FAILURES,
  modeAfterFailure,
  modeChangeOf,
  nextMode,
  parseScreenControl,
  pollDelay,
  STOP_SHORTCUT,
  windowRectOf,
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
  it('생각 중은 진행 중일 때만, 단계가 없는 옛 서버는 아니다', () => {
    expect(control({ phase: 'thinking' }).isThinking).toBe(true)
    expect(control({ phase: 'acting' }).isThinking).toBe(false)
    expect(control().isThinking).toBe(false)
    expect(control({ status: 'finished', phase: 'thinking' }).isThinking).toBe(false)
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
    expect(pollDelay(active, 1)).toBe(pollDelay(hidden, 0))
    expect(pollDelay(hidden, 1)).toBeGreaterThan(pollDelay(hidden, 0))
  })
})

describe('조작 모드', () => {
  const on = (patch: Record<string, unknown> = {}) => control({ id: null, status: 'idle', goal: null, isMode: true, modeId: 'm1', ...patch })
  const off = control({ id: null, status: 'idle', isMode: false, modeId: 'm1' })

  it('옛 서버(칸이 없음)는 모드가 없는 것이다', () => {
    expect(control()).toMatchObject({ isMode: false, modeId: null })
    expect(modeChangeOf(null, control())).toBeNull()
  })
  it('작업이 없어도 떠 있고, 작업이 끝나거나 마우스로 멈춰도 7초 뒤 사라지지 않는다', () => {
    const standby = nextMode(hidden, on(), NOW)
    expect(standby.kind).toBe('standby')
    const active = nextMode(standby, on({ id: 'a1', status: 'active' }), NOW)
    expect(active.kind).toBe('active')
    expect(nextMode(active, on({ id: 'a1', status: 'stopped', stopReason: 'mouse', message: 'You moved the mouse' }), NOW).kind).toBe('standby')
  })
  it('모드가 꺼지면 작업 중이었어도 결과 없이 치운다', () => {
    const active = nextMode(hidden, on({ id: 'a1', status: 'active' }), NOW)
    expect(nextMode(active, control({ status: 'stopped', message: 'Stopped', isMode: false }), NOW)).toEqual(hidden)
    expect(nextMode(nextMode(hidden, on(), NOW), off, NOW)).toEqual(hidden)
  })
  it('서버에 계속 못 닿으면 대기 카드도 치운다', () => {
    const standby = nextMode(hidden, on(), NOW)
    expect(modeAfterFailure(standby, MAX_FAILURES - 1, NOW)).toBe(standby)
    expect(modeAfterFailure(standby, MAX_FAILURES, NOW)).toEqual(hidden)
  })
  it('켜지고 꺼지는 것을 본 때만 효과를 낸다', () => {
    expect(modeChangeOf(undefined, on())).toBeNull()
    expect(modeChangeOf(undefined, off)).toBeNull()
    expect(modeChangeOf(null, on())).toBe('enter')
    expect(modeChangeOf('m1', on())).toBeNull()
    expect(modeChangeOf('m1', on({ modeId: 'm2' }))).toBe('enter')
    expect(modeChangeOf('m1', off)).toBe('exit')
    expect(modeChangeOf(null, off)).toBeNull()
  })
  it('대기 카드 글자', () => {
    const view = (patch: Record<string, unknown> = {}, isShortcutOn = true, hasStopFailed = false) => cardViewOf({ kind: 'standby', control: on(patch) }, 'Amy', isShortcutOn, hasStopFailed)
    expect(view()).toEqual({
      name: 'Amy',
      status: 'has control of this PC',
      heard: '',
      body: 'Ready. What should I do?',
      said: '',
      hint: 'Press Ctrl+Alt+Esc to stop',
      hasStop: true,
      isThinking: false,
      isStill: true,
      hasCheck: false,
    })
    expect(view({ status: 'finished', summary: '메모를 저장했다' }).body).toBe('메모를 저장했다')
    expect(view({ status: 'stopped', message: 'You moved the mouse' }).body).toBe('You moved the mouse')
    // 대기 중에는 마우스로 멈추지 않는다
    expect(view({}, false).hint).not.toMatch(/Ctrl|mouse/)
    expect(view({}, true, true).hint).toContain("Couldn't stop")
  })
})

describe('대화 내용', () => {
  const at = (second: number) => new Date(NOW + second * 1000).toISOString()
  const talk = (second: number, text: string) => ({ at: at(second), text })
  const standby = (patch: Record<string, unknown>) =>
    cardViewOf({ kind: 'standby', control: control({ id: null, status: 'idle', goal: null, isMode: true, modeId: 'm1', ...patch }) }, 'Amy', true, false)

  it('칸이 없는 옛 서버와 틀린 꼴은 없는 것으로 읽는다', () => {
    expect(control()).toMatchObject({ heard: null, said: null })
    expect(control({ heard: 'x', said: { at: at(0), text: ' ' } })).toMatchObject({ heard: null, said: null })
    expect(control({ heard: talk(0, '메모장 열어'), said: null }).heard).toEqual(talk(0, '메모장 열어'))
  })
  it('대기 중: 내 말만 있으면 Ready 를 띄우지 않고, 대답이 있으면 그 자리에 보인다', () => {
    expect(standby({ heard: talk(0, '안녕') })).toMatchObject({ heard: '안녕', body: '', said: '' })
    expect(standby({ heard: talk(0, '안녕'), said: talk(1, '네') })).toMatchObject({ heard: '안녕', body: '', said: '네' })
    expect(standby({ said: talk(1, '네') })).toMatchObject({ heard: '', body: '', said: '네' })
  })
  it('대기 중: 이번 말보다 먼저 끝난 작업의 결과는 보이지 않는다', () => {
    const done = { status: 'finished', summary: '저장했다', endedAt: at(5) }
    expect(standby({ ...done, heard: talk(0, '저장해') }).body).toBe('저장했다')
    expect(standby({ ...done, heard: talk(6, '고마워') }).body).toBe('')
    expect(standby(done).body).toBe('저장했다')
  })
  it('조작 중에는 메모와 함께 보이고, 끝난 뒤 결과 카드는 쓰지 않는다', () => {
    const talks = { heard: talk(0, '메모장 열어'), said: talk(1, '열고 있어요') }
    expect(cardViewOf({ kind: 'active', control: control(talks) }, 'Amy', true, false)).toMatchObject({ heard: '메모장 열어', body: '메모장 열기', said: '열고 있어요' })
    expect(cardViewOf({ kind: 'result', control: control({ ...talks, status: 'finished', summary: '끝' }), until: 0 }, 'Amy', true, false)).toMatchObject({ heard: '', body: '끝', said: '' })
  })
})

describe('카드', () => {
  it('폭은 420 부터 넓히고 높이는 작업 영역의 절반까지', () => {
    expect(cardStepsOf({ x: 0, y: 0, width: 2560, height: 1392 })).toEqual([
      { width: 420, upTo: 180 },
      { width: 560, upTo: 180 },
      { width: 720, upTo: 696 },
      { width: 880, upTo: 696 },
    ])
    expect(cardStepsOf({ x: 0, y: 0, width: 600, height: 300 })).toEqual([
      { width: 420, upTo: 150 },
      { width: 560, upTo: 150 },
    ])
    expect(cardStepsOf({ x: 0, y: 0, width: 400, height: 900 })).toEqual([{ width: 420, upTo: 450 }])
  })
  it('진행 중에는 메모·멈추는 법·Stop, 결과에는 Stop 이 없다', () => {
    const active = { kind: 'active', control: control() } as const
    expect(cardViewOf(active, 'Amy', true, false)).toEqual({
      name: 'Amy',
      status: 'is controlling this PC',
      heard: '',
      body: '메모장 열기',
      said: '',
      hint: 'Press Ctrl+Alt+Esc to stop',
      hasStop: true,
      isThinking: false,
      isStill: false,
      hasCheck: false,
    })
    expect(cardViewOf(active, 'Amy', false, false).hint).not.toContain('Ctrl')
    expect(cardViewOf(active, 'Amy', true, true).hint).toContain("Couldn't stop")
    const result = (patch: Record<string, unknown>) => cardViewOf({ kind: 'result', control: control(patch), until: 0 }, 'Pray', false, false)
    expect(result({ status: 'finished', summary: '끝' })).toMatchObject({ name: 'Pray', status: 'stopped controlling this PC', body: '끝', hasStop: false, hasCheck: true })
    expect(result({ status: 'stopped', message: 'Stopped' })).toMatchObject({ body: 'Stopped', hasCheck: false })
  })
  it('토스트와 겹치지 않는 자리', () => {
    expect(cardPosition('bottom-right')).toBe('top-center')
    expect(cardPosition('top-center')).toBe('bottom-center')
  })
  it('창은 카드 둘레에 여백을 둔다', () => {
    expect(windowRectOf({ x: 100, y: 12, width: 420, height: 78 })).toEqual({ x: 100 - CARD_ROOM, y: 12 - CARD_ROOM, width: 420 + CARD_ROOM * 2, height: 78 + CARD_ROOM * 2 })
  })
  it('CSP 와 Stop 신호, 버튼 자리', () => {
    expect(cardHtml({ theme: null, fontCss: '', faceDataUrl: 'data:image/png;base64,AAAA' })).toContain(`content="default-src 'none'; img-src data:;`)
    expect(isStopTitle('pray-screen:1:stop')).toBe(true)
    expect(isStopTitle('Pray')).toBe(false)
    expect(isInside({ x: 10, y: 10 }, { x: 10, y: 10, width: 5, height: 5 })).toBe(true)
    expect(isInside({ x: 15, y: 10 }, { x: 10, y: 10, width: 5, height: 5 })).toBe(false)
  })
})

it('비서는 멈춤 단축키를 누를 수 없다 (서버 규칙과 같은 조합)', () => {
  expect(parseKeys(STOP_SHORTCUT.label)).toHaveProperty('error')
})
