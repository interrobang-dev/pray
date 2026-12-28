import { describe, expect, it } from 'vitest'
import { formatElapsed, parseScreenControl, screenControlView, type ScreenControlState } from './screenControl'

const START = '2026-12-28T01:00:00.000Z'
const active: ScreenControlState = {
  id: 'a1',
  status: 'active',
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
}

describe('parseScreenControl', () => {
  it('꼴이 맞으면 그대로, 모르는 상태·빈 응답은 null', () => {
    expect(parseScreenControl(active)).toEqual(active)
    expect(parseScreenControl({})).toBeNull()
    expect(parseScreenControl(null)).toBeNull()
    expect(parseScreenControl({ ...active, status: 'paused' })).toBeNull()
  })
  it('꼴이 틀린 메모·모르는 멈춘 이유는 버린다', () => {
    const parsed = parseScreenControl({ ...active, notes: [null, { at: START }, { at: START, text: 'a' }], stopReason: 'other' })
    expect(parsed?.notes).toEqual([{ at: START, text: 'a' }])
    expect(parsed?.stopReason).toBeNull()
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
