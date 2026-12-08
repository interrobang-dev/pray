import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { getArg } from '@pray/host/runtime'

/**
 * Claude Code 업데이트 알림: 근무 중인 세션의 claude 버전(pid 기록 version)이 이 PC 에 설치된 버전보다 낮으면 세션 목록에 싣는다.
 * 설치된 버전 = 호스트가 띄우는 것과 같은 명령(`--claude` → PRAY_CLAUDE → PATH 의 claude.exe)의 `--version`.
 * 명령 파일의 경로·크기·수정 시각이 바뀔 때만 다시 묻고(1분마다 stat), 요청은 캐시만 읽는다
 */

export interface ClaudeUpdate {
  /** 이 세션 프로세스의 버전 (pid 기록) */
  runningVersion: string
  /** 다시 띄우면 쓰일 버전 */
  installedVersion: string
}

/** "2.1.339"·"2.1.339 (Claude Code)" → [2, 1, 339]. 앞이 x.y.z 가 아니면 null */
export function parseVersion(text: string): [number, number, number] | null {
  const match = /^\s*(\d+)\.(\d+)\.(\d+)(?![\d.])/.exec(text)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** 둘 다 읽히고 running 이 installed 보다 낮을 때만. 모르면 null (표시하지 않는다) */
export function claudeUpdateOf(running: string | null, installed: string | null): ClaudeUpdate | null {
  if (running === null || installed === null) return null
  const a = parseVersion(running)
  const b = parseVersion(installed)
  if (!a || !b) return null
  for (let i = 0; i < 3; i++) {
    if (a[i] < b[i]) return { runningVersion: a.join('.'), installedVersion: b.join('.') }
    if (a[i] > b[i]) return null
  }
  return null
}

const CLAUDE_COMMAND = getArg('claude') ?? process.env.PRAY_CLAUDE ?? 'claude.exe'
const CHECK_INTERVAL_MS = 60_000

let installed: string | null = null
let checkedKey: string | null = null
let checkedAt = 0
let isChecking = false

/** 명령이 경로면 그대로, 이름이면 PATH 에서 처음 있는 파일. 없으면 null */
async function resolveCommand(command: string): Promise<string | null> {
  const candidates = isAbsolute(command) || /[\\/]/.test(command)
    ? [command]
    : (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((dir) => join(dir, command))
  for (const candidate of candidates) {
    try {
      if ((await stat(candidate)).isFile()) return candidate
    } catch {
      continue
    }
  }
  return null
}

/** 중첩 실행으로 보지 않게 ptyPool 처럼 CLAUDECODE·CLAUDE_* 를 지운 env */
function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_')) delete env[key]
  }
  return env
}

function runVersion(file: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, ['--version'], { timeout: 10_000, windowsHide: true, env: childEnv() }, (error, stdout) => {
      if (error) return resolve(null)
      const version = parseVersion(String(stdout))
      resolve(version ? version.join('.') : null)
    })
  })
}

async function refresh(): Promise<void> {
  const file = await resolveCommand(CLAUDE_COMMAND)
  if (!file) {
    installed = null
    checkedKey = null
    return
  }
  const info = await stat(file)
  const key = `${file}|${info.size}|${info.mtimeMs}`
  if (key === checkedKey) return
  installed = await runVersion(file)
  checkedKey = key
}

/** 지금 아는 설치 버전 (모르면 null). 1분이 지났으면 뒤에서 다시 확인한다 — 이 호출은 기다리지 않는다 */
export function installedClaudeVersion(): string | null {
  const now = Date.now()
  if (!isChecking && now - checkedAt >= CHECK_INTERVAL_MS) {
    isChecking = true
    checkedAt = now
    refresh()
      .catch(() => {
        installed = null
        checkedKey = null
      })
      .finally(() => {
        isChecking = false
      })
  }
  return installed
}
