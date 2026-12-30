/**
 * PC 조작(Screen control)의 순수 부분: 스크린샷 크기·좌표 환산, 동작 검증, 동작 → 입력 단계, 넘겨받기 판정.
 * 실제 화면·입력은 screenHelper.ts, 상태와 진행은 screenControl.ts. 거절 문구는 비서 claude 가 읽어 한국어다
 */

export interface Point {
  x: number
  y: number
}
export interface Size {
  width: number
  height: number
}

/** Claude 가 그림을 받아들이는 상한 (표준 단계 모델): 긴 변 px, 28px 조각 수. 넘으면 API 가 다시 줄여 비서가 보는 좌표와 우리가 아는 그림 크기가 어긋난다 */
const MAX_EDGE = 1568
const MAX_PATCHES = 1568
const PATCH = 28

function fitsClaude(width: number, height: number): boolean {
  const columns = Math.ceil(width / PATCH)
  const rows = Math.ceil(height / PATCH)
  return columns * PATCH <= MAX_EDGE && rows * PATCH <= MAX_EDGE && columns * rows <= MAX_PATCHES
}

/** 화면 크기 → 보낼 그림 크기 (비율 유지, 다시 줄지 않는 가장 큰 크기. 1920×1080 → 1456×819) */
export function shotSizeOf(screen: Size): Size {
  const { width, height } = screen
  if (fitsClaude(width, height)) return { width, height }
  const long = Math.max(width, height)
  const at = (edge: number): Size => ({
    width: Math.max(1, Math.round((width * edge) / long)),
    height: Math.max(1, Math.round((height * edge) / long)),
  })
  let low = 1
  let high = long
  while (low + 1 < high) {
    const middle = Math.floor((low + high) / 2)
    const size = at(middle)
    if (fitsClaude(size.width, size.height)) low = middle
    else high = middle
  }
  return at(low)
}

/** 그림 좌표 → 실제 화면 픽셀 (그 그림 픽셀이 덮는 자리의 가운데) */
export function toScreenPoint(point: Point, shot: Size, screen: Size): Point {
  const scale = (value: number, from: number, to: number) => Math.min(to - 1, Math.max(0, Math.floor(((value + 0.5) * to) / from)))
  return { x: scale(point.x, shot.width, screen.width), y: scale(point.y, shot.height, screen.height) }
}

/** 실제 화면 픽셀 → 그림 좌표. 주 모니터 밖이면 null */
export function toShotPoint(point: Point, shot: Size, screen: Size): Point | null {
  if (point.x < 0 || point.y < 0 || point.x >= screen.width || point.y >= screen.height) return null
  return { x: Math.floor(((point.x + 0.5) * shot.width) / screen.width), y: Math.floor(((point.y + 0.5) * shot.height) / screen.height) }
}

/** 실제 화면 픽셀 → 전체 화면의 0~1 비율 (그 픽셀의 가운데). 주 모니터 밖이면 null */
export function toScreenRatio(point: Point, screen: Size): Point | null {
  if (point.x < 0 || point.y < 0 || point.x >= screen.width || point.y >= screen.height) return null
  return { x: (point.x + 0.5) / screen.width, y: (point.y + 0.5) / screen.height }
}

/** 사람이 짚은 자리 `{ x, y }` (전체 화면의 0~1 비율). 꼴이 틀리면 null */
export function parsePointed(value: unknown): Point | null {
  const { x, y } = (value ?? {}) as { x?: unknown; y?: unknown }
  const isRatio = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1
  return isRatio(x) && isRatio(y) ? { x, y } : null
}

/** 짚은 비율 → 그 그림의 픽셀 */
export function pointedPixel(point: Point, shot: Size): Point {
  return { x: Math.min(shot.width - 1, Math.floor(point.x * shot.width)), y: Math.min(shot.height - 1, Math.floor(point.y * shot.height)) }
}

/** 영역. x·y 는 왼쪽 위 */
export interface Region extends Point, Size {}

/** 확대할 영역의 가장 작은 변 (그림 픽셀) */
const MIN_REGION = 10

/** 확대할 영역 검증 (마지막 전체 그림 기준). 오른쪽·아래로 넘치면 그림 끝까지로 자른다 */
export function parseRegion(value: unknown, shot: Size | null): { region: Region } | { error: string } {
  if (!shot) return { error: '아직 전체 화면을 보지 않았다. region 없이 assistant_screen_look 을 먼저 부르고 그 그림의 좌표로 영역을 정해라' }
  const { x, y, width, height } = (value ?? {}) as Record<string, unknown>
  if (![x, y, width, height].every((item) => typeof item === 'number' && Number.isFinite(item) && item >= 0)) return { error: 'region 은 { x, y, width, height } (0 이상의 수, 마지막 전체 그림 좌표)' }
  const left = x as number
  const top = y as number
  const region = { x: left, y: top, width: Math.min(width as number, shot.width - left), height: Math.min(height as number, shot.height - top) }
  if (region.width < MIN_REGION || region.height < MIN_REGION) return { error: `region 은 마지막 전체 그림(${shot.width}×${shot.height}) 안에서 가로·세로 ${MIN_REGION} 이상이어야 한다` }
  return { region }
}

/** 그림 영역 → 실제 화면 영역 (그 영역이 걸친 픽셀을 모두 담는다) */
export function toScreenRegion(region: Region, shot: Size, screen: Size): Region {
  const span = (from: number, length: number, shotLength: number, screenLength: number) => {
    const start = Math.floor((from * screenLength) / shotLength)
    return { start, length: Math.min(screenLength, Math.ceil(((from + length) * screenLength) / shotLength)) - start }
  }
  const across = span(region.x, region.width, shot.width, screen.width)
  const down = span(region.y, region.height, shot.height, screen.height)
  return { x: across.start, y: down.start, width: across.length, height: down.length }
}

/** 이만큼(실제 픽셀)까지는 떨림으로 본다. 기준은 우리가 둔 자리 그대로라 조금씩 밀어도 쌓이면 넘는다 */
export const TAKEOVER_TOLERANCE_PX = 4

/** 사람이 마우스를 넘겨받았는지: 커서가 우리가 둔 자리와 다르다. 아직 둔 자리가 없으면 아니다 */
export function isTakenOver(expected: Point | null, cursor: Point): boolean {
  if (!expected) return false
  return Math.abs(cursor.x - expected.x) > TAKEOVER_TOLERANCE_PX || Math.abs(cursor.y - expected.y) > TAKEOVER_TOLERANCE_PX
}

/** 검증을 지난 동작. 좌표는 마지막으로 준 그림 기준 */
export type ScreenAction =
  | { kind: 'click' | 'double_click' | 'right_click' | 'move'; at: Point }
  | { kind: 'drag'; at: Point; to: Point }
  | { kind: 'scroll'; at: Point; direction: ScrollDirection; amount: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; codes: number[] }
  | { kind: 'wait'; ms: number }
  | { kind: 'open'; target: OpenTarget }

/** 시작 메뉴 앱 하나 (Get-StartApps 의 Name·AppID) */
export interface StartApp {
  name: string
  id: string
}
/** 여는 것. 앱의 name 은 검증 직후에는 비서가 말한 이름이고, 시작 메뉴와 맞춘 뒤(resolveApps)에 목록의 이름과 id 가 된다 */
export type OpenTarget = { kind: 'app'; name: string; id: string | null } | { kind: 'url'; url: string }

export type ScrollDirection = 'up' | 'down' | 'left' | 'right'
const SCROLL_DIRECTIONS: readonly string[] = ['up', 'down', 'left', 'right']

export const MAX_NOTE = 120
export const MAX_GOAL = 300
export const MAX_SUMMARY = 500
export const MAX_TYPE_TEXT = 2000
export const MAX_SCROLL = 20
export const MAX_WAIT_MS = 10_000
export const MAX_APP_NAME = 100
/** 퍼센트 인코딩한 뒤의 길이. Windows 셸이 여는 주소의 상한(2,083자) 안쪽이다 */
export const MAX_URL = 2000
/** 거절할 때 알려 주는 앱 이름 수 */
export const MAX_APP_CANDIDATES = 8
/** 한 묶음(actions)의 동작 수 */
export const MAX_ACTIONS = 5

/** 한 줄 글 (메모·지시 요약·결과): 앞뒤 공백을 빼고 줄바꿈은 공백으로. 비었거나 길면 null */
export function parseLine(value: unknown, limit: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/\s+/g, ' ').trim()
  return text === '' || text.length > limit ? null : text
}

const MODIFIERS: Record<string, number> = { ctrl: 0x11, control: 0x11, alt: 0x12, shift: 0x10, win: 0x5b }
const KEYS: Record<string, number> = {
  enter: 0x0d,
  tab: 0x09,
  esc: 0x1b,
  escape: 0x1b,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  insert: 0x2d,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  ';': 0xba,
  '=': 0xbb,
  ',': 0xbc,
  '-': 0xbd,
  '.': 0xbe,
  '/': 0xbf,
  '`': 0xc0,
  '[': 0xdb,
  '\\': 0xdc,
  ']': 0xdd,
  "'": 0xde,
}
for (let i = 0; i < 26; i += 1) KEYS[String.fromCharCode(97 + i)] = 0x41 + i
for (let i = 0; i < 10; i += 1) KEYS[String(i)] = 0x30 + i
for (let i = 1; i <= 12; i += 1) KEYS[`f${i}`] = 0x6f + i

/** 확장 키 플래그가 붙어야 하는 키 (안 붙이면 숫자 키패드 키로 간다) */
const EXTENDED = new Set([0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2d, 0x2e, 0x5b])

/** "ctrl+shift+s" → 누르는 순서의 가상 키 코드. 수식 키는 앞에, 보통 키는 끝에 하나 ("win" 처럼 수식 키 하나만도 된다) */
export function parseKeys(value: unknown): { codes: number[] } | { error: string } {
  if (typeof value !== 'string' || value.trim() === '') return { error: 'keys 는 "ctrl+s"·"enter" 같은 글이어야 한다' }
  const names = value.trim().toLowerCase().split('+').map((name) => name.trim())
  const codes: number[] = []
  for (const [index, name] of names.entries()) {
    const isLast = index === names.length - 1
    const code = MODIFIERS[name] ?? (isLast ? KEYS[name] : undefined)
    if (code === undefined) return { error: `모르는 키이거나 순서가 틀렸다: "${name}" (수식 키 ctrl·alt·shift·win 을 앞에, 보통 키 하나를 끝에)` }
    if (codes.includes(code)) return { error: `같은 키가 두 번 있다: "${name}"` }
    codes.push(code)
  }
  // 잠그면 비서도 사람(폰)도 풀 수 없고, 보안 화면은 프로그램이 못 누른다
  if (codes.includes(0x5b) && codes.includes(KEYS.l)) return { error: 'PC 잠금(win+l)은 누르지 않는다' }
  if (codes.includes(0x11) && codes.includes(0x12) && codes.includes(KEYS.delete)) return { error: 'ctrl+alt+delete 는 프로그램이 누를 수 없다' }
  // 넣은 입력도 전역 단축키를 울린다: 트레이의 멈춤 단축키 (desktop/src/screenControlPlan.ts STOP_SHORTCUT 과 같이 고친다)
  if (codes.includes(0x11) && codes.includes(0x12) && codes.includes(KEYS.esc)) return { error: 'ctrl+alt+esc 는 사람이 PC 조작을 멈추는 단축키라 누르지 않는다' }
  return { codes }
}

/** open 의 칸 검증: app·url 중 하나만. 주소는 URL 파서가 다시 쓴 꼴(공백·따옴표·한글이 퍼센트 인코딩된 ASCII)로 넘긴다 */
export function parseOpenTarget(input: Record<string, unknown>): { target: OpenTarget } | { error: string } {
  const { app, url } = input
  if ((app === undefined) === (url === undefined)) return { error: 'open 은 app(시작 메뉴의 앱 이름)과 url 중 하나만 쓴다' }
  if (app !== undefined) {
    const name = parseLine(app, MAX_APP_NAME)
    return name ? { target: { kind: 'app', name, id: null } } : { error: `app 은 1~${MAX_APP_NAME}자의 앱 이름` }
  }
  const parsed = typeof url === 'string' ? URL.parse(url) : null
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return { error: 'url 은 http:// 나 https:// 로 시작하는 주소만 된다 (파일·폴더·설정·명령은 열지 못한다)' }
  if (parsed.href.length > MAX_URL) return { error: `url 이 너무 길다 (인코딩한 뒤 ${MAX_URL}자까지)` }
  return { target: { kind: 'url', url: parsed.href } }
}

const foldName = (name: string) => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

/** 짧은 쪽 이름의 두 글자 조각이 이만큼은 겹쳐야 비슷한 이름으로 알려 준다 (낮추면 영어 이름에서 상관없는 앱이 섞인다) */
const MIN_SIMILARITY = 0.5

/** 이어진 두 글자들 (공백 무시). 이름이 얼마나 비슷한지 보는 데 쓴다 */
function pairsOf(name: string): Set<string> {
  const chars = [...foldName(name).replaceAll(' ', '')]
  return new Set(chars.slice(1).map((char, index) => chars[index] + char))
}

/** 비서가 말한 이름 → 시작 메뉴의 앱. 완전 일치(대소문자 무시), 없으면 하나뿐인 부분 일치. 못 정하면 후보 이름을 알려 준다 */
export function matchStartApp(name: string, apps: readonly StartApp[]): { app: StartApp } | { error: string } {
  const wanted = foldName(name)
  const exact = apps.filter((app) => foldName(app.name) === wanted)
  if (exact.length > 1) return { error: `시작 메뉴에 "${name}" 이 ${exact.length}개라 open 으로는 고를 수 없다. 화면에서 골라 열어라` }
  const matches = exact.length === 1 ? exact : apps.filter((app) => foldName(app.name).includes(wanted))
  if (matches.length === 1) return { app: matches[0] }
  const listOf = (names: string[]) => names.slice(0, MAX_APP_CANDIDATES).map((item) => `"${item}"`).join(', ')
  if (matches.length > 1) return { error: `"${name}" 에 맞는 앱이 ${matches.length}개다: ${listOf(matches.map((app) => app.name))}${matches.length > MAX_APP_CANDIDATES ? ' 등' : ''}. 이 가운데 하나의 이름을 그대로 써라` }
  const pairs = pairsOf(name)
  const similar = apps
    .map((app) => {
      const own = pairsOf(app.name)
      return { name: app.name, score: [...own].filter((pair) => pairs.has(pair)).length / Math.max(1, Math.min(own.size, pairs.size)) }
    })
    .filter(({ score }) => score >= MIN_SIMILARITY)
    .sort((a, b) => b.score - a.score)
  const hint = similar.length > 0 ? `비슷한 이름: ${listOf(similar.map((item) => item.name))}. 맞는 것이 있으면 그 이름을 그대로 쓰고, 없으면 ` : ''
  return { error: `시작 메뉴에 "${name}" 앱이 없다. ${hint}다른 이름(영어·한국어 정식 이름)으로 다시 해 봐라` }
}

const ACTION_KINDS: readonly string[] = ['click', 'double_click', 'right_click', 'move', 'drag', 'scroll', 'type', 'key', 'wait', 'open']

/** 묶음의 한 동작이 틀렸을 때의 문구 */
const batchError = (index: number, error: string) => `${index + 1}번째 동작이 틀려 묶음 전체를 하지 않았다: ${error}`

/** 도구 입력 → 동작. shot = 마지막으로 비서에게 준 그림 크기 (없으면 좌표를 쓰는 동작은 거절) */
export function parseScreenAction(input: Record<string, unknown>, shot: Size | null): { action: ScreenAction } | { error: string } {
  const kind = input.action
  if (typeof kind !== 'string' || !ACTION_KINDS.includes(kind)) return { error: `action 은 ${ACTION_KINDS.join('·')} 중 하나` }
  if (kind === 'type') {
    const raw = input.text
    if (typeof raw !== 'string' || raw === '' || raw.length > MAX_TYPE_TEXT) return { error: `text 는 1~${MAX_TYPE_TEXT}자` }
    const text = raw.replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) return { error: 'text 에 제어 문자를 넣지 않는다 (키는 action key 로)' }
    return { action: { kind, text } }
  }
  if (kind === 'key') {
    const keys = parseKeys(input.keys)
    return 'error' in keys ? keys : { action: { kind, codes: keys.codes } }
  }
  if (kind === 'wait') {
    const ms = input.ms
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > MAX_WAIT_MS) return { error: `ms 는 0~${MAX_WAIT_MS}` }
    return { action: { kind, ms } }
  }
  if (kind === 'open') {
    const open = parseOpenTarget(input)
    return 'error' in open ? open : { action: { kind, target: open.target } }
  }
  if (!shot) return { error: '아직 화면을 보지 않았다. assistant_screen_look 으로 먼저 보고 그 그림의 좌표를 써라' }
  const pointOf = (x: unknown, y: unknown): Point | null =>
    typeof x === 'number' && typeof y === 'number' && x >= 0 && y >= 0 && x < shot.width && y < shot.height ? { x, y } : null
  const range = `마지막 그림 안(가로 0~${shot.width - 1}, 세로 0~${shot.height - 1})이어야 한다`
  const at = pointOf(input.x, input.y)
  if (!at) return { error: `x·y 는 ${range}` }
  if (kind === 'drag') {
    const to = pointOf(input.toX, input.toY)
    return to ? { action: { kind, at, to } } : { error: `toX·toY 는 ${range}` }
  }
  if (kind === 'scroll') {
    const { direction } = input
    const amount = input.amount ?? 3
    if (typeof direction !== 'string' || !SCROLL_DIRECTIONS.includes(direction)) return { error: 'direction 은 up·down·left·right 중 하나' }
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > MAX_SCROLL) return { error: `amount 는 1~${MAX_SCROLL} 정수` }
    return { action: { kind, at, direction: direction as ScrollDirection, amount } }
  }
  return { action: { kind: kind as 'click' | 'double_click' | 'right_click' | 'move', at } }
}

/** 도구 입력 → 차례대로 할 동작들. 한 동작 꼴(action)과 묶음 꼴(actions)을 받고, 하나라도 틀리면 아무것도 하지 않게 모두 먼저 본다 */
export function parseScreenActions(input: Record<string, unknown>, shot: Size | null): { actions: ScreenAction[]; isBatch: boolean } | { error: string } {
  const { actions: list } = input
  if (list === undefined) {
    const parsed = parseScreenAction(input, shot)
    return 'error' in parsed ? parsed : { actions: [parsed.action], isBatch: false }
  }
  if (input.action !== undefined) return { error: 'action 과 actions 중 하나만 쓴다' }
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_ACTIONS) return { error: `actions 는 동작 1~${MAX_ACTIONS}개의 배열` }
  const actions: ScreenAction[] = []
  for (const [index, item] of list.entries()) {
    const parsed = parseScreenAction((item ?? {}) as Record<string, unknown>, shot)
    if ('error' in parsed) return { error: batchError(index, parsed.error) }
    actions.push(parsed.action)
  }
  return { actions, isBatch: true }
}

export function hasAppToOpen(actions: readonly ScreenAction[]): boolean {
  return actions.some((action) => action.kind === 'open' && action.target.kind === 'app')
}

/** open 의 앱 이름을 모두 시작 메뉴와 맞춘다. 하나라도 못 정하면 거절 (parseScreenActions 처럼 아무것도 하기 전에) */
export function resolveApps(actions: readonly ScreenAction[], isBatch: boolean, apps: readonly StartApp[]): { actions: ScreenAction[] } | { error: string } {
  const resolved: ScreenAction[] = []
  for (const [index, action] of actions.entries()) {
    if (action.kind !== 'open' || action.target.kind !== 'app') {
      resolved.push(action)
      continue
    }
    const match = matchStartApp(action.target.name, apps)
    if ('error' in match) return { error: isBatch ? batchError(index, match.error) : match.error }
    resolved.push({ kind: 'open', target: { kind: 'app', ...match.app } })
  }
  return { actions: resolved }
}

/** 입력 하나 (도우미가 SendInput 으로 바꾼다). flags 는 Win32 MOUSEEVENTF_*·KEYEVENTF_* */
export type RawInput =
  | { type: 'move'; x: number; y: number }
  | { type: 'mouse'; flags: number; data: number }
  | { type: 'key'; vk: number; scan: number; flags: number }

const LEFT_DOWN = 0x0002
const LEFT_UP = 0x0004
const RIGHT_DOWN = 0x0008
const RIGHT_UP = 0x0010
const WHEEL = 0x0800
const HWHEEL = 0x1000
const WHEEL_NOTCH = 120
const KEY_EXTENDED = 0x0001
const KEY_UP = 0x0002
const KEY_UNICODE = 0x0004

/**
 * 한 번에(끊기지 않게) 넣는 입력 묶음. 묶음 사이마다 멈춤·넘겨받기를 본다.
 * 키 조합은 누름과 뗌이 한 묶음이라 눌린 채 남지 않고, 묶음을 넘어 눌러 두는 것은 끌기의 왼쪽 단추뿐이다 (isHolding)
 */
export interface InputStep {
  inputs: RawInput[]
  /** 이 묶음 뒤 커서가 있어야 할 자리 (옮기는 묶음만) */
  cursor?: Point
  /** 다음 묶음까지 (ms) */
  delayMs: number
  /** 이 묶음 뒤 왼쪽 단추를 누른 채다 — 여기서 멈추면 떼어야 한다 */
  isHolding?: boolean
}

/** 끌기 도중 멈출 때 왼쪽 단추 떼기 */
export const RELEASE_INPUTS: RawInput[] = [{ type: 'mouse', flags: LEFT_UP, data: 0 }]

const MOVE_SETTLE_MS = 60
const DRAG_STEPS = 12
const DRAG_STEP_MS = 20
const TYPE_CHUNK = 20
const TYPE_CHUNK_MS = 30

function moveStep(point: Point, delayMs: number): InputStep {
  return { inputs: [{ type: 'move', ...point }], cursor: point, delayMs }
}

function keyInput(vk: number, isUp: boolean): RawInput {
  return { type: 'key', vk, scan: 0, flags: (EXTENDED.has(vk) ? KEY_EXTENDED : 0) | (isUp ? KEY_UP : 0) }
}

/** 글자 하나 (코드 포인트). 줄바꿈·탭은 실제 키로, 그 밖은 입력기를 거치지 않는 유니코드 입력 */
function charInputs(char: string): RawInput[] {
  if (char === '\n' || char === '\t') {
    const vk = char === '\n' ? KEYS.enter : KEYS.tab
    return [keyInput(vk, false), keyInput(vk, true)]
  }
  return char.split('').flatMap((unit): RawInput[] => {
    const scan = unit.charCodeAt(0)
    return [
      { type: 'key', vk: 0, scan, flags: KEY_UNICODE },
      { type: 'key', vk: 0, scan, flags: KEY_UNICODE | KEY_UP },
    ]
  })
}

/** 동작 → 차례대로 넣을 묶음. wait·open 은 넣을 것이 없다 */
export function inputStepsOf(action: ScreenAction, shot: Size, screen: Size): InputStep[] {
  const real = (point: Point) => toScreenPoint(point, shot, screen)
  const button = (...flags: number[]): InputStep => ({ inputs: flags.map((flag) => ({ type: 'mouse', flags: flag, data: 0 })), delayMs: 0 })
  switch (action.kind) {
    case 'move':
      return [moveStep(real(action.at), 0)]
    case 'click':
      return [moveStep(real(action.at), MOVE_SETTLE_MS), button(LEFT_DOWN, LEFT_UP)]
    case 'double_click':
      return [moveStep(real(action.at), MOVE_SETTLE_MS), button(LEFT_DOWN, LEFT_UP, LEFT_DOWN, LEFT_UP)]
    case 'right_click':
      return [moveStep(real(action.at), MOVE_SETTLE_MS), button(RIGHT_DOWN, RIGHT_UP)]
    case 'drag': {
      const from = real(action.at)
      const to = real(action.to)
      const moves = Array.from({ length: DRAG_STEPS }, (_, index): InputStep => {
        const ratio = (index + 1) / DRAG_STEPS
        const point = { x: Math.round(from.x + (to.x - from.x) * ratio), y: Math.round(from.y + (to.y - from.y) * ratio) }
        return { ...moveStep(point, index === DRAG_STEPS - 1 ? MOVE_SETTLE_MS : DRAG_STEP_MS), isHolding: true }
      })
      return [moveStep(from, MOVE_SETTLE_MS), { ...button(LEFT_DOWN), delayMs: MOVE_SETTLE_MS, isHolding: true }, ...moves, button(LEFT_UP)]
    }
    case 'scroll': {
      const isVertical = action.direction === 'up' || action.direction === 'down'
      const sign = action.direction === 'up' || action.direction === 'right' ? 1 : -1
      const wheel: RawInput = { type: 'mouse', flags: isVertical ? WHEEL : HWHEEL, data: sign * WHEEL_NOTCH }
      return [moveStep(real(action.at), MOVE_SETTLE_MS), { inputs: Array.from({ length: action.amount }, () => wheel), delayMs: 0 }]
    }
    case 'type': {
      const chars = [...action.text]
      const steps: InputStep[] = []
      for (let i = 0; i < chars.length; i += TYPE_CHUNK) steps.push({ inputs: chars.slice(i, i + TYPE_CHUNK).flatMap(charInputs), delayMs: TYPE_CHUNK_MS })
      return steps
    }
    case 'key':
      return [{ inputs: [...action.codes.map((vk) => keyInput(vk, false)), ...[...action.codes].reverse().map((vk) => keyInput(vk, true))], delayMs: 0 }]
    case 'wait':
    case 'open':
      return []
  }
}
