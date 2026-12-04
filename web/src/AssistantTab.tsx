import { useEffect, useState } from 'react'
import {
  ASSISTANT_CHARACTERS,
  ASSISTANT_FALLBACK_CHARACTER,
  DEFAULT_ASSISTANT_CHARACTER,
  assistantNameOf,
  type AssistantCharacterId,
} from '@pray/host/dotCharacter'
import { assistantAtlasOf, headImageUrl, loadHeadArt } from './characterArt'
import { VoiceTab } from './VoiceTab'

/** 칩마다 머리 그림 data URL. 전용 판이 없으면(지금 Amy) 본 판의 lead-suit — 사무실·목록이 그리는 대체 인물과 같다. 둘 다 못 읽으면 null */
async function chipImageOf(character: AssistantCharacterId): Promise<string | null> {
  try {
    return headImageUrl(await loadHeadArt(assistantAtlasOf(character).down), { id: character, hair: null, top: null })
  } catch {
    try {
      return headImageUrl(await loadHeadArt(), { id: ASSISTANT_FALLBACK_CHARACTER, hair: null, top: null })
    } catch {
      return null
    }
  }
}

/**
 * 설정 창 Assistant 탭: 위 Character(비서 인물 Amy·Pray 칩, 고르면 바로 PUT /api/assistant/character — 이름도 따라 바뀐다),
 * 아래 Voice(VoiceTab 내용, 헤더 Live 버튼이 보이는 때만 — hasVoice). 고른 값은 서버 hq.json 이라 모든 기기가 같다.
 * 보이는 값은 고른 직후 그 값, 서버 snapshot 이 오면 그 값을 따른다
 */
export function AssistantTab({ assistantCharacter, hasVoice, isLiveOn }: { assistantCharacter: AssistantCharacterId | null; hasVoice: boolean; isLiveOn: boolean }) {
  const saved = assistantCharacter ?? DEFAULT_ASSISTANT_CHARACTER
  const [chosen, setChosen] = useState<AssistantCharacterId>(saved)
  const [error, setError] = useState<string | null>(null)
  const [images, setImages] = useState<Partial<Record<AssistantCharacterId, string | null>>>({})

  useEffect(() => setChosen(saved), [saved])

  useEffect(() => {
    let isCurrent = true
    for (const character of ASSISTANT_CHARACTERS) {
      void chipImageOf(character).then((url) => {
        if (isCurrent) setImages((previous) => ({ ...previous, [character]: url }))
      })
    }
    return () => {
      isCurrent = false
    }
  }, [])

  const choose = async (character: AssistantCharacterId) => {
    if (character === chosen) return
    const before = chosen
    setChosen(character)
    setError(null)
    try {
      const response = await fetch('/api/assistant/character', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character }),
      })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null
        throw new Error(body?.message ?? `HTTP ${response.status}`)
      }
    } catch (caught) {
      setChosen(before)
      setError(`Couldn't change the assistant: ${caught instanceof Error ? caught.message : String(caught)}`)
    }
  }

  return (
    <div className="appearance-scroll">
      <h3 className="appearance-group-title" id="assistant-character-label">
        Character
      </h3>
      <section className="appearance-section">
        <div className="assistant-characters" role="radiogroup" aria-labelledby="assistant-character-label">
          {ASSISTANT_CHARACTERS.map((character) => {
            const url = images[character]
            const name = assistantNameOf(character)
            return (
              <button
                key={character}
                type="button"
                role="radio"
                aria-checked={chosen === character}
                className={`palette-chip assistant-character${chosen === character ? ' is-selected' : ''}`}
                onClick={() => void choose(character)}
              >
                <span className="assistant-character-head" style={url ? { backgroundImage: `url(${url})` } : undefined} aria-hidden="true" />
                <span className="assistant-character-name">
                  {name}
                  {character === DEFAULT_ASSISTANT_CHARACTER && <span className="assistant-character-note"> · Default</span>}
                </span>
              </button>
            )
          })}
        </div>
        {error && (
          <span className="voice-test-error" role="alert">
            {error}
          </span>
        )}
      </section>
      {hasVoice && (
        <>
          <h3 className="appearance-group-title">Voice</h3>
          <VoiceTab isLiveOn={isLiveOn} />
        </>
      )}
    </div>
  )
}
