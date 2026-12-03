import { expect, it } from 'vitest'
import { ASSISTANT_ATLAS, atlasOf, CHARACTER_ATLAS, withAssistantByState } from './characterArt'

it('비서 인물(pray)만 전용 판에서, 나머지는 기존 판에서 그린다', () => {
  for (const direction of ['down', 'up', 'right'] as const) {
    expect(atlasOf(direction, 'pray')).toBe(ASSISTANT_ATLAS[direction])
    expect(atlasOf(direction, 'lead-suit')).toBe(CHARACTER_ATLAS[direction])
  }
  expect(ASSISTANT_ATLAS).toEqual({ down: 'office-pray-down', up: 'office-pray-up', right: 'office-pray-right' })
})

it('전용 판 자리 메타는 pray 값만 상태별로 더한다', () => {
  const base = { idle: { 'lead-suit': -2 }, doze: { braids: 1 } }
  expect(withAssistantByState(base, undefined)).toBe(base)
  expect(withAssistantByState(base, { idle: { pray: -5, 'lead-suit': 9 }, typing: { pray: -3 }, doze: { other: 4 } })).toEqual({
    idle: { 'lead-suit': -2, pray: -5 },
    doze: { braids: 1 },
    typing: { pray: -3 },
  })
  expect(base).toEqual({ idle: { 'lead-suit': -2 }, doze: { braids: 1 } })
  expect(withAssistantByState(undefined, { idle: { pray: -5 } })).toEqual({ idle: { pray: -5 } })
})
