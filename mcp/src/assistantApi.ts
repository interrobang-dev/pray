/** 서버 /api/assistant/tools/* 호출. 모든 요청에 비서 토큰 머리를 붙인다 (서버가 비서 세션인지 이것으로 본다). fetch 주입으로 테스트한다 */
export class AssistantApi {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(path: string, init?: RequestInit): Promise<unknown> {
    let response: Response
    try {
      response = await this.fetchImpl(`${this.baseUrl}/api/assistant/tools${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', 'X-Pray-Assistant-Token': this.token, ...(init?.headers ?? {}) },
      })
    } catch (error) {
      throw new Error(`Pray 서버(${this.baseUrl})에 연결 실패: ${(error as Error).message}`)
    }
    const raw = await response.text()
    let body: unknown = null
    try {
      body = raw.trim() === '' ? {} : JSON.parse(raw)
    } catch {
      body = null
    }
    if (!response.ok) throw new Error((body as { message?: string } | null)?.message ?? `HTTP ${response.status}`)
    if (body === null) throw new Error(`Pray 서버 응답을 해석하지 못함: ${raw.trim().slice(0, 200)}`)
    return body
  }

  overview(): Promise<unknown> {
    return this.call('/overview')
  }

  readSession(sessionId: string, count?: number): Promise<unknown> {
    const query = count === undefined ? '' : `?count=${count}`
    return this.call(`/sessions/${encodeURIComponent(sessionId)}/conversation${query}`)
  }

  daily(date?: string): Promise<unknown> {
    return this.call(`/daily${date ? `?date=${encodeURIComponent(date)}` : ''}`)
  }

  remind(text: string, at: string): Promise<unknown> {
    return this.call('/reminders', { method: 'POST', body: JSON.stringify({ text, at }) })
  }

  prepareSend(sessionId: string, text: string, at: string | null): Promise<unknown> {
    return this.call('/sends', { method: 'POST', body: JSON.stringify({ sessionId, text, at }) })
  }

  confirmSend(confirmId: string): Promise<unknown> {
    return this.call(`/sends/${encodeURIComponent(confirmId)}/confirm`, { method: 'POST', body: '{}' })
  }

  prepareCreateTeam(input: { name: string; folder?: string; group?: string; gitInit?: boolean; startLead?: boolean; leadPrompt?: string }): Promise<unknown> {
    return this.call('/teams', { method: 'POST', body: JSON.stringify(input) })
  }

  confirmCreateTeam(confirmId: string): Promise<unknown> {
    return this.call(`/teams/${encodeURIComponent(confirmId)}/confirm`, { method: 'POST', body: '{}' })
  }

  prepareFocusSession(input: { prompt: string; name?: string; role?: string }): Promise<unknown> {
    return this.call('/focus-sessions', { method: 'POST', body: JSON.stringify(input) })
  }

  confirmFocusSession(confirmId: string): Promise<unknown> {
    return this.call(`/focus-sessions/${encodeURIComponent(confirmId)}/confirm`, { method: 'POST', body: '{}' })
  }

  endFocusSession(sessionId: string): Promise<unknown> {
    return this.call(`/focus-sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
  }

  /** 확인 2단계 일의 1단계 (approvals·answers·stops·models·session-ends·team-sessions·screen-control·screen-mode) */
  prepare(kind: AssistantConfirmPath, input: Record<string, unknown>): Promise<unknown> {
    return this.call(`/${kind}`, { method: 'POST', body: JSON.stringify(input) })
  }

  /** 확인 2단계 일의 2단계 */
  confirm(kind: AssistantConfirmPath, confirmId: string): Promise<unknown> {
    return this.call(`/${kind}/${encodeURIComponent(confirmId)}/confirm`, { method: 'POST', body: '{}' })
  }

  /** 화면 보기·동작·끝 (시작 확인이 끝난 PC 조작이 있을 때만 서버가 받는다) */
  screen(step: 'look' | 'act' | 'finish', input: Record<string, unknown> = {}): Promise<unknown> {
    return this.call(`/screen/${step}`, { method: 'POST', body: JSON.stringify(input) })
  }

  endScreenMode(): Promise<unknown> {
    return this.call('/screen-mode', { method: 'DELETE' })
  }

  openSession(sessionId: string): Promise<unknown> {
    return this.call('/open-session', { method: 'POST', body: JSON.stringify({ sessionId }) })
  }
}

export type AssistantConfirmPath = 'approvals' | 'answers' | 'stops' | 'models' | 'session-ends' | 'team-sessions' | 'screen-control' | 'screen-mode'
