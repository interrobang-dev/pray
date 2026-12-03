import { describe, expect, it } from 'vitest'
import { CHAIR_TONES, DOOR_W, chairToneOf, doorOf, floorPattern, roomPlantOf, sidePropsOf, spreadPick } from './officeRooms'

describe('spreadPick', () => {
  it('칸 수까지는 겹치지 않는다', () => {
    const ids = ['t1', 't2', 't3', 't4', 't5']
    const picks = spreadPick(ids, 5)
    expect(new Set(picks.values()).size).toBe(5)
  })
  it('뒤에 더해도 앞선 것의 칸은 그대로다', () => {
    const before = spreadPick(['a', 'b', 'c'], 5)
    const after = spreadPick(['a', 'b', 'c', 'd', 'e', 'f'], 5)
    for (const id of ['a', 'b', 'c']) expect(after.get(id)).toBe(before.get(id))
  })
  it('칸보다 많으면 고르게 나눠 쓴다', () => {
    const ids = Array.from({ length: 9 }, (_, i) => `t${i}`)
    const counts = [0, 0, 0, 0]
    for (const index of spreadPick(ids, 4).values()) counts[index]++
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
  })
  it('결정적이다 (같은 입력 같은 결과)', () => {
    expect([...spreadPick(['x', 'y'], 4)]).toEqual([...spreadPick(['x', 'y'], 4)])
  })
})

describe('doorOf', () => {
  it('양 끝 모서리 1타일을 비우고 방 안에 든다', () => {
    for (const w of [4, 5, 7, 13, 30]) {
      for (const id of ['a', 'b', 'g-project', 'g-ops']) {
        const door = doorOf(id, w)!
        expect(door.w).toBe(DOOR_W)
        expect(door.x).toBeGreaterThanOrEqual(1)
        expect(door.x + door.w).toBeLessThanOrEqual(w - 1)
      }
    }
  })
  it('좁은 방(문 + 양 끝보다 좁음)은 문이 없다', () => {
    expect(doorOf('a', DOOR_W + 1)).toBeNull()
  })
  it('같은 그룹은 늘 같은 자리', () => {
    expect(doorOf('g1', 12)).toEqual(doorOf('g1', 12))
  })
})

describe('sidePropsOf', () => {
  it('블록 줄 수만큼, 위 줄과 같은 소품이 연달아 오지 않는다', () => {
    for (const team of ['pray', 'blog', 'peach', 'tavern', 'x1', 'x2', 'x3']) {
      const props = sidePropsOf(team, 4)
      expect(props).toHaveLength(4)
      for (let row = 1; row < props.length; row++) {
        expect(`${props[row].sheet}/${props[row].prop}`).not.toBe(`${props[row - 1].sheet}/${props[row - 1].prop}`)
      }
    }
  })
  it('화분만 뒤집는다', () => {
    for (let i = 0; i < 40; i++) {
      for (const item of sidePropsOf(`t${i}`, 3)) if (item.isFlipped) expect(['plant', 'plant-large']).toContain(item.prop)
    }
  })
  it('팀마다 다르게 섞인다 (모든 팀이 같은 소품이 아니다)', () => {
    const firsts = new Set(Array.from({ length: 20 }, (_, i) => sidePropsOf(`team-${i}`, 1)[0].prop))
    expect(firsts.size).toBeGreaterThan(1)
  })
})

describe('roomPlantOf · chairToneOf', () => {
  it('결정적이고 범위 안', () => {
    expect(roomPlantOf('g')).toEqual(roomPlantOf('g'))
    for (let i = 0; i < 30; i++) {
      const tone = chairToneOf(`t${i}`)
      expect(tone).toBeGreaterThanOrEqual(0)
      expect(tone).toBeLessThan(CHAIR_TONES.length)
    }
  })
})

describe('floorPattern', () => {
  it('재질마다 칸 값은 0·1·2 뿐이고 크기는 타일(48) 배수', () => {
    for (const material of ['planks', 'slab', 'carpet'] as const) {
      const pattern = floorPattern(material)
      expect(pattern.w % 48).toBe(0)
      expect(pattern.h % 48).toBe(0)
      expect(pattern.cells.length).toBe(pattern.w * pattern.h)
      expect(Math.max(...pattern.cells)).toBeLessThanOrEqual(2)
      // 무늬가 있다 (한 색이 아니다)
      expect(new Set(pattern.cells).size).toBeGreaterThan(1)
    }
  })
  it('같은 재질은 늘 같은 무늬', () => {
    expect(floorPattern('planks').cells).toEqual(floorPattern('planks').cells)
  })
})
