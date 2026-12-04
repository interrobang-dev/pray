import { describe, expect, it } from 'vitest'
import { buildVoicePrompt, cleanTranscript, DEFAULT_WHISPER_PORT, onDutyVoiceWords, parseVoiceConfig, parseVoiceRemote, VOICE_FIXED_WORDS, wavPcmBytes } from './voice.js'

/** 16kHz mono 16bit wav (화면 web/src/voice.ts 의 encodeWav 와 같은 44바이트 머리). extra = fmt 와 data 사이에 끼울 chunk */
function makeWav(samples: number, opts: { rate?: number; channels?: number; bits?: number; format?: number; extra?: Buffer } = {}): Buffer {
  const { rate = 16000, channels = 1, bits = 16, format = 1, extra = Buffer.alloc(0) } = opts
  const dataBytes = samples * 2
  const header = Buffer.alloc(36)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + extra.length + dataBytes, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(format, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * channels * (bits / 8), 28)
  header.writeUInt16LE(channels * (bits / 8), 32)
  header.writeUInt16LE(bits, 34)
  const dataHead = Buffer.alloc(8)
  dataHead.write('data', 0, 'ascii')
  dataHead.writeUInt32LE(dataBytes, 4)
  return Buffer.concat([header, extra, dataHead, Buffer.alloc(dataBytes)])
}

describe('parseVoiceConfig', () => {
  it('두 경로가 있으면 켜고 port 를 빼면 8178', () => {
    expect(parseVoiceConfig({ whisperServer: ' C:/w/whisper-server.exe ', model: 'C:/m.bin' })).toEqual({
      whisperServer: 'C:/w/whisper-server.exe',
      model: 'C:/m.bin',
      port: DEFAULT_WHISPER_PORT,
    })
    expect(parseVoiceConfig({ whisperServer: 'a', model: 'b', port: 9000 })?.port).toBe(9000)
  })
  it('없거나 꼴이 틀리면 null', () => {
    expect(parseVoiceConfig(undefined)).toBeNull()
    expect(parseVoiceConfig('x')).toBeNull()
    expect(parseVoiceConfig({ whisperServer: 'a' })).toBeNull()
    expect(parseVoiceConfig({ whisperServer: ' ', model: 'b' })).toBeNull()
    expect(parseVoiceConfig({ whisperServer: 'a', model: 'b', port: '8178' })).toBeNull()
    expect(parseVoiceConfig({ whisperServer: 'a', model: 'b', port: 0 })).toBeNull()
    expect(parseVoiceConfig({ whisperServer: 'a', model: 'b', port: 1.5 })).toBeNull()
  })
})

describe('wavPcmBytes', () => {
  it('16kHz mono 16bit PCM 이면 data 바이트 수', () => {
    expect(wavPcmBytes(makeWav(16000))).toBe(32000)
  })
  it('fmt 와 data 사이에 다른 chunk 가 있어도 된다 (홀수 크기는 한 바이트 채움)', () => {
    const list = Buffer.concat([Buffer.from('LIST', 'ascii'), Buffer.from([3, 0, 0, 0]), Buffer.from([1, 2, 3, 0])])
    expect(wavPcmBytes(makeWav(100, { extra: list }))).toBe(200)
  })
  it('다른 꼴은 null', () => {
    expect(wavPcmBytes(makeWav(10, { rate: 44100 }))).toBeNull()
    expect(wavPcmBytes(makeWav(10, { channels: 2 }))).toBeNull()
    expect(wavPcmBytes(makeWav(10, { bits: 8 }))).toBeNull()
    expect(wavPcmBytes(makeWav(10, { format: 3 }))).toBeNull()
    expect(wavPcmBytes(Buffer.from('hello world, not a wav'))).toBeNull()
    expect(wavPcmBytes(Buffer.alloc(0))).toBeNull()
  })
  it('data 길이가 파일보다 크면 파일 끝까지', () => {
    const wav = makeWav(100)
    wav.writeUInt32LE(0xffffffff, 40)
    expect(wavPcmBytes(wav)).toBe(200)
  })
})

describe('buildVoicePrompt', () => {
  it('세션 이름·역할·팀·파트 다음에 고정 낱말', () => {
    const prompt = buildVoicePrompt({ sessionName: 'Andrew', position: 'FE', teamName: 'pray', partName: 'Android' })
    // 팀 이름 'pray' 는 고정 낱말 'Pray' 와 같아(대소문자 무시) 한 번만
    expect(prompt.startsWith('Andrew, FE, pray, Android, Amy, 팀원')).toBe(true)
    expect(prompt).not.toContain(', Pray,')
  })
  it('빈 칸은 빼고 고정 낱말만', () => {
    expect(buildVoicePrompt({ sessionName: null, position: '  ', teamName: null, partName: null })).toBe(VOICE_FIXED_WORDS.join(', '))
  })
  it('400자를 넘지 않는다', () => {
    const prompt = buildVoicePrompt({ sessionName: 'x'.repeat(390), position: null, teamName: null, partName: null })
    expect(prompt.length).toBeLessThanOrEqual(400)
    expect(prompt.startsWith('x'.repeat(390))).toBe(true)
  })
})

describe('onDutyVoiceWords', () => {
  it('이름 → 팀 → 역할 순, 빈 것은 뺀다', () => {
    const words = onDutyVoiceWords([
      { name: 'Andrew', position: 'FE', teamName: 'pray' },
      { name: 'Jisoo', position: null, teamName: 'shop' },
      { name: null, position: 'Lead', teamName: null },
    ])
    expect(words).toEqual(['Andrew', 'Jisoo', 'pray', 'shop', 'FE', 'Lead'])
  })
  it('비서 힌트: 비서 자신 다음에 근무 중 세션 낱말, 같은 낱말은 한 번, 고정 낱말은 뒤', () => {
    const prompt = buildVoicePrompt({
      sessionName: 'Assistant',
      position: 'Asst',
      teamName: null,
      partName: null,
      extraWords: onDutyVoiceWords([
        { name: 'Andrew', position: 'Dev', teamName: 'pray' },
        { name: 'Mina', position: 'Dev', teamName: 'pray' },
      ]),
    })
    expect(prompt.startsWith('Assistant, Asst, Andrew, Mina, pray, Dev, Amy, 팀원')).toBe(true)
  })
  it('많으면 400자에서 잘려 고정 낱말이 빠질 수 있다', () => {
    const many = Array.from({ length: 80 }, (_, index) => ({ name: `Member${index}`, position: null, teamName: null }))
    const prompt = buildVoicePrompt({ sessionName: null, position: null, teamName: null, partName: null, extraWords: onDutyVoiceWords(many) })
    expect(prompt.length).toBeLessThanOrEqual(400)
    expect(prompt.startsWith('Member0, Member1')).toBe(true)
  })
})

describe('cleanTranscript', () => {
  it('앞뒤 공백·줄바꿈을 정리한다', () => {
    expect(cleanTranscript(' 커밋 푸시\n 빌드 \n')).toBe('커밋 푸시 빌드')
  })
  it('대괄호 표시만이면 빈 글', () => {
    expect(cleanTranscript(' [BLANK_AUDIO]\n')).toBe('')
    expect(cleanTranscript('[음악] 승인 [BLANK_AUDIO]')).toBe('승인')
  })
})

describe('parseVoiceRemote', () => {
  it('http(s) 주소를 origin 으로 (끝 슬래시를 뗀다)', () => {
    expect(parseVoiceRemote({ remote: 'http://1-home:4710' })).toBe('http://1-home:4710')
    expect(parseVoiceRemote({ remote: ' http://1-home:4710/ ' })).toBe('http://1-home:4710')
    expect(parseVoiceRemote({ remote: 'http://1-HOME:4710//' })).toBe('http://1-home:4710')
    expect(parseVoiceRemote({ remote: 'https://1-home.tail.ts.net' })).toBe('https://1-home.tail.ts.net')
    expect(parseVoiceRemote({ remote: 'http://100.64.0.1:4710' })).toBe('http://100.64.0.1:4710')
  })

  it('없거나 꼴이 틀리면 null', () => {
    expect(parseVoiceRemote(undefined)).toBeNull()
    expect(parseVoiceRemote({ whisperServer: 'a', model: 'b' })).toBeNull()
    expect(parseVoiceRemote({ remote: '' })).toBeNull()
    expect(parseVoiceRemote({ remote: 4710 })).toBeNull()
    expect(parseVoiceRemote({ remote: '1-home:4710' })).toBeNull()
    expect(parseVoiceRemote({ remote: 'ftp://1-home' })).toBeNull()
    expect(parseVoiceRemote({ remote: 'http://u:p@1-home:4710' })).toBeNull()
    expect(parseVoiceRemote({ remote: 'http://1-home:4710/api' })).toBeNull()
    expect(parseVoiceRemote({ remote: 'http://1-home:4710/?a=1' })).toBeNull()
  })
})
