import { describe, expect, it } from 'vitest'
import { cardLine, formatElapsed, isOnPin, letterSteps, modeTransition, parseScreenControl, revealScrollTop, screenControlBrief, screenControlCardKey, screenControlMotion, screenControlView, type ScreenControlState } from './screenControl'

const START = '2026-12-28T01:00:00.000Z'
const active: ScreenControlState = {
  id: 'a1',
  status: 'active',
  phase: 'thinking',
  goal: '메모장에 회의록 쓰기',
  startedAt: START,
  endedAt: null,
  notes: [
    { at: START, text: '메모장 열기' },
    { at: START, text: '제목 쓰기' },
  ],
  summary: null,
  stopReason: null,
  message: null,
  isMode: false,
  modeId: null,
  modeStartedAt: null,
  modeEndedAt: null,
  modeEndReason: null,
  heard: null,
  said: null,
  point: null,
}
/** 모드를 켠 직후: 작업이 아직 없다 */
const modeIdle: ScreenControlState = { ...active, id: null, status: 'idle', phase: null, goal: null, startedAt: null, notes: [], isMode: true, modeId: 'm1', modeStartedAt: START }

describe('parseScreenControl', () => {
  it('꼴이 맞으면 그대로, 모르는 상태·빈 응답은 null', () => {
    expect(parseScreenControl(active)).toEqual(active)
    expect(parseScreenControl({})).toBeNull()
    expect(parseScreenControl(null)).toBeNull()
    expect(parseScreenControl({ ...active, status: 'paused' })).toBeNull()
  })
  it('단계가 없거나(옛 서버) 모르는 값이면 null', () => {
    expect(parseScreenControl({ ...active, phase: undefined })?.phase).toBeNull()
    expect(parseScreenControl({ ...active, phase: 'resting' })?.phase).toBeNull()
  })
  it('모드 칸: 옛 서버(칸 없음)는 null 로 두고 상태는 그대로 읽는다', () => {
    const { isMode, modeId, modeStartedAt, modeEndedAt, modeEndReason, ...old } = active
    expect(parseScreenControl(old)).toEqual({ ...active, isMode: null })
    expect(parseScreenControl(modeIdle)).toEqual(modeIdle)
    expect(parseScreenControl({ ...modeIdle, modeEndReason: 'other' })?.modeEndReason).toBeNull()
  })
  it('대화 칸: 옛 서버(칸 없음)·틀린 꼴은 null 로 두고 상태는 그대로 읽는다', () => {
    const { heard, said, ...old } = active
    expect(parseScreenControl(old)).toEqual(active)
    const talk = { heard: { at: START, text: '열어 줘' }, said: { at: START, text: '열었어요' } }
    expect(parseScreenControl({ ...active, ...talk })).toEqual({ ...active, ...talk })
    expect(parseScreenControl({ ...active, heard: '열어 줘', said: { text: '열었어요' } })).toEqual(active)
  })
  it('짚은 자리: 옛 서버(칸 없음)·틀린 꼴은 null', () => {
    const { point, ...old } = active
    expect(parseScreenControl(old)).toEqual(active)
    expect(parseScreenControl({ ...active, point: { x: 0, y: 0.5, at: START } })?.point).toEqual({ x: 0, y: 0.5 })
    expect(parseScreenControl({ ...active, point: { x: '0', y: 0.5 } })?.point).toBeNull()
  })
  it('꼴이 틀린 메모·모르는 멈춘 이유는 버린다', () => {
    const parsed = parseScreenControl({ ...active, notes: [null, { at: START }, { at: START, text: 'a' }], stopReason: 'other' })
    expect(parsed?.notes).toEqual([{ at: START, text: 'a' }])
    expect(parsed?.stopReason).toBeNull()
  })
})

describe('isOnPin', () => {
  it('보이는 크기의 px 거리로 본다: 확대하면 가까운 자리도 따로 짚을 수 있다', () => {
    const pin = { x: 0.5, y: 0.5 }
    const tap = { x: 0.54, y: 0.5 }
    expect(isOnPin(tap, pin, { width: 360, height: 203 })).toBe(true)
    expect(isOnPin(tap, pin, { width: 1440, height: 812 })).toBe(false)
    expect(isOnPin(tap, null, { width: 360, height: 203 })).toBe(false)
  })
})

describe('cardLine (접힌 카드의 한 줄)', () => {
  const view = screenControlView(active, null)
  const ready = screenControlView({ ...active, status: 'idle', isMode: true }, null)
  it('조작 중이면 통화 중이어도 하는 일', () => {
    expect(cardLine(view, 'Listening')).toBe(screenControlBrief(view!))
  })
  it('조작이 멈춰 있으면 통화 단계, 통화가 없으면 조작 요약', () => {
    expect(cardLine(ready, 'Listening')).toBe('Listening')
    expect(cardLine(ready, null)).toBe(screenControlBrief(ready!))
    expect(cardLine(null, 'Muted')).toBe('Muted')
  })
})

describe('screenControlBrief', () => {
  const briefOf = (state: Partial<ScreenControlState>) => screenControlBrief(screenControlView({ ...active, ...state }, null)!)
  const said = { at: '2026-12-11T01:00:00.000Z', text: '다 봤어요' }
  const heard = { at: '2026-12-11T00:59:00.000Z', text: '합계 알려줘' }
  it('조작 중은 대답이 있어도 하는 일', () => {
    expect(briefOf({ notes: [{ at: said.at, text: '파일 여는 중' }], said })).toBe('파일 여는 중')
  })
  it('끝남은 결과, 멈춤은 이유', () => {
    expect(briefOf({ status: 'finished', summary: '다 썼어요' })).toBe('Done · 다 썼어요')
    expect(briefOf({ status: 'finished', summary: null })).toBe('Done')
    expect(briefOf({ status: 'stopped', message: 'Stopped' })).toBe('Stopped')
  })
  it('모드 대기는 대답 → 내 말 → 안내', () => {
    const ready = { status: 'idle', isMode: true } as const
    expect(briefOf({ ...ready, heard, said })).toBe('다 봤어요')
    expect(briefOf({ ...ready, heard, said: null })).toBe('합계 알려줘')
    expect(briefOf({ ...ready, heard: null, said: null })).toBe('Ready. What should I do?')
  })
})

describe('screenControlView', () => {
  it('조작이 없으면 보이지 않는다', () => {
    expect(screenControlView(null, null)).toBeNull()
    expect(screenControlView({ ...active, id: null, status: 'idle' }, null)).toBeNull()
  })
  it('진행 중: 마지막 메모를 크게, 앞의 메모는 최근 것부터', () => {
    const view = screenControlView(active, null)
    expect(view).toMatchObject({ kind: 'active', title: 'Controlling this PC', goal: active.goal, main: { label: null, text: '제목 쓰기' } })
    expect(view?.earlier.map((note) => note.text)).toEqual(['메모장 열기'])
  })
  it('진행 중인데 메모가 아직 없으면 Starting…', () => {
    expect(screenControlView({ ...active, notes: [] }, null)?.main?.text).toBe('Starting…')
  })
  it('끝남: 결과를 보이고 메모는 모두 앞의 메모로', () => {
    const view = screenControlView({ ...active, status: 'finished', summary: '다 썼어요' }, null)
    expect(view?.main).toEqual({ label: null, text: '다 썼어요' })
    expect(view?.earlier).toHaveLength(2)
  })
  it('멈춤: 이유와 마지막으로 하던 일, error 만 오류', () => {
    const stopped: ScreenControlState = { ...active, status: 'stopped', stopReason: 'mouse', message: 'Stopped: the mouse was moved' }
    expect(screenControlView(stopped, null)).toMatchObject({ message: 'Stopped: the mouse was moved', isError: false, main: { label: 'Last step', text: '제목 쓰기' } })
    expect(screenControlView({ ...stopped, stopReason: 'error', notes: [] }, null)).toMatchObject({ isError: true, main: null })
  })
  it('닫은 조작은 끝난 뒤에만 숨고, 다음 조작은 다시 보인다', () => {
    const finished: ScreenControlState = { ...active, status: 'finished', summary: 'ok' }
    expect(screenControlView(finished, 'a1')).toBeNull()
    expect(screenControlView({ ...finished, id: 'b2' }, 'a1')).not.toBeNull()
    expect(screenControlView(active, 'a1')).not.toBeNull()
  })
})

describe('모드', () => {
  const finished: ScreenControlState = { ...active, status: 'finished', phase: null, summary: '다 썼어요', isMode: true, modeId: 'm1', modeStartedAt: START }
  it('작업이 없으면 대기 카드, 작업 중은 모드 밖과 같다', () => {
    expect(screenControlView(modeIdle, null)).toMatchObject({ kind: 'ready', main: { text: 'Ready. What should I do?' }, previous: null })
    expect(screenControlView({ ...active, isMode: true, modeId: 'm1' }, null)).toEqual(screenControlView(active, null))
  })
  it('직전 작업의 결과·멈춘 이유를 작게, 닫은 작업이어도 카드는 남는다', () => {
    expect(screenControlView(finished, 'a1')).toMatchObject({ kind: 'ready', previous: '다 썼어요' })
    expect(screenControlView({ ...finished, status: 'stopped', stopReason: 'mouse', message: 'Stopped: the mouse was moved' }, null)?.previous).toBe('Stopped: the mouse was moved')
  })
  it('모드가 꺼지면 끝남 카드로 돌아가고, 작업이 없었으면 사라진다', () => {
    expect(screenControlView({ ...finished, isMode: false }, null)?.kind).toBe('finished')
    expect(screenControlView({ ...finished, isMode: false }, 'a1')).toBeNull()
    expect(screenControlView({ ...modeIdle, isMode: false }, null)).toBeNull()
  })
  it('대기 중에는 움직이지 않는다', () => {
    expect(screenControlMotion(modeIdle, false)).toEqual({ isThinking: false, isLooping: false })
  })
  it('카드는 모드 동안과 끈 뒤 이어지고, 모드 밖의 다음 작업은 새 카드다', () => {
    const ended = { ...finished, isMode: false, modeEndedAt: '2026-12-28T01:10:00.000Z' }
    expect([modeIdle, finished, ended].map(screenControlCardKey)).toEqual(['m1', 'm1', 'm1'])
    expect(screenControlCardKey({ ...ended, id: 'b2', startedAt: '2026-12-28T01:20:00.000Z' })).toBe('b2')
    expect(screenControlCardKey(active)).toBe('a1')
  })
  it('바뀌는 것을 본 때만 전환 효과', () => {
    const off = { ...modeIdle, isMode: false }
    expect(modeTransition(off, modeIdle)).toBe('enter')
    expect(modeTransition(modeIdle, off)).toBe('exit')
    expect(modeTransition(null, modeIdle)).toBeNull()
    expect(modeTransition(modeIdle, finished)).toBeNull()
    expect(modeTransition({ ...off, isMode: null }, modeIdle)).toBeNull()
    expect(modeTransition(modeIdle, { ...off, isMode: null })).toBeNull()
  })
})

describe('대화', () => {
  const heard = { at: '2026-12-28T01:05:00.000Z', text: '메모장 열어 줘' }
  const said = { at: '2026-12-28T01:06:00.000Z', text: '열었어요' }
  const done: ScreenControlState = { ...modeIdle, id: 'a1', status: 'finished', startedAt: START, summary: '다 썼어요' }
  it('조작 중: 내 말·마지막 메모·대답을 모두 보인다 (모드 밖도)', () => {
    expect(screenControlView({ ...active, heard, said }, null)).toMatchObject({ heard: heard.text, main: { text: '제목 쓰기' }, reply: said.text })
    expect(screenControlView({ ...active, notes: [], heard }, null)).toMatchObject({ heard: heard.text, main: { text: 'Starting…' }, reply: null })
  })
  it('모드 대기: 주고받은 말이 있으면 Ready 안내 대신 그 말을 보인다', () => {
    expect(screenControlView({ ...modeIdle, heard }, null)).toMatchObject({ kind: 'ready', heard: heard.text, main: null, reply: null })
    expect(screenControlView({ ...modeIdle, heard, said }, null)).toMatchObject({ main: null, reply: said.text })
    expect(screenControlView({ ...modeIdle, said }, null)).toMatchObject({ heard: null, main: null, reply: said.text })
    expect(screenControlView({ ...modeIdle, heard: { ...heard, text: '' } }, null)).toMatchObject({ heard: null, main: { text: 'Ready. What should I do?' } })
  })
  it('모드 대기: 앞 지시의 결과·멈춘 이유는 새 말 아래에 남지 않는다', () => {
    const before = '2026-12-28T01:04:00.000Z'
    const after = '2026-12-28T01:05:30.000Z'
    expect(screenControlView({ ...done, endedAt: before, heard }, null)?.previous).toBeNull()
    expect(screenControlView({ ...done, endedAt: after, heard }, null)?.previous).toBe('다 썼어요')
    expect(screenControlView({ ...done, endedAt: before }, null)?.previous).toBe('다 썼어요')
    expect(screenControlView({ ...done, status: 'stopped', message: 'Stopped: the mouse was moved', endedAt: before, heard }, null)?.previous).toBeNull()
  })
  it('끝남·멈춤 카드는 남은 값을 쓰지 않는다', () => {
    for (const status of ['finished', 'stopped'] as const) {
      const ended = { ...done, status, isMode: false, endedAt: START }
      expect(screenControlView({ ...ended, heard, said }, null)).toEqual(screenControlView(ended, null))
    }
  })
})

describe('screenControlMotion', () => {
  it('이 PC 화면은 생각하는 동안에만, 다른 기기는 진행 중 내내 돈다', () => {
    const acting: ScreenControlState = { ...active, phase: 'acting' }
    expect(screenControlMotion(active, true)).toEqual({ isThinking: true, isLooping: true })
    expect(screenControlMotion(acting, true)).toEqual({ isThinking: false, isLooping: false })
    expect(screenControlMotion(acting, false)).toEqual({ isThinking: false, isLooping: true })
  })
  it('옛 서버(단계 없음)는 생각 중 효과 없이, 끝나면 모두 멈춘다', () => {
    expect(screenControlMotion({ ...active, phase: null }, true)).toEqual({ isThinking: false, isLooping: false })
    expect(screenControlMotion({ ...active, phase: null }, false)).toEqual({ isThinking: false, isLooping: true })
    expect(screenControlMotion({ ...active, status: 'finished', phase: null }, false)).toEqual({ isThinking: false, isLooping: false })
  })
})

describe('letterSteps', () => {
  it('낱말로 묶고 글자마다 차례를 매긴다. 이모지는 쪼개지 않는다', () => {
    expect(letterSteps('메모 😀a', 600).lines).toEqual([
      [
        [{ letter: '메', index: 0 }, { letter: '모', index: 1 }],
        [{ letter: '😀', index: 3 }, { letter: 'a', index: 4 }],
      ],
    ])
  })
  it('줄바꿈은 줄로 나누고 차례는 이어진다', () => {
    expect(letterSteps('가\n\n나', 600).lines).toEqual([[[{ letter: '가', index: 0 }]], [[]], [[{ letter: '나', index: 3 }]]])
  })
  it('아주 긴 글은 낱말이 한 번에 나온다', () => {
    const { lines, stepMs } = letterSteps('가나다 '.repeat(500).trim(), 600)
    expect(lines[0]).toHaveLength(500)
    expect(lines[0][1]).toEqual([{ letter: '가나다', index: 2 }])
    expect(lines[0][499][0].index * stepMs).toBeLessThanOrEqual(600)
  })
  it('긴 글은 간격을 줄여 정한 시간 안에 다 나온다', () => {
    expect(letterSteps('짧다', 600).stepMs).toBe(24)
    expect(letterSteps('가'.repeat(300), 600).stepMs * 300).toBeLessThanOrEqual(600)
  })
})

describe('revealScrollTop', () => {
  const view = { top: 100, height: 200 }
  it('다 보이면 그대로, 벗어났으면 보일 만큼만', () => {
    expect(revealScrollTop({ top: 150, height: 50 }, view)).toBe(100)
    expect(revealScrollTop({ top: 280, height: 50 }, view)).toBe(130)
    expect(revealScrollTop({ top: 20, height: 50 }, view)).toBe(20)
  })
  it('보이는 높이보다 긴 글은 시작부터', () => {
    expect(revealScrollTop({ top: 60, height: 900 }, view)).toBe(60)
    expect(revealScrollTop({ top: 150, height: 900 }, view)).toBe(150)
  })
})

describe('formatElapsed', () => {
  const at = (seconds: number) => Date.parse(START) + seconds * 1000
  it('분:초, 한 시간부터 시:분:초', () => {
    expect(formatElapsed(START, at(42))).toBe('0:42')
    expect(formatElapsed(START, at(725))).toBe('12:05')
    expect(formatElapsed(START, at(3723))).toBe('1:02:03')
  })
  it('시계가 늦으면 0:00, 시각을 모르면 null', () => {
    expect(formatElapsed(START, at(-5))).toBe('0:00')
    expect(formatElapsed(null, at(0))).toBeNull()
    expect(formatElapsed('x', at(0))).toBeNull()
  })
})
