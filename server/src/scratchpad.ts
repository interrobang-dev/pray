import { createHash } from 'node:crypto'
import { mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Claude Code 가 세션마다 만드는 작업 폴더의 부모. scratchpad 위치는 버전마다 다르다 → findScratchpad */
export const claudeTempDir = join(tmpdir(), 'claude')

/** 목록 상한. headless 브라우저 프로필 같은 것이 들어 있으면 폴더 하나에 파일이 천 개를 넘는다 */
export const MAX_FILES = 1000

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ScratchpadFile {
  /** scratchpad 기준 상대 경로. 구분자는 `/` */
  path: string
  size: number
  modifiedAt: string
}

export function isSessionId(value: string): boolean {
  return SESSION_ID.test(value)
}

/** target 이 root 안(root 자신 제외)인지. Windows 의 path.relative 는 대소문자를 무시한다 */
export function isInside(root: string, target: string): boolean {
  const path = relative(root, target)
  return path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

/**
 * 요청으로 받은 상대 경로가 쓸 수 있는 꼴인지 (풀어서 밖으로 나가는지는 resolveScratchpadFile 이 따로 본다).
 * 콜론은 드라이브 문자(`C:x` 는 절대 경로가 아니어도 다른 드라이브로 풀린다)와 NTFS 대체 데이터 스트림(`a.txt:s`)이라 막는다
 */
export function isSafeRelativePath(path: string): boolean {
  return path !== '' && !path.includes('\0') && !path.includes(':') && !isAbsolute(path)
}

/**
 * 새 Claude Code(2.1.336 에서 확인)의 scratchpad 폴더 이름: 세션 ID 의 SHA-256 앞 8바이트(big-endian 정수) 를 10^12 로 나눈 나머지, 12자리 0 채움.
 * 실제 위치는 <claude 임시 폴더>/s/<이 값>/scratchpad (세션 두 개의 실제 폴더 이름과 맞춰 봤다)
 */
export function scratchpadKey(sessionId: string): string {
  const head = createHash('sha256').update(sessionId).digest().readBigUInt64BE(0)
  return (head % 1_000_000_000_000n).toString().padStart(12, '0')
}

/**
 * 세션의 scratchpad 실제 경로(realpath). 없거나, 링크로 claude 임시 폴더 밖을 가리키면 null.
 * 새 꼴 `s/<scratchpadKey>/scratchpad` 를 먼저 본다 — 옛 버전으로 시작해 새 버전으로 resume 된 세션은 둘 다 있고, 지금 쓰는 것은 새 꼴이다.
 * 없으면 옛 꼴 `<프로젝트 슬러그>/<세션 ID>/scratchpad`
 */
export async function findScratchpad(sessionId: string, baseDir = claudeTempDir): Promise<string | null> {
  if (!isSessionId(sessionId)) return null
  let projects: string[]
  let realBase: string
  try {
    projects = await readdir(baseDir)
    realBase = await realpath(baseDir)
  } catch {
    return null
  }
  const candidates = [join(baseDir, 's', scratchpadKey(sessionId), 'scratchpad'), ...projects.map((project) => join(baseDir, project, sessionId, 'scratchpad'))]
  for (const candidate of candidates) {
    try {
      const real = await realpath(candidate)
      if (isInside(realBase, real) && (await stat(real)).isDirectory()) return real
    } catch {
      continue
    }
  }
  return null
}

/** 목록에 함께 주는 폴더 수 상한 (얕은 것부터) */
export const MAX_FOLDERS = 1000

export interface ScratchpadFolder {
  /** scratchpad 기준 상대 경로. 구분자는 `/` */
  path: string
  /** 폴더 자신의 수정 시각 (바로 아래 항목이 생기거나 지워진 때) */
  modifiedAt: string
}

export interface ScratchpadListing {
  files: ScratchpadFile[]
  /** 훑은 폴더 안에서 본 하위 폴더 (얕은 것부터 MAX_FOLDERS 개). 파일 상한에서 멈춰 파일이 하나도 안 든 폴더도 들어가게 */
  folders: ScratchpadFolder[]
  isTruncated: boolean
}

/**
 * 하위 폴더를 포함한 파일 목록. 얕은 폴더부터 모아 파일 상한(limit)에서 멈춘다. 링크·junction 은 따라가지 않는다 (밖의 파일이 보이지 않게).
 * 상한에 닿은 폴더도 남은 항목에서 하위 폴더는 마저 모은다 — 그래서 훑은 폴더의 바로 아래 폴더는 (folderLimit 안에서) 모두 folders 에 있다.
 * folder(dir 기준 `a/b` 꼴, 검사는 listScratchpadFolder)를 주면 그 폴더 아래만 훑고 path 는 그래도 dir 기준이다 (folder 자신은 folders 에 없다)
 */
export async function listScratchpad(dir: string, limit = MAX_FILES, folder = '', folderLimit = MAX_FOLDERS): Promise<ScratchpadListing> {
  const files: ScratchpadFile[] = []
  const folders: ScratchpadFolder[] = []
  const queue = [folder]
  let isTruncated = false
  while (queue.length > 0 && !isTruncated) {
    const folder = queue.shift() as string
    let entries
    try {
      entries = await readdir(join(dir, folder), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const path = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        queue.push(path)
        if (folders.length >= folderLimit) continue
        try {
          folders.push({ path, modifiedAt: (await stat(join(dir, path))).mtime.toISOString() })
        } catch {
          // 읽는 사이 지워진 폴더
        }
        continue
      }
      if (!entry.isFile()) continue
      if (files.length >= limit) {
        isTruncated = true
        continue
      }
      try {
        const info = await stat(join(dir, path))
        files.push({ path, size: info.size, modifiedAt: info.mtime.toISOString() })
      } catch {
        // 읽는 사이 지워진 파일
      }
    }
  }
  return { files, folders, isTruncated }
}

/**
 * 작업 파일 창의 폴더 요청(`?folder=`)을 목록 path 와 같은 `a/b` 꼴로. `\` 도 구분자로 받는다.
 * 빈 글·빈 칸(`a//b`, 끝 슬래시)·`.`·`..`·콜론·NUL·절대 경로면 null
 */
export function scratchpadFolderPath(raw: string): string | null {
  if (!isSafeRelativePath(raw)) return null
  const parts = raw.split(/[\\/]/)
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null
  return parts.join('/')
}

/**
 * scratchpad 안 한 폴더(scratchpadFolderPath 를 지난 꼴) 아래의 목록 — 전체 목록과 같은 규칙(얕은 것부터 상한, 링크 안 따라감), path 는 scratchpad 기준.
 * 폴더가 없거나·폴더가 아니거나·가는 길에 링크·junction 이 있으면(안쪽을 가리켜도 — 전체 목록이 따라가지 않는 길이라) null
 */
export async function listScratchpadFolder(
  scratchpad: string,
  folder: string,
  limit = MAX_FILES,
): Promise<ScratchpadListing | null> {
  const real = await resolveScratchpadDir(scratchpad, folder)
  if (!real || relative(resolve(scratchpad, folder), real) !== '') return null
  return listScratchpad(scratchpad, limit, folder)
}

/**
 * 세션의 Claude Code 임시 폴더(<base>/<프로젝트 슬러그>/<세션 ID>/, scratchpad·tasks 의 부모) 안의 파일이면 그 실제 경로.
 * 링크를 풀어 밖이거나, 다른 세션 폴더거나, 없거나, 파일이 아니면 null. path 는 jsonl 에 적힌 절대 경로 (백그라운드 shell 출력 파일)
 */
export async function resolveSessionTempFile(sessionId: string, path: string, baseDir = claudeTempDir): Promise<string | null> {
  if (!isSessionId(sessionId) || !isAbsolute(path) || path.includes('\0')) return null
  try {
    const realBase = await realpath(baseDir)
    const real = await realpath(path)
    const parts = relative(realBase, real).split(sep)
    if (!isInside(realBase, real) || parts.length < 3 || parts[1].toLowerCase() !== sessionId.toLowerCase()) return null
    return (await stat(real)).isFile() ? real : null
  } catch {
    return null
  }
}

/** 요청 경로를 scratchpad 안 실제 파일 경로로. 꼴이 잘못됐거나, 링크를 풀어 밖이거나, 없거나, 파일이 아니면 null */
/**
 * 작업 파일 창의 폴더(scratchpad 기준 상대 경로, '' 은 scratchpad 자신)의 실제 경로. 파일 대신 폴더를 보는 것 말고는 resolveScratchpadFile 과 같은 검사.
 * 밖으로 나가거나(링크 포함) 없거나 폴더가 아니면 null
 */
export async function resolveScratchpadDir(scratchpad: string, path: string): Promise<string | null> {
  if (path === '') return scratchpad
  if (!isSafeRelativePath(path)) return null
  const requested = resolve(scratchpad, path)
  if (!isInside(scratchpad, requested)) return null
  try {
    const real = await realpath(requested)
    if (!isInside(scratchpad, real)) return null
    return (await stat(real)).isDirectory() ? real : null
  } catch {
    return null
  }
}

export async function resolveScratchpadFile(scratchpad: string, path: string): Promise<string | null> {
  if (!isSafeRelativePath(path)) return null
  const requested = resolve(scratchpad, path)
  if (!isInside(scratchpad, requested)) return null
  try {
    const real = await realpath(requested)
    if (!isInside(scratchpad, real)) return null
    return (await stat(real)).isFile() ? real : null
  } catch {
    return null
  }
}

/** 대화 첨부를 두는 scratchpad 하위 폴더 */
export const ATTACHMENTS_DIR = 'attachments'
/** 첨부 이름(시각 접두사 빼고) 최대 글자 수. 긴 scratchpad 경로에 붙어도 Windows MAX_PATH(260)를 넘지 않게 */
const MAX_ATTACHMENT_NAME = 80
/** 이름을 자를 때 남기는 확장자 최대 글자 수 (점 포함). 더 길면 확장자로 보지 않고 같이 자른다 */
const MAX_EXTENSION = 16
const DEFAULT_ATTACHMENT_NAME = 'attachment'

/**
 * 받은 파일 이름을 저장해도 되는 이름으로. 경로 앞부분(`/`·`\` 앞)은 버리고(`../x` → `x`), 제어 문자와 Windows 금지 문자(`<>:"|?*`)는 `_`,
 * 끝의 점·공백은 뺀다(Windows 가 저장할 때 지워 이름이 달라지고, `..` 같은 이름은 빈 이름이 된다). 확장자를 남기고 자른다. 비면 기본 이름
 */
export function safeAttachmentName(raw: string): string {
  const base = raw.normalize('NFC').split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\p{Cc}<>:"|?*]/gu, '_').trim().replace(/[.\s]+$/, '')
  if (Array.from(cleaned).length <= MAX_ATTACHMENT_NAME) return cleaned || DEFAULT_ATTACHMENT_NAME
  const dot = cleaned.lastIndexOf('.')
  const extension = dot > 0 && Array.from(cleaned.slice(dot)).length <= MAX_EXTENSION ? cleaned.slice(dot) : ''
  const stem = Array.from(extension ? cleaned.slice(0, dot) : cleaned)
    .slice(0, MAX_ATTACHMENT_NAME - Array.from(extension).length)
    .join('')
    .replace(/[.\s]+$/, '')
  return stem + extension || DEFAULT_ATTACHMENT_NAME
}

/** 저장 이름 = 이 PC 시각 `YYYYMMDD-HHmmss-` + 이름. 같은 초에 같은 이름이 있으면 counter(2부터)를 시각 뒤에 붙인다 */
export function attachmentFileName(name: string, at: Date, counter = 1): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const date = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}`
  const time = `${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  return `${date}-${time}-${counter > 1 ? `${counter}-` : ''}${name}`
}

/**
 * 첨부를 scratchpad 의 attachments/ 에 새 파일로 저장한다 (폴더가 없으면 만든다). path 는 claude 에게 넘길 절대 경로.
 * attachments 가 링크로 scratchpad 밖을 가리키면 던진다. 이미 있는 이름(링크 포함)은 덮어쓰지 않고 counter 를 올린다
 */
export async function saveAttachment(
  scratchpad: string,
  rawName: string,
  data: Uint8Array,
  now = new Date(),
): Promise<{ path: string; name: string; size: number }> {
  const dir = join(scratchpad, ATTACHMENTS_DIR)
  await mkdir(dir, { recursive: true })
  const realDir = await realpath(dir)
  if (!isInside(scratchpad, realDir)) throw new Error(`${ATTACHMENTS_DIR} 폴더가 scratchpad 밖을 가리킴`)
  const safeName = safeAttachmentName(rawName)
  for (let counter = 1; counter <= 100; counter++) {
    const name = attachmentFileName(safeName, now, counter)
    const path = join(realDir, name)
    try {
      await writeFile(path, data, { flag: 'wx' })
      return { path, name, size: data.byteLength }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error(`같은 이름의 첨부가 너무 많음: ${safeName}`)
}

const TEXT = 'text/plain; charset=utf-8'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const XLS = 'application/vnd.ms-excel'
/** 한글 문서. mime-db 에 없어 관례 값: hwp 는 흔히 쓰는 x-hwp, hwpx 는 hwpx 압축 안 `mimetype` 항목의 값 */
const HWP = 'application/x-hwp'
const HWPX = 'application/hwp+zip'
/** Files 탭이 받아 화면에서 풀어 그리는 문서 (docx 는 mammoth, xlsx·xls 는 표, hwp·hwpx 는 rhwp) */
const OFFICE_TYPES = new Set([DOCX, XLSX, XLS, HWP, HWPX])
/** 확장자 → Content-Type. 코드·로그는 브라우저가 글자로 보이게 text/plain (.ts 를 영상(video/mp2t)으로 보내지 않게) */
const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.docx': DOCX,
  '.xlsx': XLSX,
  '.xls': XLS,
  '.hwp': HWP,
  '.hwpx': HWPX,
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xhtml': 'application/xhtml+xml',
  '.xml': 'application/xml',
  '.xsl': 'application/xml',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
}
const TEXT_EXTENSIONS = new Set(
  '.txt .log .jsonl .ndjson .js .mjs .cjs .jsx .ts .mts .cts .tsx .py .sh .bash .ps1 .psm1 .bat .cmd .yml .yaml .toml .ini .cfg .conf .env .sql .go .rs .java .kt .c .h .cpp .hpp .cs .rb .php .lua .diff .patch .tsv .scss .less .vbs'.split(' '),
)
/** 브라우저가 문서로 열어 스크립트를 돌릴 수 있는 종류. 응답에 CSP sandbox 를 붙인다 */
const ACTIVE_TYPES = new Set(['text/html; charset=utf-8', 'application/xhtml+xml', 'application/xml', 'image/svg+xml'])

/** 파일 응답의 Content-Type 과 스크립트가 돌 수 있는 종류인지. 모르는 확장자는 내려받기(application/octet-stream) */
export function contentTypeOf(path: string): { type: string; isActive: boolean } {
  const extension = extname(path).toLowerCase()
  const type = CONTENT_TYPES[extension] ?? (TEXT_EXTENSIONS.has(extension) ? TEXT : 'application/octet-stream')
  return { type, isActive: ACTIVE_TYPES.has(type) }
}

/** Files 탭 미리보기(`/file/raw`)가 그대로 내주는 종류: 그림·동영상·소리·PDF·docx·xlsx·xls·hwp·hwpx (문서·표는 화면이 받아 그린다) */
export function isPreviewType(type: string): boolean {
  return type.startsWith('image/') || type.startsWith('video/') || type.startsWith('audio/') || type === 'application/pdf' || OFFICE_TYPES.has(type)
}

/**
 * 경로가 주소에 든 raw 요청(`/raw/<경로>`)이 내주는 종류: HTML 문서(CSP sandbox)와 그 문서가 상대 경로로 부르는 CSS·글꼴, 그리고 미리보기 종류.
 * JS 는 내주지 않는다 — 미리보기 iframe 은 sandbox 라 어차피 돌지 않고, 내주면 다른 사이트가 `<script src>` 로 이 PC 의 소스를 끼워 넣을 길만 는다
 */
export function isRawAssetType(type: string): boolean {
  return type === 'text/html; charset=utf-8' || type === 'text/css; charset=utf-8' || type.startsWith('font/') || isPreviewType(type)
}
