import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'

/**
 * 저장소 실행에서 고친 코드가 아직 반영되지 않았는지 (상태 표시줄 Server ↻·Host ↻·Build web·Tray).
 * 파일 시각은 1분마다 뒤에서 훑어 두고(요청마다 훑지 않는다) 판정은 요청 때 시작 시각과 비교한다.
 * 설치판(묶은 .mjs 로 돈다)이면 소스가 없어 아무것도 내지 않는다
 */

export interface SourceTimes {
  /** 서버가 불러 쓰는 파일(server/src 진입점에서 import 를 따라간 것, host/src 포함) 중 가장 늦은 수정 시각 */
  server: number
  /** 호스트가 불러 쓰는 파일(host/src/index.ts 에서 따라간 것) 중 가장 늦은 수정 시각 */
  host: number
  /** web/src·web/public·web/index.html 중 가장 늦은 수정 시각 (테스트 파일 제외) */
  webSource: number
  /** web/dist/index.html 수정 시각. 서버가 다른 빌드(PRAY_APP_WEB_DIST)를 주거나 없으면 null */
  webBuilt: number | null
  /** desktop/src 중 가장 늦은 수정 시각 (테스트 제외) */
  traySource: number
  /** desktop/dist 의 .js 중 가장 늦은 수정 시각. 없으면 null */
  trayBuilt: number | null
}

export interface SourceStatus {
  /** 서버 시작 뒤 서버 코드가 바뀌었다 → Server ↻ */
  server: boolean
  /** 호스트 시작 뒤 호스트 코드가 바뀌었다 → Host ↻. 호스트 시작 시각을 모르면(옛 호스트·끊김) null */
  host: boolean | null
  /** web 소스가 web/dist 빌드보다 새롭다 → npm run build */
  web: boolean
  /** build = desktop/src 가 dist 보다 새롭다, restart = 트레이 시작 뒤 dist 가 바뀌었다(시작 시각을 알 때만). 둘 다 아니면 null */
  tray: 'build' | 'restart' | null
}

export interface StartTimes {
  server: number
  host: number | null
  tray: number | null
}

/** 시각 둘을 비교한다 — 파일 시스템 시각의 반올림으로 시작과 같은 초에 쓴 파일이 늦게 보이지 않게 1초 여유를 둔다 */
const SLACK_MS = 1000
const isAfter = (time: number, since: number) => time > since + SLACK_MS

export function sourceStatusOf(times: SourceTimes, started: StartTimes): SourceStatus {
  let tray: SourceStatus['tray'] = null
  if (times.trayBuilt !== null && isAfter(times.traySource, times.trayBuilt)) tray = 'build'
  else if (times.trayBuilt !== null && started.tray !== null && isAfter(times.trayBuilt, started.tray)) tray = 'restart'
  return {
    server: isAfter(times.server, started.server),
    host: started.host === null ? null : isAfter(times.host, started.host),
    web: times.webBuilt !== null && isAfter(times.webSource, times.webBuilt),
    tray,
  }
}

/**
 * 글에서 따라갈 import 대상: 상대 경로(정적·동적 import·export from·`new URL('./x.ts', import.meta.url)` 같은 .ts 글자)와 `@pray/host/<이름>`.
 * 패키지 import(node:·express 등)는 뺀다
 */
export function importsOf(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)) found.add(match[1])
  for (const match of text.matchAll(/['"](\.\.?\/[^'"\s]+\.ts)['"]/g)) found.add(match[1])
  return [...found].filter((spec) => spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('@pray/host/'))
}

/** import 대상 → 파일 경로. tsx 처럼 `.js` 는 `.ts` 로, 확장자가 없으면 `.ts`. host 패키지는 exports 가 `src/<이름>.ts` 꼴이다 */
export function resolveImport(fromFile: string, spec: string, hostSrcDir: string): string {
  const base = spec.startsWith('@pray/host/') ? join(hostSrcDir, spec.slice('@pray/host/'.length)) : resolve(dirname(fromFile), spec)
  const ext = extname(base)
  if (ext === '.js') return base.slice(0, -3) + '.ts'
  if (ext === '.ts' || ext === '.tsx' || ext === '.mts') return base
  return base + '.ts'
}

/** 진입 파일에서 import 를 따라가며 닿는 파일 중 가장 늦은 수정 시각. 못 읽는 파일은 건너뛴다 */
async function newestImported(entry: string, hostSrcDir: string): Promise<number> {
  const seen = new Set<string>()
  const queue = [entry]
  let newest = 0
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    try {
      const [info, text] = await Promise.all([stat(file), readFile(file, 'utf8')])
      newest = Math.max(newest, info.mtimeMs)
      for (const spec of importsOf(text)) queue.push(resolveImport(file, spec, hostSrcDir))
    } catch {
      continue
    }
  }
  return newest
}

const SKIPPED_DIRS = new Set(['node_modules', 'dist'])
const isTest = (name: string) => /\.test\.[cm]?[jt]sx?$/.test(name)

/** 폴더 안(아래 폴더 포함, node_modules·dist 제외) 테스트가 아닌 파일 중 가장 늦은 수정 시각. 폴더가 없으면 0 */
async function newestIn(dir: string, extension?: string): Promise<number> {
  let newest = 0
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) newest = Math.max(newest, await newestIn(path, extension))
    } else if (!isTest(entry.name) && (!extension || entry.name.endsWith(extension))) {
      try {
        newest = Math.max(newest, (await stat(path)).mtimeMs)
      } catch {
        continue
      }
    }
  }
  return newest
}

async function mtimeOf(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return null
  }
}

/** 이 서버가 저장소 소스(tsx)로 도는지. 설치판은 묶은 .mjs 다 */
export const isSourceRun = import.meta.url.endsWith('.ts')
const REPO_DIR = resolve(import.meta.dirname, '..', '..')
const SERVER_STARTED_AT = Date.now() - process.uptime() * 1000
/** 트레이가 자식 env 로 주는 트레이 시작 시각. 없으면(옛 트레이·npm run dev) 트레이 다시 켜기 판정을 하지 않는다 */
const TRAY_STARTED_AT = Number(process.env.PRAY_TRAY_STARTED_AT) || null
const REFRESH_MS = 60_000

async function scanTimes(): Promise<SourceTimes> {
  const hostSrc = join(REPO_DIR, 'host', 'src')
  const web = join(REPO_DIR, 'web')
  const [server, host, webSrc, webPublic, webIndex, webBuilt, traySource, trayBuilt] = await Promise.all([
    newestImported(join(REPO_DIR, 'server', 'src', 'index.ts'), hostSrc),
    newestImported(join(hostSrc, 'index.ts'), hostSrc),
    newestIn(join(web, 'src')),
    newestIn(join(web, 'public')),
    mtimeOf(join(web, 'index.html')),
    process.env.PRAY_APP_WEB_DIST ? Promise.resolve(null) : mtimeOf(join(web, 'dist', 'index.html')),
    newestIn(join(REPO_DIR, 'desktop', 'src')),
    newestIn(join(REPO_DIR, 'desktop', 'dist'), '.js'),
  ])
  return {
    server,
    host,
    webSource: Math.max(webSrc, webPublic, webIndex ?? 0),
    webBuilt,
    traySource,
    trayBuilt: trayBuilt === 0 ? null : trayBuilt,
  }
}

let times: SourceTimes | null = null

/** 저장소 실행이면 지금 한 번 훑고 1분마다 다시 훑는다. 던지지 않는다 */
export function startSourceWatch(): void {
  if (!isSourceRun) return
  const refresh = () => {
    scanTimes()
      .then((next) => {
        times = next
      })
      .catch((error) => console.error('sourceStatus scan failed', error))
  }
  refresh()
  setInterval(refresh, REFRESH_MS).unref()
}

/** 지금 판정. 설치판이거나 아직 한 번도 못 훑었으면 null (표시하지 않는다) */
export function currentSourceStatus(hostStartedAt: number | null): SourceStatus | null {
  if (!isSourceRun || !times) return null
  return sourceStatusOf(times, { server: SERVER_STARTED_AT, host: hostStartedAt, tray: TRAY_STARTED_AT })
}
