import { describe, expect, it } from 'vitest'
import { DEFAULT_NOTIFICATION_SETTINGS, TOAST_POSITIONS } from '@pray/host/notificationSettings'
import {
  DURATION_OPTIONS,
  durationOfOption,
  movePosition,
  parseNotificationSettings,
  POSITION_OPTIONS,
  revertNotificationPatch,
  withNotificationPatch,
} from './notificationSettings'
import type { NotificationSettings } from './types'

const ALL_ON: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS
const BOOLEANS = { enabled: true, done: true, myTurn: true, needsApproval: true, handOver: true, reminders: true, scheduledFailed: true, sound: true }

describe('parseNotificationSettings', () => {
  it('reads a full settings object', () => {
    const settings = { ...ALL_ON, sound: false, toastStyle: 'windows', toastDurations: { ...ALL_ON.toastDurations, done: 30 }, extra: 1 }
    expect(parseNotificationSettings({ settings })).toEqual({ ...ALL_ON, sound: false, toastStyle: 'windows', toastDurations: { ...ALL_ON.toastDurations, done: 30 } })
  })
  it('fills toast keys from an old server with defaults', () => {
    expect(parseNotificationSettings({ settings: { ...BOOLEANS, sound: false } })).toEqual({ ...ALL_ON, sound: false })
  })
  it('rejects missing or non-boolean switches', () => {
    expect(parseNotificationSettings(null)).toBeNull()
    expect(parseNotificationSettings({})).toBeNull()
    expect(parseNotificationSettings({ settings: { ...BOOLEANS, done: 'yes' } })).toBeNull()
    const { sound: _sound, ...partial } = BOOLEANS
    expect(parseNotificationSettings({ settings: partial })).toBeNull()
  })
})

describe('위치 아홉 칸', () => {
  it('host 의 아홉 값을 읽는 순서로, 이름은 문장 첫 글자만 대문자', () => {
    expect(POSITION_OPTIONS.map((option) => option.value)).toEqual([
      'top-left',
      'top-center',
      'top-right',
      'middle-left',
      'middle-center',
      'middle-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ])
    expect([...POSITION_OPTIONS.map((option) => option.value)].sort()).toEqual([...TOAST_POSITIONS].sort())
    expect(POSITION_OPTIONS.find((option) => option.value === 'middle-center')?.label).toBe('Middle center')
    expect(POSITION_OPTIONS.find((option) => option.value === DEFAULT_NOTIFICATION_SETTINGS.toastPosition)?.label).toBe('Bottom right')
  })

  it('화살표 키는 이웃 칸으로, 끝에서는 그 줄·열의 반대 끝으로', () => {
    expect(movePosition('middle-center', 'ArrowLeft')).toBe('middle-left')
    expect(movePosition('middle-center', 'ArrowRight')).toBe('middle-right')
    expect(movePosition('middle-center', 'ArrowUp')).toBe('top-center')
    expect(movePosition('middle-center', 'ArrowDown')).toBe('bottom-center')
    expect(movePosition('top-left', 'ArrowLeft')).toBe('top-right')
    expect(movePosition('top-left', 'ArrowUp')).toBe('bottom-left')
    expect(movePosition('bottom-right', 'ArrowRight')).toBe('bottom-left')
    expect(movePosition('bottom-right', 'ArrowDown')).toBe('top-right')
    expect(movePosition('middle-center', 'Enter')).toBeNull()
  })
})

describe('durations', () => {
  it('maps select values', () => {
    expect(DURATION_OPTIONS.map((option) => option.value)).toEqual(['until-handled', '5', '7', '10', '15', '30', '60'])
    expect(durationOfOption('until-handled')).toBe('until-handled')
    expect(durationOfOption('15')).toBe(15)
    expect(durationOfOption('8')).toBeNull()
  })
})

describe('withNotificationPatch', () => {
  it('changes only those keys and merges durations per kind', () => {
    expect(withNotificationPatch(ALL_ON, { done: false })).toEqual({ ...ALL_ON, done: false })
    expect(withNotificationPatch(ALL_ON, { toastDurations: { done: 60 } }).toastDurations).toEqual({ ...ALL_ON.toastDurations, done: 60 })
  })
})

describe('revertNotificationPatch', () => {
  it('restores the previous value when the attempt is still shown', () => {
    const attempted = { done: false, toastPosition: 'top-left' as const, toastDurations: { myTurn: 5 as const } }
    expect(revertNotificationPatch(withNotificationPatch(ALL_ON, attempted), attempted, ALL_ON)).toEqual(ALL_ON)
  })
  it('keeps a newer value', () => {
    const newer = withNotificationPatch(ALL_ON, { toastDurations: { myTurn: 10 } })
    expect(revertNotificationPatch(newer, { toastDurations: { myTurn: 5 } }, ALL_ON)).toBe(newer)
  })
})
