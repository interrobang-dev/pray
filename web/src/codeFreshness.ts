/**
 * 저장소 실행에서 고친 코드가 아직 반영되지 않았다는 상태 표시줄 표시 (GET /api/source-status, server/src/sourceStatus.ts).
 * 설치판·옛 서버면 status 가 null 이라 아무것도 보이지 않는다
 */

export interface SourceStatus {
  server: boolean
  /** 호스트 시작 시각을 모르면 null */
  host: boolean | null
  web: boolean
  tray: 'build' | 'restart' | null
}

/** 응답 { status } 를 꼴이 맞을 때만 값으로. 아니면 null (표시하지 않는다) */
export function parseSourceStatus(value: unknown): SourceStatus | null {
  if (typeof value !== 'object' || value === null) return null
  const status = (value as { status?: unknown }).status
  if (typeof status !== 'object' || status === null) return null
  const { server, host, web, tray } = status as Record<string, unknown>
  if (typeof server !== 'boolean' || typeof web !== 'boolean') return null
  if (host !== null && typeof host !== 'boolean') return null
  if (tray !== null && tray !== 'build' && tray !== 'restart') return null
  return { server, host, web, tray }
}

export interface FreshnessNote {
  label: string
  title: string
}

export interface FreshnessNotes {
  /** Server ↻ 의 title (null 이면 표시 없음) */
  server: string | null
  host: string | null
  /** 웹: 빌드가 필요하면 Build web, 빌드는 됐고 이 화면이 옛 빌드면 Reload */
  web: (FreshnessNote & { kind: 'build' | 'reload' }) | null
  tray: FreshnessNote | null
}

export const RESTART_HINT_SERVER = 'Server code changed since it started · Restart to apply'
export const RESTART_HINT_HOST = 'Host code changed since it started · Restart to apply (web sessions disconnect)'

/** isPageOld = 서버가 주는 index.html 의 첫 JS 가 이 화면과 다르다 (buildCheck.ts isBuildReplaced) */
export function freshnessNotes(status: SourceStatus | null, isPageOld: boolean): FreshnessNotes {
  if (!status) return { server: null, host: null, web: null, tray: null }
  let web: FreshnessNotes['web'] = null
  if (status.web) {
    web = { kind: 'build', label: 'Build web', title: 'web changed after the last build · Run npm run build, then reload' }
  } else if (isPageOld) {
    web = { kind: 'reload', label: 'Reload', title: 'A new web build is ready · Reload to use it' }
  }
  let tray: FreshnessNote | null = null
  if (status.tray === 'build') {
    tray = { label: 'Tray: build', title: 'desktop/src changed after the last build · Run npm run build --workspace desktop, then quit and start the tray' }
  } else if (status.tray === 'restart') {
    tray = { label: 'Tray: restart', title: 'The tray was rebuilt after it started · Quit the tray and start it again' }
  }
  return {
    server: status.server ? RESTART_HINT_SERVER : null,
    host: status.host ? RESTART_HINT_HOST : null,
    web,
    tray,
  }
}
