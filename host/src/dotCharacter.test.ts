import { describe, expect, it } from 'vitest'
import {
  assistantCharacterOf,
  assistantNameOf,
  assistantSheetOf,
  ASSISTANT_FALLBACK_CHARACTER,
  assignCharacter,
  assistantLookOf,
  candidatesOf,
  charactersInUse,
  dotLookOf,
  HAIR_COLORS,
  pickDotCharacter,
  poolOf,
  TOP_COLORS,
  withAssistantCharacters,
  type CharacterInUse,
  type DotCharacter,
  type DotLook,
} from './dotCharacter.js'

const characters: DotCharacter[] = [
  { id: 'boss-a', pool: 'lead' },
  { id: 'boss-b', pool: 'lead' },
  { id: 'dev-a', pool: 'member' },
  { id: 'dev-b', pool: 'member' },
  { id: 'dev-c', pool: 'member' },
]
const ids = Array.from({ length: 200 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)

describe('pickDotCharacter', () => {
  it('같은 세션은 늘 같은 인물', () => {
    for (const id of ids.slice(0, 20)) expect(pickDotCharacter(id, characters)).toBe(pickDotCharacter(id, characters))
  })

  it('역할 구분 없이 전체 인물이 고르게 나온다 (아틀라스의 pool 은 보지 않는다)', () => {
    const picked = new Set(ids.map((id) => pickDotCharacter(id, characters)))
    expect(picked).toEqual(new Set(characters.map((character) => character.id)))
  })

  it('인물이 없으면 null', () => {
    expect(pickDotCharacter(ids[0], [])).toBeNull()
  })
})

describe('dotLookOf', () => {
  it('고른 인물이 아틀라스에 있으면 그 인물과 색', () => {
    const session = { id: ids[0], role: 'lead', character: { id: 'dev-b', hair: '#112233', top: null } }
    expect(dotLookOf(session, characters)).toEqual({ id: 'dev-b', hair: '#112233', top: null })
  })

  it('고른 것이 없거나 아틀라스에 없는 인물이면 해시로 고른 프리셋, 색은 없음 — 역할과 무관', () => {
    for (const character of [null, undefined, { id: 'gone', hair: '#112233', top: '#445566' }]) {
      const look = dotLookOf({ id: ids[1], role: 'lead', character }, characters)
      expect(look).toEqual({ id: pickDotCharacter(ids[1], characters), hair: null, top: null })
    }
    for (const id of ids.slice(0, 20)) expect(dotLookOf({ id, role: 'lead' }, characters)).toEqual(dotLookOf({ id, role: null }, characters))
  })

  it('인물이 없으면 null', () => {
    expect(dotLookOf({ id: ids[0], role: null }, [])).toBeNull()
  })
})

describe('gender', () => {
  const gendered: DotCharacter[] = [
    { id: 'boss-m', pool: 'lead', gender: 'male' },
    { id: 'boss-f', pool: 'lead', gender: 'female' },
    { id: 'dev-m1', pool: 'member', gender: 'male' },
    { id: 'dev-m2', pool: 'member', gender: 'male' },
    { id: 'dev-f1', pool: 'member', gender: 'female' },
    { id: 'dev-f2', pool: 'member', gender: 'female' },
  ]

  it('picks a character of the same gender from every pool', () => {
    const female = new Set(ids.map((id) => pickDotCharacter(id, gendered, 'female')))
    expect(female).toEqual(new Set(['boss-f', 'dev-f1', 'dev-f2']))
    const male = new Set(ids.map((id) => pickDotCharacter(id, gendered, 'male')))
    expect(male).toEqual(new Set(['boss-m', 'dev-m1', 'dev-m2']))
  })

  it('ignores the gender when no one has it, or the atlas has no genders', () => {
    const malesOnly = gendered.filter((c) => c.gender === 'male')
    for (const id of ids.slice(0, 20)) expect(pickDotCharacter(id, malesOnly, 'female')).toBe(pickDotCharacter(id, malesOnly))
    for (const id of ids.slice(0, 20)) expect(pickDotCharacter(id, characters, 'male')).toBe(pickDotCharacter(id, characters))
  })

  it('is the same as before without a gender', () => {
    for (const id of ids.slice(0, 20)) expect(pickDotCharacter(id, gendered, null)).toBe(pickDotCharacter(id, gendered))
    expect(new Set(ids.map((id) => pickDotCharacter(id, gendered))).size).toBe(6)
  })

  it('dotLookOf uses the session gender, but a chosen character comes first', () => {
    expect(dotLookOf({ id: ids[2], role: null, gender: 'female' }, gendered)?.id).toMatch(/-f/)
    expect(dotLookOf({ id: ids[2], role: 'lead', gender: 'male' }, gendered)?.id).toMatch(/-m/)
    const character = { id: 'dev-m1', hair: null, top: null }
    expect(dotLookOf({ id: ids[2], role: null, gender: 'female', character }, gendered)?.id).toBe('dev-m1')
  })
})

describe('assignCharacter', () => {
  const pool: DotCharacter[] = [
    { id: 'boss-m1', pool: 'lead', gender: 'male' },
    { id: 'boss-f1', pool: 'lead', gender: 'female' },
    { id: 'dev-m1', pool: 'member', gender: 'male' },
    { id: 'dev-f1', pool: 'member', gender: 'female' },
  ]
  const use = (sessionId: string, look: Partial<DotLook> & { id: string }, teamId: string | null = null): CharacterInUse => ({
    sessionId,
    teamId,
    look: { hair: null, top: null, ...look },
  })
  const session = (id: string, teamId: string | null = null, gender: 'male' | 'female' | null = null) => ({ id, gender, teamId })

  it('picks the least used character of the whole atlas', () => {
    const inUse = [use('a', { id: 'boss-m1' }), use('b', { id: 'boss-f1' }), use('c', { id: 'dev-m1' })]
    for (const id of ids.slice(0, 30)) expect(assignCharacter(session(id), pool, inUse)).toEqual({ id: 'dev-f1', hair: null, top: null })
  })

  it('spreads sessions one per character before any repeats', () => {
    const inUse: CharacterInUse[] = []
    for (const id of ids.slice(0, 4)) inUse.push({ sessionId: id, teamId: null, look: assignCharacter(session(id), pool, inUse)! })
    expect(new Set(inUse.map((u) => u.look.id))).toEqual(new Set(pool.map((c) => c.id)))
    expect(inUse.every((u) => u.look.hair === null && u.look.top === null)).toBe(true)
  })

  it('among the least used, prefers one the same team does not use', () => {
    const inUse = [use('a', { id: 'boss-m1' }, 'team-1'), use('b', { id: 'boss-f1' }, 'team-2'), use('c', { id: 'dev-m1' }, 'team-1'), use('d', { id: 'dev-f1' }, 'team-3')]
    for (const id of ids.slice(0, 30)) {
      // 모두 한 번씩 쓰였으니 team-1 이 안 쓰는 boss-f1·dev-f1 중에서
      expect(['boss-f1', 'dev-f1']).toContain(assignCharacter(session(id, 'team-1'), pool, inUse)?.id)
    }
  })

  it('falls back to the session hash among equals, and is deterministic', () => {
    const picks = new Set(ids.map((id) => assignCharacter(session(id), pool, [])?.id))
    expect(picks).toEqual(new Set(pool.map((c) => c.id)))
    for (const id of ids.slice(0, 10)) expect(assignCharacter(session(id), pool, [])).toEqual(assignCharacter(session(id), pool, []))
    // 같은 팀이 다 쓰고 있으면 팀 조건을 무시하고 해시
    const allInTeam = pool.map((c, i) => use(`t${i}`, { id: c.id }, 'team-1'))
    expect(assignCharacter(session(ids[0], 'team-1'), pool, allInTeam)?.id).toBe(pickDotCharacter(ids[0], pool))
  })

  it('gives an unused color combo when the character is taken: default colors first, then the lists', () => {
    const oneMale = pool.filter((c) => c.id !== 'dev-m1')
    // 남자는 boss-m1 하나뿐이고 기본색이 비어 있다
    const first = assignCharacter(session(ids[0], null, 'male'), oneMale, [use('a', { id: 'boss-m1', hair: '#2a2522', top: '#f2f2f0' })])
    expect(first).toEqual({ id: 'boss-m1', hair: null, top: null })
    const second = assignCharacter(session(ids[0], null, 'male'), oneMale, [use('a', { id: 'boss-m1' })])!
    expect(second.id).toBe('boss-m1')
    expect(HAIR_COLORS).toContain(second.hair)
    expect(TOP_COLORS).toContain(second.top)
    // 다섯째부터는 색이 모두 다르다
    const inUse: CharacterInUse[] = []
    for (const id of ids.slice(0, 40)) inUse.push({ sessionId: id, teamId: null, look: assignCharacter(session(id), pool, inUse)! })
    expect(new Set(inUse.map((u) => `${u.look.id}|${u.look.hair}|${u.look.top}`)).size).toBe(40)
    expect(inUse.slice(4).every((u) => u.look.hair !== null && u.look.top !== null)).toBe(true)
  })

  it('after the default colors, varies both hair and top from pick to pick (shuffled by the session hash)', () => {
    const one: DotCharacter[] = [{ id: 'solo', pool: 'member' }]
    const inUse: CharacterInUse[] = []
    for (let step = 0; step < 9; step++) inUse.push({ sessionId: `s${step}`, teamId: null, look: assignCharacter(session(ids[0]), one, inUse)! })
    const colored = inUse.slice(1).map((u) => u.look)
    expect(new Set(colored.map((look) => look.hair)).size).toBeGreaterThan(3)
    expect(new Set(colored.map((look) => look.top)).size).toBeGreaterThan(3)
    // 같은 세션이면 같은 순서
    expect(assignCharacter(session(ids[0]), one, inUse.slice(0, 3))).toEqual(assignCharacter(session(ids[0]), one, inUse.slice(0, 3)))
  })

  it('without a random, gives each character its own color order (seeded by session + character)', () => {
    let different = 0
    for (const id of ids.slice(0, 20)) {
      const second = (character: string) => assignCharacter(session(id), [{ id: character, pool: 'member' }], [use('x', { id: character })])!
      if (`${second('dev-a').hair}|${second('dev-a').top}` !== `${second('dev-b').hair}|${second('dev-b').top}`) different++
    }
    expect(different).toBeGreaterThan(15)
  })

  it('uses the given random for ties and colors (the Auto button), keeping the rules', () => {
    expect(assignCharacter(session(ids[0]), pool, [], () => 0)?.id).toBe(pool[0].id)
    expect(assignCharacter(session(ids[0]), pool, [], () => 0.999)?.id).toBe(pool.at(-1)!.id)
    // 덜 쓰인 인물 규칙은 그대로: 하나만 안 쓰였으면 난수와 상관없이 그것
    const inUse = [use('a', { id: 'boss-m1' }), use('b', { id: 'boss-f1' }), use('c', { id: 'dev-m1' })]
    for (const r of [0, 0.5, 0.999]) expect(assignCharacter(session(ids[0]), pool, inUse, () => r)?.id).toBe('dev-f1')
    // 색: 기본색이 쓰였으면 난수로 섞은 순서 — 다른 난수면 대개 다른 색
    const taken = [use('a', { id: 'dev-f1' })]
    const one: DotCharacter[] = [{ id: 'dev-f1', pool: 'member' }]
    const looks = new Set([0.01, 0.3, 0.6, 0.9].map((r) => { const look = assignCharacter(session(ids[0]), one, taken, () => r)!; return `${look.hair}|${look.top}` }))
    expect(looks.size).toBeGreaterThan(1)
  })

  it('reuses the hash combo when every combo is taken', () => {
    const full = [use('base', { id: 'dev-f1' }), ...HAIR_COLORS.flatMap((hair) => TOP_COLORS.map((top) => use(`${hair}${top}`, { id: 'dev-f1', hair, top })))]
    const oneFemale = pool.filter((c) => c.id !== 'boss-f1')
    const picked = assignCharacter(session(ids[0], null, 'female'), oneFemale, full)
    expect(picked?.id).toBe('dev-f1')
    expect(picked?.hair).not.toBeNull()
  })

  it('uses the gender when given, ignores it when null or missing in the atlas', () => {
    for (const id of ids.slice(0, 20)) expect(['boss-f1', 'dev-f1']).toContain(assignCharacter(session(id, null, 'female'), pool, [])?.id)
    const noFemales = pool.filter((c) => c.gender !== 'female')
    expect(['boss-m1', 'dev-m1']).toContain(assignCharacter(session(ids[0], null, 'female'), noFemales, [])?.id)
  })

  it('is null without characters, and ignores its own session', () => {
    expect(assignCharacter(session(ids[0]), [], [])).toBeNull()
    const self = [use(ids[0], { id: 'boss-m1' }), use('b', { id: 'boss-f1' }), use('c', { id: 'dev-m1' })]
    const picked = assignCharacter(session(ids[0]), pool, self)
    expect(['boss-m1', 'dev-f1']).toContain(picked?.id)
    expect(picked?.hair).toBeNull()
  })
})

describe('dotLookOf with an auto assignment', () => {
  it('shows the saved assignment and its colors', () => {
    const character = { id: 'dev-c', hair: '#2a2522', top: '#f2f2f0', isAuto: true }
    expect(dotLookOf({ id: ids[0], role: null, character }, characters)).toEqual({ id: 'dev-c', hair: '#2a2522', top: '#f2f2f0' })
  })
})

describe('charactersInUse', () => {
  it('uses the saved look, else the hash pick, and drops sessions with no character', () => {
    const sessions = [
      { id: ids[0], role: 'lead', teamId: 't', character: { id: 'dev-a', hair: '#2a2522', top: null, isAuto: true } },
      { id: ids[1], role: null, teamId: null },
    ]
    expect(charactersInUse(sessions, characters)).toEqual([
      { sessionId: ids[0], teamId: 't', look: { id: 'dev-a', hair: '#2a2522', top: null } },
      { sessionId: ids[1], teamId: null, look: { id: pickDotCharacter(ids[1], characters), hair: null, top: null } },
    ])
    expect(charactersInUse(sessions, [])).toEqual([])
  })
})

describe('assistant character (chosen amy or pray)', () => {
  const atlas: DotCharacter[] = [
    { id: 'lead', pool: 'lead', gender: 'male' },
    { id: 'lead-suit', pool: 'lead', gender: 'female' },
    { id: 'member', pool: 'member', gender: 'female' },
  ]
  const withAmy: DotCharacter[] = [...atlas, { id: 'amy', pool: 'member', gender: 'female' }]
  const withPray: DotCharacter[] = [...atlas, { id: 'pray', pool: 'member', gender: 'female' }]
  const withBoth: DotCharacter[] = [...withAmy, { id: 'pray', pool: 'member', gender: 'female' }]

  it('reads the choice: amy by default and for unknown values, name and sheet follow it', () => {
    expect(assistantCharacterOf('pray')).toBe('pray')
    expect(assistantCharacterOf('amy')).toBe('amy')
    for (const value of [undefined, null, '', 'Pray', 'lead-suit', 3]) expect(assistantCharacterOf(value)).toBe('amy')
    expect(assistantNameOf('amy')).toBe('Amy')
    expect(assistantNameOf('pray')).toBe('Pray')
    expect(assistantSheetOf('amy')).toBe('office-amy-down')
    expect(assistantSheetOf('pray')).toBe('office-pray-down')
  })

  it('draws the chosen character, or the fallback until its sheet is read — whatever is saved and whatever the session ID', () => {
    for (const id of ['a1', 'b2', 'c3']) {
      const saved = { id: 'member', hair: '#e3b860', top: '#c83a3a' }
      const amy = { id, role: null, isAssistant: true, character: saved }
      const pray = { ...amy, assistantCharacter: 'pray' }
      expect(dotLookOf(amy, atlas)).toEqual({ id: ASSISTANT_FALLBACK_CHARACTER, hair: null, top: null })
      expect(dotLookOf(amy, withBoth)).toEqual({ id: 'amy', hair: null, top: null })
      expect(dotLookOf(amy, withPray)).toEqual({ id: ASSISTANT_FALLBACK_CHARACTER, hair: null, top: null })
      expect(dotLookOf(pray, withPray)).toEqual({ id: 'pray', hair: null, top: null })
      expect(dotLookOf(pray, withAmy)).toEqual({ id: ASSISTANT_FALLBACK_CHARACTER, hair: null, top: null })
      expect(dotLookOf({ ...amy, assistantCharacter: 'nobody' }, withBoth)?.id).toBe('amy')
    }
    expect(assistantLookOf([{ id: 'x', pool: 'member' }])).toEqual({ id: 'x', hair: null, top: null })
    expect(assistantLookOf([])).toBeNull()
  })

  it('adds amy and pray only from the dedicated sheets', () => {
    const amySheet: DotCharacter[] = [{ id: 'amy', pool: 'member', gender: 'female' }, { id: 'stray', pool: 'member' }]
    const praySheet: DotCharacter[] = [{ id: 'pray', pool: 'member', gender: 'female' }]
    expect(withAssistantCharacters(atlas, amySheet).map((c) => c.id)).toEqual(['lead', 'lead-suit', 'member', 'amy'])
    expect(withAssistantCharacters(atlas, praySheet).map((c) => c.id)).toEqual(['lead', 'lead-suit', 'member', 'pray'])
    expect(withAssistantCharacters(atlas, [...amySheet, ...praySheet]).map((c) => c.id)).toEqual(['lead', 'lead-suit', 'member', 'amy', 'pray'])
    expect(withAssistantCharacters(atlas, [])).toBe(atlas)
    expect(withAssistantCharacters(withAmy, amySheet)).toBe(withAmy)
    // 전용 판이 있어도 다른 세션의 해시 고르기는 그대로
    for (let index = 0; index < 50; index++) expect(pickDotCharacter(`s-${index}`, withBoth)).toBe(pickDotCharacter(`s-${index}`, atlas))
  })

  it('keeps amy and pray out of everyone else: candidates, hash picks, saved picks and auto assignment', () => {
    expect(poolOf(withBoth).map((c) => c.id)).toEqual(['lead', 'lead-suit', 'member'])
    expect(candidatesOf(withBoth, 'female').map((c) => c.id)).toEqual(['lead-suit', 'member'])
    for (let index = 0; index < 200; index++) {
      const id = `s-${index}`
      expect(['amy', 'pray']).not.toContain(pickDotCharacter(id, withBoth))
      for (const chosen of ['amy', 'pray']) expect(dotLookOf({ id, role: null, character: { id: chosen, hair: null, top: null } }, withBoth)?.id).not.toBe(chosen)
      expect(['amy', 'pray']).not.toContain(assignCharacter({ id, gender: null, teamId: null }, withBoth, [])?.id)
    }
  })

  it('counts the assistant as using its chosen character', () => {
    expect(charactersInUse([{ id: 'asst', role: null, teamId: null, isAssistant: true }], atlas)).toEqual([
      { sessionId: 'asst', teamId: null, look: { id: 'lead-suit', hair: null, top: null } },
    ])
    expect(charactersInUse([{ id: 'asst', role: null, teamId: null, isAssistant: true, assistantCharacter: 'pray' }], withBoth)).toEqual([
      { sessionId: 'asst', teamId: null, look: { id: 'pray', hair: null, top: null } },
    ])
  })
})
