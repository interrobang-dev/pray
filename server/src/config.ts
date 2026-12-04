import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from '@pray/host/dataDir'
import { parseVoiceConfig, parseVoiceRemote, type VoiceConfig } from './voice.js'
import { parseServeListenerConfig, type ServeListenerConfig } from './serveListener.js'

export interface SmtpConfig {
  host: string
  port: number
  user: string
  pass: string
}

export interface Config {
  /** 서버 바인딩 주소. 기본 127.0.0.1 (로컬만). 원격 접속을 열려면 0.0.0.0 */
  bind: string
  /** 인증 코드를 받을 수 있는 메일 주소. 비어 있으면 원격 로그인 불가 */
  loginEmails: string[]
  smtp: SmtpConfig | null
  /** 음성 입력 whisper-server. 없거나 꼴이 틀리면 null (기능 없음) */
  voice: VoiceConfig | null
  /** 받아쓰기·PC 목소리를 넘길 다른 PC 의 Pray origin (`voice.remote`, voiceRemote.ts). 있으면 voice 는 null 이다 (이 PC 의 whisper·TTS 를 쓰지 않는다) */
  voiceRemote: string | null
  /** Tailscale serve 전용 리스너 (127.0.0.1:<port>, serveListener.ts). 없거나 꼴이 틀리면 null (열지 않는다) */
  tailscaleServe: ServeListenerConfig | null
}

export function readConfig(mainPort: number): Config {
  let parsed: Partial<Omit<Config, 'voice' | 'tailscaleServe'>> & { voice?: unknown; tailscaleServe?: unknown } = {}
  try {
    parsed = JSON.parse(readFileSync(join(dataDir(), 'config.json'), 'utf8'))
  } catch {
    // 파일 없음 → 로컬 전용 기본값
  }
  const tailscaleServe = parseServeListenerConfig(parsed.tailscaleServe, mainPort)
  if (parsed.tailscaleServe !== undefined && !tailscaleServe) {
    console.error(`config.json 의 tailscaleServe 꼴이 틀려 serve 리스너를 열지 않는다 (port 는 1~65535 정수이고 ${mainPort} 가 아니어야 한다)`)
  }
  const voiceRemote = parseVoiceRemote(parsed.voice)
  const rawRemote = (parsed.voice as { remote?: unknown } | undefined)?.remote
  if (rawRemote !== undefined && !voiceRemote) console.error('config.json 의 voice.remote 꼴이 틀려 쓰지 않는다 (http(s)://이름:포트 만)')
  const voice = parseVoiceConfig(parsed.voice)
  if (voiceRemote && voice) console.log(`config.json 의 voice 에 remote 와 whisperServer 가 둘 다 있어 remote(${voiceRemote})를 쓴다`)
  return {
    bind: parsed.bind ?? '127.0.0.1',
    loginEmails: (parsed.loginEmails ?? []).map((e) => e.toLowerCase()),
    smtp: parsed.smtp ?? null,
    voice: voiceRemote ? null : voice,
    voiceRemote,
    tailscaleServe,
  }
}
