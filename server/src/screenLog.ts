import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Point, Region } from './screenAction.js'

/**
 * PC 조작 로그 한 줄 (JSON). 어디서 느리고 어디서 틀리는지 보려는 것이다.
 * 비밀번호가 섞일 수 있어 친 글·누른 키·창 제목·연 주소는 칸을 두지 않는다 (글은 글자 수만)
 */
export interface ScreenLogEntry {
  /** 동작 종류, 보기 look·zoom, 검증에서 거절된 act, 조작이 끝난 end, 모드 켜짐·꺼짐 mode-on·mode-off (그 줄의 id 는 모드 ID), 사람이 짚은 자리를 비서에게 줌 point (at. id 는 조작, 없으면 모드) */
  action: string
  note?: string
  /** 묶음 안의 자리 "2/3" */
  step?: string
  /** 그림 좌표 */
  at?: Point
  to?: Point
  /** at·to 를 바꾼 실제 픽셀 */
  screenAt?: Point
  screenTo?: Point
  /** 확대한 영역 (그림 좌표) */
  region?: Region
  /** type 의 글자 수 */
  chars?: number
  /** open 이 연 것의 종류. 앱이면 app 에 시작 메뉴의 이름 (주소는 적지 않는다) */
  target?: 'app' | 'url'
  app?: string
  /** open 뒤 창이나 화면이 바뀌기까지 */
  openMs?: number
  inputMs?: number
  settleMs?: number
  shotMs?: number
  /** ok · refused <code> · failed <이유> · stopped <멈춤 사유> · finished. mode-off 는 끈 사유 */
  result: string
}

/** 이 크기를 넘으면 `.1` 로 넘긴다. 한 줄이 200바이트 안팎이라 파일 하나에 2만 줄 넘게 담기고, 옛 파일까지 10MB 안팎이다 */
const MAX_LOG_BYTES = 5 * 1024 * 1024

/** 옛 파일은 하나만 둔다 (있으면 덮는다). 못 넘겨도 던지지 않는다 — 지금 파일에 이어 쓴다 */
function rotate(path: string, maxBytes: number): void {
  try {
    if (statSync(path).size > maxBytes) renameSync(path, `${path}.1`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`PC 조작 로그를 넘기지 못함: ${error}`)
  }
}

/** 한 줄을 덧붙인다. 쓰지 못하면 던진다 (ScreenControl 이 잡는다) */
export function appendScreenLog(path: string, id: string, at: string, entry: ScreenLogEntry, maxBytes = MAX_LOG_BYTES): void {
  mkdirSync(dirname(path), { recursive: true })
  rotate(path, maxBytes)
  appendFileSync(path, `${JSON.stringify({ time: at, id, ...entry })}\n`)
}
