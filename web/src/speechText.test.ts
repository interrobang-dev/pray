import { describe, expect, it } from 'vitest'
import { onDeviceKoreanVoices, pcSpeechChunks, pickSpeechVoice, speakableText, speechChunks, speechErrorText } from './speechText'

describe('speakableText', () => {
  it('강조·제목·목록·인용 기호를 뗀다', () => {
    expect(speakableText('## 요약\n- **Andrew** 는 _작업 중_ 입니다.\n1. 커밋 끝\n> 인용')).toBe('요약\nAndrew 는 작업 중 입니다.\n커밋 끝\n인용')
  })

  it('코드 블록은 통째로 뺀다 (닫히지 않은 것도)', () => {
    expect(speakableText('빌드했습니다.\n```ts\nconst a = 1\n```\n끝났습니다.')).toBe('빌드했습니다.\n끝났습니다.')
    expect(speakableText('보세요.\n```\nnpm test')).toBe('보세요.')
  })

  it('표 줄은 뺀다', () => {
    expect(speakableText('결과입니다.\n| 이름 | 상태 |\n|---|---|\n| A | 끝 |\n다음입니다.')).toBe('결과입니다.\n다음입니다.')
  })

  it('URL·그림은 빼고 링크는 글자만', () => {
    expect(speakableText('자세한 것은 [설계 문서](https://example.com/a) 와 https://example.com/b 를 보세요. ![x](a.png)')).toBe('자세한 것은 설계 문서 와 를 보세요.')
  })

  it('짧은 인라인 코드는 읽고 긴 것은 뺀다', () => {
    expect(speakableText('`npm test` 를 돌렸고 `' + 'x'.repeat(40) + '` 는 길다')).toBe('npm test 를 돌렸고 는 길다')
  })

  it('긴 경로는 마지막 이름만', () => {
    expect(speakableText('C:\\workspace\\pray\\web\\src\\Chat.tsx 와 web/src/App.tsx, ~/x/y/z.md 를 고쳤다')).toBe('Chat.tsx 와 App.tsx, z.md 를 고쳤다')
  })

  it('HTML 태그와 가로줄을 빼고, 글자 없는 줄은 버린다', () => {
    expect(speakableText('<b>안녕</b>\n---\n***\n…\n좋아요')).toBe('안녕\n좋아요')
  })

  it('읽을 것이 없으면 빈 글', () => {
    expect(speakableText('```\ncode\n```')).toBe('')
    expect(speakableText('')).toBe('')
  })
})

describe('pcSpeechChunks', () => {
  it('문장 하나씩 (모으지 않는다), 글자 없는 조각은 뺀다', () => {
    expect(pcSpeechChunks('네. 확인했습니다!\n커밋 24개 — 끝\n...')).toEqual(['네.', '확인했습니다!', '커밋 24개 — 끝'])
  })
  it('120자 넘는 문장은 공백에서 자른다', () => {
    const long = `${'가나다라 '.repeat(40).trim()}.`
    const chunks = pcSpeechChunks(long)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(120)
    expect(chunks.join(' ')).toBe(long)
  })
})

describe('speechChunks', () => {
  it('문장 끝·줄바꿈에서 나눠 max 안으로 모은다', () => {
    expect(speechChunks('하나입니다. 둘입니다.\n셋', 100)).toEqual(['하나입니다. 둘입니다. 셋'])
    expect(speechChunks('하나입니다. 둘입니다. 셋입니다.', 12)).toEqual(['하나입니다. 둘입니다.', '셋입니다.'])
  })

  it('긴 문장은 공백·쉼표에서 자른다', () => {
    const chunks = speechChunks('가나다 '.repeat(50).trim(), 40)
    expect(chunks.every((chunk) => chunk.length <= 40)).toBe(true)
    expect(chunks.join(' ')).toBe('가나다 '.repeat(50).trim())
  })

  it('공백 없는 긴 글은 max 에서 자른다', () => {
    expect(speechChunks('a'.repeat(25), 10)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)])
  })

  it('빈 글은 빈 목록', () => {
    expect(speechChunks('  \n ')).toEqual([])
  })
})

describe('pickSpeechVoice', () => {
  const voice = (name: string, lang: string, localService: boolean, isDefault = false) => ({ name, lang, localService, default: isDefault })

  it('기기 내장 한국어만 고른다 (클라우드 음성 제외)', () => {
    const voices = [voice('Google 한국의', 'ko-KR', false), voice('Microsoft Heami', 'ko-KR', true), voice('Microsoft David', 'en-US', true, true)]
    expect(pickSpeechVoice(voices)?.name).toBe('Microsoft Heami')
  })

  it('기본 음성이 한국어 내장이면 그것', () => {
    expect(pickSpeechVoice([voice('A', 'ko_KR', true), voice('B', 'ko-KR', true, true)])?.name).toBe('B')
  })

  it('없으면 null (ko 로 시작하는 다른 말 꼴도 아님)', () => {
    expect(pickSpeechVoice([voice('Google 한국의', 'ko-KR', false), voice('X', 'kok-IN', true)])).toBeNull()
    expect(pickSpeechVoice([])).toBeNull()
  })

  it('고를 수 있는 목록 = 기기 내장 한국어 음성 (차례 그대로)', () => {
    const voices = [voice('Google 한국의', 'ko-KR', false), voice('Heami', 'ko-KR', true), voice('Zira', 'en-US', true), voice('SunHi', 'ko_KR', true)]
    expect(onDeviceKoreanVoices(voices).map((item) => item.name)).toEqual(['Heami', 'SunHi'])
  })

  it('고른 음성이 목록에 있으면 그것', () => {
    const voices = [voice('Heami', 'ko-KR', true, true), voice('SunHi', 'ko-KR', true)]
    expect(pickSpeechVoice(voices, 'SunHi')?.name).toBe('SunHi')
  })

  it('고른 음성이 없어졌거나 클라우드 음성이면 Auto (기본·처음 것)', () => {
    const voices = [voice('Google 한국의', 'ko-KR', false), voice('Heami', 'ko-KR', true)]
    expect(pickSpeechVoice(voices, 'SunHi')?.name).toBe('Heami')
    expect(pickSpeechVoice(voices, 'Google 한국의')?.name).toBe('Heami')
    expect(pickSpeechVoice(voices, null)?.name).toBe('Heami')
    expect(pickSpeechVoice([voice('Google 한국의', 'ko-KR', false)], 'Google 한국의')).toBeNull()
  })
})

describe('speechErrorText', () => {
  it('Web Speech 오류 코드를 화면 이유로', () => {
    expect(speechErrorText('not-allowed')).toBe('Audio is blocked by the browser')
    expect(speechErrorText('audio-busy')).toBe('The speaker is busy or missing')
    expect(speechErrorText('voice-unavailable')).toBe('The device voice failed')
    expect(speechErrorText('weird')).toBe("Couldn't read aloud (weird)")
  })
})
