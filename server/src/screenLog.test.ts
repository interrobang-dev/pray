import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { appendScreenLog } from './screenLog.js'

it('폴더가 없으면 만들고 한 줄씩 덧붙인다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pray-screen-log-'))
  try {
    const path = join(dir, 'logs', 'screen-control.log')
    appendScreenLog(path, 'a1', '2026-01-01T00:00:00.000Z', { action: 'type', note: '두\n줄', chars: 3, result: 'ok' })
    appendScreenLog(path, 'a1', '2026-01-01T00:00:01.000Z', { action: 'end', result: 'finished' })
    const lines = readFileSync(path, 'utf8').trimEnd().split('\n')
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { time: '2026-01-01T00:00:00.000Z', id: 'a1', action: 'type', note: '두\n줄', chars: 3, result: 'ok' },
      { time: '2026-01-01T00:00:01.000Z', id: 'a1', action: 'end', result: 'finished' },
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function withLog(run: (path: string, append: (id: string, maxBytes: number) => void) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'pray-screen-log-'))
  try {
    const path = join(dir, 'screen-control.log')
    run(path, (id, maxBytes) => appendScreenLog(path, id, '2026-01-01T00:00:00.000Z', { action: 'look', result: 'ok' }, maxBytes))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const idsOf = (path: string) => readFileSync(path, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line).id)

it('한도 아래면 그대로 덧붙인다', () => {
  withLog((path, append) => {
    append('a', 1000)
    append('b', 1000)
    expect(idsOf(path)).toEqual(['a', 'b'])
    expect(existsSync(`${path}.1`)).toBe(false)
  })
})

it('한도를 넘으면 .1 로 넘기고 새 파일에 이어 쓰며, 다음 넘김은 옛 .1 을 덮는다', () => {
  withLog((path, append) => {
    append('a', 1)
    append('b', 1)
    expect(idsOf(`${path}.1`)).toEqual(['a'])
    expect(idsOf(path)).toEqual(['b'])
    append('c', 1)
    expect(idsOf(`${path}.1`)).toEqual(['b'])
    expect(idsOf(path)).toEqual(['c'])
  })
})

it('넘기지 못하면 던지지 않고 지금 파일에 이어 쓴다', () => {
  withLog((path, append) => {
    mkdirSync(`${path}.1`)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      append('a', 1)
      append('b', 1)
      expect(idsOf(path)).toEqual(['a', 'b'])
      expect(error).toHaveBeenCalledOnce()
    } finally {
      error.mockRestore()
    }
  })
})
