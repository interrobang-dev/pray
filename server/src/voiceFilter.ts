import type { WhisperServer } from './whisperServer.js'

/**
 * 받아쓰기에서 버릴 것 고르기: 사람 말이 없는 소리(Silero VAD), whisper 가 지어낸 문구, 뜻 없는 추임새(Live 자동 보내기만).
 * 받아쓰기 자체는 늘 원본 소리로 한다. 기준값의 근거 → .claude/rules/voice.md "버리는 것"
 */

/** 이만큼 이어진 말이 있으면 말이 있다. 빠른 "네"·"예"는 VAD 가 본 길이가 150ms 뿐이라 기본값 250 을 쓰면 버려진다 */
export const SPEECH_MIN_MS = 100
/** "감사합니다" 처럼 진짜로도 하는 말은 이만큼 이어진 말이 없을 때만 지어낸 것으로 본다 (실측: 빠르게 말한 "감사합니다" 500ms) */
export const THANKS_MIN_MS = 400
/** 지어낸 문구는 이보다 짧은 소리에서만 버린다 */
export const INVENTED_MAX_SECONDS = 10

/** 비교용: 소문자, 글자·숫자만 */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/** 방송·영상 끝인사 (비서·세션에게 할 일이 없는 말). 글 전체가 이것일 때만 */
const OUTRO =
  /^(?:(?:오늘도|끝까지|지금까지)?(?:영상을?)?시청해?주셔서(?:감사합니다|고맙습니다)|구독과?좋아요(?:알림설정)?(?:까지)?(?:부탁드립니다|부탁드려요|눌러주세요)|다음(?:영상|시간)에서?(?:만나요|뵙겠습니다|봬요)|(?:한글자막)+(?:제공)?(?:by.{0,20})?|자막(?:제공)?by.{0,20}|mbc뉴스.{0,10}입니다|thank(?:s|you)(?:somuch)?forwatching)$/
/** 진짜로도 하는 말 (THANKS_MIN_MS 로 가른다) */
const THANKS = /^(?:(?:감사합니다|고맙습니다|아멘)+|(?:thankyou)+)$/

/** whisper 가 소음에 잘 지어내는 문구인지. outro = 늘 지어낸 것, thanks = 말 길이로 가를 것 */
export function inventedKind(text: string): 'outro' | 'thanks' | null {
  const said = squash(text)
  if (OUTRO.test(said)) return 'outro'
  return THANKS.test(said) ? 'thanks' : null
}

/** 한글 추임새·웃음 소리만으로 된 글. "응"·"네"·"예"·"그래"·"오"(숫자)는 넣지 않는다 */
const KOREAN_FILLER = /^(?:으음|흐음|[음흠으어아에하허헤히호흐크ㅋㅎㅠㅜ])+$/
/** 영어 감탄사. "mhm"·"uh-huh"(그렇다)·낱말로 된 대답·명령은 넣지 않는다 */
const LATIN_FILLER = /^(?:u+h+|u+h*m+|e+r+m*|a+h+|o+h+|e+h+|h+m+|m{2,}|(?:ha){1,}h?|(?:he){2,}h?|p+f+t*|p+h+e+w+|u+g+h+|h+u+h+|s+h{2,}|t+s+k+|p+s+t+|a+r+g+h+|a+w+|o+o+p+s+|w+o+w+)$/

/** 뜻 없는 소리만인지 (Live 가 비서에게 보내지 않는다). 짧은 대답·명령이 한 낱말이라도 섞이면 false */
export function isFiller(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu)
  if (!words) return true
  if (/^uh[\s-]*huh\W*$/i.test(text.trim())) return false
  // 한글·영문·숫자가 하나도 없는 짧은 글 (소음을 다른 나라 말로 적은 것)
  if (!/[가-힣ㄱ-ㅎㅏ-ㅣa-z0-9]/i.test(text)) return words.join('').length <= 10
  return words.every((word) => KOREAN_FILLER.test(word) || LATIN_FILLER.test(word))
}

export type DropReason = '말 없음' | '지어낸 문구' | '추임새'

/**
 * 말이 있는지 보고 받아쓴 뒤 버릴 글을 거른다. 버렸으면 text 가 빈 글이고 dropped 가 이유. 끊긴 요청이면 null.
 * VAD 를 쓸 수 없으면(null) 말이 있는 것으로 본다
 */
export async function transcribeSpeech(
  whisper: Pick<WhisperServer, 'transcribe' | 'hasSpeech'>,
  wav: Buffer,
  options: { prompt: string; seconds: number; isLive: boolean; clean: (text: string) => string; isCancelled?: () => boolean },
): Promise<{ text: string; dropped: DropReason | null } | null> {
  const { prompt, seconds, isLive, clean, isCancelled } = options
  const drop = (dropped: DropReason) => ({ text: '', dropped })
  if ((await whisper.hasSpeech(wav, SPEECH_MIN_MS, isCancelled)) === false) return drop('말 없음')
  const raw = await whisper.transcribe(wav, prompt, isCancelled)
  if (raw === null) return null
  const text = clean(raw)
  const invented = seconds <= INVENTED_MAX_SECONDS ? inventedKind(text) : null
  if (invented === 'outro') return drop('지어낸 문구')
  if (invented === 'thanks' && (await whisper.hasSpeech(wav, THANKS_MIN_MS, isCancelled)) === false) return drop('지어낸 문구')
  if (isLive && text && isFiller(text)) return drop('추임새')
  return { text, dropped: null }
}
