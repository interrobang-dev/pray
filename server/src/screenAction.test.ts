import { describe, expect, it } from 'vitest'
import { inputStepsOf, isTakenOver, matchStartApp, MAX_APP_CANDIDATES, MAX_URL, parseKeys, resolveApps, parseLine, parseRegion, parseScreenAction, parseScreenActions, shotSizeOf, toScreenPoint, toScreenRegion, toShotPoint, type ScreenAction, parsePointed, pointedPixel } from './screenAction.js'

const screen = { width: 1920, height: 1080 }
const shot = { width: 1456, height: 819 }
const actionOf = (input: Record<string, unknown>): ScreenAction => {
  const parsed = parseScreenAction(input, shot)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed.action
}

describe('shotSizeOf', () => {
  it('Claude 가 다시 줄이지 않는 가장 큰 크기로 (문서의 값과 같다)', () => {
    expect(shotSizeOf(screen)).toEqual(shot)
    expect(shotSizeOf({ width: 1075, height: 1520 })).toEqual({ width: 924, height: 1307 })
  })
  it('어떤 화면이든 상한 안이고 작은 화면은 그대로', () => {
    for (const size of [{ width: 2560, height: 1440 }, { width: 3840, height: 2160 }, { width: 3440, height: 1440 }, { width: 1080, height: 1920 }, { width: 5120, height: 1440 }]) {
      const result = shotSizeOf(size)
      expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(1568)
      expect(Math.ceil(result.width / 28) * Math.ceil(result.height / 28)).toBeLessThanOrEqual(1568)
      expect(result.width / result.height).toBeCloseTo(size.width / size.height, 1)
    }
    expect(shotSizeOf({ width: 1024, height: 768 })).toEqual({ width: 1024, height: 768 })
  })
})

describe('확대 영역', () => {
  it('넘치면 그림 끝까지로 자르고, 너무 작거나 꼴이 틀리면 거절', () => {
    expect(parseRegion({ x: 1400, y: 800, width: 500, height: 500 }, shot)).toEqual({ region: { x: 1400, y: 800, width: 56, height: 19 } })
    for (const value of [null, {}, { x: 0, y: 0, width: 9, height: 50 }, { x: -1, y: 0, width: 50, height: 50 }, { x: 2000, y: 0, width: 50, height: 50 }, { x: '1', y: 0, width: 50, height: 50 }]) {
      expect(parseRegion(value, shot)).toHaveProperty('error')
    }
    expect(parseRegion({ x: 0, y: 0, width: 50, height: 50 }, null)).toHaveProperty('error')
  })
  it('실제 픽셀 영역은 화면을 넘지 않는다', () => {
    expect(toScreenRegion({ x: 0, y: 0, ...shot }, shot, screen)).toEqual({ x: 0, y: 0, ...screen })
    expect(toScreenRegion({ x: 1400, y: 800, width: 56, height: 19 }, shot, screen)).toEqual({ x: 1846, y: 1054, width: 74, height: 26 })
  })
})

describe('parseScreenActions', () => {
  it('한 동작 꼴과 묶음 꼴', () => {
    expect(parseScreenActions({ action: 'wait', ms: 1 }, null)).toEqual({ actions: [{ kind: 'wait', ms: 1 }], isBatch: false })
    expect(parseScreenActions({ actions: [{ action: 'wait', ms: 1 }] }, null)).toEqual({ actions: [{ kind: 'wait', ms: 1 }], isBatch: true })
  })
  it('비었거나 다섯을 넘거나 둘을 섞으면 거절', () => {
    const wait = { action: 'wait', ms: 1 }
    expect(parseScreenActions({ actions: Array(5).fill(wait) }, null)).toHaveProperty('actions')
    for (const input of [{ actions: [] }, { actions: Array(6).fill(wait) }, { actions: 'x' }, { actions: [null] }, { ...wait, actions: [wait] }, {}]) expect(parseScreenActions(input, null)).toHaveProperty('error')
  })
})

describe('좌표 환산', () => {
  it('그림 픽셀이 덮는 자리의 가운데로 가고 되돌리면 같은 그림 픽셀이다', () => {
    expect(toScreenPoint({ x: 0, y: 0 }, shot, screen)).toEqual({ x: 0, y: 0 })
    expect(toScreenPoint({ x: 728, y: 409 }, shot, screen)).toEqual({ x: 960, y: 540 })
    for (const point of [{ x: 0, y: 0 }, { x: 17, y: 803 }, { x: 1000, y: 333 }, { x: 1455, y: 818 }]) {
      expect(toShotPoint(toScreenPoint(point, shot, screen), shot, screen)).toEqual(point)
    }
  })
  it('화면 밖으로 나가지 않고, 다른 모니터의 커서는 null', () => {
    expect(toScreenPoint({ x: 1455.9, y: 818.9 }, shot, screen)).toEqual({ x: 1919, y: 1079 })
    expect(toShotPoint({ x: -5, y: 10 }, shot, screen)).toBeNull()
    expect(toShotPoint({ x: 1920, y: 10 }, shot, screen)).toBeNull()
  })
})

describe('isTakenOver', () => {
  it('둔 자리가 없거나 떨림 안이면 아니고, 넘으면 넘겨받은 것', () => {
    expect(isTakenOver(null, { x: 500, y: 500 })).toBe(false)
    expect(isTakenOver({ x: 100, y: 100 }, { x: 104, y: 96 })).toBe(false)
    expect(isTakenOver({ x: 100, y: 100 }, { x: 105, y: 100 })).toBe(true)
    expect(isTakenOver({ x: 100, y: 100 }, { x: 100, y: 95 })).toBe(true)
  })
})

describe('parseKeys', () => {
  it('수식 키를 앞에 둔 조합과 키 하나', () => {
    expect(parseKeys('Ctrl+Shift+S')).toEqual({ codes: [0x11, 0x10, 0x53] })
    expect(parseKeys('enter')).toEqual({ codes: [0x0d] })
    expect(parseKeys('win')).toEqual({ codes: [0x5b] })
    expect(parseKeys('alt+f4')).toEqual({ codes: [0x12, 0x73] })
    expect(parseKeys('ctrl+-')).toEqual({ codes: [0x11, 0xbd] })
  })
  it('모르는 키·틀린 순서·겹친 키·잠금은 거절', () => {
    for (const keys of ['', 'foo', 's+ctrl', 'a+b', 'ctrl+ctrl', 'ctrl+', 'win+l', 'ctrl+alt+delete', 'ctrl+alt+esc', 'alt+ctrl+shift+escape', 3, undefined]) expect(parseKeys(keys), String(keys)).toHaveProperty('error')
  })
})

describe('parseScreenAction', () => {
  it('좌표는 마지막 그림 안이어야 하고, 그림을 본 적이 없으면 좌표를 쓸 수 없다', () => {
    expect(actionOf({ action: 'click', x: 10, y: 20 })).toEqual({ kind: 'click', at: { x: 10, y: 20 } })
    for (const bad of [{ x: 1456, y: 0 }, { x: -1, y: 0 }, { x: 5 }, { x: '5', y: 5 }, { x: NaN, y: 5 }]) expect(parseScreenAction({ action: 'click', ...bad }, shot)).toHaveProperty('error')
    expect(parseScreenAction({ action: 'click', x: 1, y: 1 }, null)).toHaveProperty('error')
    expect(parseScreenAction({ action: 'key', keys: 'enter' }, null)).toHaveProperty('action')
  })
  it('동작마다 필요한 칸을 본다', () => {
    expect(actionOf({ action: 'scroll', x: 1, y: 1, direction: 'down' })).toMatchObject({ amount: 3 })
    for (const bad of [
      { action: 'fly' },
      {},
      { action: 'drag', x: 1, y: 1 },
      { action: 'scroll', x: 1, y: 1 },
      { action: 'scroll', x: 1, y: 1, direction: 'down', amount: 21 },
      { action: 'type', text: '' },
      { action: 'type', text: 'a'.repeat(2001) },
      { action: 'type', text: 'a\u001bb' },
      { action: 'wait', ms: 10_001 },
      { action: 'wait' },
    ])
      expect(parseScreenAction(bad, shot), JSON.stringify(bad)).toHaveProperty('error')
  })
  it('메모는 한 줄로 만들고 비었거나 길면 null', () => {
    expect(parseLine('  메모장\n열기 ', 120)).toBe('메모장 열기')
    expect(parseLine('  ', 120)).toBeNull()
    expect(parseLine('a'.repeat(121), 120)).toBeNull()
    expect(parseLine(undefined, 120)).toBeNull()
  })
})

describe('open 의 칸', () => {
  const urlOf = (url: unknown) => {
    const action = actionOf({ action: 'open', url })
    return action.kind === 'open' && action.target.kind === 'url' ? action.target.url : null
  }

  it('app 과 url 중 하나만, 그림을 본 적이 없어도 된다', () => {
    expect(parseScreenAction({ action: 'open', app: ' 메모장\n' }, null)).toEqual({ action: { kind: 'open', target: { kind: 'app', name: '메모장', id: null } } })
    for (const bad of [{}, { app: '메모장', url: 'https://a.com' }, { app: '' }, { app: 3 }, { app: null }, { app: 'a'.repeat(101) }, { url: '' }, { url: 3 }, { url: null }]) {
      expect(parseScreenAction({ action: 'open', ...bad }, shot), JSON.stringify(bad)).toHaveProperty('error')
    }
  })
  it('http·https 가 아닌 주소는 거절', () => {
    for (const url of ['file:///C:/Windows/notepad.exe', 'javascript:alert(1)', 'java\nscript:alert(1)', 'shell:AppsFolder', 'ms-settings:display', 'C:\\Windows\\notepad.exe', '\\\\server\\share', 'data:text/html,x', 'view-source:https://a.com', 'example.com', 'calc', 'http://', '--new-window https://a.com']) {
      expect(parseScreenAction({ action: 'open', url }, shot), url).toHaveProperty('error')
    }
  })
  it('특수문자가 든 주소는 공백·따옴표가 없는 ASCII 하나가 된다', () => {
    expect(urlOf('https://a.com/?q=1&b=2')).toBe('https://a.com/?q=1&b=2')
    expect(urlOf('  HTTPS://A.com ')).toBe('https://a.com/')
    expect(urlOf('https://a.com/a b?q="x" & calc.exe')).toBe('https://a.com/a%20b?q=%22x%22%20&%20calc.exe')
    expect(urlOf('https://a.com/%PATH%?x=100%25')).toBe('https://a.com/%PATH%?x=100%25')
    for (const url of ['https://a.com/" --flag "', 'https://a.com/#" --flag', 'https://a.com/?a\r\nb', 'https://한글.kr/검색?q=날씨 "서울"', 'https://u"s:p w@a.com/']) expect(urlOf(url), url).toMatch(/^https:\/\/[!#-~]+$/)
  })
  it('길이는 인코딩한 뒤로 본다', () => {
    const base = 'https://a.com/'
    expect(urlOf(base + 'a'.repeat(MAX_URL - base.length))).toHaveLength(MAX_URL)
    expect(parseScreenAction({ action: 'open', url: base + 'a'.repeat(MAX_URL - base.length + 1) }, shot)).toHaveProperty('error')
    expect(parseScreenAction({ action: 'open', url: base + '가'.repeat(300) }, shot)).toHaveProperty('error')
  })
})

describe('matchStartApp', () => {
  const apps = ['메모장', 'Google Chrome', 'Chrome Remote Desktop', 'Notepad++', 'Visual Studio Code', 'Visual Studio Installer', '계산기', 'Excel', 'Excel Viewer'].map((name, index) => ({ name, id: `id${index}` }))
  const errorOf = (name: string, list = apps) => {
    const match = matchStartApp(name, list)
    return 'error' in match ? match.error : `열림: ${match.app.name}`
  }

  it('대소문자를 무시한 완전 일치가 부분 일치보다 먼저', () => {
    expect(matchStartApp('excel', apps)).toEqual({ app: { name: 'Excel', id: 'id7' } })
    expect(matchStartApp('google  chrome', apps)).toMatchObject({ app: { name: 'Google Chrome' } })
    expect(matchStartApp('메모장'.normalize('NFD'), apps)).toMatchObject({ app: { name: '메모장' } })
  })
  it('부분 일치는 하나뿐일 때만', () => {
    expect(matchStartApp('studio code', apps)).toMatchObject({ app: { name: 'Visual Studio Code' } })
    expect(matchStartApp('notepad', apps)).toMatchObject({ app: { name: 'Notepad++' } })
    expect(errorOf('chrome')).toContain('2개다: "Google Chrome", "Chrome Remote Desktop".')
  })
  it('없으면 비슷한 이름을, 비슷한 것도 없으면 없다고만', () => {
    expect(errorOf('계산기 앱')).toContain('비슷한 이름: "계산기"')
    expect(errorOf('Chrome 브라우저')).toContain('"Google Chrome"')
    expect(errorOf('카카오톡')).toContain('앱이 없다')
    expect(errorOf('카카오톡')).not.toContain('비슷한')
    expect(errorOf('calculator', [{ name: 'Configuration tutorial', id: '1' }])).not.toContain('비슷한')
    expect(errorOf('메모장', [])).toContain('앱이 없다')
  })
  it('후보는 정한 수까지, 같은 이름이 여럿이면 고르지 않는다', () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ name: `Tool ${index}`, id: String(index) }))
    expect(errorOf('tool', many).match(/"Tool \d+"/g)).toHaveLength(MAX_APP_CANDIDATES)
    expect(errorOf('tool', many)).toContain('20개')
    expect(errorOf('A', [{ name: 'A', id: '1' }, { name: 'a', id: '2' }])).toContain('고를 수 없다')
  })
  it('묶음에서 몇 번째가 틀렸는지 알리고, 다른 동작은 그대로 둔다', () => {
    const open = (name: string): ScreenAction => ({ kind: 'open', target: { kind: 'app', name, id: null } })
    const wait: ScreenAction = { kind: 'wait', ms: 1 }
    const url: ScreenAction = { kind: 'open', target: { kind: 'url', url: 'https://a.com/' } }
    expect(resolveApps([wait, url, open('notepad')], true, apps)).toEqual({ actions: [wait, url, { kind: 'open', target: { kind: 'app', name: 'Notepad++', id: 'id3' } }] })
    expect(resolveApps([wait, open('없는앱')], true, apps)).toMatchObject({ error: expect.stringMatching(/^2번째 동작이 틀려/) })
    expect(resolveApps([open('없는앱')], false, apps)).toMatchObject({ error: expect.stringMatching(/^시작 메뉴에/) })
  })
})

describe('inputStepsOf', () => {
  const steps = (input: Record<string, unknown>) => inputStepsOf(actionOf(input), shot, screen)

  it('누르기는 먼저 옮기고 그다음 누름·뗌을 한 묶음으로', () => {
    const [move, press] = steps({ action: 'click', x: 728, y: 409 })
    expect(move).toMatchObject({ inputs: [{ type: 'move', x: 960, y: 540 }], cursor: { x: 960, y: 540 } })
    expect(press.inputs.map((input) => input.type === 'mouse' && input.flags)).toEqual([2, 4])
    expect(steps({ action: 'double_click', x: 1, y: 1 })[1].inputs).toHaveLength(4)
    expect(steps({ action: 'right_click', x: 1, y: 1 })[1].inputs).toMatchObject([{ flags: 8 }, { flags: 16 }])
  })
  it('끌기는 누른 동안만 isHolding 이고 끝 자리에서 뗀다', () => {
    const all = steps({ action: 'drag', x: 0, y: 0, toX: 728, toY: 409 })
    expect(all[0].isHolding).toBeFalsy()
    expect(all.slice(1, -1).every((step) => step.isHolding)).toBe(true)
    expect(all.at(-2)?.cursor).toEqual({ x: 960, y: 540 })
    expect(all.at(-1)).toMatchObject({ inputs: [{ flags: 4 }] })
    expect(all.at(-1)?.isHolding).toBeFalsy()
  })
  it('스크롤 방향', () => {
    expect(steps({ action: 'scroll', x: 1, y: 1, direction: 'down', amount: 2 })[1].inputs).toEqual([
      { type: 'mouse', flags: 0x800, data: -120 },
      { type: 'mouse', flags: 0x800, data: -120 },
    ])
    expect(steps({ action: 'scroll', x: 1, y: 1, direction: 'right', amount: 1 })[1].inputs).toEqual([{ type: 'mouse', flags: 0x1000, data: 120 }])
  })
  it('글은 스무 자씩, 한글·이모지는 유니코드 입력, 줄바꿈은 Enter', () => {
    const text = `${'가'.repeat(19)}😀\n끝`
    const all = steps({ action: 'type', text })
    expect(all).toHaveLength(2)
    // 이모지는 UTF-16 두 단위라 누름·뗌 네 개이고 묶음 사이에서 갈리지 않는다
    expect(all[0].inputs).toHaveLength(19 * 2 + 4)
    expect(all[0].inputs[0]).toEqual({ type: 'key', vk: 0, scan: '가'.charCodeAt(0), flags: 4 })
    expect(all[1].inputs.slice(0, 2)).toEqual([
      { type: 'key', vk: 0x0d, scan: 0, flags: 0 },
      { type: 'key', vk: 0x0d, scan: 0, flags: 2 },
    ])
  })
  it('키 조합은 누른 반대 순서로 떼고 한 묶음이다. 화살표는 확장 키', () => {
    const [step, ...rest] = steps({ action: 'key', keys: 'ctrl+left' })
    expect(rest).toEqual([])
    expect(step.inputs).toEqual([
      { type: 'key', vk: 0x11, scan: 0, flags: 0 },
      { type: 'key', vk: 0x25, scan: 0, flags: 1 },
      { type: 'key', vk: 0x25, scan: 0, flags: 3 },
      { type: 'key', vk: 0x11, scan: 0, flags: 2 },
    ])
    expect(steps({ action: 'wait', ms: 100 })).toEqual([])
  })
})

describe('짚은 자리', () => {
  it('0~1 숫자 둘만 받는다', () => {
    expect(parsePointed({ x: 0, y: 1, extra: 'a' })).toEqual({ x: 0, y: 1 })
    for (const value of [undefined, null, 'a', {}, { x: 0.5 }, { x: '0.5', y: 0.5 }, { x: NaN, y: 0 }, { x: -0.1, y: 0 }, { x: 0, y: 1.1 }]) expect(parsePointed(value)).toBeNull()
  })
  it('그림 끝을 넘지 않는 픽셀로 바꾼다', () => {
    expect(pointedPixel({ x: 0, y: 0 }, { width: 1456, height: 819 })).toEqual({ x: 0, y: 0 })
    expect(pointedPixel({ x: 1, y: 1 }, { width: 1456, height: 819 })).toEqual({ x: 1455, y: 818 })
  })
})
