export type SessionStatus = 'working' | 'waiting' | 'my-turn' | 'done' | 'needs-approval' | 'idle' | 'ended' | 'unknown'

/** 근무 = 살아 있는 세션. 휴식 = 호스트·트레이 재시작 중이라 잠깐 꺼진 웹 세션(호스트가 다시 띄운다). 퇴근 = 끝난 웹 세션(다시 출근할 수 있다) */
export type Attendance = 'present' | 'break' | 'off'

export interface OffDuty {
  endedAt: string
  /** exit = 스스로 퇴근, dismissed = 정리됨(종료 버튼), released = 팀장이 정리, error = 오류로 퇴근 */
  reason: 'exit' | 'dismissed' | 'error' | 'released'
  exitCode: number | null
}

export interface Session {
  id: string
  cwd: string
  /** 사용자가 붙인 이름. 화면은 name ?? title ?? id 순 */
  name: string | null
  /** 역할 (`FE`·`Lead` 등). name 에는 역할이 없다. 없으면 칩 없이. 옛 서버 응답에는 빠져 있고 이름 앞 "[역할]" 이 있을 수 있다 — positionOf 로 읽는다 */
  position?: string | null
  title: string | null
  status: SessionStatus
  kind: 'web' | 'external'
  /** attendance === 'present' 와 같다 */
  isAlive: boolean
  /** 휴식·퇴근 세션의 kind 는 web. 옛 서버 응답에는 빠져 있다 — attendanceOf 로 읽는다 */
  attendance?: Attendance
  /** 퇴근 세션만 값이 있다. 옛 서버 응답에는 빠져 있다 */
  offDuty?: OffDuty | null
  /** 세션 생성 시각. 서버가 이것의 오름차순으로 목록을 준다. 모르면 null, 옛 서버 응답에는 빠져 있다 */
  createdAt?: string | null
  /** `/clear` 로 바뀌기 전의 세션 ID (웹 세션, 오래된 것 먼저). 옛 서버 응답에는 빠져 있다 — currentSessionId 로 읽는다 */
  formerIds?: string[]
  lastAt: string | null
  /** 마지막 대화 줄(사람 쪽 user·claude 응답) 시각. 대화가 없으면 null, 옛 서버 응답에는 빠져 있다 (모르는 것으로 본다) */
  turnEndedAt?: string | null
  lastAssistantText: string | null
  /** 마지막 claude 응답의 모델 ID·effort. 응답이 아직 없으면 null. 옛 서버 응답에는 빠져 있다 */
  model?: string | null
  effort?: string | null
  pendingTool: string | null
  /** 승인 대기면 그 승인 요청을 받은 시각 (승인 막대가 요청마다 키로 쓴다), 아니면 null. 옛 서버 응답에는 빠져 있다 */
  approvalRequestedAt?: string | null
  /** 이번 차례를 시작한 시각 (훅 상태). 모르면 null. workingSince 가 없는 옛 서버 응답에는 빠져 있다 */
  workingSince: string | null
  /** 팀에 속하면 자기 지휘 단위의 지시자(팀장·파트장)/팀원. 아니면 null */
  role: 'lead' | 'member' | null
  teamId: string | null
  /** 팀 안의 파트. null 이면 팀 직속 */
  partId: string | null
  /** 서버가 이 웹 세션의 AskUserQuestion 훅을 붙잡고 있을 때만 값이 있다. 옛 서버 응답에는 빠져 있다 */
  question?: { questions: AskQuestion[] } | null
  /** 입력칸에 놓인 Claude Code 다음 입력 제안 (웹 세션만, 세션의 mod 가 서버로 보낸다). 옛 서버 응답에는 빠져 있다 */
  suggestion?: string | null
  /** Hand over 로 띄운 새 지시자가 인계 글에 답하기 전이면 직전 지시자 이름. 그동안 서버가 입력·곁가지 질문을 409 로 막는다. 아니면 null, 옛 서버 응답에는 빠져 있다 */
  handover?: { fromName: string } | null
  /** Pray 가 만든 비서 세션 (서버가 붙인다. 아니면 없음) */
  isAssistant?: true
  /** 비서가 고른 전용 인물 amy·pray (비서 세션만. 옛 서버 응답엔 없다 — 그러면 amy) */
  assistantCharacter?: 'amy' | 'pray'
  /** 사람이 쉬게 해서(Rest) 쉬는 중. status 는 idle 이고 바로 라운지에 간다. 새 차례가 생기면 저절로 false. 옛 서버 응답에는 빠져 있다 (쉬게 하기를 못 한다) */
  isResting?: boolean
  /** claude 가 백그라운드로 띄워 아직 실행 중인 Bash 명령. 근무 중이 아니면 [], 옛 서버 응답에는 빠져 있다 (없는 것으로 본다) */
  shells?: Shell[]
  /** 이 세션 프로세스의 Claude Code 가 이 PC 에 설치된 것보다 옛 버전이면 두 버전 (다시 띄워야 새 버전). 아니거나 모르면 null, 옛 서버 응답에는 빠져 있다 */
  claudeUpdate?: { runningVersion: string; installedVersion: string } | null
  /** 도트 사무실 인물: 사용자가 고른 것 또는 서버가 새 세션에 배정한 것(isAuto). 없으면 null (세션 ID 해시로 고른다). 옛 서버 응답에는 빠져 있다 */
  character?: SessionCharacter | null
  /** 서버가 이름을 지을 때 정한 성별. 직접 지은 이름이면 null (성별 없이 인물을 고른다). 옛 서버 응답에는 빠져 있다 */
  gender?: 'male' | 'female' | null
  /** 웹 세션이 다음에 뜰 때 쓰는 모델·effort 설정. 칸이 null 이면 설정 없음, 외부 세션은 null. 옛 서버 응답에는 빠져 있다 (현재 모델 기준으로 본다) */
  modelSetting?: { model: string | null; effort: string | null } | null
  /** 웹 세션이 메모리가 모자라도 백그라운드 shell 을 거두지 않게(env CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1) 떠 있거나 다음에 그렇게 뜬다. 외부 세션은 false, 옛 서버 응답에는 빠져 있다 (메뉴 항목이 없다) */
  isShellReapOff?: boolean
  /** 다음 차례에 다시 읽을 문맥 크기 (토큰). 모르면 null, 옛 서버 응답에는 빠져 있다 */
  contextTokens?: number | null
  /** 마지막 차례(마지막 사람 입력 뒤) 응답들의 입력 쪽 usage 합 — 입력 상자 아래 캐시율. 그 차례에 응답이 없으면 null, 옛 서버 응답에는 빠져 있다 */
  turnUsage?: { inputTokens: number; cacheCreationTokens: number; cacheReadTokens: number } | null
}

/** 도트 인물 프리셋 id 와 머리·윗옷 색 ('#rrggbb', null = 그 인물 기본색). isAuto = 서버가 새 세션에 배정한 것 (인물 고르기 창의 "Auto"), 옛 서버 응답·사용자가 고른 것에는 없다 */
export interface SessionCharacter {
  id: string
  hair: string | null
  top: string | null
  isAuto?: boolean
}

/** 백그라운드 shell 하나 (Session.shells) */
export interface Shell {
  id: string
  command: string
  description: string | null
  startedAt: string
}

/** shell 출력의 끝부분 (`GET /api/sessions/:id/shells/:shellId/output?lines=`) */
export interface ShellOutput {
  lines: string[]
  /** 출력이 요청한 줄 수보다 길어 마지막 줄들만 왔는지 */
  isTruncated: boolean
  /** 출력 전체 크기 (바이트) */
  size: number
}

/** claude 가 AskUserQuestion 으로 묻는 질문 하나. 질문은 1~4개, 선택지는 2~4개 */
export interface AskQuestion {
  question: string
  header: string
  options: { label: string; description: string; preview?: string }[]
  multiSelect: boolean
}

export interface Group {
  id: string
  name: string
  x: number
  y: number
  /** 화면은 쓰지 않는다 (그룹 크기는 안의 팀 섬으로 정한다) */
  w: number
  h: number
}

/** TODO 우선순위 (서버 host/src/team.ts 의 TodoPriority 와 같은 값) */
export type TodoPriority = 'critical' | 'high' | 'medium' | 'low'

/** TODO 한 줄 (팀 할 일·내 책상 공용). 시각은 ISO */
export interface TeamTodo {
  id: string
  text: string
  isDone: boolean
  createdAt: string
  doneAt: string | null
  /** 없음이면 키가 없다 (옛 서버·null 도 없음 — teamTodos.ts priorityOf) */
  priority?: TodoPriority | null
}

/** 파트 = 팀 안의 선택적 지휘 단위 (파트장 + 파트 팀원). worktree 가 있으면 그 폴더에서 일한다 */
export interface Part {
  id: string
  name: string
  leadSessionId?: string
  worktree?: { cwd: string; branch: string }
  createdAt: string
  /** 직전 파트장 jsonl 이 있는지 (서버 파생값. 옛 서버 응답에는 없다) */
  hasPreviousLead?: boolean
}

/** 팀 = 같은 폴더의 세션 묶음. 그룹 안의 책상 섬. 소속은 서버가 cwd 로 판정해 Session.teamId 로 준다 */
export interface Team {
  id: string
  name: string
  cwd: string
  groupId: string
  /** 섬 앵커 (타일) */
  x: number
  y: number
  leadSessionId?: string
  /** 예전 책상 끌기의 기록 (앵커 기준 오프셋). 화면은 읽지 않는다 — 책상은 인원으로 자동 배치 */
  desks: Record<string, { dx: number; dy: number }>
  /** 없으면 빈 배열. 소속은 서버가 판정해 Session.partId 로 준다 */
  parts: Part[]
  partOf: Record<string, string>
  createdAt: string
  /** 팀 폴더의 형상관리 (서버가 판정해 주는 파생값. 옛 서버 응답에는 없다) */
  vcs?: { kind: 'git' | 'svn'; root: string } | null
  /** 직전 팀장 jsonl 이 있는지 (서버 파생값. 옛 서버 응답에는 없다) */
  hasPreviousLead?: boolean
  /** 팀 TODO. 서버 순서 = [할 일(사용자가 정한 순서)…, 완료(완료한 순서, 오래된 것 먼저)…]. 옛 서버 응답은 없다 (teamTodos.ts todosOf) */
  todos?: TeamTodo[]
}

/** 이 PC 트레이 앱의 알림 설정 (`/api/notification-settings`). 꼴·허용 값은 host 원본을 그대로 쓴다 */
export type { NotificationSettings } from '@pray/host/notificationSettings'

export interface Office {
  groups: Group[]
  teams: Team[]
  /** 팀과 무관한 내 할 일 (All TODOs 의 My desk). 순서 규칙은 Team.todos 와 같다. 옛 서버 응답은 없다 (teamTodos.ts deskTodosOf) */
  todos?: TeamTodo[]
  /** 알림 (툴바 Reminders). 서버 순서 = 넣은 순서, 정렬은 화면이 한다(reminders.ts). 옛 서버 응답은 없다 */
  reminders?: Reminder[]
  /** 예약 보내기 (입력 상자 시계 버튼·Reminders 창 Scheduled 구역). 서버 순서 = 넣은 순서, 정렬은 화면이 한다(scheduledMessages.ts). 옛 서버 응답은 없다 */
  scheduledMessages?: ScheduledMessage[]
}

/** 예약 보내기 실패 이유 (host/src/scheduledMessage.ts 와 같은 값) */
export type ScheduledFailureCode = 'off-duty' | 'not-found' | 'blocked' | 'blocked-mid-send' | 'unconfirmed' | 'missed' | 'interrupted'

/** 정한 시각에 웹 세션 입력으로 한 번 보내는 글 (host/src/scheduledMessage.ts 와 같은 꼴을 손으로 맞춘 사본) */
export interface ScheduledMessage {
  id: string
  sessionId: string
  text: string
  /** 보낼 시각. UTC ISO */
  at: string
  createdAt: string
  createdBy: { kind: 'user' }
  status: 'pending' | 'sending' | 'sent' | 'failed'
  sendingAt: string | null
  /** Enter 를 보낸 시각 (sent 만) */
  sentAt: string | null
  /** sentAt 이 at 보다 90초 넘게 늦었다. 보내기 전에는 없다 */
  isLate?: boolean
  failedAt: string | null
  failure: { code: ScheduledFailureCode; detail?: string } | null
  /** 사람이 실패를 확인한 시각. 확인 전이면 null */
  acknowledgedAt: string | null
}

/** 알림을 등록한 쪽 (host/src/reminder.ts 와 같은 꼴). 리드의 sessionId 는 등록 때 그 지휘 단위의 지시자 */
export type ReminderCreator = { kind: 'user' } | { kind: 'lead'; teamId: string; partId: string | null; sessionId: string | null }

/** 정한 시각에 사람에게 한 번 울리는 알림 (host/src/reminder.ts 와 같은 꼴) */
export interface Reminder {
  id: string
  text: string
  /** 울릴 시각. UTC ISO */
  at: string
  createdAt: string
  createdBy: ReminderCreator
  /** 서버가 울린 시각. 아직이면 null */
  firedAt: string | null
  /** 울린 시각이 at 보다 90초 넘게 늦었다 (서버가 꺼져 있던 사이 지남). 울리기 전에는 없다 */
  isLate?: boolean
  /** 사람이 확인한 시각. 확인 전이면 null */
  acknowledgedAt: string | null
}

export interface ToolUse {
  id: string
  name: string
  input: unknown
  result: string | null
  /** 답한 AskUserQuestion 에만 있다: 질문문 → 답 (여러 개 고르기는 ", " 로 이음). 옛 서버 응답·취소에는 없다 */
  answers?: Record<string, string>
  /** 서버가 결과 전문에서 찾은 첫 claude.ai Artifact 주소 (결과 글이 잘려도 남는다). 옛 서버 응답에는 없다 */
  artifactUrl?: string
  /** 결과가 is_error(거절·실패)일 때만 true. 옛 서버 응답에는 없다 */
  isError?: true
}

/** 대화 탭 메시지 (`GET /api/sessions/:id/messages`) */
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  timestamp: string
  text: string
  toolUses: ToolUse[]
  /** 서버가 보낸 팀장·파트장 지시인 user 메시지에만 있다. 옛 서버 응답에는 없다 */
  from?: { sessionId: string | null; name: string }
  /** claude 가 작업 중일 때 보내 아직 받아들여지지 않은 user 메시지 (대화 맨 끝). 옛 서버 응답에는 없다 */
  isQueued?: boolean
  /** Claude Code 가 대화를 압축하며 남긴 요약 (role system, text 는 요약 원문). 옛 서버 응답에는 없다 */
  isCompactSummary?: true
  /** 작업을 중지(Esc)해 Claude Code 가 남긴 "[Request interrupted by user]" 줄 (role system, text 는 원문). 옛 서버 응답에는 없다 */
  isInterrupt?: true
  /** Claude Code 가 모르는 슬래시 명령이라 버린 글 (role system, text 는 버려진 글 = 명령 + 뒤 글). 옛 서버 응답에는 없다 */
  unknownCommand?: { command: string }
  /** 로그인이 끊겨 Claude Code 가 남긴 API 오류 응답 (예 "Login reached its time limit · Please run /login"). 옛 서버 응답에는 없다 */
  isLoginNeeded?: true
  /** text 가 claude 의 원문이 아니라 Claude Code 가 남긴 중간 안내 요약 (작업 묶음 안에 넣고 답변으로 보지 않는다). 옛 서버 응답에는 없다 */
  isUpdate?: true
  /** 셸 모드(`!명령`)로 실행한 명령과 출력 (role user, text 는 `!` + 명령). isError 는 실패. 옛 서버 응답에는 없다 */
  shell?: { command: string; output: string | null; isError?: true }
  /** 사람이 친 슬래시 명령 (role user, text 는 `/명령 인자`). name 은 기록된 이름(플러그인 스킬은 `/플러그인:스킬`). 옛 서버 응답에는 없다 */
  command?: { name: string; args: string }
}

/** 세션 작업 폴더(scratchpad)의 파일 하나 (`GET /api/sessions/:id/files`) */
export interface ScratchpadFile {
  /** scratchpad 기준 상대 경로. 구분자는 `/` */
  path: string
  size: number
  modifiedAt: string
}

/** 곁가지 질문(btw) 문답 하나 (`GET /api/sessions/:id/btw` 의 items, 오래된 것 먼저). 대화 기록에는 없다 */
export interface BtwItem {
  id: string
  question: string
  status: 'pending' | 'answered' | 'failed'
  /** answered 일 때만 */
  answer: string | null
  /** failed 일 때만 (서버가 만든 영어 문구) */
  error: string | null
  askedAt: string
  answeredAt: string | null
}

/** scratchpad 목록이 함께 주는 폴더 하나 (server scratchpad.ts 와 손으로 맞춘다) */
export interface ScratchpadFolder {
  /** scratchpad 기준 상대 경로. 구분자는 `/` */
  path: string
  modifiedAt: string
}

export interface ScratchpadListing {
  files: ScratchpadFile[]
  /** 훑은 폴더에서 본 하위 폴더 (얕은 것부터 1000개). 옛 서버는 없다 */
  folders?: ScratchpadFolder[]
  /** 서버 상한(1000개)에서 잘렸는지. 얕은 폴더부터 모은다 */
  isTruncated: boolean
}

/** 세션 작업 폴더(cwd) 한 단계 목록 `GET /api/sessions/:id/tree` (server workspaceFiles.ts 와 손으로 맞춘다) */
export interface WorkspaceEntry {
  name: string
  kind: 'dir' | 'file'
  size: number
  mtime: string
}

export interface WorkspaceFolder {
  /** 폴더 먼저·이름순 */
  entries: WorkspaceEntry[]
  /** 숨긴 폴더(.git·node_modules 등)와 밖을 가리키는 링크 수 */
  hiddenCount: number
  /** 서버 상한(2000개)에서 잘렸는지 */
  isTruncated: boolean
}

/** `GET /api/sessions/:id/file`. euc-kr·utf-8-bom 은 4단계(편집)에서 저장 방식이 달라진다 */
export type WorkspaceFile =
  | {
      kind: 'text'
      text: string
      size: number
      mtime: string
      hash: string
      language: string | null
      encoding: 'utf-8' | 'utf-8-bom' | 'euc-kr'
      /** 이 접속에서 편집할 수 없는 이유 (다른 PC·.git 안·EUC-KR). 되면 null, 옛 서버 응답은 없다 */
      editBlockReason?: string | null
    }
  | { kind: 'binary'; isBinary: true; size: number; mtime: string }
  | { kind: 'too-large'; isTooLarge: true; size: number; mtime: string }

/** `GET /api/sessions/:id/find?q=` */
export interface WorkspaceFindResult {
  paths: string[]
  total: number
  /** 파일 수·시간 상한에 걸려 폴더를 다 훑지 못했다 */
  isIndexPartial: boolean
  fileCount: number
  elapsedMs: number
}

/** 내용 찾기 결과 한 줄. text 는 원래 줄의 column 번째 글자부터(긴 줄은 맞은 곳 근처 300자), ranges 는 text 안 [시작, 끝) */
export interface WorkspaceSearchLine {
  line: number
  column: number
  text: string
  ranges: [number, number][]
  /** 줄이 text 뒤로 더 있다 */
  hasMoreAfter: boolean
}

export interface WorkspaceSearchFile {
  path: string
  matchCount: number
  matches: WorkspaceSearchLine[]
}

/** `GET /api/sessions/:id/search?q=&case=&word=&regex=` (server workspaceSearch.ts 와 손으로 맞춘다) */
export interface WorkspaceSearchResult {
  /** 경로순 */
  files: WorkspaceSearchFile[]
  matchCount: number
  /** 맞은 곳이 있는 파일 수 */
  fileCount: number
  /** 실제로 찾아 본 파일 수 (1MB 넘는 것·바이너리 제외) */
  searchedFileCount: number
  /** 맞은 곳 2,000개·5초 상한에서 멈췄다 */
  isTruncated: boolean
  /** 파일 목록이 5만 개·3초 상한에서 멈췄다 (빠른 찾기와 같은 목록) */
  isIndexPartial: boolean
  elapsedMs: number
}

/** 변경 파일 상태 (HEAD·BASE 대비 작업 트리). missing = SVN 에서 svn delete 없이 지운 파일 */
export type ChangeStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted' | 'missing'

export interface ChangedFile {
  /** 세션 cwd 상대 (구분자 `/`) */
  path: string
  status: ChangeStatus
  /** 이름 바뀜의 옛 경로 (cwd 밖이면 `../` 로 시작) */
  oldPath: string | null
}

/** `GET /api/sessions/:id/changes` */
export type WorkspaceChanges =
  | { kind: 'none' }
  | { kind: 'git' | 'svn'; branch: string | null; files: ChangedFile[]; isTruncated: boolean; hiddenCount: number; error: string | null }

export interface DiffLine {
  kind: 'context' | 'add' | 'del'
  text: string
  oldLine: number | null
  newLine: number | null
  hasNoNewline?: boolean
}

export interface DiffHunk {
  header: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

/** `GET /api/sessions/:id/changes/diff?path=` */
export interface WorkspaceDiff {
  kind: 'diff' | 'binary' | 'too-large' | 'empty'
  path: string
  status: ChangeStatus
  oldPath: string | null
  hunks: DiffHunk[]
  encoding: 'utf-8' | 'euc-kr' | null
  hasPropertyChanges: boolean
}

/** 히스토리 목록의 커밋 (`GET /api/sessions/:id/history`) */
export interface HistoryCommit {
  hash: string
  shortHash: string
  subject: string
  authorName: string
  /** ISO 8601 */
  authorDate: string
  /** 브랜치·태그 (HEAD 가 가리키는 브랜치가 맨 앞, 태그는 `tag: v1`) */
  refs: string[]
  isHead: boolean
}

/** `GET /api/sessions/:id/history?skip=&path=` (git 만. svn·none 은 commits 가 빈다) */
export interface WorkspaceHistory {
  kind: 'git' | 'svn' | 'none'
  commits: HistoryCommit[]
  hasMore: boolean
  error: string | null
}

/** `GET /api/sessions/:id/history/:rev` — 파일은 cwd 아래만, 첫 부모 대비 */
export interface CommitDetail {
  hash: string
  shortHash: string
  subject: string
  body: string
  authorName: string
  authorEmail: string
  authorDate: string
  parents: string[]
  files: ChangedFile[]
  outsideCount: number
  isTruncated: boolean
}

/** 출근 상태. attendance 가 없는 옛 서버 응답은 isAlive 로 본다 (끝난 세션은 퇴근. 다시 출근·기록 지우기는 못 한다) */
/**
 * 옛 ID(`/clear` 전, 남긴 세션·알림 해시)를 지금 목록의 ID 로. 그 ID 가 목록에 있으면 그대로, 없고 어느 세션의 formerIds 에 있으면 그 세션,
 * 둘 다 아니면 그대로 (목록에 없는 세션)
 */
export function currentSessionId(sessions: readonly Pick<Session, 'id' | 'formerIds'>[], sessionId: string): string {
  if (sessions.some((s) => s.id === sessionId)) return sessionId
  return sessions.find((s) => s.formerIds?.includes(sessionId))?.id ?? sessionId
}

export function attendanceOf(session: Pick<Session, 'attendance' | 'isAlive'>): Attendance {
  return session.attendance ?? (session.isAlive ? 'present' : 'off')
}

/** 세션 자리 글자 (Needs you·커맨드 팔레트·첫 화면 Recent): 팀이 있으면 팀 이름, 없으면 Focus Zone. 비서는 null — 역할 칩 "Assistant" 와 비서실 이름이 같아 한 줄에 두 번 보여서 자리 글자를 뺀다 */
export function placeOf(session: Pick<Session, 'teamId' | 'isAssistant'>, teamNames: Map<string, string>): string | null {
  if (session.isAssistant) return null
  return (session.teamId ? teamNames.get(session.teamId) : undefined) ?? 'Focus Zone'
}

export const statusLabel: Record<SessionStatus, string> = {
  working: 'Working',
  waiting: 'Waiting',
  'my-turn': 'Your turn',
  done: 'Done',
  'needs-approval': 'Needs approval',
  idle: 'Idle',
  ended: 'Ended',
  unknown: 'Unknown',
}

/** 그 시각(퇴근·마지막 대화)부터 지금까지를 "just now"·"5m ago"·"3h ago"·"2d ago" 로 */
export function formatAgo(iso: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`
  return `${Math.floor(minutes / 1440)}d ago`
}

/** 툴팁의 날짜·시각 "Oct 23, 2026, 21:00:05" (이 PC 시각) */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
}

export interface OffDutyLabel {
  text: string
  /** 오류로 퇴근. 빨강 */
  isError: boolean
  /** 툴팁: 퇴근 시각 */
  title: string
}

/** 퇴근 이유 · 시각 "Left · just now"·"Ended · 3h ago"·"Released by lead · 10m ago"·"Exited with error (code 1) · 2d ago" (목록 Off Duty 줄·퇴근 막대·사무실 퇴근 거리 카드) */
export function offDutyLabel(offDuty: OffDuty, now: number): OffDutyLabel {
  const isError = offDuty.reason === 'error'
  const reason = isError
    ? offDuty.exitCode === null
      ? 'Exited with error'
      : `Exited with error (code ${offDuty.exitCode})`
    : offDuty.reason === 'dismissed'
      ? 'Ended'
      : offDuty.reason === 'released'
        ? 'Released by lead'
        : 'Left'
  return { text: `${reason} · ${formatAgo(offDuty.endedAt, now)}`, isError, title: formatDateTime(offDuty.endedAt) }
}

export interface UsageLimit {
  label: string
  kind: string
  model: string | null
  percent: number
  resetsAt: string
  severity: string
}

export interface Usage {
  plan: string | null
  /** 로그인된 Claude 계정 이메일. 못 읽으면 null, 옛 서버 응답에는 빠져 있다 */
  email?: string | null
  limits: UsageLimit[]
  fetchedAt: string
}

export type UsageResult = { ok: true; usage: Usage } | { ok: false; reason: string }

/** 이 PC 에 저장된 Claude 계정 하나 (`GET /api/accounts`). 토큰은 오지 않는다. 서버와 손으로 맞춘다 */
export interface Account {
  id: string
  email: string | null
  displayName: string | null
  organizationName: string | null
  /** 사용량 응답의 plan 과 같은 꼴 (예 `max 5x`) */
  plan: string | null
  /** 지금 이 PC 의 claude 가 쓰는 계정 */
  isActive: boolean
  /** 이 시각이 지나면 다시 로그인해야 한다. 모르면 null */
  refreshExpiresAt: string | null
  savedAt: string
}

export interface AccountsResponse {
  accounts: Account[]
  activeId: string | null
}

/** 계정을 바꾸면 영향을 받는 세션 하나 (`GET /api/accounts/switch-impact`). 서버 switchImpact.ts 와 손으로 맞춘다 */
export interface ImpactSession {
  id: string
  name: string
  kind: 'web' | 'external'
  status: SessionStatus
  /** 차례가 끝난 뒤 지난 분. 모르면 null */
  minutesSinceTurn: number | null
  /** 다음 차례에 다시 읽을 문맥 크기. 모르면 null */
  contextTokens: number | null
}

export interface SwitchImpact {
  /** 최근 1시간 안에 대화했거나 지금 작업 중인 근무 세션. contextTokens 큰 순 */
  recentSessions: ImpactSession[]
  totalContextTokens: number
  /** 지금 작업 중·승인 대기인 근무 세션 (웹·외부) */
  busySessions: ImpactSession[]
}

/** `POST /api/accounts/:id/switch`. hasBusyWebSessions = 전환을 마친 뒤 서버가 다시 센, 작업 중·승인 대기인 웹 세션이 있는지 (옛 서버는 없음) */
export interface SwitchResponse {
  account: Account
  hasBusyWebSessions?: boolean
}

/** 팀 머리줄 형상관리 칩의 툴팁·aria-label: "Git · <루트 경로>"·"SVN · <루트 경로>" */
export function vcsLabel(vcs: { kind: 'git' | 'svn'; root: string }): string {
  return `${vcs.kind === 'git' ? 'Git' : 'SVN'} · ${vcs.root}`
}

/** GET /api/system/memory — 이 PC(서버가 도는 PC)의 메모리 */
export interface SystemMemory {
  totalBytes: number
  freeBytes: number
}
