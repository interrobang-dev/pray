import { preprocessTtsText, type TtsRequest } from './tts.js'

/** 이보다 긴 글은 담지 않는다 (글자 = 코드 포인트). 되풀이되는 앞말("네, 지금 바로 확인해 볼게요" 16자)은 넉넉히 들고, 되풀이되지 않는 답 문장은 대부분 빠진다 */
export const TTS_CACHE_MAX_CHARS = 30
export const TTS_CACHE_MAX_ENTRIES = 100
/** 10자 안팎 한 문장이 약 100KB */
export const TTS_CACHE_MAX_BYTES = 16 * 1024 * 1024

/**
 * 캐시 키. 담지 않을 긴 글이면 null. 글은 모델에 들어가는 꼴(preprocessTtsText)로 맞춘다 — 끝 마침표·공백만 다른 글은 소리가 바이트까지 같다.
 * 언어(ko)·디노이즈 단계·잡음 seed·모델 revision 은 코드에 고정이라 키에 없다. 요청마다 달라지게 바꾸면 여기에 더한다
 */
export function ttsCacheKey({ text, voice, speed }: TtsRequest): string | null {
  if ([...text].length > TTS_CACHE_MAX_CHARS) return null
  return JSON.stringify([voice, speed, preprocessTtsText(text)])
}

/** 짧은 글의 만든 소리를 메모리에만 담는다. 개수·바이트 상한을 넘으면 가장 오래 안 쓴 것부터 버린다 (Map 의 넣은 순서 = 쓴 순서) */
export class TtsCache {
  private readonly entries = new Map<string, Buffer>()
  private bytes = 0

  constructor(
    private readonly maxEntries = TTS_CACHE_MAX_ENTRIES,
    private readonly maxBytes = TTS_CACHE_MAX_BYTES,
  ) {}

  get(key: string): Buffer | undefined {
    const wav = this.entries.get(key)
    if (!wav) return undefined
    this.entries.delete(key)
    this.entries.set(key, wav)
    return wav
  }

  set(key: string, wav: Buffer): void {
    this.remove(key)
    this.entries.set(key, wav)
    this.bytes += wav.length
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break
      this.remove(oldest)
    }
  }

  private remove(key: string): void {
    this.bytes -= this.entries.get(key)?.length ?? 0
    this.entries.delete(key)
  }
}
