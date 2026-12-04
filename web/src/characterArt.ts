import { assistantSheetOf, CHARACTER_SHEET, isAssistantCharacter, type AssistantCharacterId, type DotCharacter, type DotLook } from '@pray/host/dotCharacter'
import { parseHex, recolorPixels, type RecolorSlot } from './recolor'

/** 인물을 그리는 방향. left 는 right 를 좌우로 뒤집어 그려 아틀라스가 없다 */
export type CharacterDirection = 'down' | 'up' | 'right'

/** 방향별 인물 아틀라스 판 이름 (office-v5). 색 바꾸기 마스크는 `<판>-recolor` (tools/sprites/mask.py) */
export const CHARACTER_ATLAS: Record<CharacterDirection, string> = { down: CHARACTER_SHEET, up: 'office-v5-up', right: 'office-v5-right' }
/** 비서 전용 인물(amy·pray) 판 office-<인물>-<방향>. 꼴은 office-v5 의 같은 방향 판과 같고 인물은 그 하나 (-recolor·-head 도 같은 꼴) */
export function assistantAtlasOf(character: AssistantCharacterId): Record<CharacterDirection, string> {
  const down = assistantSheetOf(character)
  return { down, up: down.replace(/-down$/, '-up'), right: down.replace(/-down$/, '-right') }
}
/** 그 인물·방향 그림이 든 판 이름 */
export function atlasOf(direction: CharacterDirection, character: string): string {
  return isAssistantCharacter(character) ? assistantAtlasOf(character)[direction] : CHARACTER_ATLAS[direction]
}

/** 인물별 자리 메타(상태 → 인물 → 값)에 전용 판 메타의 그 비서 인물 값만 더한다 (라운지 sideOffsetY·거리 sideSeatLift. 전용 판에 없으면 그대로) */
export function withAssistantByState<T>(
  base: Partial<Record<string, Record<string, T>>> | undefined,
  extra: Partial<Record<string, Record<string, T>>> | undefined,
  character: AssistantCharacterId,
): Partial<Record<string, Record<string, T>>> | undefined {
  if (!extra) return base
  const merged = { ...base }
  for (const [state, values] of Object.entries(extra)) {
    if (values?.[character] === undefined) continue
    merged[state] = { ...merged[state], [character]: values[character] }
  }
  return merged
}
/** 인물 고르기는 정면(down) 아틀라스 */
const ATLAS_SHEET_URL = `/office/${CHARACTER_ATLAS.down}.json`

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** 인물 id → 부위별 기본색 '#rrggbb' */
export type BaseColors = Record<string, { hair: string; top: string }>

export interface RecolorArt {
  atlas: ImageData
  mask: ImageData
  bases: BaseColors
}

export interface CharacterSheet {
  characters: DotCharacter[]
  /** 인물 id → idle 첫 칸 (없으면 typing 첫 칸) */
  frames: Map<string, Rect>
}

let sheetPromise: Promise<CharacterSheet> | null = null
const artPromises = new Map<CharacterDirection, Promise<RecolorArt>>()

/** 아틀라스 JSON 의 인물 목록·첫 칸을 한 번만 읽는다 (실패하면 다음에 다시) */
export function loadCharacterSheet(): Promise<CharacterSheet> {
  sheetPromise ??= fetch(ATLAS_SHEET_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    })
    .then((data: { frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }>; meta: { jkCorp: { characters?: DotCharacter[] } } }) => {
      const characters = data.meta.jkCorp.characters ?? []
      const frames = new Map<string, Rect>()
      for (const { id } of characters) {
        const frame = data.frames[`char/${id}/idle/0`] ?? data.frames[`char/${id}/typing/0`]
        if (frame) frames.set(id, frame.frame)
      }
      return { characters, frames }
    })
    .catch((error: unknown) => {
      sheetPromise = null
      throw error
    })
  return sheetPromise
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(`Couldn't load image: ${url}`))
    image.src = url
  })
}

function pixelsOf(image: CanvasImageSource & { width: number; height: number }): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Canvas 2d is not available')
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, image.width, image.height)
}

/** 그 방향 아틀라스·마스크 픽셀과 기본색을 한 번만 읽는다 (실패하면 다음에 다시). 방향마다 아틀라스 크기의 픽셀을 두 벌 들고 있어 쓸 때만 읽는다 */
export function loadRecolorArt(direction: CharacterDirection = 'down'): Promise<RecolorArt> {
  const cached = artPromises.get(direction)
  if (cached) return cached
  const atlas = CHARACTER_ATLAS[direction]
  const promise = (async () => {
    const response = await fetch(`/office/${atlas}-recolor.json`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as { mask: string; characters: BaseColors }
    const [image, mask] = await Promise.all([loadImage(`/office/${atlas}.png`), loadImage(`/office/${data.mask}`)])
    return { atlas: pixelsOf(image), mask: pixelsOf(mask), bases: data.characters }
  })().catch((error: unknown) => {
    artPromises.delete(direction)
    throw error
  })
  artPromises.set(direction, promise)
  return promise
}

function cut(source: ImageData, rect: Rect): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(rect.w * rect.h * 4))
  for (let row = 0; row < rect.h; row++) {
    const start = ((rect.y + row) * source.width + rect.x) * 4
    out.set(source.data.subarray(start, start + rect.w * 4), row * rect.w * 4)
  }
  return out
}

/**
 * 그 인물 칸들(rects)을 색을 바꿔 가로로 이어 붙인 canvas. i 번째 칸은 x = rects 앞 칸 폭 합.
 * 색이 null 이면 그 부위는 그대로다. 마스크에 없는 인물이면 null
 */
export function paintCharacter(art: RecolorArt, character: string, rects: Rect[], hair: string | null, top: string | null): HTMLCanvasElement | null {
  const bases = art.bases[character]
  if (!bases) return null
  const slots: RecolorSlot[] = []
  if (hair) slots.push({ channel: 0, base: parseHex(bases.hair), target: parseHex(hair) })
  if (top) slots.push({ channel: 1, base: parseHex(bases.top), target: parseHex(top) })
  const canvas = document.createElement('canvas')
  canvas.width = rects.reduce((sum, rect) => sum + rect.w, 0)
  canvas.height = Math.max(...rects.map((rect) => rect.h))
  const context = canvas.getContext('2d')
  if (!context) return null
  let x = 0
  for (const rect of rects) {
    const pixels = cut(art.atlas, rect)
    recolorPixels(pixels, cut(art.mask, rect), slots)
    context.putImageData(new ImageData(pixels, rect.w, rect.h), x, 0)
    x += rect.w
  }
  return canvas
}

/** 목록 머리 아틀라스. sheet.frames 는 인물 칸이 아니라 머리 정사각형이다 (자리는 만들 때 headRectOf 로 정해 둔다) */
export interface HeadArt {
  sheet: CharacterSheet
  art: RecolorArt
}

const headPromises = new Map<string, Promise<HeadArt>>()

/**
 * 머리 아틀라스·마스크를 판마다 한 번만 읽는다 (실패하면 다음에 다시). 목록 머리·인물 목록은 정면 아틀라스에서 머리만 모은 작은 판
 * `<판>-head` (tools/sprites/heads.mts) — 폰은 전신을 받지 않는다. 비서 전용 판은 assistantAtlasOf(인물).down 을 준다
 */
export function loadHeadArt(sheet: string = CHARACTER_ATLAS.down): Promise<HeadArt> {
  const cached = headPromises.get(sheet)
  if (cached) return cached
  const promise = (async () => {
    const response = await fetch(`/office/${sheet}-head.json`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as { image: string; mask: string; characters: DotCharacter[]; frames: Record<string, Rect>; bases: BaseColors }
    const [image, mask] = await Promise.all([loadImage(`/office/${data.image}`), loadImage(`/office/${data.mask}`)])
    return {
      sheet: { characters: data.characters, frames: new Map(Object.entries(data.frames)) },
      art: { atlas: pixelsOf(image), mask: pixelsOf(mask), bases: data.bases },
    }
  })().catch((error: unknown) => {
    headPromises.delete(sheet)
    throw error
  })
  headPromises.set(sheet, promise)
  return promise
}

const headUrls = new Map<string, string | null>()

/** 그 인물·색의 머리 그림 data URL (목록 아바타). 자리는 인물마다 머리 정사각형 (보통 44px, 넓은 머리만 더 크게. 칩은 늘 22px 로 줄여 보인다). 조합마다 한 번 만든다. 인물이 아틀라스·마스크에 없으면 null */
export function headImageUrl({ sheet, art }: HeadArt, look: DotLook): string | null {
  const key = `${look.id}|${look.hair}|${look.top}`
  if (headUrls.has(key)) return headUrls.get(key) ?? null
  const frame = sheet.frames.get(look.id)
  const canvas = frame ? paintCharacter(art, look.id, [frame], look.hair, look.top) : null
  const url = canvas ? canvas.toDataURL() : null
  headUrls.set(key, url)
  return url
}
