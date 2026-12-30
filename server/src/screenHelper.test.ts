import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { encodeInputs, helperEnv, openScreenHelper, parseApps, parseReply, ScreenHelperGoneError, ScreenRequestError } from './screenHelper.js'

const base64 = (text: string) => Buffer.from(text).toString('base64')

/** 가짜 powershell: 요청 줄을 받아 답 줄을 준다 (실제 프로세스를 띄우지 않는다) */
function fakeSpawn(answer: (line: string) => string | null) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), isKilled: false, kill: () => (child.isKilled = true) })
  const lines: string[] = []
  child.stdin.on('data', (chunk) => {
    for (const line of String(chunk).trim().split('\n')) {
      lines.push(line)
      const reply = answer(line)
      if (reply) child.stdout.write(`${reply}\n`)
    }
  })
  return { child, lines, spawn: (() => child) as never }
}

describe('도우미 줄 규칙', () => {
  it('입력 묶음을 글로', () => {
    expect(
      encodeInputs([
        { type: 'move', x: 5, y: 6 },
        { type: 'mouse', flags: 0x800, data: -120 },
        { type: 'key', vk: 0, scan: 44032, flags: 4 },
      ]),
    ).toBe('m,5,6;b,2048,-120;k,0,44032,4')
  })
  it('응답 해석: 창 제목 없음·그림·오류·깨진 줄', () => {
    expect(parseReply('3 ok -10 20 1920 1080 -')).toEqual({ id: 3, position: { cursor: { x: -10, y: 20 }, screen: { width: 1920, height: 1080 }, title: '' }, data: null })
    expect(parseReply(`4 ok 1 2 3 4 ${base64('메모장')} QUJD`)).toMatchObject({ position: { title: '메모장' }, data: 'QUJD' })
    expect(parseReply(`5 err ${base64('막힘')}`)).toEqual({ id: 5, error: '막힘' })
    for (const line of ['', 'hello', '3 ok 1 2', '3 ok a b c d -']) expect(parseReply(line)).toBeNull()
  })
})

describe('openScreenHelper', () => {
  it('요청을 보내고 번호로 답을 맞춘다. 오류 답은 그 요청만 실패한다', async () => {
    const { lines, spawn } = fakeSpawn((line) => {
      const id = line.split(' ')[0]
      return line.includes('input') ? `${id} err ${base64('blocked')}` : `${id} ok 1 2 1920 1080 -${/shot|probe/.test(line) ? ' QUJD' : ''}`
    })
    const driver = openScreenHelper(spawn)
    expect((await driver.position()).cursor).toEqual({ x: 1, y: 2 })
    await expect(driver.input([{ type: 'move', x: 1, y: 1 }], { width: 1920, height: 1080 })).rejects.toThrow(ScreenRequestError)
    expect((await driver.shot({ width: 10, height: 5 })).data).toBe('QUJD')
    await driver.shot({ width: 10, height: 5 }, { x: 1, y: 2, width: 20, height: 10 })
    expect((await driver.probe()).digest).toBe('QUJD')
    expect(lines).toEqual(['1 pos', '2 input 1920 1080 m,1,1', '3 shot 10 5', '4 shot 10 5 1 2 20 10', '5 probe'])
    driver.close()
  })
  it('앱 목록을 읽고, 여는 값은 구분자·줄바꿈이 있어도 한 칸으로 넘긴다', async () => {
    const list = base64(['메모장', 'Ms.Notepad!App', 'Notepad++', '{6D80}\\n p\\notepad++.exe'].join('\0'))
    const { lines, spawn } = fakeSpawn((line) => `${line.split(' ')[0]} ok 1 2 1920 1080 -${line.endsWith('apps') ? ` ${list}` : ''}`)
    const driver = openScreenHelper(spawn)
    const apps = await driver.apps()
    expect(apps).toEqual([{ name: '메모장', id: 'Ms.Notepad!App' }, { name: 'Notepad++', id: '{6D80}\\n p\\notepad++.exe' }])
    const url = 'https://a.com/?q=%22x%22&b=%PATH%'
    await driver.open({ kind: 'app', ...apps[1] })
    await driver.open({ kind: 'url', url })
    await driver.open({ kind: 'app', name: 'x', id: 'a b\n9 open url x' })
    await expect(driver.open({ kind: 'app', name: '메모장', id: null })).rejects.toThrow(ScreenRequestError)
    expect(lines).toEqual(['1 apps', `2 open app ${base64(apps[1].id)}`, `3 open url ${base64(url)}`, `4 open app ${base64('a b\n9 open url x')}`])
    driver.close()
  })
  it('연속 화면: 해시가 아는 것과 같으면 그림이 없고, 그림 없이 다른 해시면 실패다', async () => {
    const answers = ['abc:QUJD', 'abc', 'def']
    const { lines, spawn } = fakeSpawn((line) => `${line.split(' ')[0]} ok 1 2 1920 1080 - ${answers.shift()}`)
    const driver = openScreenHelper(spawn)
    const size = { width: 10, height: 5 }
    expect(await driver.live(size, 60, null)).toMatchObject({ tag: 'abc', data: 'QUJD' })
    expect(await driver.live(size, 60, 'abc')).toMatchObject({ tag: 'abc', data: null })
    await expect(driver.live(size, 60, 'abc')).rejects.toThrow(ScreenRequestError)
    expect(lines).toEqual(['1 live 10 5 60 -', '2 live 10 5 60 abc', '3 live 10 5 60 abc'])
    expect(driver.isGone()).toBe(false)
    driver.close()
    expect(driver.isGone()).toBe(true)
  })
  it('빈 앱 목록', () => {
    expect(parseApps('-')).toEqual([])
  })
  it('연 앱이 물려받지 않게 Pray·Claude·Electron 환경변수를 뺀다', () => {
    const env = helperEnv({ Path: 'C:/x', USERPROFILE: 'C:/u', ELECTRON_RUN_AS_NODE: '1', PRAY_APP_WEB_DIST: 'x', CLAUDECODE: '1', CLAUDE_X: '1', NO_COLOR: '1' })
    expect(Object.keys(env).sort()).toEqual(['PRAY_SCREEN_SOURCE', 'Path', 'USERPROFILE'])
  })
  it('프로세스가 끝나면 기다리던 요청과 그 뒤 요청이 모두 실패한다', async () => {
    const { child, spawn } = fakeSpawn(() => null)
    const driver = openScreenHelper(spawn)
    const waiting = driver.position()
    child.emit('exit', 1)
    await expect(waiting).rejects.toThrow(ScreenHelperGoneError)
    await expect(driver.position()).rejects.toThrow(ScreenHelperGoneError)
  })
  it('닫으면 프로세스를 끈다', () => {
    const { child, spawn } = fakeSpawn(() => null)
    openScreenHelper(spawn).close()
    expect(child.isKilled).toBe(true)
  })
})
