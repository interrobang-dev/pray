/**
 * 머리 아틀라스(heads.mts)가 쓰는 최소 PNG 읽기·쓰기 (의존성 없음. 8비트 팔레트·RGBA, 인터레이스 없음만).
 * 스프라이트 파이프라인의 다른 단계는 Python(Pillow)이지만 이 단계는 화면과 같은 headRect.ts 를 그대로 쓰려고 node 로 돈다
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib'

export interface RgbaImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

export function decodePng(file: Buffer): RgbaImage {
  if (!file.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG')
  const chunks = new Map<string, Buffer[]>()
  for (let offset = 8; offset < file.length; ) {
    const length = file.readUInt32BE(offset)
    const type = file.toString('latin1', offset + 4, offset + 8)
    chunks.set(type, [...(chunks.get(type) ?? []), file.subarray(offset + 8, offset + 8 + length)])
    offset += 12 + length
  }
  const header = chunks.get('IHDR')?.[0]
  if (!header) throw new Error('no IHDR')
  const width = header.readUInt32BE(0)
  const height = header.readUInt32BE(4)
  const [depth, color, , , interlace] = header.subarray(8)
  if (depth !== 8 || (color !== 3 && color !== 6) || interlace !== 0) throw new Error(`unsupported PNG (depth ${depth}, color ${color}, interlace ${interlace})`)
  const palette = chunks.get('PLTE')?.[0] ?? Buffer.alloc(0)
  const alphas = chunks.get('tRNS')?.[0] ?? Buffer.alloc(0)
  const bpp = color === 3 ? 1 : 4
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(chunks.get('IDAT') ?? []))
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? rows[y * stride + i - bpp] : 0
      const up = y > 0 ? rows[(y - 1) * stride + i] : 0
      const corner = i >= bpp && y > 0 ? rows[(y - 1) * stride + i - bpp] : 0
      const add = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : paeth(left, up, corner)
      rows[y * stride + i] = raw[y * (stride + 1) + 1 + i] + add
    }
  }
  if (color === 6) return { width, height, data: new Uint8ClampedArray(rows) }
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < rows.length; i++) {
    data.set(palette.subarray(rows[i] * 3, rows[i] * 3 + 3), i * 4)
    data[i * 4 + 3] = alphas[rows[i]] ?? 255
  }
  return { width, height, data }
}

function chunk(type: string, body: Buffer): Buffer {
  const out = Buffer.alloc(12 + body.length)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'latin1')
  body.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}

/** 팔레트 PNG 로 쓴다 (색이 256 을 넘으면 던진다). 색 번호는 알파·RGB 순이라 같은 픽셀이면 늘 같은 파일 */
export function encodePng({ width, height, data }: RgbaImage): Buffer {
  const pixels = new Uint32Array(width * height)
  for (let i = 0; i < pixels.length; i++) {
    // 투명 픽셀의 RGB 는 화면에 나오지 않는다 — 한 색으로 합친다
    pixels[i] = data[i * 4 + 3] === 0 ? 0 : ((data[i * 4 + 3] << 24) | (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2]) >>> 0
  }
  const colors = [...new Set(pixels)].sort((a, b) => a - b)
  if (colors.length > 256) throw new Error(`too many colors: ${colors.length}`)
  const indexOf = new Map(colors.map((color, index) => [color, index]))
  const raw = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) raw[y * (width + 1) + 1 + x] = indexOf.get(pixels[y * width + x])!
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 3, 0, 0, 0], 8)
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('PLTE', Buffer.from(colors.flatMap((color) => [(color >> 16) & 255, (color >> 8) & 255, color & 255]))),
    chunk('tRNS', Buffer.from(colors.map((color) => color >>> 24))),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
