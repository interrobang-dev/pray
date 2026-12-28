import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { encodeInputs, openScreenHelper, parseReply, ScreenHelperGoneError, ScreenRequestError } from './screenHelper.js'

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
