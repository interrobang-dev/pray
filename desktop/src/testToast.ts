/** 설정 창 Test 버튼의 시험 알림 (고정 문구 — 요청이 준 글은 넣지 않는다)과 기다리기 재시도 간격. Electron 을 쓰지 않는 순수 함수 */

export const TEST_TOAST = {
  title: 'Test notification',
  body: 'This is how Pray notifications look on this PC.',
  attribution: 'Settings › Notifications',
} as const

/** 기다리기가 n 번 연달아 실패한 뒤 쉬는 시간: 3초부터 두 배씩, 30초까지 (서버 재시작·옛 서버 404) */
export function testToastWaitDelay(failures: number): number {
  return Math.min(30_000, 3000 * 2 ** Math.max(0, failures - 1))
}
