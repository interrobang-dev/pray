import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TtsModel, ttsModelDir } from './ttsModel.js'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const files = [
  { path: 'onnx/a.onnx', size: 5, sha256: sha('aaaaa') },
  { path: 'voice_styles/F1.json', size: 2, sha256: sha('{}') },
]
const bodies: Record<string, string> = { 'onnx/a.onnx': 'aaaaa', 'voice_styles/F1.json': '{}' }

let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

function fakeFetch(override: Record<string, string | number> = {}) {
  const urls: string[] = []
  const fetchFn = (async (url: string) => {
    urls.push(url)
    const path = url.split('/resolve/')[1].split('/').slice(1).join('/')
    const value = override[path] ?? bodies[path]
    if (typeof value === 'number') return new Response('nope', { status: value })
    return new Response(value)
  }) as typeof fetch
  return { fetchFn, urls }
}

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
}

describe('TtsModel', () => {
  it('모델 폴더는 데이터 폴더의 tts/supertonic-3', () => {
    root = mkdtempSync(join(tmpdir(), 'tts-'))
    expect(ttsModelDir('C:/h/.claude/pray').replaceAll('\\', '/')).toBe('C:/h/.claude/pray/tts/supertonic-3')
  })

  it('받아서 확인한 뒤 폴더를 바꿔 끼운다', async () => {
    root = mkdtempSync(join(tmpdir(), 'tts-'))
    const dir = join(root, 'supertonic-3')
    const { fetchFn, urls } = fakeFetch()
    const model = new TtsModel(dir, { fetch: fetchFn, files })
    expect(model.status()).toEqual({ state: 'missing', error: null })
    model.start()
    expect(model.status()).toMatchObject({ state: 'downloading', total: 7 })
    model.start() // 받는 중에 다시 눌러도 하나
    await until(() => model.status().state !== 'downloading')
    expect(model.status()).toEqual({ state: 'ready' })
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain('/resolve/aafc6e32416a594460b32413efc49d7fe4ce6d46/onnx/a.onnx')
    expect(readFileSync(join(dir, 'onnx', 'a.onnx'), 'utf8')).toBe('aaaaa')
    expect(existsSync(`${dir}.partial`)).toBe(false)
  })

  it('내용이 다르면 실패하고 모델 폴더를 만들지 않는다', async () => {
    root = mkdtempSync(join(tmpdir(), 'tts-'))
    const dir = join(root, 'supertonic-3')
    const model = new TtsModel(dir, { fetch: fakeFetch({ 'voice_styles/F1.json': '[]' }).fetchFn, files })
    model.start()
    await until(() => model.status().state !== 'downloading')
    expect(model.status()).toEqual({ state: 'missing', error: "Downloaded file doesn't match (voice_styles/F1.json)" })
    expect(existsSync(dir)).toBe(false)
  })

  it('HTTP 오류 문구', async () => {
    root = mkdtempSync(join(tmpdir(), 'tts-'))
    const model = new TtsModel(join(root, 'm'), { fetch: fakeFetch({ 'onnx/a.onnx': 404 }).fetchFn, files })
    model.start()
    await until(() => model.status().state !== 'downloading')
    expect(model.status()).toEqual({ state: 'missing', error: 'Download failed (HTTP 404)' })
  })

  it('있는지는 파일마다 크기로 본다', () => {
    root = mkdtempSync(join(tmpdir(), 'tts-'))
    const dir = join(root, 'm')
    mkdirSync(join(dir, 'onnx'), { recursive: true })
    mkdirSync(join(dir, 'voice_styles'), { recursive: true })
    writeFileSync(join(dir, 'onnx', 'a.onnx'), 'aaaaa')
    writeFileSync(join(dir, 'voice_styles', 'F1.json'), '{')
    const model = new TtsModel(dir, { fetch: fakeFetch().fetchFn, files })
    expect(model.isReady()).toBe(false)
    writeFileSync(join(dir, 'voice_styles', 'F1.json'), '{}')
    expect(model.isReady()).toBe(true)
  })
})
