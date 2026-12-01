import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { buildHeads } from '../../tools/sprites/heads.mjs'
import { decodePng } from '../../tools/sprites/png.mjs'

const dir = fileURLToPath(new URL('../public/office/', import.meta.url))

// 머리 아틀라스가 지금 전신 아틀라스·마스크·headRectOf 와 같은지. 실패하면 `node --import tsx tools/sprites/heads.mts` 를 잊은 것
it('머리 아틀라스 파일이 전신 아틀라스에서 다시 모은 것과 픽셀까지 같다', () => {
  const { json, atlas, mask } = buildHeads(dir)
  expect(JSON.parse(readFileSync(`${dir}office-v5-down-head.json`, 'utf8'))).toEqual(json)
  for (const [name, expected] of [[json.image, atlas], [json.mask, mask]] as const) {
    const actual = decodePng(readFileSync(dir + name))
    expect([actual.width, actual.height]).toEqual([expected.width, expected.height])
    const differing = []
    for (let i = 0; i < expected.data.length; i += 4) {
      const alpha = expected.data[i + 3]
      // 투명 픽셀은 알파만 (RGB 는 화면에 나오지 않는다)
      const channels = alpha === 0 ? [3] : [0, 1, 2, 3]
      if (channels.some((channel) => actual.data[i + channel] !== expected.data[i + channel])) differing.push(i / 4)
    }
    expect(differing, name).toEqual([])
  }
})

it('인물마다 머리와 기본색이 있다 (없으면 목록 아바타가 빈 칩)', () => {
  const { json } = buildHeads(dir)
  expect(json.characters.length).toBe(18)
  for (const { id } of json.characters) {
    expect(json.frames[id], id).toBeDefined()
    expect(json.bases[id], id).toBeDefined()
  }
})
