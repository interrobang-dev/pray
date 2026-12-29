import { describe, expect, it } from 'vitest'
import { hasShellCommand, isShellMode, shellOutputTitle, SHELL_OUTPUT_CHARS, SHELL_OUTPUT_LINES } from './shellMode'

describe('셸 모드', () => {
  it('`!` 로 시작하면 셸 모드, 명령이 있어야 보낸다', () => {
    expect([isShellMode('!'), hasShellCommand('!')]).toEqual([true, false])
    expect([isShellMode('! '), hasShellCommand('! ')]).toEqual([true, false])
    expect([isShellMode('!ls'), hasShellCommand('!ls')]).toEqual([true, true])
    expect([isShellMode('ls!'), hasShellCommand('ls!')]).toEqual([false, false])
  })

  it('짧은 출력은 그대로, 줄이 많거나 글자가 많으면 접는다', () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `${index}`).join('\n')
    expect(shellOutputTitle(lines(SHELL_OUTPUT_LINES))).toBeNull()
    expect(shellOutputTitle(lines(300))).toBe('Output · 300 lines')
    expect(shellOutputTitle('x'.repeat(SHELL_OUTPUT_CHARS + 1))).toBe('Output · 1 line')
  })
})
