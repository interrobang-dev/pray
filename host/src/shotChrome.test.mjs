// scripts/shotChrome.mjs 검사. scripts 에는 vitest 가 없어 npm test 에 넣으려고 host 에 둔다.
import { describe, expect, it } from 'vitest'
import { usesProfile } from '../../scripts/shotChrome.mjs'

const DIR = 'C:\\Users\\user\\AppData\\Local\\Temp\\pray-shot-AbC123'

describe('usesProfile', () => {
  it('따옴표가 있든 없든 같은 프로필이면 맞다', () => {
    expect(usesProfile(`"chrome.exe" --headless=new --user-data-dir="${DIR}" about:blank`, DIR)).toBe(true)
    expect(usesProfile(`"chrome.exe" --type=crashpad-handler --user-data-dir=${DIR} /prefetch:4`, DIR)).toBe(true)
    expect(usesProfile(`chrome.exe --user-data-dir=${DIR}`, DIR)).toBe(true)
  })
  it('공백이 든 경로는 인자 전체가 따옴표로 싸여도 맞다', () => {
    const dir = 'C:\\Users\\my name\\Temp\\pray-shot-AbC123'
    expect(usesProfile(`chrome.exe --user-data-dir="${dir}" about:blank`, dir)).toBe(true)
    expect(usesProfile(`chrome.exe "--user-data-dir=${dir}" about:blank`, dir)).toBe(true)
  })
  it('사용자 Chrome·다른 프로필·앞부분만 같은 폴더는 아니다', () => {
    expect(usesProfile('"chrome.exe"', DIR)).toBe(false)
    expect(usesProfile(`chrome.exe --user-data-dir="${DIR}4"`, DIR)).toBe(false)
    expect(usesProfile(`chrome.exe --user-data-dir="${DIR}\\sub"`, DIR)).toBe(false)
    expect(usesProfile(`chrome.exe --database=${DIR}\\Crashpad ${DIR}`, DIR)).toBe(false)
  })
  it('명령줄이나 프로필을 모르면 아니다', () => {
    expect(usesProfile(null, DIR)).toBe(false)
    expect(usesProfile('chrome.exe --user-data-dir=', '')).toBe(false)
  })
})
