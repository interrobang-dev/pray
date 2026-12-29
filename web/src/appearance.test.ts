import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ACCENT_VAR_NAMES,
  CHAT_ATTRIBUTE_NAMES,
  CHAT_CHOICE_KEYS,
  CHAT_COLOR_OPTIONS,
  CHAT_OPTIONS,
  DEFAULT_APPEARANCE,
  DEFAULT_CHAT_STYLE,
  chatAttributes,
  chatColorVars,
  chatColorWarnings,
  isWorkOpen,
  accentVars,
  appearanceBoot,
  ringVars,
  toOklch,
  contrast,
  documentState,
  mix,
  normalizeHex,
  overrideVars,
  paletteVars,
  parseAppearance,
  parseThemeChoice,
  resolveMode,
  serializeAppearance,
  type Appearance,
  type Mode,
  type ThemeChoice,
} from './appearance'
import { ACCENT_PRESETS, DEFAULT_VARS, PALETTES, type VarName } from './palettes'

const styleCss = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const MODES: Mode[] = ['light', 'dark']

/** style.css 의 한 선택자 블록 안 `--이름: 값;` */
function cssVars(selector: string): Record<string, string> {
  const start = styleCss.indexOf(`${selector} {`)
  expect(start).toBeGreaterThanOrEqual(0)
  const body = styleCss.slice(start, styleCss.indexOf('\n}', start))
  return Object.fromEntries([...body.matchAll(/^\s*--([a-z0-9-]+):\s*([^;]+);/gm)].map((match) => [match[1], match[2].trim()]))
}

describe('parseAppearance', () => {
  it('없거나 깨진 값은 기본값', () => {
    expect(parseAppearance(null)).toEqual(DEFAULT_APPEARANCE)
    expect(parseAppearance('{')).toEqual(DEFAULT_APPEARANCE)
    expect(parseAppearance('"x"')).toEqual(DEFAULT_APPEARANCE)
  })
  it('모르는 항목만 기본값', () => {
    expect(parseAppearance(JSON.stringify({ palette: 'nord', accent: 'nope', fontSize: 'huge' }))).toEqual({ palette: 'nord', accent: 'palette', fontSize: 'normal', chat: DEFAULT_CHAT_STYLE })
    expect(parseAppearance(JSON.stringify({ palette: 'nope', accent: '#12ab34', fontSize: 'large' }))).toEqual({ palette: 'default', accent: '#12ab34', fontSize: 'large', chat: DEFAULT_CHAT_STYLE })
    expect(parseAppearance(JSON.stringify({ accent: '#12AB34' })).accent).toBe('palette')
  })
  it('테마 선택', () => {
    expect(parseThemeChoice('dark')).toBe('dark')
    expect(parseThemeChoice('nope')).toBe('system')
    expect(resolveMode('system', true)).toBe('dark')
    expect(resolveMode('light', true)).toBe('light')
  })
})

describe('color math', () => {
  it('normalizeHex', () => {
    expect(normalizeHex(' #ABCDEF ')).toBe('#abcdef')
    expect(normalizeHex('abc')).toBe('#aabbcc')
    expect(normalizeHex('#abcd')).toBeNull()
    expect(normalizeHex('red')).toBeNull()
  })
  it('contrast·mix', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrast('#777777', '#777777')).toBe(1)
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
  })
})

describe('Default 팔레트', () => {
  it('palettes.ts 의 DEFAULT_VARS 가 style.css 맨 위 변수와 같다', () => {
    const light = cssVars(':root')
    const dark = { ...light, ...cssVars(":root[data-theme='dark']") }
    // 색이 아닌 토큰(글자 배율·둥글기)은 팔레트와 무관해 DEFAULT_VARS 에 없다
    const colorsOnly = (vars: Record<string, string>) => Object.fromEntries(Object.entries(vars).filter(([name]) => name !== 'font-scale' && !name.startsWith('radius-')))
    const lightColors = colorsOnly(light)
    const darkColors = colorsOnly(dark)
    expect(DEFAULT_VARS.light).toEqual(lightColors)
    expect(DEFAULT_VARS.dark).toEqual(darkColors)
  })
  it('Default + 팔레트 강조색이면 덮을 변수가 없다 (style.css 그대로)', () => {
    for (const mode of MODES) expect(overrideVars(DEFAULT_APPEARANCE, mode)).toEqual({})
  })
})

describe('팔레트', () => {
  const others = PALETTES.filter((palette) => palette.id !== 'default')

  it('Default 밖의 팔레트는 라이트·다크 두 벌이 다 있다', () => {
    for (const palette of others) {
      expect(palette.light, palette.id).not.toBeNull()
      expect(palette.dark, palette.id).not.toBeNull()
    }
  })

  it('펼친 변수는 Default 와 이름이 같고, 사무실 바닥(--floor)은 건드리지 않는다', () => {
    for (const palette of others) {
      for (const mode of MODES) {
        const vars = paletteVars(palette.id, mode)
        expect(Object.keys(vars).sort()).toEqual(Object.keys(DEFAULT_VARS[mode]).sort())
        expect(vars.floor).toBe(DEFAULT_VARS[mode].floor)
        expect(overrideVars({ ...DEFAULT_APPEARANCE, palette: palette.id }, mode)).not.toHaveProperty('floor')
      }
    }
  })

  /** 글자로 쓰이는 색 → 그 바탕들. 상태 색(빨강·노랑·파랑·초록)은 점·테두리로도 쓰이지만 글자로도 쓰여(경고·승인 대기) 같은 기준이다 */
  const TEXT_ON_SURFACE: VarName[] = ['text', 'muted', 'red', 'red-dot', 'error', 'yellow', 'blue-dot', 'success', 'success-text', 'link', 'accent-text', 'vcs-modified', 'caution-text']

  function failures(paletteId: string, mode: Mode, names: VarName[]): string[] {
    const vars = paletteVars(paletteId, mode)
    const result: string[] = []
    for (const name of names) {
      for (const surface of ['bg', 'panel'] as const) {
        const ratio = contrast(vars[name], vars[surface])
        if (ratio < 4.5) result.push(`${paletteId}/${mode} --${name} ${vars[name]} on --${surface} ${vars[surface]} = ${ratio.toFixed(2)}`)
      }
    }
    return result
  }

  it('다크: 모든 팔레트(Default 포함)의 글자·상태 색이 --bg·--panel 대비 4.5 이상', () => {
    expect(PALETTES.flatMap((palette) => failures(palette.id, 'dark', [...TEXT_ON_SURFACE, 'accent']))).toEqual([])
  })

  it('라이트: Default 밖의 팔레트는 글자·상태 색이 4.5 이상 (Default 라이트는 지금 색 그대로라 뺀다 — 노랑·파랑·초록·회색 글자가 못 미친다)', () => {
    expect(others.flatMap((palette) => failures(palette.id, 'light', TEXT_ON_SURFACE))).toEqual([])
  })

  it('대화 마크다운 기본색(제목·인라인 코드·숫자·경로)은 모든 팔레트·모드에서 바탕·패널·지시 말풍선·코드 바탕·표 머리 위에서 4.5 이상', () => {
    const result: string[] = []
    for (const palette of PALETTES) {
      for (const mode of MODES) {
        const vars = paletteVars(palette.id, mode)
        for (const name of ['md-heading', 'md-code', 'md-number', 'md-path'] as const) {
          for (const surface of ['bg', 'panel', 'relay-bg', 'code-bg', 'pre-bg'] as const) {
            const ratio = contrast(vars[name], vars[surface])
            if (ratio < 4.5) result.push(`${palette.id}/${mode} --${name} ${vars[name]} on --${surface} ${vars[surface]} = ${ratio.toFixed(2)}`)
          }
        }
      }
    }
    expect(result).toEqual([])
  })

  it('네 가지 색이 한 팔레트·모드 안에서 서로 다르다', () => {
    for (const palette of PALETTES) {
      for (const mode of MODES) {
        const vars = paletteVars(palette.id, mode)
        expect(new Set([vars['md-heading'], vars['md-code'], vars['md-number'], vars['md-path']]).size, `${palette.id}/${mode}`).toBe(4)
      }
    }
  })

  it('지시 말풍선 글자·검색 현재 결과 글자·채운 버튼 글자', () => {
    for (const palette of PALETTES) {
      for (const mode of MODES) {
        const vars = paletteVars(palette.id, mode)
        const label = `${palette.id}/${mode}`
        expect(contrast(vars['relay-text'], vars['relay-bg']), label).toBeGreaterThanOrEqual(4.5)
        // 입력 상자의 "Shell mode"
        expect(contrast(vars.shell, vars.panel), label).toBeGreaterThanOrEqual(4.5)
        // Default 다크는 지금 색 그대로(흰 글자 / #b88a00 = 3.1)라 뺀다
        if (label !== 'default/dark') expect(contrast(vars['search-current-text'], vars['search-current-bg']), label).toBeGreaterThanOrEqual(4.5)
        expect(contrast(vars['on-red'], vars['red-fill']), label).toBeGreaterThanOrEqual(3.5)
        expect(contrast(vars['on-accent'], vars.accent), label).toBeGreaterThanOrEqual(3)
      }
    }
  })

  it('면 단계(채운 버튼·입력칸·칩·hover) 위 보통 글자는 모든 팔레트·모드에서 4.5 이상이고, 면은 패널에서 1 → 3 으로 갈수록 짙어진다', () => {
    const result: string[] = []
    for (const palette of PALETTES) {
      for (const mode of MODES) {
        const vars = paletteVars(palette.id, mode)
        for (const surface of ['surface-1', 'surface-2', 'surface-3', 'pop-bg'] as const) {
          const ratio = contrast(vars.text, vars[surface])
          if (ratio < 4.5) result.push(`${palette.id}/${mode} --text on --${surface} = ${ratio.toFixed(2)}`)
        }
        const label = `${palette.id}/${mode}`
        expect(contrast(vars['surface-1'], vars.panel), label).toBeLessThan(contrast(vars['surface-2'], vars.panel))
        expect(contrast(vars['surface-2'], vars.panel), label).toBeLessThan(contrast(vars['surface-3'], vars.panel))
      }
    }
    expect(result).toEqual([])
  })
})

describe('강조색', () => {
  const ACCENTS = ['palette', ...ACCENT_PRESETS.map((preset) => preset.id), '#ffffff', '#000000', '#ffff00', '#123456']

  it('어느 팔레트·모드·강조색이든 파생 색의 대비가 맞다', () => {
    for (const palette of PALETTES) {
      for (const mode of MODES) {
        for (const accent of ACCENTS) {
          const appearance: Appearance = { ...DEFAULT_APPEARANCE, palette: palette.id, accent }
          const vars = { ...DEFAULT_VARS[mode], ...overrideVars(appearance, mode) }
          const label = `${palette.id}/${mode}/${accent}`
          // Default 팔레트 강조색은 style.css 값 그대로라 계산 기준(라이트 3·다크 4.5)과 같은지만 본다
          expect(contrast(vars.accent, vars.panel), label).toBeGreaterThanOrEqual(mode === 'dark' ? 4.5 : 3)
          expect(contrast(vars['accent-text'], vars.panel), label).toBeGreaterThanOrEqual(4.5)
          expect(contrast(vars['accent-text'], vars['accent-soft']), label).toBeGreaterThanOrEqual(4.5)
          expect(contrast(vars['on-accent'], vars.accent), label).toBeGreaterThanOrEqual(3)
          // 선택 줄·내 말풍선 바탕 위 보통 글자
          expect(contrast(vars.text, vars['accent-soft']), label).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('강조색만 바꾸면 상태 초록은 그대로', () => {
    for (const mode of MODES) {
      const vars = overrideVars({ ...DEFAULT_APPEARANCE, accent: 'pink' }, mode)
      expect(Object.keys(vars).sort()).toEqual([...ACCENT_VAR_NAMES].sort())
      expect(vars).not.toHaveProperty('success')
    }
  })

  it('Default 초록은 그대로 쓰고 흰 글자 (지금 버튼과 같다)', () => {
    for (const mode of MODES) {
      const derived = accentVars('#3f9c4b', mode, { panel: DEFAULT_VARS[mode].panel, text: DEFAULT_VARS[mode].text, ink: '#2b2f3a' })
      expect(derived.accent).toBe('#3f9c4b')
      expect(derived['on-accent']).toBe('#ffffff')
    }
  })

  it('패널 대비가 모자란 강조색은 라이트는 어둡게, 다크는 밝게 바꾼다', () => {
    const light = accentVars('#ffff00', 'light', { panel: '#ffffff', text: '#2b2f3a', ink: '#2b2f3a' })
    expect(contrast(light.accent, '#ffffff')).toBeGreaterThanOrEqual(3)
    expect(light['on-accent']).toBe('#ffffff')
    const dark = accentVars('#123456', 'dark', { panel: '#1f2228', text: '#e3e5ea', ink: '#16181d' })
    expect(contrast(dark.accent, '#1f2228')).toBeGreaterThanOrEqual(4.5)
    // 밝은 강조색은 흰 글자가 3 아래라 ink(다크 바탕색) 글자
    expect(accentVars('#cba6f7', 'dark', { panel: '#1e1e2e', text: '#cdd6f4', ink: '#181825' })['on-accent']).toBe('#181825')
  })
})

/** 아바타 테두리·상태 점 (--ring-*). 순위는 앞이 더 눈에 띈다 */
describe('상태 테두리', () => {
  const RANK = ['ring-needs-approval', 'ring-my-turn', 'ring-working', 'ring-waiting', 'ring-done', 'ring-rest'] as const
  const COLORED = RANK.slice(0, 5)
  const CASES = PALETTES.flatMap((palette) => MODES.map((mode) => ({ label: `${palette.id}/${mode}`, mode, vars: paletteVars(palette.id, mode), palette: palette.id })))

  const toLab = (hex: string) => {
    const [lightness, chroma, hue] = toOklch(hex)
    return [lightness, chroma * Math.cos((hue * Math.PI) / 180), chroma * Math.sin((hue * Math.PI) / 180)]
  }
  const distance = (a: string, b: string) => {
    const [p, q] = [toLab(a), toLab(b)]
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
  }
  /** 눈에 띄는 정도: 패널과의 밝기 차이 + 채도 (같은 밝기면 채도 높은 색이 더 튀어 채도를 두 배로 센다) */
  const strength = (hex: string, panel: string) => {
    const [lightness, chroma] = toOklch(hex)
    return Math.hypot(lightness - toOklch(panel)[0], chroma * 2)
  }
  /** 적록 색각 이상 흉내 (Machado 2009, 심한 정도 1.0, 선형 sRGB) */
  const CVD = {
    protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
    deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  }
  const simulate = (hex: string, m: number[]) => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    const out = [0, 1, 2].map((row) => Math.min(1, Math.max(0, m[row * 3] * rgb[0] + m[row * 3 + 1] * rgb[1] + m[row * 3 + 2] * rgb[2])))
    return `#${out.map((v) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255).toString(16).padStart(2, '0')).join('')}`
  }

  it('toOklch', () => {
    expect(toOklch('#ffffff')[0]).toBeCloseTo(1, 3)
    const [lightness, chroma, hue] = toOklch('#ff0000')
    expect([lightness, chroma, hue].map((v) => Number(v.toFixed(2)))).toEqual([0.63, 0.26, 29.23])
  })

  it('Default 값(style.css)도 같은 계산 결과다', () => {
    for (const mode of MODES) expect(DEFAULT_VARS[mode]).toMatchObject(ringVars(DEFAULT_VARS[mode], mode))
  })

  it('휴식을 뺀 테두리의 대비 하한: 다크·승인 대기는 모든 면에서 3, 라이트의 나머지는 패널 2.6·그 밖의 면 2.2', () => {
    // 라이트를 3 에 맞추면 끝남은 탁한 초록, 내 차례는 갈색이 된다. 사용자가 3 아래를 받아들이고 밝은 쪽을 골랐다 (2026-11).
    // 상태는 색만으로 전하지 않는다 — 테두리 옆 title·aria-label, 승인 대기·휴식 배지, 대기 점선
    const result: string[] = []
    for (const { label, mode, vars, palette } of CASES) {
      const softs = ['palette', ...ACCENT_PRESETS.map((preset) => preset.id)].map((accent) => ({ ...vars, ...overrideVars({ ...DEFAULT_APPEARANCE, palette, accent }, mode) })['accent-soft'])
      for (const name of COLORED) {
        for (const surface of [vars.panel, vars['pop-bg'], vars.bg, vars['surface-1'], vars['surface-2'], ...softs]) {
          const ratio = contrast(vars[name], surface)
          const min = mode === 'dark' || name === 'ring-needs-approval' ? 3 : surface === vars.panel ? 2.6 : 2.2
          if (ratio < min) result.push(`${label} --${name} ${vars[name]} on ${surface} = ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(result).toEqual([])
  })

  it('휴식·라운지는 가장 약하되 패널 위에서 보인다 (2 이상)', () => {
    for (const { label, vars } of CASES) expect(contrast(vars['ring-rest'], vars.panel), label).toBeGreaterThanOrEqual(2)
  })

  it('눈에 띄는 순위: 승인 대기 > 내 차례 > 작업 중 > 대기 > 끝남 > 휴식', () => {
    for (const { label, vars } of CASES) {
      const strengths = RANK.map((name) => strength(vars[name], vars.panel))
      for (let i = 1; i < strengths.length; i++) expect(strengths[i - 1] - strengths[i], `${label} ${RANK[i - 1]} > ${RANK[i]}`).toBeGreaterThan(0.005)
    }
  })

  it('팔레트가 달라도 세기가 비슷하다 (패널 대비 ±4%, 채도 차이 0.04 안)', () => {
    for (const mode of MODES) {
      const cases = CASES.filter((item) => item.mode === mode)
      for (const name of COLORED) {
        const ratios = cases.map(({ vars }) => contrast(vars[name], vars.panel))
        const chromas = cases.map(({ vars }) => toOklch(vars[name])[1])
        expect(Math.max(...ratios) / Math.min(...ratios), `${mode} ${name}`).toBeLessThan(1.04)
        expect(Math.max(...chromas) - Math.min(...chromas), `${mode} ${name}`).toBeLessThan(0.04)
      }
    }
  })

  it('끝남은 초록·승인 대기는 빨강·내 차례는 주황·작업 중은 파랑으로 읽힌다', () => {
    const BANDS: [(typeof RANK)[number], number, number][] = [
      ['ring-needs-approval', 8, 34],
      ['ring-my-turn', 50, 90],
      ['ring-working', 235, 270],
      ['ring-done', 138, 160],
    ]
    for (const { label, vars } of CASES) {
      for (const [name, from, to] of BANDS) {
        const hue = toOklch(vars[name])[2]
        expect(hue, `${label} ${name}`).toBeGreaterThanOrEqual(from)
        expect(hue, `${label} ${name}`).toBeLessThanOrEqual(to)
      }
    }
  })

  it('상태끼리 구별된다 (작업 중·대기는 같은 파랑이라 점선으로 가른다). 적록 색각 이상에서도 밝기·색 차이가 남는다', () => {
    const SOLID = ['ring-needs-approval', 'ring-my-turn', 'ring-working', 'ring-done', 'ring-rest'] as const
    const result: string[] = []
    for (const { label, vars } of CASES) {
      SOLID.forEach((a, i) =>
        SOLID.slice(i + 1).forEach((b) => {
          if (distance(vars[a], vars[b]) < 0.1) result.push(`${label} ${a}~${b} ${distance(vars[a], vars[b]).toFixed(3)}`)
          for (const [kind, matrix] of Object.entries(CVD)) {
            const gap = distance(simulate(vars[a], matrix), simulate(vars[b], matrix))
            if (gap < 0.04) result.push(`${label} ${kind} ${a}~${b} ${gap.toFixed(3)}`)
          }
        }),
      )
    }
    expect(result).toEqual([])
  })

  it('강조색을 바꿔도 테두리는 그대로', () => {
    for (const palette of PALETTES)
      for (const mode of MODES) {
        const base = overrideVars({ ...DEFAULT_APPEARANCE, palette: palette.id }, mode)
        const pink = overrideVars({ ...DEFAULT_APPEARANCE, palette: palette.id, accent: 'pink' }, mode)
        for (const name of RANK) expect(pink[name]).toBe(base[name])
      }
  })
})

describe('과한 색을 막는 상한', () => {
  const CASES = PALETTES.flatMap((palette) => MODES.map((mode) => ({ label: `${palette.id}/${mode}`, mode, vars: paletteVars(palette.id, mode), palette: palette.id })))

  it('대화 마크다운 글자 채도: 제목·인라인 코드·숫자·경로 (노랑·주황이 정체성인 Gruvbox·Solarized 는 1.35배까지)', () => {
    const CAPS = {
      light: { 'md-heading': 0.13, 'md-code': 0.12, 'md-number': 0.1, 'md-path': 0.076 },
      dark: { 'md-heading': 0.1, 'md-code': 0.086, 'md-number': 0.086, 'md-path': 0.076 },
    }
    const result: string[] = []
    for (const { label, mode, vars, palette } of CASES) {
      const warm = ['gruvbox', 'solarized'].includes(palette) ? 1.35 : 1
      for (const [name, cap] of Object.entries(CAPS[mode]) as ['md-heading', number][]) {
        const chroma = toOklch(vars[name])[1]
        if (chroma > cap * warm + 0.002) result.push(`${label} --${name} ${vars[name]} C${chroma.toFixed(3)}`)
      }
    }
    expect(result).toEqual([])
  })

  it('채운 빨강은 채도 0.165 까지, 흰 글자 3.5 이상', () => {
    for (const { label, vars } of CASES) {
      expect(toOklch(vars['red-fill'])[1], label).toBeLessThanOrEqual(0.165)
      expect(contrast(vars['on-red'], vars['red-fill']), label).toBeGreaterThanOrEqual(3.5)
    }
  })

  it('고른 줄·내 말풍선 면은 어느 강조색이든 패널 대비 라이트 1.18·다크 1.3 까지 (넓은 면이라 그보다 진하면 무겁다)', () => {
    const result: string[] = []
    for (const { label, mode, vars, palette } of CASES) {
      for (const accent of ['palette', ...ACCENT_PRESETS.map((preset) => preset.id), '#ffffff', '#000000', '#ffff00', '#123456']) {
        const soft = { ...vars, ...overrideVars({ ...DEFAULT_APPEARANCE, palette, accent }, mode) }['accent-soft']
        const ratio = contrast(soft, vars.panel)
        if (ratio > (mode === 'dark' ? 1.3 : 1.18)) result.push(`${label}/${accent} ${soft} = ${ratio.toFixed(2)}`)
      }
    }
    expect(result).toEqual([])
  })
})

describe('채운 홈 안의 고른 탭 알약', () => {
  it('글자가 읽히고(4.5), 팔레트 강조색에서 홈(surface-2)과 구별된다', () => {
    for (const palette of PALETTES) {
      for (const mode of MODES) {
        const label = `${palette.id}/${mode}`
        for (const accent of ['palette', ...ACCENT_PRESETS.map((preset) => preset.id), '#ffffff', '#000000', '#ffff00']) {
          const vars = { ...paletteVars(palette.id, mode), ...overrideVars({ ...DEFAULT_APPEARANCE, palette: palette.id, accent }, mode) }
          expect(contrast(vars['accent-text'], vars['accent-pill']), `${label}/${accent}`).toBeGreaterThanOrEqual(4.5)
        }
        const vars = paletteVars(palette.id, mode)
        const [l1, c1, h1] = toOklch(vars['accent-pill'])
        const [l2, c2, h2] = toOklch(vars['surface-2'])
        const rad = Math.PI / 180
        const gap = Math.hypot(l1 - l2, c1 * Math.cos(h1 * rad) - c2 * Math.cos(h2 * rad), c1 * Math.sin(h1 * rad) - c2 * Math.sin(h2 * rad))
        // 가장 가까운 것은 Nord 라이트 0.0144 (전부터 그랬다)
        expect(gap, label).toBeGreaterThan(0.014)
      }
    }
  })
})

describe('코드 강조', () => {
  const CASES = PALETTES.flatMap((palette) => MODES.map((mode) => ({ label: `${palette.id}/${mode}`, vars: paletteVars(palette.id, mode) })))
  /** 코드가 놓이는 바탕: 대화·미리보기 코드 블록 / Files 코드 보기·편집기(편집 중 줄) / 화면 바탕 */
  const CODE_SURFACES = ['pre-bg', 'panel', 'code-bg', 'bg'] as const
  const TOKENS = ['hl-text', 'hl-keyword', 'hl-entity', 'hl-constant', 'hl-string', 'hl-variable', 'hl-tag', 'hl-section', 'hl-bullet'] as const

  it('토큰은 4.5, 일부러 흐린 주석은 3 이상', () => {
    const result: string[] = []
    for (const { label, vars } of CASES) {
      for (const name of [...TOKENS, 'hl-comment'] as const) {
        for (const surface of CODE_SURFACES) {
          const ratio = contrast(vars[name], vars[surface])
          // 편집 중 줄(code-bg)은 본문 글자만큼이면 된다 (Solarized 다크는 본문도 4.28)
          const min = name === 'hl-comment' ? 3 : surface === 'code-bg' ? Math.min(4.5, contrast(vars.text, vars['code-bg'])) : 4.5
          if (ratio < min - 0.001) result.push(`${label} --${name} ${vars[name]} on --${surface} = ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(result).toEqual([])
  })

  it('추가·삭제 글자와 그 줄의 본문은 제 바탕 위 4.5 이상', () => {
    const result: string[] = []
    for (const { label, vars } of CASES) {
      for (const kind of ['hl-addition', 'hl-deletion'] as const) {
        for (const name of [kind, 'text'] as const) {
          const ratio = contrast(vars[name], vars[`${kind}-bg`])
          if (ratio < 4.5) result.push(`${label} --${name} on --${kind}-bg = ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(result).toEqual([])
  })
})

describe('대화 모양', () => {
  it('저장 값 해석: 모르는 항목·틀린 색만 기본값', () => {
    const parsed = parseAppearance(
      JSON.stringify({ chat: { user: 'bar', reply: 'nope', width: 'full', fontSize: 'small', tables: 'rules', workBundles: 'expanded', colors: { code: '#ABCDEF', heading: '#00aa11', number: 'red' } } }),
    )
    expect(parsed.chat).toEqual({
      ...DEFAULT_CHAT_STYLE,
      user: 'bar',
      width: 'full',
      fontSize: 'small',
      tables: 'rules',
      workBundles: 'expanded',
      colors: { code: null, heading: '#00aa11', number: null, path: null },
    })
    expect(parseAppearance(JSON.stringify({ chat: 'x' })).chat).toEqual(DEFAULT_CHAT_STYLE)
  })

  it('선택지의 첫 값이 기본값이고, 기본값이면 속성을 걸지 않는다', () => {
    for (const key of CHAT_CHOICE_KEYS) expect(CHAT_OPTIONS[key].options[0].value, key).toBe(DEFAULT_CHAT_STYLE[key])
    expect(chatAttributes(DEFAULT_CHAT_STYLE)).toEqual({})
    expect(chatAttributes({ ...DEFAULT_CHAT_STYLE, user: 'plain', fontSize: 'large', lineSpacing: 'relaxed', workBundles: 'expanded' })).toEqual({
      user: 'plain',
      'font-size': 'large',
      line: 'relaxed',
      work: 'expanded',
    })
    // 숫자·경로 강조는 기본이 On 이라 Off 일 때만 속성이 걸린다
    expect(chatAttributes({ ...DEFAULT_CHAT_STYLE, numbers: 'off' })).toEqual({ numbers: 'off' })
    expect(chatAttributes({ ...DEFAULT_CHAT_STYLE, paths: 'off' })).toEqual({ paths: 'off' })
    expect(parseAppearance(JSON.stringify({ chat: { numbers: 'off', paths: 'nope' } })).chat).toMatchObject({ numbers: 'off', paths: 'on' })
    // 보낸 시각·날짜 구분선은 기본이 Show 라 Hide 일 때만 속성이 걸린다
    expect(chatAttributes({ ...DEFAULT_CHAT_STYLE, timestamps: 'hide' })).toEqual({ timestamps: 'hide' })
    expect(parseAppearance(JSON.stringify({ chat: { timestamps: 'hide' } })).chat.timestamps).toBe('hide')
    expect(parseAppearance(JSON.stringify({ chat: { timestamps: 'nope' } })).chat.timestamps).toBe('show')
    expect(new Set(CHAT_ATTRIBUTE_NAMES).size).toBe(CHAT_ATTRIBUTE_NAMES.length)
  })

  it('저장: chat 은 기본값과 다른 것만 두고, 되읽으면 같은 설정이다', () => {
    const appearance: Appearance = { palette: 'nord', accent: 'blue', fontSize: 'large', chat: { ...DEFAULT_CHAT_STYLE, reply: 'card', tables: 'rules', colors: { ...DEFAULT_CHAT_STYLE.colors, path: '#007766' } } }
    expect(JSON.parse(serializeAppearance(appearance))).toEqual({ format: 2, palette: 'nord', accent: 'blue', fontSize: 'large', chat: { reply: 'card', tables: 'rules', colors: { path: '#007766' } } })
    expect(parseAppearance(serializeAppearance(appearance))).toEqual(appearance)
    expect(JSON.parse(serializeAppearance(DEFAULT_APPEARANCE)).chat).toEqual({})
    expect(parseAppearance(serializeAppearance(DEFAULT_APPEARANCE))).toEqual(DEFAULT_APPEARANCE)
  })

  it('예전 꼴(chat 통째, format 없음)의 claude 답 Card 는 그때 기본값이라 지금 기본값 Plain 으로 읽는다', () => {
    const legacy = JSON.stringify({ palette: 'default', accent: 'palette', fontSize: 'normal', chat: { ...DEFAULT_CHAT_STYLE, reply: 'card', user: 'bar' } })
    expect(parseAppearance(legacy).chat).toMatchObject({ reply: 'plain', user: 'bar' })
    // 예전 꼴에서 Plain 을 골랐던 것은 그대로, 새 꼴의 Card 는 고른 값이라 그대로
    expect(parseAppearance(JSON.stringify({ chat: { reply: 'plain' } })).chat.reply).toBe('plain')
    expect(parseAppearance(JSON.stringify({ format: 2, chat: { reply: 'card' } })).chat.reply).toBe('card')
  })

  it('색 줄 스위치: 기본 On 이라 속성이 없고, Off 만 걸리며, 옛 저장 값은 그대로 읽힌다', () => {
    expect(chatAttributes({ ...DEFAULT_CHAT_STYLE, codeColor: 'off', headingColor: 'off' })).toEqual({
      'code-color': 'off',
      'heading-color': 'off',
    })
    // 새 키가 없는 옛 저장 값: numbers·paths·colors 는 그대로, 나머지는 On
    const old = parseAppearance(JSON.stringify({ chat: { numbers: 'off', colors: { heading: '#00aa11' } } })).chat
    expect(old).toMatchObject({ numbers: 'off', paths: 'on', codeColor: 'on', headingColor: 'on' })
    expect(old.colors.heading).toBe('#00aa11')
    // 끄면 골라 둔 색 값은 남는다 (변수도 그대로, CSS 가 안 쓴다)
    const off = parseAppearance(JSON.stringify({ chat: { headingColor: 'off', colors: { heading: '#00aa11' } } })).chat
    expect(off.headingColor).toBe('off')
    expect(chatColorVars(off.colors)).toEqual({ 'chat-heading': '#00aa11' })
    expect(CHAT_COLOR_OPTIONS.map((option) => option.label)).toEqual(['Numbers', 'Paths', 'Headings', 'Inline code'])
  })

  it('옛 저장 값의 링크·인용 색과 스위치는 읽을 때 버려지고 나머지는 유지된다', () => {
    const legacy = parseAppearance(
      JSON.stringify({
        palette: 'nord',
        chat: {
          user: 'bar',
          numbers: 'off',
          linkColor: 'off',
          quoteColor: 'off',
          codeColor: 'off',
          colors: { link: '#00aa11', quote: '#aa0011', heading: '#112233', number: '#aa5500' },
        },
      }),
    )
    expect(legacy.palette).toBe('nord')
    expect(legacy.chat).toMatchObject({ user: 'bar', numbers: 'off', codeColor: 'off', headingColor: 'on' })
    expect(legacy.chat).not.toHaveProperty('linkColor')
    expect(legacy.chat).not.toHaveProperty('quoteColor')
    expect(legacy.chat.colors).toEqual({ code: null, heading: '#112233', number: '#aa5500', path: null })
    expect(chatColorVars(legacy.chat.colors)).toEqual({ 'chat-heading': '#112233', 'chat-number': '#aa5500' })
    expect(chatAttributes(legacy.chat)).toEqual({ user: 'bar', numbers: 'off', 'code-color': 'off' })
    for (const mode of MODES) {
      const state = documentState(legacy, mode)
      expect(Object.keys(state.vars)).not.toContain('chat-link')
      expect(Object.keys(state.vars)).not.toContain('chat-quote')
      expect(Object.keys(state.chat)).not.toContain('link-color')
      expect(Object.keys(state.chat)).not.toContain('quote-color')
    }
  })

  it('끈 줄은 대비 경고를 하지 않는다', () => {
    const colors = { ...DEFAULT_CHAT_STYLE.colors, number: '#ffffff', heading: '#2b2f3a' }
    expect(chatColorWarnings(colors, 'default', { ...DEFAULT_CHAT_STYLE, numbers: 'off' }).map((warning) => warning.key)).toEqual(['heading'])
  })

  it('글자 색은 고른 것만 두 모드에 같은 변수로', () => {
    const appearance: Appearance = { ...DEFAULT_APPEARANCE, chat: { ...DEFAULT_CHAT_STYLE, colors: { ...DEFAULT_CHAT_STYLE.colors, heading: '#ff0088' } } }
    expect(chatColorVars(appearance.chat.colors)).toEqual({ 'chat-heading': '#ff0088' })
    expect(chatColorVars({ ...DEFAULT_CHAT_STYLE.colors, number: '#aa5500', path: '#007766' })).toEqual({ 'chat-number': '#aa5500', 'chat-path': '#007766' })
    for (const mode of MODES) expect(documentState(appearance, mode).vars).toEqual({ 'chat-heading': '#ff0088' })
  })

  it('바탕 대비 3 아래인 색은 그 모드를 경고한다', () => {
    const colors = { ...DEFAULT_CHAT_STYLE.colors, number: '#ffffff', heading: '#2b2f3a' }
    const warnings = chatColorWarnings(colors, 'default')
    expect(warnings.map((warning) => `${warning.key}/${warning.mode}`).sort()).toEqual(['heading/dark', 'number/light'].sort())
    expect(warnings.every((warning) => warning.ratio < 3)).toBe(true)
    expect(chatColorWarnings(DEFAULT_CHAT_STYLE.colors, 'nord')).toEqual([])
  })

  it('작업 묶음: 사람이 정한 것이 먼저, 없으면 설정 (진행 중은 늘 접힘)', () => {
    expect(isWorkOpen(false, undefined, 'collapsed')).toBe(false)
    expect(isWorkOpen(false, undefined, 'expanded')).toBe(true)
    expect(isWorkOpen(true, undefined, 'expanded')).toBe(false)
    expect(isWorkOpen(false, false, 'expanded')).toBe(false)
    expect(isWorkOpen(false, true, 'collapsed')).toBe(true)
    expect(isWorkOpen(true, true, 'collapsed')).toBe(true)
  })
})

describe('index.html 첫 화면 스크립트', () => {
  const script = indexHtml.match(/<script>([\s\S]*?)<\/script>/)![1]

  /** 가짜 브라우저에서 인라인 스크립트를 돌려 <html> 에 걸린 것을 돌려준다 */
  function runInline(storage: Record<string, string>, isOsDark: boolean, isStorageBlocked = false) {
    const vars: Record<string, string> = {}
    const chat: Record<string, string> = {}
    const root = {
      dataset: {} as Record<string, string>,
      style: { colorScheme: '', setProperty: (name: string, value: string) => (vars[name.slice(2)] = value) },
      setAttribute: (name: string, value: string) => (chat[name.replace('data-chat-', '')] = value),
    }
    const localStorage = {
      getItem: (key: string) => {
        if (isStorageBlocked) throw new Error('blocked')
        return storage[key] ?? null
      },
    }
    const window = { matchMedia: () => ({ matches: isOsDark }) }
    new Function('document', 'localStorage', 'window', script)({ documentElement: root }, localStorage, window)
    return { theme: root.dataset.theme, colorScheme: root.style.colorScheme, palette: root.dataset.palette, fontSize: root.dataset.fontSize, chat, vars }
  }

  const APPEARANCES: Appearance[] = [
    DEFAULT_APPEARANCE,
    { palette: 'nord', accent: 'palette', fontSize: 'small', chat: DEFAULT_CHAT_STYLE },
    { palette: 'default', accent: 'blue', fontSize: 'large', chat: { ...DEFAULT_CHAT_STYLE, user: 'bar', tables: 'minimal', timestamps: 'hide' } },
    { palette: 'catppuccin', accent: '#e05a00', fontSize: 'normal', chat: { ...DEFAULT_CHAT_STYLE, fontSize: 'large', colors: { ...DEFAULT_CHAT_STYLE.colors, heading: '#ff0088' } } },
    { palette: 'default', accent: 'palette', fontSize: 'normal', chat: { ...DEFAULT_CHAT_STYLE, reply: 'card', width: 'full', workBundles: 'expanded', colors: { code: '#123456', heading: '#abcdef', number: '#aa5500', path: '#007766' } } },
    { palette: 'solarized', accent: 'slate', fontSize: 'large', chat: DEFAULT_CHAT_STYLE },
  ]
  const CHOICES: ThemeChoice[] = ['light', 'dark', 'system']

  it('theme.ts 가 저장해 둔 값으로 theme.ts 와 같은 결과를 건다', () => {
    for (const appearance of APPEARANCES) {
      for (const choice of CHOICES) {
        for (const isOsDark of [false, true]) {
          const storage = { 'pray.theme': choice, 'pray.appearanceBoot': JSON.stringify(appearanceBoot(appearance)) }
          const expected = documentState(appearance, resolveMode(choice, isOsDark))
          expect(runInline(storage, isOsDark)).toEqual({ ...expected, colorScheme: expected.theme })
        }
      }
    }
  })

  it('저장된 것이 없거나 읽지 못하면 Default·시스템', () => {
    const expected = documentState(DEFAULT_APPEARANCE, 'dark')
    expect(runInline({}, true)).toEqual({ ...expected, colorScheme: 'dark' })
    expect(runInline({ 'pray.theme': 'light' }, true, true)).toEqual({ ...expected, colorScheme: 'dark' })
    expect(runInline({ 'pray.theme': 'light', 'pray.appearanceBoot': '{' }, true).theme).toBe('light')
  })

  it('이름을 바꾸기 전 키(jk-corp.*)만 있으면 그것으로 같은 결과를 걸고, 새 키가 있으면 새 키가 이긴다', () => {
    const appearance = APPEARANCES[3]
    const legacy = { 'jk-corp.theme': 'dark', 'jk-corp.appearanceBoot': JSON.stringify(appearanceBoot(appearance)) }
    const expected = documentState(appearance, 'dark')
    expect(runInline(legacy, false)).toEqual({ ...expected, colorScheme: 'dark' })
    const current = { ...legacy, 'pray.theme': 'light', 'pray.appearanceBoot': JSON.stringify(appearanceBoot(DEFAULT_APPEARANCE)) }
    const expectedCurrent = documentState(DEFAULT_APPEARANCE, 'light')
    expect(runInline(current, false)).toEqual({ ...expectedCurrent, colorScheme: 'light' })
  })
})
