import type { Reminder } from './types'

/** 알림 API 요청. 성공이면 응답의 reminder(DELETE 는 없음), 실패면 서버 message (TeamTodosModal 의 requestTodo 와 같은 꼴) */
export async function requestReminder(url: string, method: string, body?: unknown): Promise<{ reminder?: Reminder; failure: string | null }> {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = (await response.json().catch(() => ({}))) as { reminder?: Reminder; message?: string }
    return response.ok ? { reminder: data.reminder, failure: null } : { failure: data.message ?? `HTTP ${response.status}` }
  } catch {
    return { failure: 'Network error' }
  }
}
