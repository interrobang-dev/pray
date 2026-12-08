/**
 * 각 PC 의 Pray 버전·받아 둔 업데이트 (`GET /api/machines` 의 appVersion, `/api/auth/me` 의 appVersion).
 * 서버(만들기·다른 PC 응답 검사)와 화면(검사·비교)이 같이 쓰는 순수 함수
 */

/** 그 PC 의 Pray 버전. 트레이 없이 뜬 서버·옛 Pray 는 이 값 자체가 null (모름) */
export interface AppVersion {
  /** 트레이 앱 버전 "0.5.7" (설치판은 설치된 앱, 저장소 실행은 desktop/package.json) */
  version: string
  /** 저장소 실행(트레이가 설치판이 아님) — 트레이 메뉴 "Pray <버전> · repo" 와 같은 뜻 */
  isRepo: boolean
  /** 트레이가 받아 두고 아직 적용하지 않은 새 버전 "0.5.8". 없으면 null (저장소 실행은 늘 null) */
  updateVersion: string | null
}

/** "0.5.7", "1.2.3-beta.1" 꼴. 다른 PC 가 준 값이라 길이·글자를 막는다 */
const VERSION = /^\d{1,6}(\.\d{1,6}){0,3}(-[0-9A-Za-z.-]{1,20})?$/

export function isVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value)
}

/** 버전 비교: 숫자 칸을 앞에서부터 (없는 칸은 0). 숫자가 같으면 `-` 뒤가 붙은 쪽이 낮다 (1.0.0-beta < 1.0.0). a 가 낮으면 음수 */
export function compareVersions(a: string, b: string): number {
  const [aCore, aPre] = splitVersion(a)
  const [bCore, bPre] = splitVersion(b)
  for (let i = 0; i < Math.max(aCore.length, bCore.length); i++) {
    const diff = (aCore[i] ?? 0) - (bCore[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (aPre === bPre) return 0
  if (aPre === null) return 1
  if (bPre === null) return -1
  return aPre.localeCompare(bPre, 'en', { numeric: true })
}

function splitVersion(version: string): [number[], string | null] {
  const dash = version.indexOf('-')
  const core = dash === -1 ? version : version.slice(0, dash)
  return [core.split('.').map((part) => Number(part) || 0), dash === -1 ? null : version.slice(dash + 1)]
}

/** 응답 속 appVersion 검사 (다른 PC·서버가 준 값). 꼴이 틀리면 null (모름). updateVersion 은 version 보다 높을 때만 남긴다 */
export function parseAppVersion(value: unknown): AppVersion | null {
  if (typeof value !== 'object' || value === null) return null
  const { version, isRepo, updateVersion } = value as Record<string, unknown>
  if (!isVersion(version) || typeof isRepo !== 'boolean') return null
  const update = !isRepo && isVersion(updateVersion) && compareVersions(updateVersion, version) > 0 ? updateVersion : null
  return { version, isRepo, updateVersion: update }
}
