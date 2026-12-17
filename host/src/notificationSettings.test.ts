import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_TOAST_DURATIONS,
  mergeNotificationFile,
  NOTIFICATION_SETTING_KEYS,
  notificationSettingsOf,
  parseNotificationPatch,
  parseNotificationSettings,
  TOAST_POSITIONS,
} from './notificationSettings.js'

describe('parseNotificationSettings', () => {
  it('boolean 키는 8개이고 기본값은 모두 true, 토스트는 Pray·오른쪽 아래·Standard·답을 기다리는 것만 남김', () => {
    expect(NOTIFICATION_SETTING_KEYS).toHaveLength(8)
    expect(Object.keys(DEFAULT_NOTIFICATION_SETTINGS).sort()).toEqual(
      [...NOTIFICATION_SETTING_KEYS, 'toastStyle', 'toastPosition', 'toastSize', 'toastDurations'].sort(),
    )
    for (const key of NOTIFICATION_SETTING_KEYS) expect(DEFAULT_NOTIFICATION_SETTINGS[key]).toBe(true)
    expect(DEFAULT_NOTIFICATION_SETTINGS.toastStyle).toBe('pray')
    expect(DEFAULT_NOTIFICATION_SETTINGS.toastPosition).toBe('bottom-right')
    expect(DEFAULT_NOTIFICATION_SETTINGS.toastSize).toBe('standard')
    expect(DEFAULT_TOAST_DURATIONS).toEqual({
      done: 7,
      myTurn: 'until-handled',
      needsApproval: 'until-handled',
      handOver: 7,
      reminders: 'until-handled',
      scheduledFailed: 7,
    })
  })

  it('옛 파일(토스트 키 없음)은 토스트 키를 기본값으로 읽는다', () => {
    const text = JSON.stringify({ enabled: true, done: false, sound: false })
    expect(parseNotificationSettings(text)).toEqual({ ...DEFAULT_NOTIFICATION_SETTINGS, done: false, sound: false })
  })

  it('토스트 키는 허용 값만 읽고 틀린 값은 그 키만(시간은 종류마다) 기본값', () => {
    const text = JSON.stringify({
      toastStyle: 'windows',
      toastPosition: 'middle',
      toastSize: 'compact',
      toastDurations: { done: 'until-handled', myTurn: 30, needsApproval: 8, handOver: '7', reminders: null, future: 5 },
    })
    expect(parseNotificationSettings(text)).toEqual({
      ...DEFAULT_NOTIFICATION_SETTINGS,
      toastStyle: 'windows',
      toastSize: 'compact',
      toastDurations: { ...DEFAULT_TOAST_DURATIONS, done: 'until-handled', myTurn: 30 },
    })
    expect(parseNotificationSettings(JSON.stringify({ toastDurations: [7] })).toastDurations).toEqual(DEFAULT_TOAST_DURATIONS)
  })

  it('위치는 아홉 자리를 읽고 옛 모서리 값은 그대로, 모르는 값은 기본값', () => {
    for (const position of TOAST_POSITIONS) expect(parseNotificationSettings(JSON.stringify({ toastPosition: position })).toastPosition).toBe(position)
    expect(TOAST_POSITIONS).toHaveLength(9)
    expect(parseNotificationSettings(JSON.stringify({ toastPosition: 'top-left' })).toastPosition).toBe('top-left')
    for (const position of ['center', 'middle', 'Middle-center', 'center-middle', '']) {
      expect(parseNotificationSettings(JSON.stringify({ toastPosition: position })).toastPosition).toBe('bottom-right')
    }
    expect(parseNotificationPatch({ toastPosition: 'middle-center' })).toEqual({ patch: { toastPosition: 'middle-center' } })
    expect(parseNotificationPatch({ toastPosition: 'center' })).toHaveProperty('message')
  })

  it('파일이 없거나 깨졌거나 객체가 아니면 전부 기본값', () => {
    for (const text of [null, '', '{', 'null', '[]', '"x"', '3', 'true']) {
      expect(parseNotificationSettings(text)).toEqual(DEFAULT_NOTIFICATION_SETTINGS)
    }
  })

  it('boolean 인 키만 읽고 없는 키·다른 꼴은 기본값, 모르는 키는 무시', () => {
    const text = JSON.stringify({ enabled: false, done: 'no', myTurn: 0, sound: false, extra: false })
    expect(parseNotificationSettings(text)).toEqual({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false, sound: false })
  })

  it('BOM 을 뗀다', () => {
    expect(parseNotificationSettings('﻿{"reminders":false}').reminders).toBe(false)
  })

  it('돌려준 값은 기본값 객체와 따로다', () => {
    const settings = notificationSettingsOf(null)
    settings.enabled = false
    settings.toastDurations.done = 60
    expect(DEFAULT_NOTIFICATION_SETTINGS.enabled).toBe(true)
    expect(DEFAULT_TOAST_DURATIONS.done).toBe(7)
  })
})

describe('parseNotificationPatch', () => {
  it('일부 키만 받는다 (빈 객체 포함)', () => {
    expect(parseNotificationPatch({ done: false, sound: true })).toEqual({ patch: { done: false, sound: true } })
    expect(parseNotificationPatch({})).toEqual({ patch: {} })
  })

  it('객체가 아니면 400 문구', () => {
    for (const value of [undefined, null, [], 'x', true]) {
      expect(parseNotificationPatch(value)).toEqual({ message: 'settings must be an object' })
    }
  })

  it('모르는 키·boolean 아닌 값은 400 문구', () => {
    expect(parseNotificationPatch({ done: false, volume: true })).toEqual({ message: 'Unknown notification setting: volume' })
    expect(parseNotificationPatch({ myTurn: 'false' })).toEqual({ message: 'myTurn must be true or false' })
    expect(parseNotificationPatch({ sound: null })).toEqual({ message: 'sound must be true or false' })
  })

  it('토스트 키는 허용 값만, 시간은 일부 종류만 받는다', () => {
    expect(parseNotificationPatch({ toastStyle: 'windows', toastPosition: 'top-left', toastSize: 'compact' })).toEqual({
      patch: { toastStyle: 'windows', toastPosition: 'top-left', toastSize: 'compact' },
    })
    expect(parseNotificationPatch({ toastDurations: { done: 'until-handled', handOver: 60 } })).toEqual({
      patch: { toastDurations: { done: 'until-handled', handOver: 60 } },
    })
    expect(parseNotificationPatch({ toastStyle: 'mac' })).toEqual({ message: 'toastStyle must be one of pray, windows' })
    expect(parseNotificationPatch({ toastPosition: 1 })).toHaveProperty('message')
    expect(parseNotificationPatch({ toastSize: 'large' })).toHaveProperty('message')
    expect(parseNotificationPatch({ toastDurations: 7 })).toEqual({ message: 'toastDurations must be an object' })
    expect(parseNotificationPatch({ toastDurations: { done: 8 } })).toEqual({
      message: 'toastDurations.done must be until-handled or one of 5, 7, 10, 15, 30, 60',
    })
    expect(parseNotificationPatch({ toastDurations: { hookWarning: 7 } })).toEqual({ message: 'Unknown toast duration: hookWarning' })
  })
})

describe('mergeNotificationFile', () => {
  it('지금 값에 patch 를 합치고 모르는 키는 남긴다', () => {
    const current = { enabled: false, future: { a: 1 }, done: 'bad' }
    const { file, settings } = mergeNotificationFile(current, { done: false })
    expect(settings).toEqual({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: false, done: false })
    expect(file).toEqual({ ...settings, future: { a: 1 } })
  })

  it('toastDurations 는 종류마다 합친다', () => {
    const current = { toastDurations: { done: 30, myTurn: 5 } }
    const { settings } = mergeNotificationFile(current, { toastDurations: { myTurn: 'until-handled' } })
    expect(settings.toastDurations).toEqual({ ...DEFAULT_TOAST_DURATIONS, done: 30, myTurn: 'until-handled' })
    expect(mergeNotificationFile(current, { sound: false }).settings.toastDurations).toEqual({ ...DEFAULT_TOAST_DURATIONS, done: 30, myTurn: 5 })
  })

  it('깨진 파일(null)·객체가 아닌 값이면 기본값 + patch', () => {
    for (const current of [null, [1], 'x']) {
      const { file, settings } = mergeNotificationFile(current, { sound: false })
      expect(settings).toEqual({ ...DEFAULT_NOTIFICATION_SETTINGS, sound: false })
      expect(file).toEqual(settings)
    }
  })
})
