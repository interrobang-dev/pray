import { restActionOf } from './rest'
import { attendanceOf, type Session } from './types'

/** 목록 세션 줄 "⋯" 메뉴의 항목. separator 는 구분선 */
export type SessionMenuEntry = 'rename' | 'model' | 'shell-reap' | 'rest' | 'hand-over' | 'end' | 'clock-in' | 'delete-record' | 'separator'

/**
 * 그 세션에서 되는 것만 고른다 (순수).
 * 근무 중인 웹 세션: 이름·모델·shell 거두기 켜고 끄기(isShellReapOff 를 주는 서버만)·쉬게 하기·종료 / 근무 중인 외부 세션: 이름·쉬게 하기 / 휴식 웹 세션: 이름 / 퇴근 웹 세션: 이름·다시 출근·기록 지우기.
 * 쉬게 하기는 isResting 을 주는 서버만 (restActionOf 가 null 이 아닐 때). attendance 가 없는 옛 서버 응답의 끝난 세션은 다시 출근·기록 지우기를 서버가 못 해서 이름만.
 * 근무 중인 비서는 종료 앞에 Hand over (새 세션이 비서를 잇는다 → assistant.md). 비서는 이름·역할이 고정이라 Rename 이 없다
 */
export function sessionMenuEntries(session: Pick<Session, 'kind' | 'attendance' | 'isAlive' | 'status' | 'isResting' | 'isAssistant' | 'isShellReapOff'>): SessionMenuEntry[] {
  const entries = menuEntriesOf(session)
  return session.isAssistant ? entries.filter((entry) => entry !== 'rename') : entries
}

function menuEntriesOf(session: Pick<Session, 'kind' | 'attendance' | 'isAlive' | 'status' | 'isResting' | 'isAssistant' | 'isShellReapOff'>): SessionMenuEntry[] {
  const rest: SessionMenuEntry[] = restActionOf(session) ? ['rest'] : []
  if (session.kind !== 'web') return ['rename', ...rest]
  const attendance = attendanceOf(session)
  const shellReap: SessionMenuEntry[] = typeof session.isShellReapOff === 'boolean' ? ['shell-reap'] : []
  if (attendance === 'present') return ['rename', 'model', ...shellReap, ...rest, ...(session.isAssistant ? (['hand-over'] as const) : []), 'separator', 'end']
  if (attendance === 'off' && session.attendance === 'off') return ['rename', 'clock-in', 'separator', 'delete-record']
  return ['rename']
}
