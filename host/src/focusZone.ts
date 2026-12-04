import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeCwd } from './team.js'

/**
 * Focus Zone 전용 폴더 `<설정 폴더>/focus`. 화면의 Focus Zone 에서 새로 만드는 세션은 늘 이 아래 새 하위 폴더에서 뜨고,
 * 이 아래(자신 포함)의 웹 세션은 끝나면 퇴근 기록 없이 버린다 (쓰고 버리는 임시 세션)
 */
export const FOCUS_DIR_NAME = 'focus'

export function focusDirOf(dataDir: string): string {
  return join(dataDir, FOCUS_DIR_NAME)
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** 하위 폴더 이름: 이 PC 시각 `YYYY-MM-DD-HHmm-<꼬리>` (이름순 = 시각순, 같은 분은 꼬리로 가른다) */
export function focusFolderName(now: Date, tail: string): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}-${tail}`
}

/** cwd 가 focus 폴더 자신이거나 그 아래인지 (`normalizeCwd` 비교 — 대소문자·구분자·끝 슬래시 무시) */
export function isInFocusDir(cwd: string, focusDir: string): boolean {
  if (!cwd) return false
  const key = normalizeCwd(cwd)
  const root = normalizeCwd(focusDir)
  return key === root || key.startsWith(`${root}/`)
}

const CREATE_ATTEMPTS = 5

/** focus 폴더(없으면 만든다) 아래 새 하위 폴더를 만들어 그 경로를 준다. 이미 있는 이름이면 꼬리를 바꿔 다시 (덮어 쓰지 않는다). 실패는 던진다 */
export function createFocusFolder(focusDir: string, now = new Date(), tailOf = (): string => randomBytes(2).toString('hex')): string {
  mkdirSync(focusDir, { recursive: true })
  for (let attempt = 1; ; attempt++) {
    const dir = join(focusDir, focusFolderName(now, tailOf()))
    try {
      mkdirSync(dir)
      return dir
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt >= CREATE_ATTEMPTS) throw error
    }
  }
}
