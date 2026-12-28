import { describe, expect, it } from 'vitest'
import { TTS_CACHE_MAX_CHARS, TtsCache, ttsCacheKey } from './ttsCache.js'

const request = { text: '네, 확인해 볼게요', voice: 'F1' as const, speed: 0.85 }

describe('ttsCacheKey', () => {
  it('목소리·속도·글이 다르면 다른 키', () => {
    const keys = [request, { ...request, voice: 'M2' as const }, { ...request, speed: 0.95 }, { ...request, text: '네, 준비할게요' }, { ...request, text: '네, 확인해 볼게요?' }].map(ttsCacheKey)
    expect(new Set(keys).size).toBe(5)
  })

  it('모델에 같은 글로 들어가면(끝 마침표·공백) 같은 키', () => {
    expect(ttsCacheKey({ ...request, text: '네,  확인해 볼게요.' })).toBe(ttsCacheKey(request))
  })

  it('긴 글은 담지 않는다 (글자 = 코드 포인트)', () => {
    expect(ttsCacheKey({ ...request, text: '가'.repeat(TTS_CACHE_MAX_CHARS) })).not.toBeNull()
    expect(ttsCacheKey({ ...request, text: '가'.repeat(TTS_CACHE_MAX_CHARS + 1) })).toBeNull()
  })
})

describe('TtsCache', () => {
  it('개수를 넘으면 가장 오래 안 쓴 것부터 버린다', () => {
    const cache = new TtsCache(2, 1000)
    cache.set('a', Buffer.alloc(1))
    cache.set('b', Buffer.alloc(1))
    cache.get('a')
    cache.set('c', Buffer.alloc(1))
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('a')).toBeDefined()
    expect(cache.get('c')).toBeDefined()
  })

  it('바이트를 넘으면 들어갈 때까지 버린다. 같은 키를 다시 넣어도 두 번 세지 않는다', () => {
    const cache = new TtsCache(10, 100)
    cache.set('a', Buffer.alloc(40))
    cache.set('a', Buffer.alloc(40))
    cache.set('b', Buffer.alloc(40))
    expect(cache.get('a')).toBeDefined()
    cache.set('c', Buffer.alloc(90))
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('b')).toBeUndefined()
    expect(cache.get('c')).toBeDefined()
  })

  it('혼자서 상한보다 크면 남지 않는다', () => {
    const cache = new TtsCache(10, 100)
    cache.set('a', Buffer.alloc(101))
    expect(cache.get('a')).toBeUndefined()
  })
})
