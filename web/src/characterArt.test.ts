import { expect, it } from 'vitest'
import { assistantAtlasOf, atlasOf, CHARACTER_ATLAS, withAssistantByState } from './characterArt'

it('비서 인물(amy·pray)만 자기 전용 판에서, 나머지는 기존 판에서 그린다', () => {
  for (const direction of ['down', 'up', 'right'] as const) {
    expect(atlasOf(direction, 'amy')).toBe(assistantAtlasOf('amy')[direction])
    expect(atlasOf(direction, 'pray')).toBe(assistantAtlasOf('pray')[direction])
    expect(atlasOf(direction, 'lead-suit')).toBe(CHARACTER_ATLAS[direction])
  }
  expect(assistantAtlasOf('amy')).toEqual({ down: 'office-amy-down', up: 'office-amy-up', right: 'office-amy-right' })
  expect(assistantAtlasOf('pray')).toEqual({ down: 'office-pray-down', up: 'office-pray-up', right: 'office-pray-right' })
})

it('전용 판 자리 메타는 그 비서 인물 값만 상태별로 더한다', () => {
  const base = { idle: { 'lead-suit': -2 }, doze: { braids: 1 } }
  expect(withAssistantByState(base, undefined, 'amy')).toBe(base)
  expect(withAssistantByState(base, { idle: { amy: -5, 'lead-suit': 9 }, typing: { amy: -3 }, doze: { other: 4 } }, 'amy')).toEqual({
    idle: { 'lead-suit': -2, amy: -5 },
    doze: { braids: 1 },
    typing: { amy: -3 },
  })
  expect(withAssistantByState(base, { idle: { pray: -4, amy: -5 } }, 'pray')).toEqual({ idle: { 'lead-suit': -2, pray: -4 }, doze: { braids: 1 } })
  expect(base).toEqual({ idle: { 'lead-suit': -2 }, doze: { braids: 1 } })
  expect(withAssistantByState(undefined, { idle: { amy: -5 } }, 'amy')).toEqual({ idle: { amy: -5 } })
})
