import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Point, Region } from './screenAction.js'

/**
 * PC 조작 로그 한 줄 (JSON). 어디서 느리고 어디서 틀리는지 보려는 것이다.
 * 비밀번호가 섞일 수 있어 친 글·누른 키·창 제목은 칸을 두지 않는다 (글은 글자 수만)
 */
export interface ScreenLogEntry {
  /** 동작 종류, 보기 look·zoom, 검증에서 거절된 act, 조작이 끝난 end, 모드 켜짐·꺼짐 mode-on·mode-off (그 줄의 id 는 모드 ID) */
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
  inputMs?: number
  settleMs?: number
  shotMs?: number
  /** ok · refused <code> · failed <이유> · stopped <멈춤 사유> · finished. mode-off 는 끈 사유 */
  result: string
}

/** 한 줄을 덧붙인다. 실패하면 던진다 (ScreenControl 이 잡는다) */
export function appendScreenLog(path: string, id: string, at: string, entry: ScreenLogEntry): void {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, `${JSON.stringify({ time: at, id, ...entry })}\n`)
}
