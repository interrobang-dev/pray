/**
 * 목록 아바타용 머리 아틀라스 (폰이 전신 아틀라스를 받지 않게). 전신 정면 아틀라스·마스크에서 인물마다 목록이 쓰는 머리 정사각형
 * (idle 첫 칸, 자리는 화면과 같은 web/src/headRect.ts 의 headRectOf)만 픽셀 그대로 모은다. 전신은 읽기만 한다.
 *
 * 사용 (저장소 루트): node --import tsx tools/sprites/heads.mts [--sheet <정면 판 이름>]
 * --sheet 기본은 office-v5-down. 비서 전용 판은 --sheet office-pray-down (그 판과 <판>-recolor 를 읽어 <판>-head.* 를 쓴다)
 * 전신 office-v5-down 을 build.py·mask.py 로 다시 만들거나 headRect.ts 를 고치면 다시 돌린다.
 * 잊으면 web/src/characterHeads.test.ts 가 실패한다 (전신에서 다시 모아 파일과 비교)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { headRectOf, type Rect } from '../../web/src/headRect.js'
import { decodePng, encodePng, type RgbaImage } from './png.mjs'

const SHEET = 'office-v5-down'
const COLUMNS = 6

export interface HeadSheetJson {
  app: string
  image: string
  mask: string
  /** 전신 아틀라스 meta.jkCorp.characters 그대로 (순서도) */
  characters: { id: string }[]
  /** 인물 id → 머리 정사각형 (머리 아틀라스 좌표) */
  frames: Record<string, Rect>
  /** 인물 id → 부위별 기본색 (전신 마스크 JSON 그대로) */
  bases: Record<string, { hair: string; top: string }>
}

function copyRect(from: RgbaImage, rect: Rect, to: RgbaImage, x: number, y: number): void {
  for (let row = 0; row < rect.h; row++) {
    const start = ((rect.y + row) * from.width + rect.x) * 4
    to.data.set(from.data.subarray(start, start + rect.w * 4), ((y + row) * to.width + x) * 4)
  }
}

/** 전신 아틀라스·마스크(dir) → 머리 아틀라스 (순수하게 읽기만) */
export function buildHeads(dir: string, sheetName: string = SHEET): { json: HeadSheetJson; atlas: RgbaImage; mask: RgbaImage } {
  const sheet = JSON.parse(readFileSync(join(dir, `${sheetName}.json`), 'utf8')) as {
    frames: Record<string, { frame: Rect }>
    meta: { image: string; jkCorp: { characters: { id: string }[] } }
  }
  const recolor = JSON.parse(readFileSync(join(dir, `${sheetName}-recolor.json`), 'utf8')) as { mask: string; characters: HeadSheetJson['bases'] }
  const fullAtlas = decodePng(readFileSync(join(dir, sheet.meta.image)))
  const fullMask = decodePng(readFileSync(join(dir, recolor.mask)))
  if (fullMask.width !== fullAtlas.width || fullMask.height !== fullAtlas.height) throw new Error('mask size differs from atlas')
  const characters = sheet.meta.jkCorp.characters
  const rects = characters.flatMap(({ id }) => {
    const frame = (sheet.frames[`char/${id}/idle/0`] ?? sheet.frames[`char/${id}/typing/0`])?.frame
    return frame ? [{ id, rect: headRectOf(fullAtlas.data, fullAtlas.width, frame) }] : []
  })
  const cell = Math.max(...rects.map(({ rect }) => rect.w))
  const width = cell * COLUMNS
  const height = cell * Math.ceil(rects.length / COLUMNS)
  const blank = (): RgbaImage => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
  const atlas = blank()
  const mask = blank()
  // 마스크 빈 자리도 알파 255 (전신 마스크와 같게)
  for (let i = 3; i < mask.data.length; i += 4) mask.data[i] = 255
  const frames: HeadSheetJson['frames'] = {}
  rects.forEach(({ id, rect }, index) => {
    const x = (index % COLUMNS) * cell
    const y = Math.floor(index / COLUMNS) * cell
    copyRect(fullAtlas, rect, atlas, x, y)
    copyRect(fullMask, rect, mask, x, y)
    frames[id] = { x, y, w: rect.w, h: rect.h }
  })
  const json = { app: 'pray tools/sprites/heads.mts', image: `${sheetName}-head.png`, mask: `${sheetName}-head-recolor.png`, characters, frames, bases: recolor.characters }
  return { json, atlas, mask }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = fileURLToPath(new URL('../../web/public/office', import.meta.url))
  const at = process.argv.indexOf('--sheet')
  const sheetName = at >= 0 ? process.argv[at + 1] : SHEET
  if (!sheetName) throw new Error('--sheet needs a sheet name')
  const { json, atlas, mask } = buildHeads(dir, sheetName)
  writeFileSync(join(dir, json.image), encodePng(atlas))
  writeFileSync(join(dir, json.mask), encodePng(mask))
  writeFileSync(join(dir, `${sheetName}-head.json`), `${JSON.stringify(json)}\n`)
  console.log(`${Object.keys(json.frames).length} heads, ${atlas.width}x${atlas.height}`)
}
