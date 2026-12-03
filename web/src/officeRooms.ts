import { hashOf } from '@pray/host/dotCharacter'

/**
 * 방 구조 꾸미기 규칙 (순수 함수). 그룹 = 벽·문이 있는 방(바닥은 모든 방 같은 널마루), 팀 = 방 안의 색 깔개 구역. 배치(officeLayout.ts)는 바꾸지 않고
 * 그 결과(그려지는 그룹 상자·섬) 안에 그리는 것만 정한다. 무작위 없음 — 그룹·팀·세션 ID 해시라 새로고침해도 같다.
 * 색 값은 여기 없다: 색 칸 번호만 정하고 값은 style.css 의 --office-* 변수(라이트·다크)를 Office.tsx 가 읽는다
 */

/** 팀 깔개 색 수 (style.css --office-rug-1..5) */
export const RUG_COUNT = 5
/** 바닥 재질: 방 = 널마루(모든 방 같다, --office-room*), 통로 = 큰 판석(--floor·--office-floor-*), 비서실 = 마름모 무늬 카펫(--office-assistant-floor*) */
export type FloorMaterial = 'planks' | 'slab' | 'carpet'

/**
 * ids(만든 순서) 마다 칸 번호(0..count-1)를 고른다 (방 안 팀 깔개 색): 해시가 가리키는 칸부터 돌아가며 앞선 것이 덜 쓴 칸.
 * 그래서 count 개까지는 겹치지 않고, 앞선 것의 칸은 뒤에 더해도 그대로다 (지우면 그 뒤 것은 바뀔 수 있다)
 */
export function spreadPick(ids: string[], count: number): Map<string, number> {
  const used = Array.from({ length: count }, () => 0)
  const picks = new Map<string, number>()
  for (const id of ids) {
    const start = hashOf(id) % count
    let best = start
    for (let step = 1; step < count; step++) {
      const index = (start + step) % count
      if (used[index] < used[best]) best = index
    }
    used[best] += 1
    picks.set(id, best)
  }
  return picks
}

/** 방 문 폭 (타일) */
export const DOOR_W = 2

/**
 * 방 아래(앞) 벽의 문 자리: 방 왼쪽 끝에서 x 타일, 폭 DOOR_W. 양 끝 1타일(모서리)은 비운다. 방 폭이 DOOR_W + 2 보다 좁으면 문이 없다.
 * 아래 벽 바깥은 늘 통로다 (그룹끼리는 1타일 띄워 그린다 — officeLayout pushRight)
 */
export function doorOf(groupId: string, roomW: number): { x: number; w: number } | null {
  const slots = roomW - DOOR_W - 1
  if (slots < 1) return null
  return { x: 1 + (hashOf(`door:${groupId}`) % slots), w: DOOR_W }
}

/** 섬 화분 열(블록 줄마다 1타일)에 세울 것 — props = office-v5-props, env = office-v2 */
export interface SideProp {
  sheet: 'props' | 'env'
  prop: string
  /** 좌우 뒤집기 (화분만) */
  isFlipped: boolean
}

/** 화분 열 후보. 큰 화분이 가장 흔하고, 작은 화분·책장·정수기가 섞인다 */
const SIDE_PROPS: Omit<SideProp, 'isFlipped'>[] = [
  { sheet: 'props', prop: 'plant-large' },
  { sheet: 'props', prop: 'plant' },
  { sheet: 'env', prop: 'bookshelf-tall' },
  { sheet: 'props', prop: 'plant-large' },
  { sheet: 'props', prop: 'water-cooler' },
  { sheet: 'env', prop: 'plant-large' },
]
const FLIPPABLE = new Set(['plant-large', 'plant'])

/** 섬의 블록 줄마다 화분 열 소품. 팀 ID 해시로 고르고, 바로 위 줄과 같은 소품이면 다음 후보 */
export function sidePropsOf(teamId: string, rows: number): SideProp[] {
  const out: SideProp[] = []
  for (let row = 0; row < rows; row++) {
    const hash = hashOf(`side:${teamId}:${row}`)
    let index = hash % SIDE_PROPS.length
    const previous = out[row - 1]
    if (previous && SIDE_PROPS[index].prop === previous.prop && SIDE_PROPS[index].sheet === previous.sheet) index = (index + 1) % SIDE_PROPS.length
    const pick = SIDE_PROPS[index]
    out.push({ ...pick, isFlipped: FLIPPABLE.has(pick.prop) && (hash >>> 8) % 2 === 1 })
  }
  return out
}

/** 방 오른쪽 위 구석 화분 (그룹 ID 해시): office-v2 큰 화분 또는 v5 작은 화분, 좌우 뒤집기 */
export function roomPlantOf(groupId: string): SideProp {
  const hash = hashOf(`plant:${groupId}`)
  return hash % 2 === 0 ? { sheet: 'env', prop: 'plant-large', isFlipped: (hash >>> 4) % 2 === 1 } : { sheet: 'props', prop: 'plant', isFlipped: (hash >>> 4) % 2 === 1 }
}

/**
 * 팀 의자 색 (팀 ID 해시, 섬 하나는 한 색). 0 = 아틀라스 그대로(남색). 의자는 테마와 상관없는 물건 색이라 CSS 변수가 아니다
 * (책상·인물 그림처럼 라이트·다크에서 같다)
 */
export const CHAIR_TONES: (string | null)[] = [null, '#4a4e58', '#2f7d77', '#8a3a4a', '#6b7340']
export function chairToneOf(teamId: string): number {
  return hashOf(`chair:${teamId}`) % CHAIR_TONES.length
}

/**
 * 바닥 무늬 한 장 (이어 붙여도 이음매가 없는 크기, 도트 px). 칸마다 0 = 바탕, 1 = 다른 결, 2 = 줄눈·이음선.
 * 결정적이다 (자리 해시). 색은 부르는 쪽이 칸 번호에 입힌다
 */
export interface FloorPattern {
  w: number
  h: number
  cells: Uint8Array
}

/** 자리 (x, y, 씨앗) → 0..1 (결정적 잡음) */
function noise(x: number, y: number, seed: number): number {
  return (hashOf(`${seed}:${x},${y}`) % 1000) / 1000
}

export function floorPattern(material: FloorMaterial): FloorPattern {
  const size = material === 'slab' ? 288 : material === 'carpet' ? 48 : 96
  const cells = new Uint8Array(size * size)
  const set = (x: number, y: number, value: number) => {
    cells[y * size + x] = value
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (material === 'planks') {
        // 가로 널 12 px, 줄마다 이음매 자리를 엇갈리게. 널마다 결(바탕·다른 결)을 해시로
        const row = Math.floor(y / 12)
        const joint = (row * 37) % 96
        const plank = (x - joint + 96) % 96 < 48 ? 0 : 1
        const isLine = y % 12 === 11 || x === joint || x === (joint + 48) % 96
        const tone = hashOf(`plank:${row}:${plank}`) % 3 === 0 ? 1 : 0
        set(x, y, isLine ? 2 : noise(x >> 2, y, row) < 0.12 ? 1 - tone : tone)
      } else if (material === 'carpet') {
        // 마름모 격자 24 px(대각선 1 px 선) + 마름모마다 두 톤 번갈아. 48 로 이음매 없이 반복된다
        const isLine = (x + y) % 24 === 0 || (x - y + 48) % 24 === 0
        const tone = (Math.floor((x + y) / 24) + Math.floor((x - y + 48) / 24)) % 2
        set(x, y, isLine ? 2 : tone)
      } else {
        // 통로 큰 판석 96 + 1 px 줄눈. 3×3 판 중 몇 장만 다른 톤, 판 안에 잔 점
        const slab = Math.floor(x / 96) + 3 * Math.floor(y / 96)
        const tone = [0, 1, 0, 0, 0, 1, 1, 0, 0][slab]
        const isLine = x % 96 === 95 || y % 96 === 95
        set(x, y, isLine ? 2 : noise(x, y, 3) < 0.04 ? 1 - tone : tone)
      }
    }
  }
  return { w: size, h: size, cells }
}
