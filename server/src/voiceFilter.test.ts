import { describe, expect, it } from 'vitest'
import { cleanTranscript } from './voice.js'
import { inventedKind, isFiller, SPEECH_MIN_MS, THANKS_MIN_MS, transcribeSpeech } from './voiceFilter.js'

describe('isFiller', () => {
  it.each([
    '음', '음...', '으음.', '어.', '어어', '어, 음', '아', '에...', '흠', '흐음', '으', '하하', '하하하!', '아하하', '허허', '헤헤', '히히', '호호', 'ㅋㅋㅋ', 'ㅎㅎ',
    '음-음-음-음', 'Pfff', 'pff.', 'Uh', 'um...', 'Umm', 'hmm', 'Hm.', 'Mm', 'ah', 'Oh!', 'ha ha ha', 'Haha', 'hehe', 'Ugh', 'Shh', 'tsk tsk', 'Phew', 'huh?', 'Wow', '...', '♪', 'こんにちは',
  ])('막는다: %s', (text) => expect(isFiller(text)).toBe(true))
  it.each([
    '네', '네.', '넵', '예', '응', '응.', '으응', '아니', '아니요', '아뇨', '취소', '승인', '그래', '그래.', '좋아', '됐어', '오케이', '중지', '멈춰', '해', '해 줘', '어 그래', '음 네', '아 아니', '어, 취소',
    'npm test', 'npm', 'git push', 'push', 'pull', 'commit', 'build', 'stop', 'cancel', 'yes', 'Yes.', 'no', 'No', 'ok', 'OK.', 'okay', 'go', 'y', 'PR', 'ssh', 'css', 'html', 'mcp', 'mhm', 'uh-huh', 'Uh huh.',
    'Amy', 'Andrew', 'Opus', 'Lead', 'Pray', '3', '0.4.2', '오', '이', '둘', '하나', '하지 마', '어제', '아까 그거', '크게', '호스트', '에러', '어디', '음성', '아 yes', 'oh no',
  ])('통과: %s', (text) => expect(isFiller(text)).toBe(false))
})

describe('inventedKind', () => {
  it.each(['시청해주셔서 감사합니다.', '시청해 주셔서 감사합니다', '오늘도 시청해 주셔서 고맙습니다.', '한글자막 by 한글검수', '한글자막 : 한글자막 by 한글검수', '구독과 좋아요 부탁드립니다!', '다음 영상에서 만나요', 'MBC 뉴스 김성현입니다.', 'Thanks for watching!', 'Thank you for watching.'])(
    '끝인사: %s',
    (text) => expect(inventedKind(text)).toBe('outro'),
  )
  it.each(['감사합니다.', '고맙습니다', '감사합니다. 감사합니다.', 'Thank you.', '아멘'])('말 길이로 가른다: %s', (text) => expect(inventedKind(text)).toBe('thanks'))
  it.each(['네 감사합니다', '감사합니다 이제 커밋해 줘', '한글자막 파일 만들어 줘', '자막 고쳐 줘', '구독 버튼 고쳐 줘', '다음 영상에서 만나요 문구 빼 줘', '승인', ''])('그대로: %s', (text) =>
    expect(inventedKind(text)).toBeNull(),
  )
})

describe('transcribeSpeech', () => {
  /** speechMs = VAD 가 본 가장 긴 말 (null = VAD 를 못 씀) */
  function run(text: string | null, speechMs: number | null, more: { seconds?: number; isLive?: boolean } = {}) {
    const calls: string[] = []
    const whisper = {
      hasSpeech: async (_wav: Buffer, minMs: number) => {
        calls.push(`vad ${minMs}`)
        return speechMs === null ? null : speechMs >= minMs
      },
      transcribe: async () => {
        calls.push('받아쓰기')
        return text
      },
    }
    const result = transcribeSpeech(whisper, Buffer.alloc(0), { prompt: '', seconds: more.seconds ?? 2, isLive: more.isLive ?? true, clean: cleanTranscript })
    return result.then((value) => ({ value, calls }))
  }
  it('말이 없으면 받아쓰지 않는다', async () => {
    expect(await run('감사합니다.', 0)).toEqual({ value: { text: '', dropped: '말 없음' }, calls: [`vad ${SPEECH_MIN_MS}`] })
  })
  it('빠른 "네"(150ms)는 통과하고 VAD 는 한 번만', async () => {
    expect(await run(' 네.\n', 150)).toEqual({ value: { text: '네.', dropped: null }, calls: [`vad ${SPEECH_MIN_MS}`, '받아쓰기'] })
  })
  it('"감사합니다" 는 말이 짧으면 버리고 길면 남긴다', async () => {
    expect((await run('감사합니다.', 200)).value).toEqual({ text: '', dropped: '지어낸 문구' })
    const real = await run('감사합니다.', 500)
    expect(real.value).toEqual({ text: '감사합니다.', dropped: null })
    expect(real.calls).toContain(`vad ${THANKS_MIN_MS}`)
  })
  it('끝인사는 말 길이와 상관없이 버리되 긴 녹음은 그대로', async () => {
    expect((await run('시청해주셔서 감사합니다.', 900)).value?.dropped).toBe('지어낸 문구')
    expect((await run('시청해주셔서 감사합니다.', 900, { seconds: 12 })).value?.dropped).toBeNull()
  })
  it('VAD 를 못 쓰면 받아쓰고 "감사합니다" 도 남긴다', async () => {
    expect((await run('감사합니다.', null)).value).toEqual({ text: '감사합니다.', dropped: null })
  })
  it('추임새는 Live 만 버린다', async () => {
    expect((await run('음...', 200)).value).toEqual({ text: '', dropped: '추임새' })
    expect((await run('음...', 200, { isLive: false })).value).toEqual({ text: '음...', dropped: null })
  })
  it('빈 글은 버린 이유 없이 빈 글, 끊긴 요청은 null', async () => {
    expect((await run('[음악]', 200)).value).toEqual({ text: '', dropped: null })
    expect((await run(null, 200)).value).toBeNull()
  })
})
