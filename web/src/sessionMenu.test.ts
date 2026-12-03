import { describe, expect, it } from 'vitest'
import { sessionMenuEntries } from './sessionMenu'

const status = 'done' as const

describe('sessionMenuEntries', () => {
  it('근무 중인 웹 세션: 이름·모델·구분선·종료', () => {
    expect(sessionMenuEntries({ kind: 'web', attendance: 'present', isAlive: true, status })).toEqual(['rename', 'model', 'separator', 'end'])
  })
  it('isResting 을 주는 서버면 근무 중인 웹·외부 세션에 쉬게 하기가 있다', () => {
    expect(sessionMenuEntries({ kind: 'web', attendance: 'present', isAlive: true, status, isResting: false })).toEqual(['rename', 'model', 'rest', 'separator', 'end'])
    expect(sessionMenuEntries({ kind: 'external', attendance: 'present', isAlive: true, status, isResting: true })).toEqual(['rename', 'rest'])
    expect(sessionMenuEntries({ kind: 'web', attendance: 'break', isAlive: false, status, isResting: false })).toEqual(['rename'])
    expect(sessionMenuEntries({ kind: 'web', attendance: 'off', isAlive: false, status, isResting: false })).toEqual(['rename', 'clock-in', 'separator', 'delete-record'])
  })
  it('근무 중인 비서는 종료 앞에 Hand over (휴식·퇴근 비서는 없음)', () => {
    expect(sessionMenuEntries({ kind: 'web', attendance: 'present', isAlive: true, status, isResting: false, isAssistant: true })).toEqual([
      'rename',
      'model',
      'rest',
      'hand-over',
      'separator',
      'end',
    ])
    expect(sessionMenuEntries({ kind: 'web', attendance: 'break', isAlive: false, status, isAssistant: true })).toEqual(['rename'])
    expect(sessionMenuEntries({ kind: 'web', attendance: 'off', isAlive: false, status, isAssistant: true })).not.toContain('hand-over')
  })
  it('휴식 웹 세션은 이름만', () => {
    expect(sessionMenuEntries({ kind: 'web', attendance: 'break', isAlive: false, status })).toEqual(['rename'])
  })
  it('퇴근 웹 세션: 이름·다시 출근·구분선·기록 지우기', () => {
    expect(sessionMenuEntries({ kind: 'web', attendance: 'off', isAlive: false, status })).toEqual(['rename', 'clock-in', 'separator', 'delete-record'])
  })
  it('외부 세션은 이름만', () => {
    expect(sessionMenuEntries({ kind: 'external', attendance: 'present', isAlive: true, status })).toEqual(['rename'])
  })
  it('attendance 가 없는 옛 응답: 산 웹 세션은 근무, 끝난 세션은 이름만', () => {
    expect(sessionMenuEntries({ kind: 'web', isAlive: true, status })).toEqual(['rename', 'model', 'separator', 'end'])
    expect(sessionMenuEntries({ kind: 'web', isAlive: false, status })).toEqual(['rename'])
  })
})
