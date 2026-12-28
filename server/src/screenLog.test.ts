import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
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
