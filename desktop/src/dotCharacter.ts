/**
 * 세션이 앉을 도트 인물 고르기 (순수). host/src/dotCharacter.ts(`@pray/host/dotCharacter`, 화면·서버 공용)의 hashOf·candidatesOf·
 * pickDotCharacter·dotLookOf 를 그대로 옮긴 것 — desktop 은 CommonJS 로 빌드해 dist 를 그대로 실행하므로 .ts 를 내보내는 host 패키지를
 * require 할 수 없다. 같은 결과인지 dotCharacter.test.ts 가 host 쪽과 맞춰 본다. 규칙을 고치면 같이 고친다
 */

/** 아틀라스 meta.jkCorp.characters 의 인물 하나. pool 은 아틀라스에 남은 옛 구분이고 고를 때 보지 않는다 */
export interface DotCharacter {
  id: string
  pool: 'lead' | 'member'
  gender?: 'male' | 'female'
}

/** 세션이 앉을 인물과 색 ('#rrggbb', null 이면 그 인물 기본색) */
export interface DotLook {
  id: string
  hair: string | null
  top: string | null
}

/** 세션 ID → 32비트 해시 (FNV-1a) */
export function hashOf(id: string): number {
  let hash = 2166136261
  for (const ch of id) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0
  return hash
}

/** 비서 전용 인물 ID(설정 창에서 고른다, 기본 amy)와 아틀라스에 없을 때의 대체 인물 */
export const ASSISTANT_CHARACTERS = ['amy', 'pray'] as const
export type AssistantCharacterId = (typeof ASSISTANT_CHARACTERS)[number]
export const DEFAULT_ASSISTANT_CHARACTER: AssistantCharacterId = 'amy'
export const ASSISTANT_FALLBACK_CHARACTER = 'lead-suit'

export function isAssistantCharacter(id: unknown): id is AssistantCharacterId {
  return typeof id === 'string' && (ASSISTANT_CHARACTERS as readonly string[]).includes(id)
}

/** 모르는 값·없음은 기본 amy */
export function assistantCharacterOf(value: unknown): AssistantCharacterId {
  return isAssistantCharacter(value) ? value : DEFAULT_ASSISTANT_CHARACTER
}

/** 비서 인물의 이름 */
export function assistantNameOf(character: AssistantCharacterId): string {
  return character === 'pray' ? 'Pray' : 'Amy'
}

/** 역할과 상관없이 전체(비서 전용 인물 제외). 성별이 있으면 같은 성별 — 없으면 성별 무시 */
export function candidatesOf(characters: DotCharacter[], gender: 'male' | 'female' | null = null): DotCharacter[] {
  const pool = characters.filter((character) => !isAssistantCharacter(character.id))
  const sameGender = gender ? pool.filter((character) => character.gender === gender) : []
  return sameGender.length > 0 ? sameGender : pool
}

/** 비서의 인물: 고른 인물(기본 amy) → 대체 인물 → 첫 인물, 색은 기본색 */
export function assistantLookOf(characters: DotCharacter[], character: AssistantCharacterId = DEFAULT_ASSISTANT_CHARACTER): DotLook | null {
  const id = [character, ASSISTANT_FALLBACK_CHARACTER].find((wanted) => characters.some((character) => character.id === wanted)) ?? characters[0]?.id
  return id ? { id, hair: null, top: null } : null
}

export function pickDotCharacter(sessionId: string, characters: DotCharacter[], gender: 'male' | 'female' | null = null): string | null {
  const candidates = candidatesOf(characters, gender)
  if (candidates.length === 0) return null
  return candidates[hashOf(sessionId) % candidates.length].id
}

/** 비서면 늘 assistantLookOf. 그 밖은 저장된 인물(아틀라스에 있고 비서 전용이 아닐 때만)과 그 색 → 없으면 세션 ID 해시로 고른 인물(색 없음). 인물이 없으면 null */
export function dotLookOf(
  session: { id: string; role: string | null; character?: DotLook | null; gender?: 'male' | 'female' | null; isAssistant?: boolean; assistantCharacter?: string | null },
  characters: DotCharacter[],
): DotLook | null {
  if (session.isAssistant) return assistantLookOf(characters, assistantCharacterOf(session.assistantCharacter))
  const saved = session.character
  if (saved && !isAssistantCharacter(saved.id) && characters.some((character) => character.id === saved.id)) return { id: saved.id, hair: saved.hair, top: saved.top }
  const id = pickDotCharacter(session.id, characters, session.gender ?? null)
  return id ? { id, hair: null, top: null } : null
}
