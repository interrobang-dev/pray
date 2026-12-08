// 규칙 문서(.claude/rules/*.md·CLAUDE.md) 검사. 코드가 아니라 문서를 보지만 npm test 에 넣으려고 server 에 둔다.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const RULES = join(ROOT, '.claude', 'rules')
const MAX_CHARS = 40_000
// 저장소를 훑을 때 건너뛰는 폴더 (빌드 결과·의존성)
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'release', 'build', '.gradle'])
// 가리킴처럼 생겼지만 실제 파일이 아닌 이름 (CLAUDE.md 의 "→ xxx.md" 설명)
const PLACEHOLDERS = new Set(['xxx.md'])

const read = (path: string) => readFileSync(path, 'utf8').replace(/\r/g, '')
const ruleFiles = readdirSync(RULES)
  .filter((f) => f.endsWith('.md'))
  .sort()

// Claude Code paths 글롭(**, *, ?, {a,b}) → 정규식
function globToRegExp(glob: string): RegExp {
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          re += '(?:.*/)?'
          i += 2
        } else {
          re += '.*'
          i += 1
        }
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if (c === '{') re += '(?:'
    else if (c === '}') re += ')'
    else if (c === ',') re += '|'
    else if ('.+^$()|[]\\'.includes(c)) re += '\\' + c
    else re += c
  }
  return new RegExp('^' + re + '$')
}

// frontmatter 의 paths 목록. frontmatter 나 paths 가 없으면 null
function pathsOf(text: string): string[] | null {
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/)
  if (!fm) return null
  const block = fm[1].match(/^paths:\s*\n((?:[ \t]+-.*(?:\n|$))+)/m)
  if (!block) return null
  return [...block[1].matchAll(/^\s*-\s*["']?([^"'\n]+?)["']?\s*$/gm)].map((m) => m[1].trim())
}

function walk(dir: string, rel: string, out: string[]): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue
    const relPath = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) walk(join(dir, e.name), relPath, out)
    else out.push(relPath)
  }
  return out
}

// 가리킴으로 보는 꼴: 경로 없이 쓴 소문자 kebab 이름 + ".md" (예 "→ host.md", "`tray.md`", "web-app.md 에").
// 앞 글자가 글자·숫자·_·/·\·.·<·>·- 이면 경로의 한 조각이거나 자리표시라 뺀다
// (docs/plans/…-design.md, `.claude/rules/<주제>.md`). CLAUDE.md 처럼 대문자로 시작하는 이름도 뺀다.
const REFERENCE = /(?<![\w/\\.<>-])([a-z][a-z0-9-]*\.md)\b/g

describe('규칙 문서', () => {
  it(`rules 파일은 모두 ${MAX_CHARS.toLocaleString()}자 이하다 (CR 제외)`, () => {
    const over = ruleFiles
      .map((f) => ({ f, n: read(join(RULES, f)).length }))
      .filter(({ n }) => n > MAX_CHARS)
      .map(({ f, n }) => `${f}: ${n.toLocaleString()}자 (${(n - MAX_CHARS).toLocaleString()}자 넘음) — 주제로 나눠 새 rules 파일로 옮긴다 (CLAUDE.md "문서를 고치는 곳")`)
    expect(over).toEqual([])
  })

  it('rules 파일마다 frontmatter paths 가 있고 글롭마다 실제 파일 하나 이상에 닿는다', () => {
    const repoFiles = walk(ROOT, '', [])
    const problems: string[] = []
    for (const f of ruleFiles) {
      const globs = pathsOf(read(join(RULES, f)))
      if (!globs || globs.length === 0) {
        problems.push(`${f}: frontmatter paths 가 없다 — 맨 위에 ---\\npaths:\\n  - "<글롭>"\\n--- 를 넣는다`)
        continue
      }
      for (const g of globs) {
        const re = globToRegExp(g)
        if (!repoFiles.some((p) => re.test(p))) problems.push(`${f}: 죽은 글롭 "${g}" — 닿는 파일이 없다. 옮겨진 파일 경로로 고치거나 지운다`)
      }
    }
    expect(problems).toEqual([])
  })

  it('CLAUDE.md 문서 지도 표의 파일 목록이 .claude/rules 의 실제 파일 목록과 같다', () => {
    const claude = read(join(ROOT, 'CLAUDE.md'))
    const section = claude.split(/^## /m).find((s) => s.startsWith('문서 지도'))
    expect(section, 'CLAUDE.md 에 "## 문서 지도" 절이 없다').toBeDefined()
    const listed = [...section!.matchAll(/^\| `([^`]+\.md)` \|/gm)].map((m) => m[1])
    const problems = [
      ...ruleFiles.filter((f) => !listed.includes(f)).map((f) => `${f}: .claude/rules 에 있는데 CLAUDE.md 문서 지도 표에 없다 — 표에 한 줄 더한다`),
      ...listed.filter((f) => !ruleFiles.includes(f)).map((f) => `${f}: CLAUDE.md 문서 지도 표에 있는데 .claude/rules 에 없다 — 표에서 지우거나 이름을 고친다`),
      ...listed.filter((f, i) => listed.indexOf(f) !== i).map((f) => `${f}: CLAUDE.md 문서 지도 표에 두 번 있다`),
    ]
    expect(problems).toEqual([])
  })

  it('CLAUDE.md 와 rules 본문이 가리키는 rules 파일이 실제로 있다', () => {
    const problems: string[] = []
    const docs = [['CLAUDE.md', join(ROOT, 'CLAUDE.md')], ...ruleFiles.map((f) => [`.claude/rules/${f}`, join(RULES, f)])]
    for (const [name, path] of docs) {
      const lines = read(path).split('\n')
      lines.forEach((line, i) => {
        for (const m of line.matchAll(REFERENCE)) {
          const target = m[1]
          if (PLACEHOLDERS.has(target) || ruleFiles.includes(target)) continue
          problems.push(`${name}:${i + 1}: "${target}" 가 .claude/rules 에 없다 — 옮겨진 파일 이름으로 고친다`)
        }
      })
    }
    expect(problems).toEqual([])
  })
})
