import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { freemem, homedir, hostname, totalmem } from 'node:os'
import { basename, join, relative, win32 } from 'node:path'
import compression from 'compression'
import { ensureHooks, type HookStatus } from './hookInstall.js'
import express from 'express'
import type { Request, Response } from 'express'
import type { HostMessage } from '@pray/host/protocol'
import {
  addGroup,
  addPart,
  addTeam,
  listCharacters,
  listGenders,
  listOffDuty,
  listPositions,
  listRestedAt,
  setRestedAt,
  listSessionNames,
  listTeams,
  listWebSessions,
  readOffice,
  setCharacter,
  setGender,
  setPosition,
  setSessionName,
  removeTeam,
  setDesk,
  GroupNotEmptyError,
  GroupNotFoundError,
  removeGroup,
  removePart,
  setPartOf,
  OrderMismatchError,
  PartNotFoundError,
  reorderGroups,
  reorderTeams,
  TeamConflictError,
  WorktreePartError,
  addTodo,
  migrateGroupTodosToTeams,
  addChatMark,
  listChatMarks,
  removeChatMark,
  listDeletedArtifacts,
  markArtifactDeleted,
  unmarkArtifactDeleted,
  migratePositionNames,
  migrateWaitingNotes,
  parseTodoText,
  isTodoPriority,
  removeTodo,
  clearDoneTodos,
  reorderTodos,
  TodoNotFoundError,
  updateTodo,
  DESK_SCOPE,
  teamScope,
  type TodoScope,
  updateGroup,
  updatePart,
  updateTeam,
  acknowledgeReminder,
  addReminder,
  fireDueReminders,
  listReminders,
  removeReminder,
  snoozeReminder,
  ReminderAcknowledgedError,
  ReminderNotFiredError,
  ReminderNotFoundError,
  acknowledgeScheduledMessage,
  addScheduledMessage,
  listScheduledMessages,
  removeScheduledMessage,
  ScheduledMessageNotFailedError,
  ScheduledMessageNotFoundError,
  ScheduledMessageSendingError,
  tidyScheduledMessages,
  updateScheduledMessage,
  type Group,
  type Part,
  type PartPatch,
  type SessionCharacter,
  type SessionGender,
  type Team,
  type TeamPatch,
  readAssistant,
  setAssistant,
  addAssistantFocusSession,
  listAssistantFocusSessions,
  readAssistantCharacter,
  setAssistantCharacter,
} from '@pray/host/hq'
import { normalizeCwd, partOfSession, teamOf } from '@pray/host/team'
import { parseReminderAt } from '@pray/host/reminder'
import { parseScheduledText } from '@pray/host/scheduledMessage'
import { parseNotificationPatch } from '@pray/host/notificationSettings'
import { readNotificationSettings, saveNotificationSettings } from './notificationSettings.js'
import { ToastTestRelay } from './toastTestRelay.js'
import { NOTICE_PING, NOTICE_PING_MS, NoticeStream } from './noticeStream.js'
import { controlledUntilMs, humanActivityOf, isPcInUse, isPcLocked, parsePcActivity, type PcActivity } from './pcActivity.js'
import { LiveShowHub, sendNowWithShow } from './liveShow.js'
import { ScheduledSender, sendDecision, type SendContext, type SessionActivity, type SubmitOutcome } from './scheduledSend.js'
import {
  ASSISTANT_POSITION,
  ASSISTANT_TOKEN_HEADER,
  CONFIRM_REJECTION_MESSAGES,
  focusEndProblem,
  focusReadBackOf,
  focusSessionPlanOf,
  CONFIRM_TTL_MS,
  ConfirmGate,
  dailySummaryOf,
  assistantPlanOf,
  AssistantRetry,
  isAssistantToken,
  newAssistantToken,
  overviewOf,
  parseReadCount,
  recentConversationOf,
  localTimeText,
  spokenNameOf,
  teamPlanOf,
  teamPlanProblem,
  teamReadBackOf,
  teamStepsOf,
  confirmNextOf,
  parseAnswerInput,
  pendingToolInputOf,
  routeFailureText,
  startSessionReadBackOf,
  teamTargetOf,
  type AssistantAction,
  type PendingConfirm,
  type DailyReportBody,
  type TeamFolderFacts,
  type TeamPlan,
  type TeamSteps,
} from './assistant.js'
import { INTERRUPTED_NOTE, interruptUntilStopped, type RouteResult } from './assistantInterrupt.js'
import { assistantExtraArgs } from './assistantPrompt.js'
import { parsePointed } from './screenAction.js'
import { abortableSleep, SCREEN_TICK_MS, ScreenControl, ScreenRefusal } from './screenControl.js'
import { cursorHeader, ScreenLive } from './screenLive.js'
import { lastSaidOf } from './screenTalk.js'
import { openScreenHelper } from './screenHelper.js'
import { appendScreenLog } from './screenLog.js'
import { queueTraceOf, ReportOutbox, ReportWatches, reportText, TRACE_SLACK_MS, type QueueTrace, type ReportKind } from './assistantReport.js'
// 사무실 배치는 화면 규칙 하나를 같이 쓴다 (비서 팀 만들기의 새 팀 자리 = 화면 팀 만들기 창의 자리)
import { layoutOffice, spotForNewTeam } from '../../web/src/officeLayout.js'
import { setupFileLog } from '@pray/host/runtime'
import { dataDir } from '@pray/host/dataDir'
import { createFocusFolder, focusDirOf, isInFocusDir } from '@pray/host/focusZone'
import { readConfig } from './config.js'
import { buildVoicePrompt, cleanTranscript, MAX_PROMPT_CHARS, MAX_VOICE_BYTES, onDutyVoiceWords, MAX_VOICE_SECONDS, wavPcmBytes, type VoiceContext } from './voice.js'
import { transcribeSpeech } from './voiceFilter.js'
import { makeWhisperServer, VoiceError } from './whisperServer.js'
import { RELAY_HEADER, VoiceRemote, VoiceRemoteError, type RemoteReply } from './voiceRemote.js'
import { parseTtsRequest, TTS_MODEL_BYTES, TTS_VOICES } from './tts.js'
import { TtsModel, ttsModelDir } from './ttsModel.js'
import { makeTtsServer, TtsError } from './ttsServer.js'
import { AuthStore, TOKEN_TTL_SECONDS, parseCookie, sessionCookie } from './auth.js'
import { isAllowedHost, isFunnelRequest, isSameOriginRequest, isServeHost, isServeOrigin } from './requestGuard.js'
import {
  isServeSocket,
  markServeSocket,
  requestSource,
  SERVE_KEEP_ALIVE_MS,
  SERVE_LISTENER_HOST,
  SERVE_SESSION_COOKIE,
  type RequestSource,
} from './serveListener.js'
import { isOwnPeerAddress, selfHostNames, Tailscale } from './tailscale.js'
import { readAppVersion } from './appVersion.js'
import { makeSendCode } from './mail.js'
import { applyApprovalAnswered, applyApprovalDenied, applyHook, applyInterrupted, applyQuestionDenied, applyShellStarted, type HookPayload, type HookState } from './hookState.js'
import { judgeSendNow, SEND_NOW_KEYS, type SendNowJudgement } from './sendNow.js'
import { answerInterruptBox, decideInterrupt, isAwaitingFirstResponse, judgeInterrupt, type InterruptBox, type InterruptJudgement } from './interrupt.js'
import { findLiveSession, findTranscriptAnalysis, findTranscriptFile, findTranscriptFrom, findTranscriptSince, findTranscriptSummary, isLiveSession, listLiveSessions, listSessions, projectsDir, readTranscriptBackward, sessionStatus, type TranscriptAnalysis } from './sessions.js'
import { restConflict } from './rest.js'
import {
  contentTypeOf,
  findScratchpad,
  isPreviewType,
  isRawAssetType,
  isSessionId,
  listScratchpad,
  listScratchpadFolder,
  resolveScratchpadDir,
  resolveScratchpadFile,
  resolveSessionTempFile,
  saveAttachment,
  scratchpadFolderPath,
} from './scratchpad.js'
import { hasWakingTask, readTail } from './shells.js'
import { downloadHeaders, findFiles, isValidRequestPath, listFolder, makeFileIndexCache, rawRequestPath, readWorkspaceFile, resolveWorkspacePath } from './workspaceFiles.js'
import { chatImagePathKind, resolveChatImage } from './chatImage.js'
import { chromeArguments, locateChrome, openInChrome, resolveChatHtml } from './openInChrome.js'
import { diffChange, listChanges, makeChangesCache, VcsCommandError } from './workspaceChanges.js'
import { commitDetail, commitFileDiff, historyFilePath, listHistory, REV_PATTERN } from './workspaceHistory.js'
import { buildSearchPattern, MAX_MATCHES, parseSearchQuery, runSearchWorker, SEARCH_TIME_LIMIT_MS, SearchPatternError } from './workspaceSearch.js'
import { editBlockReason, isLocalPageRequest, isVcsMetaPath, saveTextFile } from './workspaceSave.js'
import { HostClient } from './hostClient.js'
import { detectVcs, makeVcsCache } from './vcs.js'
import {
  createFolder,
  folderNameError,
  folderState,
  GitInitError,
  gitInitRejection,
  listDrives,
  listSubfolders,
  normalizeFolderPath,
  parentFolderOf,
  runGitInit,
  teamNameMap,
} from './folderPicker.js'
import { openFolderRejection, openInExplorer, revealFileRejection, selectInExplorer } from './openFolder.js'
import { areasOf, locateOpenPath, splitLineSuffix, type OtherArea } from './openPath.js'
import { checkChatPaths, MAX_PATH_CHECKS } from './pathCheck.js'
import { copyFileRejection, copyFileToClipboard } from './fileClipboard.js'
import { ShellCommands } from './shellMode.js'
import { attachInstructions, restoredPromptId, withoutQueued, type ChatMessage, type QueuedPrompt } from './messages.js'
import { InstructionLogCache, MessageVersions, messageJsons, TranscriptMessageCache } from './messageCache.js'
import { TranscriptWatcher } from './transcriptWatcher.js'
import { makeUsageCache } from './usage.js'
import { AccountError, accountErrorBody, makeAccountStore } from './accountStore.js'
import { makeLoginManager, runClaudeAuth } from './accountLogin.js'
import { TaskConflictError, TaskStore, type RestoredMember } from './teamState.js'
import { idleSinceOf, teamStatusMembers, teamStatusTasks } from './teamMembers.js'
import { readTaskEnd } from './taskUsage.js'
import { type MemberLookup, taskDetailOf, taskHistoryOf } from './teamTaskHistory.js'
import { dailyEventsOf, dailyTasksOf, dailyTodosOf, dailyTokensOf, leadIdsOf, localDateKey, oldestDateOf, parseDayParam } from './dailyReport.js'
import { makeDayCommitsCache, teamDayCommits } from './dayCommits.js'
import { dayUsageOfDirs, makeDayUsageReader } from './dayUsage.js'
import { TeamTaskLog } from './teamTaskFile.js'
import { parseWaitRequest, respondJsonAfter } from './taskWait.js'
import { leadExtraArgs } from './lead.js'
import { formatHandoff, HANDOFF_LIMIT, handoffMessage, leadTranscriptPath, projectSlug, readHandoffSource, type LeadKind } from './leadHandoff.js'
import { applyHandoverHook, HANDOVER_BLOCK_MESSAGE, isHandoverActive, markHandoverSent, startHandover, type HandoverState } from './handoffState.js'
import { waitForLeadEnd } from './leadReplace.js'
import {
  givenNameOf,
  nameAndPosition,
  parseGender,
  parseMemberRole,
  parsePositionInput,
  pickMemberName,
  withPosition,
} from './memberName.js'
import { memberExtraArgs, modelSettingOf, parseMemberModelChoice, withModelSetting } from './memberModel.js'
import {
  createWorktree,
  markFolderTrusted,
  markTrusted,
  removeWorktree,
  worktreeSlug,
  WorktreeError,
  type BranchChoice,
} from './worktree.js'
import {
  allowDecision,
  buildAnswers,
  CANCEL_MESSAGE,
  chatMessage,
  denyDecision,
  parseQuestions,
  type PermissionDecision,
} from './askQuestion.js'
import type { AskQuestion, Session } from './types.js'
import { serialRunner } from './serialRunner.js'
import { applySuggestion } from './suggestion.js'
import { makeCharacterListReader, parseCharacter } from './character.js'
import {
  ASSISTANT_CHARACTERS,
  assignCharacter,
  assistantCharacterOf,
  assistantNameOf,
  assistantSheetOf,
  CHARACTER_SHEET,
  charactersInUse,
  isAssistantCharacter,
  type AssistantCharacterId,
  type CharacterInUse,
} from '@pray/host/dotCharacter'
import { answerBox, decideOutcome, judgeQueue, type QueueJudgement, type UnqueueProgress } from './unqueue.js'
import { hasBusyWebSessions, switchImpact } from './switchImpact.js'
import { BTW_TIMEOUT_MESSAGE, BTW_TIMEOUT_MS, BtwStore, parseBtwQuestion, parseBtwResult } from './btw.js'
import { currentSourceStatus, startSourceWatch } from './sourceStatus.js'

setupFileLog()
const PORT = 4710
const hookStates = new Map<string, HookState>()
const subscribers = new Set<Response>()
/** 구독자 → 마지막으로 보낸 `sessions` JSON 글. 방금 붙은 구독자는 없어서 내용이 그대로여도 전체를 받는다 */
const sentSessions = new WeakMap<Response, string>()
const host = new HostClient()
/**
 * 팀 task. `~/.claude/pray/team-tasks.json` 에 저장해 서버 재시작에도 남는다 (teamTaskFile.ts).
 * 끝나면 그 팀원의 문맥 크기(요약 캐시 — 덧붙은 줄만 읽는다)와 이 task 의 응답 usage·model(jsonl 끝에서 task 시작까지, taskUsage.ts)을 기록한다.
 * onChange·onFinish 는 훅·타이머에서도 불리므로 던지지 않는다
 */
const tasks = new TaskStore(undefined, {
  onChange: () => taskLog.save(),
  onFinish: (task) => {
    readTaskEnd(task, { summary: findTranscriptSummary, readBackward: readTranscriptBackward })
      .then((end) => tasks.setEnd(task.id, end))
      .catch((error: unknown) => console.error(`task 끝 문맥 크기·사용량 읽기 실패 (${task.id}): ${error}`))
  },
})
const taskLog = new TeamTaskLog(join(dataDir(), 'team-tasks.json'), tasks)
taskLog.load()
/**
 * 웹 세션의 AskUserQuestion PermissionRequest 훅 요청을 응답하지 않고 붙잡아 둔 것 (세션당 하나).
 * 답하기 API 가 이 응답으로 결정을 돌려준다. 터미널 화면과 경쟁해 먼저 결정한 쪽이 이긴다
 */
const heldQuestions = new Map<
  string,
  { questions: AskQuestion[]; toolInput: Record<string, unknown>; res: Response; at: string }
>()
/** 웹 세션 입력칸의 Claude Code 다음 입력 제안 (mod 가 POST /api/hook/suggestion 으로 보낸다). 메모리에만 */
const suggestions = new Map<string, string>()
/** 인계 중인 새 지시자 (handoffState.ts). 그동안 대화 입력·곁가지 질문은 409. 메모리에만 */
const handovers = new Map<string, HandoverState>()

/** 지금 인계 중이면 그 상태. 5분이 지났으면 지우고 null (화면은 5초 목록 갱신으로 풀린다) */
function activeHandover(sessionId: string): HandoverState | null {
  const state = handovers.get(sessionId)
  if (isHandoverActive(state, Date.now())) return state
  handovers.delete(sessionId)
  return null
}

/** 인계 상태를 바꾼다 (없으면 그대로 — 그 사이 풀렸으면 되살리지 않는다). null 이면 풀기. 바뀌었으면 true */
function updateHandover(sessionId: string, update: (state: HandoverState) => HandoverState | null): boolean {
  const state = handovers.get(sessionId)
  if (!state) return false
  const next = update(state)
  if (next === state) return false
  if (next) handovers.set(sessionId, next)
  else handovers.delete(sessionId)
  return true
}
/** 진행 중인 대기 메시지 취소 (세션당 하나). mod 의 입력칸 알림(POST /api/hook/prompt-box)이 단계를 넘긴다. 메모리에만 */
const unqueues = new Map<string, UnqueueProgress>()
/**
 * 진행 중인 중지 (Esc 를 보내고 jsonl 결말을 기다리는 세션)와 그 사이 입력칸 상태 (응답 전 중지로 돌아온 글. interrupt.ts).
 * 그동안 같은 세션의 중지·대기 메시지 취소를 막는다. 메모리에만
 */
const interrupts = new Map<string, InterruptBox>()
/**
 * 응답 전 중지로 Claude Code 입력칸에 돌아가 화면 입력칸으로 넘긴 글의 jsonl 줄 uuid (세션 → uuid 들). 대화 API 가 뺀다.
 * jsonl 에는 다음 글을 보내야 가릴 표식이 생겨(messages.ts restoredPromptLines) 그 전까지 말풍선이 남아서 둔다.
 * 메모리에만 — 서버를 재시작하면 다음 글을 보낼 때까지 다시 보인다. exit·호스트 끊김 때 지운다 (resume 하면 그 글이 문맥에 들어간다)
 */
const restoredPrompts = new Map<string, Set<string>>()
/** 대화 입력 상자가 보낸 셸 모드 명령 (shellMode.ts). 대기열·되돌아온 글에 빠진 `!` 를 되돌린다. exit·호스트 끊김 때 지운다 */
const shellCommands = new ShellCommands()
/** 곁가지 질문(btw) 문답 (btw.ts). 세션마다 최근 20개. 메모리에만 */
const btw = new BtwStore()
/** 답을 기다리는 btw 요청의 시간 초과 타이머 (요청 ID → 세션·타이머) */
const btwTimers = new Map<string, { sessionId: string; timer: ReturnType<typeof setTimeout> }>()
/** `/pray-btw <ID>` 를 쓰고 Enter 를 보내기 전인 세션. 그 사이 중지의 Esc·대기 취소의 ↑ 가 입력칸의 명령 글과 섞이지 않게 막는다 */
const btwTyping = new Set<string>()
/** 세션별 마지막 /input 시각 (ms). 예약 보내기가 사람이 치는 중(2초 안)이면 미룬다. 메모리에만 */
const lastInputAt = new Map<string, number>()
/** 예약 보내기가 글을 쓰고 Enter 를 보내기 전인 세션의 /input(대화 입력 상자)·중지·대기 취소·곁가지 질문·승인 답하기 409 문구 */
const SCHEDULED_TYPING_MESSAGE = 'Sending a scheduled message'

const config = readConfig(PORT)
const auth = new AuthStore(config.loginEmails, join(dataDir(), 'auth-tokens.json'))
const sendCode = makeSendCode(config.smtp)
/** 4710 리스너(http)의 로그인 쿠키. serve 리스너(https)는 SERVE_SESSION_COOKIE 를 따로 쓴다 — 둘은 서로의 쿠키를 읽지 않는다 */
const COOKIE = 'jk_session'
/** 팀원에게 보낸 지시 기록 (한 줄 = InstructionRecord). 대화 탭이 사람 입력과 구분하는 데 쓴다 */
const instructionLogPath = join(dataDir(), 'instructions.jsonl')
/**
 * 대화 API 의 해석 캐시·보낸 버전·지시 기록 캐시 (messageCache.ts). 개수는 메모리 상한:
 * 가장 큰 세션(jsonl 173MB·2,730 메시지)이 해석 캐시 약 12.5MB·버전 기록 약 8MB 라 8개 세션이면 최악 약 160MB
 */
const transcriptMessages = new TranscriptMessageCache(8)
const messageVersions = new MessageVersions(8, 8)
const instructionLog = new InstructionLogCache(instructionLogPath)
/** 지휘 단위에 팀장·파트장이 없을 때 지시 말풍선에 쓰는 이름 */
const NO_LEAD_NAME = 'Team API'
/** 세션 역할(position) 꼴이 틀렸을 때 (parsePositionInput) */
const POSITION_FORMAT_MESSAGE = 'position must be 1–12 characters with no [ ] or line breaks (e.g. FE, BE, Lead)'

const app = express()
/** 이 PC 이름. 다른 PC 가 `http://<PC 이름>:4710` 으로 열 때의 Host */
const machineName = hostname()
/** Tailscale serve 리스너가 열렸는지 (아래 `config.tailscaleServe` 의 listen 콜백이 켠다). 못 열었으면 https 주소를 주지 않는다 */
let isServeListening = false
/**
 * Tailscale 상태·PC 목록·이 PC 의 https 주소 (30초 캐시, `GET /api/machines`·`GET /api/auth/me`).
 * https 주소는 serve 리스너가 떠 있고 메일 로그인이 있을 때만 — serve 리스너는 메일 로그인 쿠키로만 들어와서, 없으면 https 로 옮겨 가도 들어갈 수 없다
 */
const tailscale = new Tailscale(PORT, { appVersion: () => readAppVersion() }, config.tailscaleServe ? { port: config.tailscaleServe.port, isAvailable: () => isServeListening && sendCode !== null } : null)
/**
 * 이 PC 자신의 Tailscale 이름 (MagicDNS 전체 이름과 첫 칸, 소문자). Tailscale 기기 이름이 Windows 이름과 달라 Host 검사에 따로 더한다.
 * 서버 시작 때와 60초마다 다시 읽고, 못 읽거나 이름이 없으면 지난 값을 그대로 둔다
 */
let tailscaleHostNames: string[] = []
const TAILSCALE_NAMES_REFRESH_MS = 60_000
async function refreshTailscaleHostNames(): Promise<void> {
  try {
    // 이 PC 의 https 주소도 미리 읽어 둔다 (`/api/auth/me` 는 기다리지 않고 캐시 값만 준다)
    void tailscale.httpsUrl().catch(() => {})
    const names = selfHostNames(await tailscale.status())
    if (names.length === 0 || names.join(',') === tailscaleHostNames.join(',')) return
    tailscaleHostNames = names
    console.log(`Tailscale 이름 허용: ${names.join(', ')}`)
  } catch (error) {
    console.error(`Tailscale 이름 읽기 실패: ${error}`)
  }
}
/**
 * 요청이 온 곳 (serveListener.ts): serve 리스너면 소켓이 loopback 이어도 원격이다. **이 PC 판정은 모두 이것으로 한다** — 라우트에서 소켓 주소로 loopback 을 따로 보지 않는다
 * (serveListener.test.ts 가 이 파일에 auth.ts 의 loopback 판정 함수가 없는지 본다)
 */
function sourceOf(req: Request): RequestSource {
  return requestSource({ isServe: isServeSocket(req.socket), remoteAddress: req.socket.remoteAddress, headers: req.headers })
}
/** 이 PC 에서 온 요청: 4710 리스너 + loopback 소켓 + 프록시 머리 없음. 무인증·훅·이 PC 전용 기능(탐색기·클립보드·저장·폴더 고르기·git init 등) */
function isThisPcRequest(req: Request): boolean {
  return sourceOf(req) === 'this-pc'
}
/** 그 리스너의 로그인 쿠키 이름 (serve 는 https 라 __Host- 쿠키) */
function sessionCookieName(source: RequestSource): string {
  return source === 'serve' ? SERVE_SESSION_COOKIE : COOKIE
}
/** serve 리스너가 받는 Host: 이 PC 의 MagicDNS 전체 이름 (selfHostNames 의 첫째). 아직 모르면 null 이라 serve 요청은 모두 403 */
function serveHostName(): string | null {
  return tailscaleHostNames[0] ?? null
}
// 모든 요청(정적 파일·SSE·/api 전부)의 첫 관문.
// 4710 리스너: loopback 소켓에 프록시 머리가 있으면 거절 (`tailscale serve` 대상을 4710 으로 잘못 주면 원격 요청이 이 PC 로 보인다).
// DNS rebinding 막기: Host 이름이 IP 숫자 주소·localhost·이 PC 이름·이 PC 의 Tailscale 이름일 때만 (공격 사이트 도메인으로 연 화면은 처음부터 안 뜬다).
// serve 리스너: Funnel(인터넷)로 온 요청은 거절, Host 는 이 PC 의 MagicDNS 전체 이름만
app.use((req, res, next) => {
  const source = sourceOf(req)
  if (source === 'proxied') {
    res.status(403).json({ message: "Requests through a proxy aren't accepted on this port" })
    return
  }
  if (source === 'serve') {
    if (isFunnelRequest(req.headers)) {
      res.status(403).json({ message: "Tailscale Funnel isn't allowed" })
      return
    }
    if (isServeHost(req.headers.host, serveHostName())) return next()
  } else if (isAllowedHost(req.headers.host, machineName, tailscaleHostNames)) {
    return next()
  }
  res.status(403).json({ message: 'Host name not allowed' })
})
// CSRF 막기: 쓰기 요청의 Origin 이 있으면 같은 출처여야 한다 (본문을 읽기 전에 거절). serve 리스너는 Origin 이 https://<그 Host> 로 꼭 있어야 한다
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
app.use('/api', (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next()
  const isSameOrigin = isServeSocket(req.socket)
    ? isServeOrigin(req.headers.origin, req.headers.host)
    : isSameOriginRequest(req.headers.origin, req.headers.host)
  if (isSameOrigin) return next()
  res.status(403).json({ message: 'Cross-site request blocked' })
})
// SSE 는 압축하면 압축 버퍼에 쌓여 이벤트가 늦게 가거나 안 가므로 뺀다 (Express 가 `; charset=utf-8` 을 붙여 앞부분으로 비교)
app.use(
  compression({
    filter: (req, res) =>
      !String(res.getHeader('Content-Type') ?? '').startsWith('text/event-stream') && compression.filter(req, res),
  }),
)
const jsonBody = express.json({ limit: '1mb' })
/** 첨부 API 경로 (Express 라우팅처럼 대소문자·끝 슬래시 무시). 본문이 파일 바이트 그대로라 .json 파일이 JSON 파서에 먼저 읽히면 안 된다 */
const ATTACHMENT_PATH = /^\/api\/sessions\/[^/]+\/attachments\/?$/i
/** 작업 폴더 파일 저장(PUT) 경로. 1MB 파일의 글이 JSON 이스케이프로 1MB 를 조금 넘을 수 있어 이 경로만 상한이 크다 (파일 1MB 상한은 저장할 때 따로 본다) */
const WORKSPACE_FILE_PATH = /^\/api\/sessions\/[^/]+\/file\/?$/i
const largeJsonBody = express.json({ limit: '4mb' })
app.use((req, res, next) => {
  if (req.method === 'POST' && ATTACHMENT_PATH.test(req.path)) return next()
  if (req.method === 'PUT' && WORKSPACE_FILE_PATH.test(req.path)) return largeJsonBody(req, res, next)
  return jsonBody(req, res, next)
})

/** claude 의 http 훅 경로 (Express 라우팅처럼 대소문자·끝 슬래시 무시). 이 PC 의 claude 만 보내므로 이 PC(isThisPcRequest)만 받는다 — 다른 PC 가 가짜 Stop 으로 팀원 task 결과를 꾸미지 못하게 */
const CLAUDE_HOOK_PATH = /^\/hook(?:\/ask)?\/?$/i
/**
 * 같은 Tailscale 계정의 다른 기기에서 온 요청인지 (status 30초 캐시). 못 읽으면 false — 쿠키가 없으면 401 그대로.
 * 4710 리스너의 network 요청에만 쓴다 (serve 리스너는 소켓이 늘 127.0.0.1 이라 기기를 알 수 없다)
 */
async function isOwnTailnetRequest(req: Request): Promise<boolean> {
  try {
    return isOwnPeerAddress(await tailscale.status(), req.socket.remoteAddress)
  } catch {
    return false
  }
}
// 이 PC(4710 loopback)·같은 Tailscale 계정의 다른 기기(4710 에 직접)는 무인증. 그 외는 그 리스너의 로그인 쿠키 필요. 인증 API 는 예외, 훅은 이 PC 만 (로그인한 다른 PC·serve 도 403).
// serve 리스너는 쿠키만 본다 — Tailscale 신원 머리(Tailscale-User-Login)는 serve 를 TCP 전달(--tcp·--tls-terminated-tcp)로 잘못 설정하면 위조되므로 믿지 않는다
app.use('/api', (req, res, next) => {
  const source = sourceOf(req)
  if (CLAUDE_HOOK_PATH.test(req.path)) {
    if (source === 'this-pc') return next()
    res.status(403).json({ message: 'Hooks are accepted only from this PC' })
    return
  }
  if (req.path.startsWith('/auth/')) return next()
  if (source === 'this-pc') return next()
  if (auth.emailOf(parseCookie(req.headers.cookie, sessionCookieName(source)))) return next()
  if (source !== 'network') {
    res.status(401).json({ message: 'Login required' })
    return
  }
  void isOwnTailnetRequest(req).then((isOwn) => {
    if (isOwn) return next()
    res.status(401).json({ message: 'Login required' })
  })
})

app.get('/api/auth/me', async (req, res) => {
  const source = sourceOf(req)
  const isLocal = source === 'this-pc'
  const email = auth.emailOf(parseCookie(req.headers.cookie, sessionCookieName(source)))
  const isAuthenticated = isLocal || email !== null || (source === 'network' && (await isOwnTailnetRequest(req)))
  // app: 다른 PC 의 Pray 가 이 응답으로 여기 Pray 가 있는지 안다 (tailscale.ts 의 probePray).
  // httpsUrl: 이 PC 의 https 주소 — 인증된 요청에만 (다른 PC 의 probe 는 같은 Tailscale 계정 기기라 인증된다). 아니면 null.
  // 기다리지 않고 캐시 값 (probe 는 1.5초만 기다린다. 처음·30초 지난 뒤는 뒤에서 읽어 다음 probe 부터)
  const httpsUrl = isAuthenticated ? tailscale.httpsUrlNow() : null
  // appVersion: 이 PC 의 Pray 버전·받아 둔 업데이트 (다른 PC 의 PC 메뉴가 probe 로 받는다, appVersion.ts). httpsUrl 처럼 인증된 요청에만, 모르면 null
  const appVersion = isAuthenticated ? readAppVersion() : null
  res.json({ isAuthenticated, isLocal, email, canLogin: sendCode !== null, app: 'pray', httpsUrl, appVersion })
})

app.post('/api/auth/request', async (req, res) => {
  const { email } = req.body as { email?: string }
  if (typeof email !== 'string' || !sendCode) {
    res.status(400).json({ message: 'Email login is not set up' })
    return
  }
  const { result, code } = auth.requestCode(email)
  if (result === 'too-soon') {
    res.status(429).json({ message: 'Try again in a moment' })
    return
  }
  // 허용되지 않은 주소에도 같은 응답 (주소 유출 방지)
  if (result === 'sent' && code) {
    try {
      await sendCode(email, code)
    } catch (error) {
      console.error('인증 메일 발송 실패', error)
      res.status(502).json({ message: 'Failed to send email' })
      return
    }
  }
  res.json({})
})

app.post('/api/auth/verify', (req, res) => {
  const { email, code } = req.body as { email?: string; code?: string }
  if (typeof email !== 'string' || typeof code !== 'string') {
    res.status(400).end()
    return
  }
  const verified = auth.verifyCode(email, code)
  if (!verified.ok) {
    res.status(401).json({ message: verified.reason })
    return
  }
  // serve 리스너(https)는 __Host- 이름 + Secure, 4710(http)은 jk_session (Secure 없음)
  const source = sourceOf(req)
  res.setHeader('Set-Cookie', sessionCookie(sessionCookieName(source), verified.token, TOKEN_TTL_SECONDS, source === 'serve'))
  res.json({})
})

app.post('/api/auth/logout', (req, res) => {
  const source = sourceOf(req)
  const name = sessionCookieName(source)
  auth.revoke(parseCookie(req.headers.cookie, name))
  res.setHeader('Set-Cookie', sessionCookie(name, '', 0, source === 'serve'))
  res.json({})
})

function openSse(res: Response): void {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  res.flushHeaders()
}

/** 전역 SSE(`/api/events`) ping. data 가 없으면 EventSource 가 이벤트를 내보내지 않아 `{}` 를 싣는다 */
const EVENTS_PING = 'event: ping\ndata: {}\n\n'

function writeSse(res: Response, event: string, json: string): void {
  res.write(`event: ${event}\ndata: ${json}\n\n`)
}

function sendSse(res: Response, event: string, data: unknown): void {
  writeSse(res, event, JSON.stringify(data))
}

async function snapshotPayload() {
  const webSessions = new Map(host.sessions.map((s) => [s.sessionId, s.cwd]))
  const names = listSessionNames()
  const questions = new Map([...heldQuestions].map(([id, held]) => [id, held.questions]))
  const assistantId = readAssistant()?.sessionId ?? null
  const assistantCharacter = assistantCharacterOf(readAssistantCharacter())
  const assistantName = assistantNameOf(assistantCharacter)
  const sessions = await listSessions(
      hookStates,
      webSessions,
      listTeams(),
      names,
      questions,
      suggestions,
      listWebSessions(),
      listOffDuty(),
      listCharacters(),
      listGenders(),
      listPositions(),
      (sessionId) => tasks.latestOf(sessionId) ?? null,
      (sessionId) => {
        const handover = activeHandover(sessionId)
        return handover ? { fromName: handover.fromName } : null
      },
      listRestedAt(),
    )
  return {
    isHostReachable: host.isReachable,
    // 설정 창 Assistant 탭에서 고른 비서 인물 (amy·pray, 기본 amy). 화면이 고른 칩·미리 받을 전용 판을 정한다 (비서가 목록에 없어도 있다)
    assistantCharacter,
    // 비서 세션 표시 (화면이 목록·헤더 버튼에 쓴다)
    // 비서는 이름이 고른 인물을 따르고(Amy·Pray) 역할은 Assistant 고정이라 저장값(예전에 바꾼 것)과 상관없이 이 값으로 내보낸다.
    // assistantCharacter 는 dotLookOf(화면·트레이 알림 얼굴)가 비서 인물을 고르는 값이다
    sessions: assistantId
      ? sessions.map((session) =>
          session.id === assistantId
            ? { ...session, isAssistant: true as const, assistantCharacter, name: assistantName, position: ASSISTANT_POSITION }
            : session,
        )
      : sessions,
  }
}

/**
 * 붙잡은 질문 훅에 응답하고 지운다 (기본 {} = 결정 없음, 터미널 화면에 맡김). 없으면 false.
 * 이벤트 처리기(호스트 exit 등)에서도 부르므로 던지지 않는다. 화면 갱신(broadcast)은 부른 쪽이 한다
 */
function releaseQuestion(sessionId: string, decision: PermissionDecision | Record<string, never> = {}): boolean {
  const held = heldQuestions.get(sessionId)
  if (!held) return false
  heldQuestions.delete(sessionId)
  try {
    if (!held.res.headersSent) held.res.json(decision)
  } catch (error) {
    console.error(`질문 훅 응답 실패 (${sessionId.slice(0, 8)}): ${error}`)
  }
  return true
}

/** hq.json 을 못 읽어 갱신을 건너뛰는 중. 5초마다 같은 로그가 쌓이지 않게 상태가 바뀔 때만 로그를 남긴다 */
let isBroadcastFailing = false

/**
 * 세션 목록을 모든 구독자에게 보낸다. 요청 처리 밖(5초 주기·SSE 접속·훅·호스트 이벤트)에서 `void` 로 불리므로 던지지 않는다.
 * 겹쳐 돌면 먼저 시작한 옛 스냅숏이 나중에 끝나 새 스냅숏을 덮어써서(질문이 붙잡힌 직후 question: null 이 온 적이 있다)
 * 한 번에 하나만 돌리고, 도는 중에 온 요청은 끝난 뒤 한 번으로 합쳐 최신 상태로 다시 돈다
 */
const broadcast = serialRunner(broadcastOnce, (error) => console.error(`세션 목록 보내기 실패: ${error}`))

/** hq.json 을 못 읽으면 그 회차만 건너뛴다. 구독자마다 마지막에 보낸 것과 내용이 같으면 보내지 않는다 (창마다 시간당 수십 MB 였다) */
async function broadcastOnce(): Promise<void> {
  if (subscribers.size === 0) return
  const payload = await snapshotPayload().catch((error: unknown) => {
    if (!isBroadcastFailing) console.error(`hq.json 을 읽지 못해 갱신 건너뜀: ${error}`)
    isBroadcastFailing = true
    return null
  })
  if (!payload) return
  if (isBroadcastFailing) console.log('갱신 복구')
  isBroadcastFailing = false
  const json = JSON.stringify(payload)
  for (const res of subscribers) {
    if (sentSessions.get(res) === json) continue
    sentSessions.set(res, json)
    writeSse(res, 'sessions', json)
  }
}

/** Tailscale 로 이어진 PC 목록 (이 PC 맨 앞, 온라인 PC 는 4710 에 Pray 가 있는지 물어 hasPray) */
app.get('/api/machines', async (_req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    res.json(await tailscale.machines())
  } catch (error) {
    console.error(`PC 목록 실패: ${error}`)
    res.json({ tailscale: 'error', machines: [] })
  }
})

app.get('/api/system/memory', (_req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json({ totalBytes: totalmem(), freeBytes: freemem() })
})

/** 저장소 실행에서 고친 코드가 아직 반영되지 않았는지 (상태 표시줄). 설치판이면 { status: null }. 파일 시각은 1분마다 뒤에서 훑은 값 */
startSourceWatch()
app.get('/api/source-status', (_req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json({ status: currentSourceStatus(host.startedAt) })
})

/** ~/.claude/settings.json. Pray 훅이 여기 있어야 상태·중지·대기 취소·승인 막대·질문 카드가 돈다 */
const CLAUDE_SETTINGS_PATH = join(homedir(), '.claude', 'settings.json')
/** 훅 확인 주기. 서버가 도는 중에 Claude Code 를 다시 설치해 settings.json 이 새로 생겨도 1분 안에 되살린다 */
const HOOK_CHECK_MS = 60_000
let hookStatus: HookStatus | null = null

/** 빠진 Pray 훅을 더하고 결과를 둔다. 로그는 더했을 때와 실패 글이 바뀔 때만 (1분마다 같은 실패를 쓰지 않게). 던지지 않는다 */
function checkHooks(): HookStatus {
  const status = ensureHooks(CLAUDE_SETTINGS_PATH)
  if (status.state === 'installed') console.log(`Pray 훅 ${status.added.length}개를 settings.json 에 다시 넣음 (${status.added.join(', ')})`)
  if (status.state === 'failed' && status.message !== hookStatus?.message) console.error(`Pray 훅을 넣지 못함: ${status.message}`)
  if (status.state !== 'failed' && hookStatus?.state === 'failed') console.log('Pray 훅 복구')
  hookStatus = status
  return status
}

/** 훅 상태 (화면 상태 표시줄 경고·트레이 알림). 서버가 막 떠 아직 안 봤으면 지금 본다 */
app.get('/api/system/hooks', (_req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json(hookStatus ?? checkHooks())
})

/** 지금 다시 확인·설치 (화면 상태 표시줄 경고의 Retry) */
app.post('/api/system/hooks/install', (_req, res) => {
  res.json(checkHooks())
})

/** 알림 설정 파일. dataDir() 은 쓸 때 부른다 (import 때 부르면 시험이 실제 설정 폴더를 옮긴다) */
function notificationSettingsPath(): string {
  return join(dataDir(), 'notifications.json')
}

/** 트레이 Windows 알림 설정 (전체·종류별·소리). 없음·깨짐은 기본값(모두 켜짐) */
app.get('/api/notification-settings', (_req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json({ settings: readNotificationSettings(notificationSettingsPath()) })
})

/** 일부 키만 받아 지금 값에 합쳐 저장하고 합친 전체를 준다. 모르는 키·boolean 아닌 값은 400. 다른 Origin 은 전역 검사가 403 */
app.put('/api/notification-settings', (req, res) => {
  const parsed = parseNotificationPatch((req.body as { settings?: unknown } | undefined)?.settings)
  if ('message' in parsed) {
    res.status(400).json({ message: parsed.message })
    return
  }
  res.json({ settings: saveNotificationSettings(notificationSettingsPath(), parsed.patch) })
})

/** 설정 창 Test → 이 PC 트레이의 시험 토스트 (→ toastTestRelay.ts). 트레이가 띄운 서버만 PRAY_TRAY_STARTED_AT 이 있다 */
const toastTestRelay = new ToastTestRelay()
/** 기다리는 트레이가 없을 때 요청을 두는 시간 (트레이가 다음 기다리기를 거는 사이) */
const TOAST_TEST_PICKUP_MS = 3000
/** 트레이의 기다리기 하나를 붙잡아 두는 시간 */
const TOAST_TEST_WAIT_MS = 25_000

/** 시험 토스트를 띄우라고 트레이에 알린다. 본문은 받지 않는다 (시험 문구는 트레이에 고정). 트레이 없음·안 받음은 409 */
app.post('/api/notification-settings/test', async (_req, res) => {
  if (!process.env.PRAY_TRAY_STARTED_AT) {
    res.status(409).json({ message: "This server doesn't run under the Pray tray app, so there's nothing to show the test" })
    return
  }
  if ((await toastTestRelay.request(TOAST_TEST_PICKUP_MS)) === 'no-tray') {
    res.status(409).json({ message: "The tray app didn't pick up the test. Quit and reopen Pray to load the new version" })
    return
  }
  res.json({ ok: true })
})

/** 트레이의 기다리기 (긴 폴링). 요청이 오면 { test: { id } }, 25초 안에 없으면 { test: null }. 이 PC 만 */
app.get('/api/notification-settings/test/wait', async (req, res) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: 'Only the tray app on this PC can wait for tests' })
    return
  }
  res.set('Cache-Control', 'no-store')
  const waiting = toastTestRelay.wait(TOAST_TEST_WAIT_MS)
  res.on('close', waiting.cancel)
  const test = await waiting.result
  if (!res.writableEnded && !res.destroyed) res.json({ test })
})

app.get('/api/sessions', async (_req, res) => {
  res.json(await snapshotPayload())
})

/** 화면과 같은 인물 목록 (정면 아틀라스 meta). 빌드 결과가 아니라 원본을 읽는다 — 서버는 web/dist 없이도 뜬다 */
/** 설치판 트레이는 앱 리소스의 빌드 결과를 PRAY_APP_WEB_DIST 로 준다 (없으면 저장소 web/dist·web/public) */
const appWebDist = process.env.PRAY_APP_WEB_DIST
const officeArtDir = appWebDist ? join(appWebDist, 'office') : join(import.meta.dirname, '..', '..', 'web', 'public', 'office')
/** 기존 인물 + 비서 전용 판들의 amy·pray (전용 판이 없으면 빼고 — 비서는 대체 인물) */
const readCharacterSheet = makeCharacterListReader(
  join(officeArtDir, `${CHARACTER_SHEET}.json`),
  ASSISTANT_CHARACTERS.map((character) => join(officeArtDir, `${assistantSheetOf(character)}.json`)),
)
/** 방금 배정한 인물. 호스트가 띄워 세션 목록에 들기 전에 다음 배정이 오면(팀장이 팀원을 연달아 띄움) 같은 인물을 주지 않게 */
const recentCharacters = new Map<string, CharacterInUse>()
const RECENT_CHARACTER_MS = 60_000

/**
 * 새 세션(또는 인물 고르기에서 "Auto" 로 돌아간 세션)에 줄 도트 인물: 근무·휴식 세션(외부 포함)이 지금 보이는 인물 + 방금 배정한 것을 피해 고른다 (규칙은 assignCharacter).
 * 아틀라스를 못 읽거나 목록을 못 읽으면 null (배정 없이 화면이 해시로 고른다 — 세션 띄우기를 막지 않는다).
 * 고른 것은 recentCharacters 에 넣는다 — 띄우지 못하면 부른 쪽이 지운다
 */
/** 방금 정한 인물을 RECENT_CHARACTER_MS 동안 기억한다 (아직 목록에 없는 새 세션을 다음 자동 배정이 피하게) */
function rememberRecentCharacter(sessionId: string, teamId: string | null, look: { id: string; hair: string | null; top: string | null }): void {
  recentCharacters.set(sessionId, { sessionId, teamId, look: { id: look.id, hair: look.hair, top: look.top } })
  setTimeout(() => recentCharacters.delete(sessionId), RECENT_CHARACTER_MS)
}

async function autoCharacterFor(target: { id: string; gender: SessionGender | null; teamId: string | null }): Promise<SessionCharacter | null> {
  const characters = readCharacterSheet()
  if (!characters) return null
  try {
    const { sessions } = await snapshotPayload()
    const listed = new Set(sessions.map((s) => s.id))
    const inUse = [
      ...charactersInUse(sessions.filter((s) => s.attendance !== 'off'), characters),
      ...[...recentCharacters.values()].filter((recent) => !listed.has(recent.sessionId)),
    ]
    // 목록을 기다린 뒤 고르고 넣기까지는 동기라 동시에 온 요청도 서로의 배정을 본다
    const look = assignCharacter(target, characters, inUse)
    if (!look) return null
    rememberRecentCharacter(target.id, target.teamId, look)
    return { ...look, isAuto: true }
  } catch (error) {
    console.error(`인물 자동 배정 실패 (${target.id.slice(0, 8)}): ${error}`)
    return null
  }
}

/**
 * teamId 가 있으면 그 팀 폴더로 띄운다. partId 가 있으면 그 파트로 (worktree 파트면 그 폴더).
 * isLead 면 그 지휘 단위의 지시자로 (팀장 또는 파트장. 살아 있는 지시자가 이미 있으면 거부).
 * name·position 은 세션 이름과 역할 (빼거나 빈 글이면 없음. 이름이 옛 꼴 "[역할] 이름" 이면 나눈다).
 * carryOverHistory 면 지시자로 띄운 뒤 직전 지시자의 인계 글을 첫 메시지로 보낸다 (handOverHistory).
 * replacesLead 면 살아 있는 지시자를 화면 종료 버튼과 같은 kill 로 끝내고(dismissed 퇴근) 끝나기를 기다린 뒤 띄운다 (Hand over).
 * character 가 있으면 그 인물로 (화면이 미리 보인 것 그대로), 없으면 자동 배정 (autoCharacterFor)
 */
app.post('/api/sessions', async (req, res) => {
  const result = await startWebSession(req.body as StartSessionInput)
  if ('message' in result) res.status(result.status).json({ message: result.message })
  else res.json(result)
})

interface StartSessionInput {
  cwd?: string
  /** true 면 Focus Zone 새 세션: 서버가 `~/.claude/pray/focus/<시각-꼬리>` 를 새로 만들어 그 폴더로 띄운다 (cwd·teamId 와 같이 못 쓴다) */
  focus?: unknown
  teamId?: string
  partId?: string
  prompt?: string
  isLead?: boolean
  name?: unknown
  /** 이름 추천 API 가 준 성별. 화면은 추천 이름을 그대로 쓸 때만 넘긴다 */
  gender?: unknown
  position?: unknown
  carryOverHistory?: unknown
  replacesLead?: unknown
  /** 세션 추가 창의 인물 (parseCharacter 꼴. isAuto 면 Auto 카드로 뽑은 후보). 없거나 틀리면 자동 배정 */
  character?: unknown
}

/**
 * POST /api/sessions 의 본체 (비서 팀 만들기의 팀장 띄우기도 이것을 쓴다). 거절은 { status, message }(화면용 영어),
 * 띄우면 { sessionId, isTrustFailed }. 호스트에 spawn 을 보낸 뒤의 office 알림·인계 시작까지 여기서 한다
 */
async function startWebSession(
  input: StartSessionInput,
  /** 서버 안에서만 (요청 본문으로 못 준다): 호스트에 spawn 을 보내기 직전에 새 세션 ID·폴더로 부른다 (비서 Focus Zone 세션 기록). 던지면 띄우지 않고 던진다 */
  beforeSpawn?: (sessionId: string, cwd: string) => void,
): Promise<{ sessionId: string; isTrustFailed: boolean } | { status: number; message: string }> {
  const { cwd: rawCwd, teamId, partId, prompt, isLead, name, gender, position, carryOverHistory, replacesLead, character: rawCharacter, focus } = input
  if (focus !== undefined && typeof focus !== 'boolean') {
    return { status: 400, message: 'focus must be true or false' }
  }
  const isFocus = focus === true
  if (isFocus && (rawCwd || teamId || partId)) {
    return { status: 400, message: "A Focus Zone session can't take a folder or a team" }
  }
  if (carryOverHistory !== undefined && typeof carryOverHistory !== 'boolean') {
    return { status: 400, message: 'carryOverHistory must be true or false' }
  }
  if (replacesLead !== undefined && typeof replacesLead !== 'boolean') {
    return { status: 400, message: 'replacesLead must be true or false' }
  }
  const team = teamId ? findTeam(teamId) : undefined
  if (teamId && !team) {
    return { status: 404, message: 'Team not found' }
  }
  const part = team ? unitPart(team, partId) : null
  if (part === undefined || (partId && !team)) {
    return { status: 404, message: 'Part not found' }
  }
  let cwd = part?.worktree?.cwd ?? team?.cwd ?? rawCwd
  if (!cwd && !isFocus) {
    return { status: 400, message: 'cwd or teamId required' }
  }
  const parsedPosition = parsePositionInput(position)
  if (parsedPosition === undefined) {
    return { status: 400, message: POSITION_FORMAT_MESSAGE }
  }
  if (!host.isReachable) {
    return { status: 503, message: 'Not connected to session host' }
  }
  let extraArgs: string[] | undefined
  // 직전 지시자: 아래에서 leadSessionId 를 새 ID 로 바꾸기 전에 잡아 둔다 (살아 있으면 409 이거나 replacesLead 로 끝낸 뒤라 여기까지 오면 끝난 세션이다)
  let previousLeadId: string | null = null
  if (isLead) {
    if (!team) {
      return { status: 400, message: 'Choose a team for the lead' }
    }
    const currentLeadId = part ? part.leadSessionId : team.leadSessionId
    previousLeadId = currentLeadId ?? null
    if (currentLeadId) {
      const hasLeadMessage = part ? 'This part already has a part lead' : 'This team already has a lead'
      const { sessions } = await snapshotPayload()
      if (sessions.some((s) => s.id === currentLeadId && s.isAlive)) {
        if (replacesLead !== true) {
          return { status: 409, message: hasLeadMessage }
        }
        if (!endWebSession(currentLeadId)) {
          return { status: 503, message: 'Not connected to session host' }
        }
        const endStartedAt = Date.now()
        const outcome = await waitForLeadEnd({
          leadId: currentLeadId,
          currentLeadId: () => unitLeadId(team.id, part?.id ?? null),
          isAlive: () => isPresentSession(currentLeadId),
        })
        console.log(`지시자 교대 (${currentLeadId.slice(0, 8)} 끝내기): ${outcome}, ${Date.now() - endStartedAt}ms`)
        if (outcome === 'timeout') {
          return { status: 409, message: "Couldn't end the current lead" }
        }
        if (outcome === 'superseded') {
          return { status: 409, message: hasLeadMessage }
        }
      }
      // 기다리는 사이(await) 다른 요청이 지시자를 바꿨으면 거절한다. 여기부터 아래 leadSessionId 바꾸기까지 await 가 없어야 겹치지 않는다
      if (unitLeadId(team.id, part?.id ?? null) !== currentLeadId) {
        return { status: 409, message: hasLeadMessage }
      }
    }
  }
  // Focus Zone 은 거절할 이유를 다 본 뒤에 폴더를 만든다 (거절된 요청이 빈 폴더를 남기지 않게)
  if (isFocus) {
    try {
      cwd = createFocusFolder(focusDirOf(dataDir()))
    } catch (error) {
      console.error('Focus Zone 폴더 만들기 실패', error)
      return { status: 500, message: "Couldn't create the Focus Zone folder" }
    }
  }
  if (!cwd) {
    return { status: 400, message: 'cwd or teamId required' }
  }
  const sessionId = randomUUID()
  if (isLead && team) {
    if (part) updatePart(team.id, part.id, { leadSessionId: sessionId })
    else updateTeam(team.id, { leadSessionId: sessionId })
    extraArgs = leadExtraArgs(
      part ? team : { ...team, leadSessionId: sessionId },
      part ? { ...part, leadSessionId: sessionId } : null,
      `http://127.0.0.1:${PORT}`,
    )
  }
  // worktree 없는 파트는 폴더로 구분이 안 되므로 소속을 기록한다
  if (team && part && !part.worktree) setPartOf(team.id, sessionId, part.id)
  const label = nameAndPosition(typeof name === 'string' ? name : null, parsedPosition)
  const sessionGender = label.name ? (parseGender(gender) ?? null) : null
  if (label.name) {
    setSessionName(sessionId, label.name)
    if (sessionGender) setGender(sessionId, sessionGender)
  }
  if (label.position) setPosition(sessionId, label.position)
  // 화면 세션 추가 창이 고른(또는 Auto 카드로 뽑은) 인물이 있으면 그대로, 없거나 꼴이 틀리면(옛 화면) 자동 배정
  const chosenCharacter = rawCharacter === undefined ? null : parseCharacter(rawCharacter)
  if (chosenCharacter) rememberRecentCharacter(sessionId, team?.id ?? null, chosenCharacter)
  const character = chosenCharacter ?? (await autoCharacterFor({ id: sessionId, gender: sessionGender, teamId: team?.id ?? null }))
  if (character) setCharacter(sessionId, character)
  // 신뢰 확인 창(기본 "No, exit")에 막혀 세션이 꺼지지 않게 띄우기 전에 폴더를 신뢰로 기록한다. 실패해도 띄우고 화면이 경고한다
  const isTrustFailed = markFolderTrusted(cwd) === false
  beforeSpawn?.(sessionId, cwd)
  const isSpawnSent = host.send({ type: 'spawn', sessionId, cwd, prompt: prompt || undefined, extraArgs })
  if (isLead || part) broadcastOffice()
  if (isSpawnSent && carryOverHistory === true && previousLeadId) {
    // 인계 글이 정해지기 전부터 입력 상자를 막는다. 이름은 먼저 저장된 이름(없으면 ID 앞 8자리)으로, handOverHistory 가 자동 제목까지 본 이름으로 고친다
    handovers.set(sessionId, startHandover(previousLeadId, listSessionNames()[previousLeadId] ?? previousLeadId.slice(0, 8), Date.now()))
    void broadcast()
    void handOverHistory(sessionId, previousLeadId, part ? 'part-lead' : 'lead')
  }
  return { sessionId, isTrustFailed }
}

/**
 * 새 지시자에게 직전 지시자 jsonl 로 만든 인계 글(leadHandoff.ts)을 첫 메시지로 보낸다. 팀원 첫 지시처럼 spawn 뒤 MEMBER_FIRST_INPUT_DELAY_MS 를
 * 기다리고(jsonl 읽기와 겹친다) instructions.jsonl 에 남겨 새 지시자 대화에 직전 지시자가 보낸 지시 말풍선으로 보인다.
 * jsonl 이 없거나 인계할 글이 없으면 아무것도 안 보낸다. 응답을 보낸 뒤 도니 예외는 로그만 (던지면 서버가 죽는다).
 * 인계 중 상태(handovers)는 부른 쪽이 시작하고 여기서 보냄(sent)·풀기를 한다 — 글 없음·실패면 풀고, 보낸 뒤에는 새 지시자의 Stop 이 푼다
 */
async function handOverHistory(sessionId: string, previousLeadId: string, kind: LeadKind): Promise<void> {
  const spawnedAt = Date.now()
  try {
    const file = await findTranscriptFile(previousLeadId)
    const source = file ? await readHandoffSource(file.path) : null
    // 이름은 역할 없이 (글 안에서 "이전 팀장(Pray)" 로 읽히게)
    const previousName = await displayNameOf(previousLeadId, listSessionNames(), {})
    if (updateHandover(sessionId, (state) => (state.fromName === previousName ? state : { ...state, fromName: previousName }))) void broadcast()
    const body = source ? formatHandoff(source, HANDOFF_LIMIT) : null
    console.log(`인계 글 (${sessionId.slice(0, 8)} ← ${previousLeadId.slice(0, 8)}): ${body ? `${body.length}자` : '없음'}, ${Date.now() - spawnedAt}ms`)
    if (!body) {
      if (updateHandover(sessionId, () => null)) void broadcast()
      return
    }
    const message = handoffMessage(kind, previousName, body)
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, MEMBER_FIRST_INPUT_DELAY_MS - (Date.now() - spawnedAt))))
    recordInstruction(sessionId, previousLeadId, message)
    if (submitInstruction(sessionId, message)) {
      updateHandover(sessionId, markHandoverSent)
    } else {
      console.error(`인계 글 보내기 실패 (${sessionId.slice(0, 8)}): 호스트 연결 없음`)
      if (updateHandover(sessionId, () => null)) void broadcast()
    }
  } catch (error) {
    console.error(`인계 글 실패 (${sessionId.slice(0, 8)}): ${error}`)
    if (updateHandover(sessionId, () => null)) void broadcast()
  }
}

/**
 * 세션 화면 이름: 사용자 지정 → 자동 제목(ai-title) → ID 앞 8자리. 역할이 있으면 앞에 "[역할] " 을 붙인다
 * (지시 말풍선의 지시자 이름은 글 하나로만 가서 화면이 역할을 따로 붙일 수 없다)
 */
async function displayNameOf(sessionId: string, names: Record<string, string>, positions: Record<string, string>): Promise<string> {
  // 자동 제목은 세션 목록과 같은 요약 캐시로 (팀장 jsonl 은 크다)
  const title = names[sessionId] ? null : ((await findTranscriptSummary(sessionId))?.title ?? null)
  const name = names[sessionId] ?? title ?? sessionId.slice(0, 8)
  return withPosition(name, positions[sessionId] ?? null)
}

/**
 * 대화 메시지. 서버가 보낸 팀장·파트장 지시(instructions.jsonl)와 내용이 같은 user 메시지에는 from 이 붙는다.
 * 근무 중(호스트 목록·pid 기록)이 아닌 세션이면 대기 중 메시지를 뺀다 (대기열은 프로세스와 함께 사라졌다)
 */
async function chatMessagesOf(sessionId: string): Promise<ChatMessage[]> {
  const file = await findTranscriptFile(sessionId)
  let messages = file ? await transcriptMessages.read(file.path, file.size, file.mtimeMs) : null
  if (!messages) return []
  // 응답 전 중지로 화면 입력칸에 넘긴 글 (다음 글을 보내기 전이라 jsonl 로는 못 가린다)
  const hiddenIds = restoredPrompts.get(sessionId)
  if (hiddenIds) messages = messages.filter((m) => !hiddenIds.has(m.id))
  // 대기 중 메시지가 있을 때만 근무를 판정한다 (pid 기록 읽기는 호스트 목록에 없을 때만)
  if (messages.some((m) => m.isQueued)) {
    const isPresent = host.sessions.some((s) => s.sessionId === sessionId) || (await isLiveSession(sessionId))
    if (!isPresent) messages = withoutQueued(messages)
    messages = messages.map((m) => {
      const text = m.isQueued && m.role === 'user' ? shellCommands.restore(sessionId, m.text) : m.text
      return text === m.text ? m : { ...m, text }
    })
  }
  const records = await instructionLog.recordsOf(sessionId)
  if (records.length === 0) return messages
  const names = listSessionNames()
  const positions = listPositions()
  const fromIds = [...new Set(records.map((r) => r.fromSessionId).filter((id): id is string => id !== null))]
  const fromNames = new Map(await Promise.all(fromIds.map(async (id) => [id, await displayNameOf(id, names, positions)] as const)))
  return attachInstructions(messages, records, (id) => (id ? (fromNames.get(id) ?? id.slice(0, 8)) : NO_LEAD_NAME))
}

/**
 * 쿼리가 없으면 메시지 배열 그대로 + ETag(내용의 버전). If-None-Match 가 맞으면 304.
 * `?since=<버전>` 이면 `{ version, fromIndex, total, messages }`: since 버전 목록과 처음 달라진 자리부터 끝까지만 (모르는 버전이면 0 부터 전부).
 * 화면은 갖고 있던 목록의 fromIndex 앞을 그대로 두고 뒤를 바꿔 끼운다. 옛 서버는 since 를 무시하고 배열을 준다
 */
app.get('/api/sessions/:id/messages', async (req, res) => {
  const sessionId = req.params.id
  const jsons = messageJsons(await chatMessagesOf(sessionId))
  const since = typeof req.query.since === 'string' ? req.query.since : null
  const { version, fromIndex } = messageVersions.update(sessionId, jsons, since)
  if (since === null) {
    // 약한 ETag: 압축하면 바이트가 달라진다. no-cache = 브라우저가 캐시를 쓰기 전에 늘 ETag 로 물어본다
    res.set({ 'Cache-Control': 'no-cache', ETag: `W/"${version}"` })
    if (req.fresh) {
      res.status(304).end()
      return
    }
    res.type('json').send(`[${jsons.join(',')}]`)
    return
  }
  // 주소마다 다른 응답이라 브라우저에 남기지 않는다
  res.set('Cache-Control', 'no-store')
  res.type('json').send(`{"version":"${version}","fromIndex":${fromIndex},"total":${jsons.length},"messages":[${jsons.slice(fromIndex).join(',')}]}`)
})

/**
 * 세션 작업 폴더(scratchpad)의 파일 목록. 하위 폴더 포함, 상한 MAX_FILES. 폴더가 없으면 빈 목록.
 * ?folder=<scratchpad 기준 상대 폴더> 면 그 폴더 아래만 (전체 목록이 잘려 깊은 폴더가 빠질 때 화면이 따로 받는다). 그 폴더가 없으면 404
 */
app.get('/api/sessions/:id/files', async (req, res) => {
  const { folder } = req.query
  const folderPath = typeof folder === 'string' ? scratchpadFolderPath(folder) : null
  if (!isSessionId(req.params.id) || (folder !== undefined && folderPath === null)) {
    res.status(400).json({ message: 'Invalid session ID or folder' })
    return
  }
  const scratchpad = await findScratchpad(req.params.id)
  if (folderPath === null) {
    res.json(scratchpad ? await listScratchpad(scratchpad) : { files: [], folders: [], isTruncated: false })
    return
  }
  const listing = scratchpad ? await listScratchpadFolder(scratchpad, folderPath) : null
  if (!listing) {
    res.status(404).json({ message: 'Folder not found' })
    return
  }
  res.json(listing)
})

/**
 * 작업 파일 창의 폴더(scratchpad 기준 상대 경로 `{ path }`, '' 은 scratchpad 자신)를 이 PC 의 탐색기로 연다.
 * 팀 폴더 열기와 같이 다른 PC 를 먼저 막는다 (이 PC 화면에 창을 띄우는 것이라 의미가 없고, 폴더 유무도 알려 주지 않는다)
 */
app.post('/api/sessions/:id/files/open-folder', async (req, res) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: 'Folders open only on this PC' })
    return
  }
  const path = (req.body as { path?: unknown } | undefined)?.path ?? ''
  if (!isSessionId(req.params.id) || typeof path !== 'string') {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return
  }
  const scratchpad = await findScratchpad(req.params.id)
  if (!scratchpad) {
    res.status(404).json({ message: 'Work files folder not found' })
    return
  }
  const folder = await resolveScratchpadDir(scratchpad, path)
  if (!folder) {
    res.status(404).json({ message: 'Folder not found' })
    return
  }
  openInExplorer(folder)
  res.json({})
})

/**
 * scratchpad 파일 하나 (?path=상대 경로, ?download=1 이면 내려받기). Range·ETag 는 sendFile 이 처리한다.
 * 로컬 접속은 무인증이라 파일 안 스크립트가 이 서버 API 를 부르면 안 된다: HTML·SVG·XML 은 CSP sandbox(allow-scripts 없음)로 내보낸다.
 * no-transform 은 압축을 끄려고 — 압축 미들웨어가 206(Range) 응답까지 압축하면 Content-Range 와 바이트가 어긋난다
 */
app.get('/api/sessions/:id/files/raw', async (req, res) => {
  const { path } = req.query
  if (!isSessionId(req.params.id) || typeof path !== 'string') {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return
  }
  const scratchpad = await findScratchpad(req.params.id)
  const file = scratchpad ? await resolveScratchpadFile(scratchpad, path) : null
  if (!file) {
    res.status(404).json({ message: 'File not found' })
    return
  }
  const { type, isActive } = contentTypeOf(file)
  // attachment() 가 Content-Type 도 바꾸므로 먼저 부르고 아래에서 덮어쓴다
  if (req.query.download === '1') res.attachment(basename(file))
  res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache, no-transform' })
  if (isActive) res.set('Content-Security-Policy', 'sandbox')
  res.sendFile(file, { dotfiles: 'allow' })
})

/** 세션 목록(listSessions)과 같은 순서로 정한 cwd (realpath 전). 근무 중이면 pid 기록 → 훅 → 호스트 목록, 아니면 hq 기록(휴식·퇴근) */
async function sessionCwdOf(sessionId: string): Promise<string | undefined> {
  const live = await findLiveSession(sessionId)
  const hostEntry = host.sessions.find((s) => s.sessionId === sessionId)
  return live || hostEntry
    ? (live?.cwd ?? hookStates.get(sessionId)?.cwd ?? hostEntry?.cwd)
    : (listWebSessions().find((r) => r.sessionId === sessionId) ?? listOffDuty().find((r) => r.sessionId === sessionId))?.cwd
}

/**
 * 작업 폴더 API(Files 탭)의 기준 폴더: 세션 목록(listSessions)과 같은 순서로 정한 cwd 의 realpath.
 * 근무 중이면 pid 기록 → 훅 → 호스트 목록, 아니면 hq 기록(휴식·퇴근). 외부 세션도 읽기는 된다.
 * 목록에 없는 세션(끝난 외부 세션 등)·cwd 가 없거나 폴더가 아니면 null
 */
async function workspaceRootOf(sessionId: string): Promise<string | null> {
  const cwd = await sessionCwdOf(sessionId)
  return cwd ? realFolderOf(cwd) : null
}

/** 폴더의 realpath. 없거나 폴더가 아니면 null */
async function realFolderOf(cwd: string): Promise<string | null> {
  try {
    const root = await realpath(cwd)
    return (await stat(root)).isDirectory() ? root : null
  } catch {
    return null
  }
}

/**
 * 작업 폴더 API 공통: 세션 ID·path 꼴 검사(400) → 기준 폴더(없으면 404) → path 를 기준 안 실제 경로로(밖·없음 404).
 * 응답을 보냈으면 null
 */
async function resolveWorkspaceRequest(req: Request, res: Response, allowRoot: boolean): Promise<{ root: string; target: string } | null> {
  const path = req.query.path ?? ''
  if (!isSessionId(req.params.id as string) || typeof path !== 'string' || !isValidRequestPath(path, allowRoot)) {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return null
  }
  const root = await workspaceRootOf(req.params.id as string)
  if (!root) {
    res.status(404).json({ message: 'Session folder not found' })
    return null
  }
  const target = await resolveWorkspacePath(root, path)
  if (!target) {
    res.status(404).json({ message: 'Not found' })
    return null
  }
  return { root, target }
}

/** 작업 폴더 한 단계 목록 (?path= 상대 경로, 빼면 기준 폴더) → { entries, hiddenCount, isTruncated }. 폴더 먼저·이름순 */
app.get('/api/sessions/:id/tree', async (req, res) => {
  const resolved = await resolveWorkspaceRequest(req, res, true)
  if (!resolved) return
  // 확인한 뒤 지워졌거나 권한이 없는 폴더(System Volume Information 등)도 404
  const listing = (await stat(resolved.target).catch(() => null))?.isDirectory()
    ? await listFolder(resolved.root, resolved.target).catch(() => null)
    : null
  if (!listing) {
    res.status(404).json({ message: 'Not a folder, or it could not be read' })
    return
  }
  res.set('Cache-Control', 'no-store')
  res.json(listing)
})

/**
 * 작업 폴더 파일 하나 (?path=) → 글이면 { kind: 'text', text, size, mtime, hash(sha1), language, encoding, editBlockReason }
 * (editBlockReason = 이 접속에서 편집할 수 없는 이유, 되면 null — 다른 PC·.git 안·EUC-KR),
 * 1MB 넘으면 { kind: 'too-large', isTooLarge, size, mtime }, NUL 바이트가 있으면 { kind: 'binary', isBinary, size, mtime }
 */
app.get('/api/sessions/:id/file', async (req, res) => {
  const resolved = await resolveWorkspaceRequest(req, res, false)
  if (!resolved) return
  const file = (await stat(resolved.target).catch(() => null))?.isFile() ? await readWorkspaceFile(resolved.target).catch(() => null) : null
  if (!file) {
    res.status(404).json({ message: 'Not a file, or it could not be read' })
    return
  }
  res.set('Cache-Control', 'no-store')
  if (file.kind !== 'text') {
    res.json(file)
    return
  }
  const isLocal = isThisPcRequest(req)
  res.json({ ...file, editBlockReason: editBlockReason({ isLocal, path: relative(resolved.root, resolved.target), encoding: file.encoding }) })
})

/**
 * 작업 폴더의 기존 글 파일 덮어쓰기 (Files 탭 편집, ?path= · 본문 { text, hash }). 규칙은 workspaceSave.ts.
 * **이 PC(isThisPcRequest — 4710 리스너·loopback 소켓)에서만** — X-Forwarded-For 같은 머리로 이 PC 라고 믿지 않는다 (있으면 오히려 거절). CSRF: Origin(없으면 Referer)·Host 가 loopback 주소이고
 * JSON 일 때만 (다른 사이트의 form·no-cors 요청은 JSON 을 못 보내고, fetch 로 보내면 CORS 사전 요청에서 막힌다).
 * hash = 열었을 때의 sha1. 지금 파일과 다르면 409 { message, current: { hash, mtime, size } }. 성공 { hash, mtime, size }
 */
app.put('/api/sessions/:id/file', async (req, res) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: 'Editing works only on this PC (open it at 127.0.0.1)' })
    return
  }
  if (!isLocalPageRequest({ origin: req.get('origin'), referer: req.get('referer'), host: req.get('host') })) {
    res.status(403).json({ message: 'Save requests must come from this app on this PC' })
    return
  }
  if (!req.is('application/json')) {
    res.status(415).json({ message: 'Expected a JSON body' })
    return
  }
  const { text, hash } = (req.body ?? {}) as { text?: unknown; hash?: unknown }
  if (typeof text !== 'string' || typeof hash !== 'string' || !/^[0-9a-f]{40}$/.test(hash)) {
    res.status(400).json({ message: 'Invalid text or hash' })
    return
  }
  const resolved = await resolveWorkspaceRequest(req, res, false)
  if (!resolved) return
  if (isVcsMetaPath(String(req.query.path)) || isVcsMetaPath(relative(resolved.root, resolved.target))) {
    res.status(403).json({ message: "Files inside .git, .svn or .hg can't be edited" })
    return
  }
  if (!(await stat(resolved.target).catch(() => null))?.isFile()) {
    res.status(404).json({ message: 'Not a file' })
    return
  }
  try {
    const result = await saveTextFile(resolved.target, text, hash)
    if (result.kind === 'conflict') {
      res.status(409).json({ message: 'The file changed on disk since you opened it', current: { hash: result.hash, mtime: result.mtime, size: result.size } })
    } else if (result.kind === 'rejected') {
      res.status(result.status).json({ message: result.message })
    } else {
      res.json({ hash: result.hash, mtime: result.mtime, size: result.size })
    }
  } catch (error) {
    // 읽기 전용(EPERM)·다른 프로그램이 잠금(EBUSY) 등. 원래 바이트로 되돌려 쓰기를 시도한 뒤다
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error'
    console.error('작업 폴더 파일 저장 실패', resolved.target, error)
    res.status(500).json({ message: `Couldn't save the file (${code})` })
  }
})

/**
 * 작업 폴더의 파일 그대로 (?path=, Files 탭 미리보기). 그림·동영상·소리·PDF 만 준다 — 그 밖은 404. 응답 머리는 scratchpad raw 와 같다
 * (nosniff, SVG 는 CSP sandbox, 압축을 끄는 no-transform — 영상 탐색의 Range 는 sendFile 이 206 으로 처리한다)
 */
app.get('/api/sessions/:id/file/raw', async (req, res) => {
  const resolved = await resolveWorkspaceRequest(req, res, false)
  if (!resolved) return
  const { type, isActive } = contentTypeOf(resolved.target)
  if (!isPreviewType(type) || !(await stat(resolved.target).catch(() => null))?.isFile()) {
    res.status(404).json({ message: 'No preview for this file type' })
    return
  }
  res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache, no-transform' })
  if (isActive) res.set('Content-Security-Policy', 'sandbox')
  res.sendFile(resolved.target, { dotfiles: 'allow' })
})

/**
 * 작업 폴더 파일 하나(?path=)를 받기로 (Files 탭 Download·안드로이드 앱 Share). 종류·크기 상관없이 준다.
 * 경로 막기는 다른 작업 폴더 API 와 같다(기준 밖·링크·junction 404). 머리는 downloadHeaders — octet-stream·attachment·nosniff·CSP sandbox
 */
app.get('/api/sessions/:id/file/download', async (req, res) => {
  const resolved = await resolveWorkspaceRequest(req, res, false)
  if (!resolved) return
  if (!(await stat(resolved.target).catch(() => null))?.isFile()) {
    res.status(404).json({ message: 'Not a file' })
    return
  }
  res.set(downloadHeaders(String(req.query.path)))
  res.sendFile(resolved.target, { dotfiles: 'allow' })
})

/**
 * 작업 폴더 파일을 경로가 주소에 든 꼴로 (`/raw/<경로>`, Files 탭 HTML 미리보기). 문서 안 상대 경로 CSS·그림·글꼴이 같은 꼴 주소로 풀려 불러와진다.
 * 경로 꼴(rawRequestPath·isValidRequestPath)·기준 폴더·realpath 범위는 다른 작업 폴더 API 와 같다. 내주는 종류는 isRawAssetType — 그 밖(JS 포함)은 404.
 * 머리는 /file/raw 와 같다(nosniff·no-cache, no-transform). 단 HTML 은 CSP `sandbox allow-same-origin` — 스크립트·폼·팝업은 막고 출처만 앱과 같게 둔다.
 * 출처가 null 이면 메일 로그인한 다른 PC 에서 문서가 부르는 CSS·그림에 SameSite=Lax 쿠키가 안 붙어 401 이었다. 스크립트가 없어 같은 출처여도 API 를 못 부른다
 */
app.get('/api/sessions/:id/raw/*path', async (req, res) => {
  const path = rawRequestPath(req.params.path)
  if (!isSessionId(req.params.id) || path === null || !isValidRequestPath(path, false)) {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return
  }
  const root = await workspaceRootOf(req.params.id)
  if (!root) {
    res.status(404).json({ message: 'Session folder not found' })
    return
  }
  const target = await resolveWorkspacePath(root, path)
  const { type, isActive } = contentTypeOf(target ?? path)
  if (!target || !isRawAssetType(type) || !(await stat(target).catch(() => null))?.isFile()) {
    res.status(404).json({ message: 'Not found' })
    return
  }
  res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache, no-transform' })
  if (isActive) res.set('Content-Security-Policy', type.startsWith('text/html') ? 'sandbox allow-same-origin' : 'sandbox')
  res.sendFile(target, { dotfiles: 'allow' })
})

/**
 * 작업 폴더 파일 하나(?path=)를 이 PC 의 클립보드에 파일로 넣는다 (Files 탭 Copy file — 탐색기·메신저에 Ctrl+V). 성공 { ok: true }.
 * **이 PC(isThisPcRequest)에서만**, CSRF 는 저장(PUT)과 같은 Origin·Host 검사. 규칙은 fileClipboard.ts
 */
app.post('/api/sessions/:id/file/copy', async (req, res) => {
  const rejection = copyFileRejection({
    isLocal: isThisPcRequest(req),
    isLocalPage: isLocalPageRequest({ origin: req.get('origin'), referer: req.get('referer'), host: req.get('host') }),
  })
  if (rejection) {
    res.status(rejection.status).json({ message: rejection.message })
    return
  }
  const resolved = await resolveWorkspaceRequest(req, res, false)
  if (!resolved) return
  if (!(await stat(resolved.target).catch(() => null))?.isFile()) {
    res.status(404).json({ message: 'Not a file' })
    return
  }
  try {
    await copyFileToClipboard(resolved.target)
    res.json({ ok: true })
  } catch (error) {
    console.error('파일 클립보드 복사 실패', resolved.target, error)
    res.status(500).json({ message: "Couldn't copy the file to the clipboard" })
  }
})

/**
 * 작업 폴더 파일 하나(?path=)를 고른 채 이 PC 의 탐색기로 연다 (Files 탭 Show in Explorer). 성공 { ok: true }.
 * **이 PC(isThisPcRequest)에서만**, CSRF 는 파일 복사와 같은 Origin·Host 검사. 규칙은 openFolder.ts
 */
app.post('/api/sessions/:id/file/reveal', async (req, res) => {
  const rejection = revealFileRejection({
    isLocal: isThisPcRequest(req),
    isLocalPage: isLocalPageRequest({ origin: req.get('origin'), referer: req.get('referer'), host: req.get('host') }),
  })
  if (rejection) {
    res.status(rejection.status).json({ message: rejection.message })
    return
  }
  const resolved = await resolveWorkspaceRequest(req, res, false)
  if (!resolved) return
  if (!(await stat(resolved.target).catch(() => null))?.isFile()) {
    res.status(404).json({ message: 'Not a file' })
    return
  }
  selectInExplorer(resolved.target)
  res.json({ ok: true })
})

/**
 * 대화 속 그림 (?path= 절대 경로 또는 세션 작업 폴더 기준 상대 경로). 범위는 작업 폴더 안 또는 Claude 임시 폴더 아래 (chatImage.ts).
 * 꼴이 틀리면 400, 범위 밖·없음·그림 아님은 모두 404. 응답 머리는 /file/raw 와 같다
 */
app.get('/api/sessions/:id/image', async (req, res) => {
  const { path } = req.query
  if (!isSessionId(req.params.id) || typeof path !== 'string' || !chatImagePathKind(path)) {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return
  }
  const file = await resolveChatImage(path, await workspaceRootOf(req.params.id))
  if (!file) {
    res.status(404).json({ message: 'Image not found' })
    return
  }
  const { type, isActive } = contentTypeOf(file)
  res.set({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache, no-transform' })
  if (isActive) res.set('Content-Security-Policy', 'sandbox')
  res.sendFile(file, { dotfiles: 'allow' })
})

/**
 * 대화 속 로컬 .html 링크를 이 PC 의 Chrome 으로 연다 (`{ path }` = 그림 API 와 같은 꼴·범위, openInChrome.ts).
 * 다른 PC 를 먼저 막는다 — 이 PC 화면에 창을 띄우는 것이라 의미가 없고, 파일이 있는지도 알려 주지 않는다. Origin 검사는 위 전역 미들웨어가 한다
 */
app.post('/api/sessions/:id/open-in-chrome', async (req, res) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: 'Opens in Chrome only on this PC' })
    return
  }
  const path: unknown = req.body?.path
  if (!isSessionId(req.params.id) || typeof path !== 'string' || !chatImagePathKind(path)) {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return
  }
  const file = await resolveChatHtml(path, await workspaceRootOf(req.params.id))
  const args = file ? chromeArguments(file) : null
  if (!args) {
    res.status(404).json({ message: 'HTML file not found' })
    return
  }
  const chrome = await locateChrome()
  if (!chrome) {
    res.status(500).json({ message: "Chrome isn't installed" })
    return
  }
  openInChrome(chrome, args)
  res.json({})
})

/**
 * 대화 속 경로 열기 (`{ path }` — 끝의 `:줄`·`:줄:열` 은 떼어 line). 꼴은 그림 API 와 같다 (드라이브 절대·cwd 상대. 틀리면 400).
 * realpath 가 세션 cwd 안이면 Files 탭, scratchpad 안이면 작업 파일 창으로 열 자리를 돌려주고 (다른 PC 도 — 읽기 화면을 여는 것뿐),
 * 그 밖은 이 PC 접속일 때만 탐색기를 띄운다 (폴더는 그 폴더, 파일은 고른 채). 규칙은 openPath.ts, Origin 검사는 전역 미들웨어
 */
/**
 * 경로 열기의 다른 세션 자리: 세션 목록(근무·휴식·퇴근·외부)의 지금 세션 밖 세션마다 scratchpad·cwd 의 realpath (목록 순서).
 * cwd 는 목록의 cwd — workspaceRootOf 와 같은 순서로 정한 값이다. 목록을 못 만들면 [] (탐색기·403 으로 간다)
 */
async function otherSessionAreas(sessionId: string): Promise<OtherArea[]> {
  const sessions = await snapshotPayload().then(
    (payload) => payload.sessions,
    (error: unknown) => {
      console.error('경로 열기: 세션 목록 실패', error)
      return []
    },
  )
  const areas = await Promise.all(
    sessions
      .filter((session) => session.id !== sessionId)
      .map(async (session) => {
        const [root, scratchpad] = await Promise.all([session.cwd ? realFolderOf(session.cwd) : null, findScratchpad(session.id)])
        return areasOf(session.id, root, scratchpad)
      }),
  )
  return areas.flat()
}

app.post('/api/sessions/:id/open-path', async (req, res) => {
  const input: unknown = req.body?.path
  const { path, line } = typeof input === 'string' ? splitLineSuffix(input) : { path: '', line: null }
  if (!isSessionId(req.params.id) || !chatImagePathKind(path)) {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return
  }
  const [root, scratchpad] = await Promise.all([workspaceRootOf(req.params.id), findScratchpad(req.params.id)])
  if (!root && !scratchpad) {
    res.status(404).json({ message: 'Session not found' })
    return
  }
  const decision = await locateOpenPath(path, line, { root, scratchpad, isLocal: isThisPcRequest(req), listOthers: () => otherSessionAreas(req.params.id) })
  if (decision.kind === 'rejected') {
    res.status(decision.status).json({ message: decision.message })
    return
  }
  if (decision.kind === 'open') {
    res.json(decision.body)
    return
  }
  if (decision.isDirectory) openInExplorer(decision.real)
  else selectInExplorer(decision.real)
  res.json({ target: 'explorer' })
})

const MAX_FIND_RESULTS = 100
const MAX_FIND_QUERY = 200
const workspaceIndexOf = makeFileIndexCache()

/**
 * 대화 속 경로 미리 확인 (`{ paths }` 최대 100개 → `{ results }` 같은 순서). 판정은 경로 열기와 같고 탐색기는 띄우지 않는다.
 * 이름만 쓴 것은 빠른 찾기 색인에서 하나뿐일 때만. 규칙은 pathCheck.ts, Origin 검사는 전역 미들웨어
 */
app.post('/api/sessions/:id/path-check', async (req, res) => {
  const paths: unknown = req.body?.paths
  if (
    !isSessionId(req.params.id) ||
    !Array.isArray(paths) ||
    paths.length > MAX_PATH_CHECKS ||
    !paths.every((path): path is string => typeof path === 'string' && path.length <= 2100)
  ) {
    res.status(400).json({ message: 'Invalid session ID or paths' })
    return
  }
  const [root, scratchpad] = await Promise.all([workspaceRootOf(req.params.id), findScratchpad(req.params.id)])
  if (!root && !scratchpad) {
    res.status(404).json({ message: 'Session not found' })
    return
  }
  const results = await checkChatPaths(paths, {
    root,
    scratchpad,
    isLocal: isThisPcRequest(req),
    listOthers: () => otherSessionAreas(req.params.id),
    fileIndex: root ? () => workspaceIndexOf(root) : null,
  })
  res.set('Cache-Control', 'no-store')
  res.json({ results })
})

/**
 * 작업 폴더 파일 이름 빠른 찾기 (?q=) → { paths, total, isIndexPartial, fileCount, elapsedMs }.
 * 기준 폴더 아래를 숨긴 폴더·링크 빼고 훑은 목록(5만 개·3초 상한, 30초 캐시)에서 맞는 것 최대 100개
 */
app.get('/api/sessions/:id/find', async (req, res) => {
  const { q } = req.query
  if (!isSessionId(req.params.id) || typeof q !== 'string' || q.length > MAX_FIND_QUERY) {
    res.status(400).json({ message: 'Invalid session ID or query' })
    return
  }
  const root = await workspaceRootOf(req.params.id)
  if (!root) {
    res.status(404).json({ message: 'Session folder not found' })
    return
  }
  const index = await workspaceIndexOf(root)
  const { paths, total } = findFiles(index.paths, q, MAX_FIND_RESULTS)
  res.set('Cache-Control', 'no-store')
  res.json({ paths, total, isIndexPartial: index.isPartial, fileCount: index.paths.length, elapsedMs: index.elapsedMs })
})

/** 세션별로 도는 내용 찾기 (새 검색이 오면 앞 것을 끊는다) */
const runningSearches = new Map<string, AbortController>()
/** 여러 세션이 동시에 찾을 수 있는 수 (찾기 하나가 CPU 코어 하나를 쓴다) */
const MAX_RUNNING_SEARCHES = 4
/** worker 에 남겨 주는 최소 시간 (파일 목록 받기가 상한을 거의 다 썼어도) */
const MIN_SEARCH_WORKER_MS = 500

/**
 * 작업 폴더 전체 내용 찾기 (?q=&case=&word=&regex=) → { files: [{ path, matchCount, matches: [{ line, column, text, ranges, hasMoreAfter }] }],
 * matchCount, fileCount, searchedFileCount, isTruncated, isIndexPartial, elapsedMs }. 규칙은 workspaceSearch.ts.
 * 파일은 빠른 찾기와 같은 목록(숨긴 폴더·링크 제외, 5만 개)에서 1MB 넘는 것·바이너리를 뺀 것. 찾기는 worker 스레드라 나쁜 정규식도 이벤트 루프를 막지 않는다.
 * 같은 세션의 새 검색이 오면 앞 요청은 409, 요청이 끊기면 worker 를 끝낸다
 */
app.get('/api/sessions/:id/search', async (req, res) => {
  const startedAt = Date.now()
  if (!isSessionId(req.params.id)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  const options = parseSearchQuery(req.query)
  if ('message' in options) {
    res.status(400).json({ message: options.message })
    return
  }
  try {
    buildSearchPattern(options)
  } catch (error) {
    if (!(error instanceof SearchPatternError)) throw error
    res.status(400).json({ message: error.message })
    return
  }
  const root = await workspaceRootOf(req.params.id)
  if (!root) {
    res.status(404).json({ message: 'Session folder not found' })
    return
  }
  const sessionId = req.params.id
  runningSearches.get(sessionId)?.abort()
  runningSearches.delete(sessionId)
  if (runningSearches.size >= MAX_RUNNING_SEARCHES) {
    res.status(503).json({ message: 'Too many searches are running. Try again in a moment' })
    return
  }
  const controller = new AbortController()
  runningSearches.set(sessionId, controller)
  // 화면이 요청을 끊으면(새 글자·탭 닫기) worker 도 끝낸다. req 의 close 는 GET 본문을 다 읽으면 바로 와서 res 로 본다
  res.on('close', () => !res.writableFinished && controller.abort())
  try {
    const index = await workspaceIndexOf(root)
    if (controller.signal.aborted) {
      if (!res.writableEnded) res.status(409).json({ message: 'A newer search replaced this one' })
      return
    }
    const timeLimitMs = Math.max(MIN_SEARCH_WORKER_MS, SEARCH_TIME_LIMIT_MS - (Date.now() - startedAt))
    const result = await runSearchWorker({ root, paths: index.paths, options, maxMatches: MAX_MATCHES, timeLimitMs }, controller.signal)
    if (res.writableEnded || res.destroyed) return
    if (result.isCancelled) {
      res.status(409).json({ message: 'A newer search replaced this one' })
      return
    }
    res.set('Cache-Control', 'no-store')
    res.json({
      files: result.files,
      matchCount: result.matchCount,
      fileCount: result.files.length,
      searchedFileCount: result.searchedFileCount,
      isTruncated: result.isTruncated,
      isIndexPartial: index.isPartial,
      elapsedMs: Date.now() - startedAt,
    })
  } catch (error) {
    console.error('작업 폴더 내용 찾기 실패', root, error)
    if (!res.writableEnded) res.status(500).json({ message: 'Search failed' })
  } finally {
    if (runningSearches.get(sessionId) === controller) runningSearches.delete(sessionId)
  }
})

const workspaceChangesOf = makeChangesCache()

/**
 * 작업 폴더의 형상관리 변경 목록 (읽기만, 규칙은 workspaceChanges.ts) → { kind: 'none' } 또는
 * { kind: git·svn, branch, files: [{ path, status, oldPath }], isTruncated, hiddenCount, error }. 명령이 없거나 실패해도 200 + error
 */
app.get('/api/sessions/:id/changes', async (req, res) => {
  if (!isSessionId(req.params.id)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  const root = await workspaceRootOf(req.params.id)
  if (!root) {
    res.status(404).json({ message: 'Session folder not found' })
    return
  }
  res.set('Cache-Control', 'no-store')
  res.json(await listChanges(workspaceChangesOf, root))
})

/**
 * 변경 목록에 있는 파일 하나의 diff (?path= cwd 상대) → { kind: diff·binary·too-large·empty, path, status, oldPath, hunks, encoding, hasPropertyChanges }.
 * 목록에 없는 경로는 404, diff 명령 실패는 502 + 영어 문구
 */
app.get('/api/sessions/:id/changes/diff', async (req, res) => {
  const { path } = req.query
  if (!isSessionId(req.params.id) || typeof path !== 'string' || !isValidRequestPath(path, false)) {
    res.status(400).json({ message: 'Invalid session ID or path' })
    return
  }
  const root = await workspaceRootOf(req.params.id)
  if (!root) {
    res.status(404).json({ message: 'Session folder not found' })
    return
  }
  try {
    const diff = await diffChange(workspaceChangesOf, root, path)
    if (!diff) {
      res.status(404).json({ message: 'Not a changed file' })
      return
    }
    res.set('Cache-Control', 'no-store')
    res.json(diff)
  } catch (error) {
    if (!(error instanceof VcsCommandError)) throw error
    res.status(502).json({ message: error.message })
  }
})

/**
 * 작업 폴더의 git 커밋 히스토리 한 쪽 (읽기만, 규칙은 workspaceHistory.ts. ?skip= 앞에서 건너뛸 수, ?path= cwd 상대면 그 파일만 --follow) →
 * { kind: git·svn·none, commits: [{ hash, shortHash, subject, authorName, authorDate, refs, isHead }], hasMore, error }. git 명령 실패는 200 + error
 */
app.get('/api/sessions/:id/history', async (req, res) => {
  const { skip = '0', path } = req.query
  const filePath = typeof path === 'string' && isValidRequestPath(path, false) ? historyFilePath(path) : null
  if (!isSessionId(req.params.id) || typeof skip !== 'string' || !/^\d{1,7}$/.test(skip) || (path !== undefined && filePath === null)) {
    res.status(400).json({ message: 'Invalid session ID, skip or path' })
    return
  }
  const root = await workspaceRootOf(req.params.id)
  if (!root) {
    res.status(404).json({ message: 'Session folder not found' })
    return
  }
  res.set('Cache-Control', 'no-store')
  res.json(await listHistory(root, { skip: Number(skip), path: filePath }))
})

/** 히스토리 API 공통: 세션 ID·rev(4~64자 hex) 꼴(400) → 기준 폴더(404). 응답을 보냈으면 null */
async function resolveHistoryRequest(req: Request, res: Response): Promise<string | null> {
  if (!isSessionId(req.params.id as string) || !REV_PATTERN.test(req.params.rev as string)) {
    res.status(400).json({ message: 'Invalid session ID or commit' })
    return null
  }
  const root = await workspaceRootOf(req.params.id as string)
  if (!root) res.status(404).json({ message: 'Session folder not found' })
  return root
}

/**
 * 커밋 하나 → { hash, shortHash, subject, body, authorName, authorEmail, authorDate, parents, files: [{ path, status, oldPath }], outsideCount, isTruncated }.
 * 파일은 cwd 아래만(첫 부모 대비). 없는 커밋·git 이 아님 404, git 실패 502
 */
app.get('/api/sessions/:id/history/:rev', async (req, res) => {
  const root = await resolveHistoryRequest(req, res)
  if (!root) return
  try {
    const detail = await commitDetail(root, req.params.rev)
    if (!detail) {
      res.status(404).json({ message: 'Commit not found' })
      return
    }
    res.set('Cache-Control', 'no-store')
    res.json(detail)
  } catch (error) {
    if (!(error instanceof VcsCommandError)) throw error
    res.status(502).json({ message: error.message })
  }
})

/** 커밋의 파일 하나 diff (?path= cwd 상대) → Changes diff 와 같은 꼴. 그 커밋의 파일 목록에 없으면 404 */
app.get('/api/sessions/:id/history/:rev/diff', async (req, res) => {
  const { path } = req.query
  if (typeof path !== 'string' || !isValidRequestPath(path, false)) {
    res.status(400).json({ message: 'Invalid path' })
    return
  }
  const root = await resolveHistoryRequest(req, res)
  if (!root) return
  try {
    const diff = await commitFileDiff(root, req.params.rev, path)
    if (!diff) {
      res.status(404).json({ message: 'Not a file in this commit' })
      return
    }
    res.set('Cache-Control', 'no-store')
    res.json(diff)
  } catch (error) {
    if (!(error instanceof VcsCommandError)) throw error
    res.status(502).json({ message: error.message })
  }
})

/** Claude Code 백그라운드 작업 ID 꼴 (실제는 b + 영문·숫자 8자) */
const SHELL_ID = /^[A-Za-z0-9_-]{1,64}$/
const DEFAULT_SHELL_LINES = 20
const MAX_SHELL_LINES = 200

/**
 * 백그라운드 shell 출력의 마지막 ?lines= 줄 (기본 20, 최대 200) → { lines, isTruncated, size }.
 * 파일 경로는 jsonl 에 적힌 그 shell 의 것만 쓰고, 그 세션의 Claude Code 임시 폴더 안인지 realpath 로 확인한다.
 * 이미 끝난 shell 도 jsonl 에 있으면 준다 (목록에서 막 빠진 것을 눌렀을 때)
 */
app.get('/api/sessions/:id/shells/:shellId/output', async (req, res) => {
  const { id: sessionId, shellId } = req.params
  const rawLines = req.query.lines
  const count = rawLines === undefined ? DEFAULT_SHELL_LINES : typeof rawLines === 'string' ? Number(rawLines) : NaN
  if (!isSessionId(sessionId) || !SHELL_ID.test(shellId) || !Number.isInteger(count) || count < 1) {
    res.status(400).json({ message: 'Invalid session ID, shell ID or lines (positive integer)' })
    return
  }
  const shell = (await findTranscriptAnalysis(sessionId))?.shellRecords.find((s) => s.id === shellId)
  const file = shell?.outputPath ? await resolveSessionTempFile(sessionId, shell.outputPath) : null
  // 확인한 뒤 읽기 전에 지워졌을 수도 있다
  const tail = file ? await readTail(file, Math.min(count, MAX_SHELL_LINES)).catch(() => null) : null
  if (!tail) {
    res.status(404).json({ message: 'Shell or output file not found' })
    return
  }
  res.json(tail)
})

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
/** 첨부 본문 = 파일 바이트 그대로. Content-Type 은 파일 형식이라 무엇이든 받는다 */
const attachmentBody = express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES })

/** 첨부 본문을 다 읽는다. 크기 초과(413)·읽기 오류는 body-parser 오류(status 포함)로 던진다 */
function readAttachmentBody(req: Request, res: Response): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    attachmentBody(req, res, (error?: unknown) =>
      error ? reject(error) : resolve(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)),
    )
  })
}

/**
 * 대화 첨부: 본문(파일 바이트 그대로, 20MB 까지)을 세션 scratchpad 의 attachments/ 에 새 파일로 저장한다 (?name= 파일 이름).
 * scratchpad 는 Claude Code 가 확인 창 없이 읽는 곳이라 응답 path 를 그대로 claude 에게 넘기면 된다. 근무 중인 웹 세션만
 */
app.post('/api/sessions/:id/attachments', async (req, res) => {
  const sessionId = req.params.id
  if (!isSessionId(sessionId)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(409).json({ message: 'Not an on-duty web session' })
    return
  }
  // Claude Code 가 세션을 시작할 때 만든다. 없으면 claude 가 확인 창 없이 읽는 곳이 아니므로 만들지 않는다
  const scratchpad = await findScratchpad(sessionId)
  if (!scratchpad) {
    res.status(409).json({ message: 'Session scratchpad not found' })
    return
  }
  let data: Buffer
  try {
    data = await readAttachmentBody(req, res)
  } catch (error) {
    const isTooLarge = (error as { status?: unknown }).status === 413
    res.status(isTooLarge ? 413 : 400).json({ message: isTooLarge ? 'File is over 20MB' : "Couldn't read the file" })
    return
  }
  const name = typeof req.query.name === 'string' ? req.query.name : ''
  res.json(await saveAttachment(scratchpad, name, data))
})

/** 음성 입력 whisper-server (config.json `voice` 가 있을 때만. voice.md) */
const whisper = makeWhisperServer(config.voice, join(dataDir(), 'logs'))
/** 받아쓰기·PC 목소리를 넘길 다른 PC 의 Pray (config `voice.remote`). 있으면 이 PC 의 whisper·TTS 를 쓰지 않는다 */
const voiceRemote = config.voiceRemote ? new VoiceRemote(config.voiceRemote) : null
if (voiceRemote) console.log(`음성은 ${voiceRemote.origin} 로 넘긴다`)

/** remote 모드에서 넘겨 온 요청(RELAY_HEADER)을 또 넘기지 않는다 — 서로·자기를 가리키는 설정이 끝없이 돌지 않게. 거절했으면 true */
function refuseRelayLoop(req: express.Request, res: express.Response): boolean {
  if (!voiceRemote || req.headers[RELAY_HEADER] === undefined) return false
  res.status(508).json({ message: 'Voice is relayed in a loop · Check voice.remote in config.json' })
  return true
}

/** 넘긴 요청의 결과를 화면에 보낸다. 화면이 이미 끊었으면(AbortError) 아무것도 보내지 않는다 */
async function sendRemoteReply(res: express.Response, reply: () => Promise<RemoteReply>): Promise<RemoteReply | null> {
  try {
    const result = await reply()
    res.set('Cache-Control', 'no-store')
    res.status(result.status).type(result.type).send(result.body)
    return result
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null
    if (!(error instanceof VoiceRemoteError)) console.error(`음성 넘기기 실패: ${error}`)
    res.status(502).json({ message: error instanceof VoiceRemoteError ? error.message : 'Voice request failed' })
    return null
  }
}

/** 화면이 요청을 끊으면 abort 되는 signal (넘긴 요청도 끊어 받는 쪽이 부분 자막·읽기를 건너뛰게) */
function closeSignal(res: express.Response): AbortSignal {
  const controller = new AbortController()
  res.on('close', () => {
    if (!res.writableFinished) controller.abort()
  })
  return controller.signal
}
/** 음성 본문 = wav 바이트 그대로 */
const voiceBody = express.raw({ type: () => true, limit: MAX_VOICE_BYTES })

/** 음성 입력을 쓸 수 있는지: config 에 voice 가 있고 exe·모델 파일이 있을 때 (화면이 마이크 버튼을 보일지 정한다) */
function isVoiceAvailable(): boolean {
  return config.voice !== null && existsSync(config.voice.whisperServer) && existsSync(config.voice.model)
}

/** PC 목소리(Supertonic 3) 모델 폴더·워커 (voice-pc.md). 받아쓰기 config 와 따로 — 모델을 받으면 쓸 수 있다 */
const ttsModel = new TtsModel(ttsModelDir(dataDir()))
const tts = makeTtsServer(ttsModel.dir)

app.get('/api/voice', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  if (refuseRelayLoop(req, res)) return
  if (voiceRemote) {
    res.json(await voiceRemote.status())
    return
  }
  res.json({ isAvailable: isVoiceAvailable(), tts: { ...ttsModel.status(), voices: TTS_VOICES, size: TTS_MODEL_BYTES } })
})

/** PC 목소리 모델 받기 시작 (Voice 탭 [Download]). 진행은 GET /api/voice 의 tts. 이미 받는 중·다 있으면 그대로 */
app.post('/api/voice/tts/download', (_req, res) => {
  if (voiceRemote) {
    res.status(409).json({ message: `Voice runs on ${voiceRemote.name}` })
    return
  }
  ttsModel.start()
  res.json(ttsModel.status())
})

/**
 * PC 목소리로 읽기: `{ text(300자까지), voice(F1~M5), speed(0.5~1.5) }` → audio/wav (22.05kHz mono 16bit).
 * 워커는 첫 요청 때 띄우고 10분 쉬면 끈다. 요청은 한 번에 하나씩 — 차례가 오기 전에 화면이 끊었으면(읽기 멈춤) 만들지 않는다
 */
app.post('/api/voice/tts', async (req, res) => {
  const request = parseTtsRequest(req.body)
  // 로그에는 글 길이만 남긴다 (답 글은 남기지 않는다)
  const body = req.body as { text?: unknown } | undefined
  const length = typeof body?.text === 'string' ? `${[...body.text].length}자` : '글 없음'
  if ('error' in request) {
    console.log(`PC 목소리 거절 400 (${length}): ${request.error}`)
    res.status(400).json({ message: request.error })
    return
  }
  if (refuseRelayLoop(req, res)) {
    console.log(`PC 목소리 거절 508 (${length}): 넘기기 고리`)
    return
  }
  if (voiceRemote) {
    const result = await sendRemoteReply(res, () => voiceRemote.synthesize(request, closeSignal(res)))
    if (!result) console.log(`PC 목소리 넘기기 ${res.headersSent ? `실패 ${res.statusCode}` : '건너뜀: 화면이 먼저 끊음'} (${length})`)
    else if (result.status >= 400) console.log(`PC 목소리 넘기기 실패 ${result.status} (${length})`)
    return
  }
  if (!ttsModel.isReady()) {
    console.log(`PC 목소리 거절 404 (${length}): 모델 없음`)
    res.status(404).json({ message: "PC voice isn't downloaded" })
    return
  }
  let isClosed = false
  res.on('close', () => {
    isClosed = true
  })
  const startedAt = Date.now()
  try {
    const wav = await tts.synthesize(request, () => isClosed)
    if (wav === null) {
      console.log(`PC 목소리 건너뜀 (${length}): 차례 전에 화면이 요청을 끊음`)
      return
    }
    console.log(`PC 목소리 ${length} → ${((wav.length - 44) / 44100).toFixed(1)}초, ${Date.now() - startedAt}ms`)
    res.set('Cache-Control', 'no-store')
    res.type('audio/wav').send(wav)
  } catch (error) {
    if (error instanceof TtsError) console.log(`PC 목소리 실패 502 (${length}, ${Date.now() - startedAt}ms): ${error.message}`)
    else console.error(`PC 목소리 실패 502 (${length}, ${Date.now() - startedAt}ms): ${error}`)
    res.status(502).json({ message: error instanceof TtsError ? error.message : "Couldn't make the PC voice" })
  }
})

/** 받아쓰기 힌트에 넣을 그 세션의 이름·역할·팀·파트. 모르면(목록에 없음·hq 를 못 읽음) 빈 칸 */
async function voiceContextOf(sessionId: string | null): Promise<VoiceContext> {
  const context: VoiceContext = { sessionName: null, position: null, teamName: null, partName: null }
  if (!sessionId) return context
  try {
    context.sessionName = listSessionNames()[sessionId] ?? null
    context.position = listPositions()[sessionId] ?? null
    const cwd = await sessionCwdOf(sessionId)
    const team = cwd ? teamOf(cwd, listTeams()) : null
    context.teamName = team?.name ?? null
    context.partName = (team && cwd ? partOfSession(sessionId, cwd, team) : null)?.name ?? null
    // 비서에게 가는 받아쓰기(앱 전체 Live)는 사람이 다른 세션·팀을 부르므로 근무 중 세션 이름·팀·역할을 더한다
    if (sessionId === readAssistant()?.sessionId) context.extraWords = await onDutyWordsFor(sessionId)
  } catch (error) {
    console.error(`음성 힌트용 세션 정보 읽기 실패: ${error}`)
  }
  return context
}

/** 근무 중 세션(호스트 목록 + 살아 있는 pid 기록, 생성순 아님)의 이름·팀·역할 낱말. 비서 자신은 뺀다 */
async function onDutyWordsFor(assistantId: string): Promise<string[]> {
  const cwds = new Map<string, string>()
  for (const s of await listLiveSessions()) cwds.set(s.sessionId, s.cwd)
  for (const s of host.sessions) cwds.set(s.sessionId, s.cwd)
  cwds.delete(assistantId)
  const names = listSessionNames()
  const positions = listPositions()
  const teams = listTeams()
  return onDutyVoiceWords(
    [...cwds].map(([id, cwd]) => ({ name: names[id] ?? null, position: positions[id] ?? null, teamName: (cwd ? teamOf(cwd, teams) : null)?.name ?? null })),
  )
}

/**
 * 받아쓰기: 본문 = 16kHz mono 16bit PCM wav (60초까지) → `{ text }` (빈 글일 수 있다). 힌트는 ?sessionId= 세션의 이름·역할·팀·파트 + 고정 낱말.
 * ?partial=1 = Live 부분 자막 (로그 없음, 끊긴 요청은 whisper 에 안 보냄). ?live=1 = Live 가 자동으로 보낼 말 (추임새도 버린다).
 * 사람 말이 없거나 지어낸 문구면 빈 글 (voiceFilter.ts)
 * whisper-server 는 첫 요청 때 띄우고, 요청은 한 번에 하나씩 보낸다
 */
app.post('/api/voice/transcribe', async (req, res) => {
  if (refuseRelayLoop(req, res)) return
  if (!voiceRemote && (!whisper || !isVoiceAvailable())) {
    res.status(404).json({ message: "Voice input isn't set up on this PC" })
    return
  }
  const sessionId = req.query.sessionId
  if (sessionId !== undefined && (typeof sessionId !== 'string' || !isSessionId(sessionId))) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  // 넘겨 온 받아쓰기(다른 PC 의 voice.remote)는 그 PC 가 만든 힌트를 준다 — 이 PC 세션 목록에는 그 PC 의 세션이 없다
  const givenPrompt = req.query.prompt
  if (givenPrompt !== undefined && (typeof givenPrompt !== 'string' || [...givenPrompt].length > MAX_PROMPT_CHARS)) {
    res.status(400).json({ message: 'Invalid prompt' })
    return
  }
  let wav: Buffer
  try {
    wav = await new Promise<Buffer>((resolve, reject) => {
      voiceBody(req, res, (error?: unknown) => (error ? reject(error) : resolve(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0))))
    })
  } catch (error) {
    const isTooLarge = (error as { status?: unknown }).status === 413
    res.status(isTooLarge ? 413 : 400).json({ message: isTooLarge ? `Recording is over ${MAX_VOICE_SECONDS} seconds` : "Couldn't read the recording" })
    return
  }
  const pcmBytes = wavPcmBytes(wav)
  if (pcmBytes === null) {
    res.status(400).json({ message: 'Recording must be a 16 kHz mono 16-bit WAV' })
    return
  }
  // 0.1초 미만이면 whisper 에 보내지 않는다 (지어낸 글만 나온다)
  if (pcmBytes < 3200) {
    res.json({ text: '' })
    return
  }
  // Live 부분 자막(?partial=1): 성공 로그를 남기지 않고(1초마다 온다), 차례가 오기 전에 화면이 끊었으면 whisper 에 보내지 않는다
  const isPartial = req.query.partial === '1'
  const isLive = req.query.live === '1'
  if (voiceRemote) {
    const prompt = buildVoicePrompt(await voiceContextOf(sessionId ?? null))
    const startedAt = Date.now()
    const reply = await sendRemoteReply(res, () => voiceRemote.transcribe(wav, prompt, { isPartial, isLive }, closeSignal(res)))
    if (reply?.status === 200 && !isPartial) console.log(`받아쓰기(${voiceRemote.name}) ${(pcmBytes / 32000).toFixed(1)}초, ${Date.now() - startedAt}ms`)
    return
  }
  let isClosed = false
  res.on('close', () => {
    isClosed = true
  })
  const prompt = givenPrompt !== undefined ? givenPrompt.replace(/\s+/g, ' ').trim() : buildVoicePrompt(await voiceContextOf(sessionId ?? null))
  if (!whisper) return // remote 모드가 아니면 맨 위에서 404 로 걸렀다 (타입 좁히기)
  try {
    const startedAt = Date.now()
    const seconds = pcmBytes / 32000
    const result = await transcribeSpeech(whisper, wav, { prompt, seconds, isLive: isLive && !isPartial, clean: cleanTranscript, isCancelled: isPartial ? () => isClosed : undefined })
    if (result === null) return
    if (!isPartial) console.log(`받아쓰기 ${seconds.toFixed(1)}초 → ${result.dropped ? `버림(${result.dropped})` : `${result.text.length}자`}, ${Date.now() - startedAt}ms`)
    res.json({ text: result.text })
  } catch (error) {
    if (!(error instanceof VoiceError)) console.error(`받아쓰기 실패: ${error}`)
    res.status(502).json({ message: error instanceof VoiceError ? error.message : 'Transcription failed' })
  }
})

/**
 * 세션 이름·역할 `{ name?, position?, gender? }`. 준 것만 바꾸고, 빈 글·null 이면 지운다 (이름은 자동 제목(ai-title)으로). 외부 세션에도 붙일 수 있다.
 * 이름이 옛 꼴 "[역할] 이름" 이면 나눠 역할도 바꾼다 (따로 준 역할이 있으면 그것이 이긴다).
 * gender(male|female)는 이름과 같이 올 때만 — 화면 이름 다시 뽑기가 준 이름을 그대로 저장할 때 그 성별로 남긴다 (그 밖의 값은 무시)
 */
app.patch('/api/sessions/:id', (req, res) => {
  const sessionId = req.params.id
  const { name, position, gender } = req.body as { name?: unknown; position?: unknown; gender?: unknown }
  const isNameGiven = name !== undefined
  const isPositionGiven = position !== undefined
  if (!isNameGiven && !isPositionGiven) {
    res.status(400).json({ message: 'name or position required (an empty string clears it)' })
    return
  }
  if (isNameGiven && name !== null && typeof name !== 'string') {
    res.status(400).json({ message: 'name must be a string (an empty string clears it)' })
    return
  }
  const parsedPosition = isPositionGiven ? parsePositionInput(position) : null
  if (parsedPosition === undefined) {
    res.status(400).json({ message: POSITION_FORMAT_MESSAGE })
    return
  }
  // 비서는 이름·역할이 늘 Amy · Assistant 다 (목록도 저장값 대신 이 값을 보인다)
  if (sessionId === readAssistant()?.sessionId) {
    res.status(409).json({ message: "The assistant's name and role can't be changed" })
    return
  }
  if (isNameGiven) {
    const label = nameAndPosition(name as string | null, parsedPosition)
    // 역할만 바뀌면 성별을 두고, 이름이 바뀌거나 지우면 성별도 지운다 (새 이름과 성별이 안 맞을 수 있어서)
    const oldName = listSessionNames()[sessionId]
    if (oldName !== undefined && (!label.name || givenNameOf(oldName) !== givenNameOf(label.name))) setGender(sessionId, null)
    setSessionName(sessionId, label.name)
    const namedGender = label.name ? parseGender(gender) : null
    if (namedGender) setGender(sessionId, namedGender)
    if (isPositionGiven || label.position) setPosition(sessionId, label.position)
  } else {
    setPosition(sessionId, parsedPosition)
  }
  res.json({})
  void broadcast()
})

/**
 * 도트 사무실 인물 고르기 `{ id, hair?, top? }` (색은 '#rrggbb' 또는 null = 기본색). 화면은 지시자에게만 연다.
 * `{ id: null }` 이면 "Auto": 지금 목록 기준으로 새로 배정한다 (목록에 없거나 아틀라스를 못 읽으면 기록을 지워 화면이 해시로 고른다)
 */
app.put('/api/sessions/:id/character', async (req, res) => {
  const character = parseCharacter(req.body)
  if (character === undefined) {
    res.status(400).json({ message: 'id (1–40 lowercase letters, digits or hyphens, or null) and hair/top (#rrggbb or null) required' })
    return
  }
  const sessionId = req.params.id
  // 비서는 늘 전용 인물이다 (dotLookOf). 저장해도 보이지 않아 받지 않는다
  if (sessionId === readAssistant()?.sessionId) {
    res.status(409).json({ message: "The assistant's character can't be changed" })
    return
  }
  if (character) setCharacter(sessionId, character)
  else {
    const session = (await snapshotPayload()).sessions.find((s) => s.id === sessionId)
    const auto = session ? await autoCharacterFor({ id: sessionId, gender: session.gender, teamId: session.teamId }) : null
    setCharacter(sessionId, auto)
  }
  res.json({})
  void broadcast()
})

/**
 * 세션 쉬게 하기(Rest)·되돌리기 `{ isResting }`. 화면 표시 상태만 idle 로 바꾸고(rest.ts) claude 에는 아무것도 보내지 않는다 — 외부 세션도 된다.
 * 시각은 세션 목록을 기다리기 전에 잡는다 — 그 사이 시작된 차례는 쉬게 한 뒤의 새 차례라 저절로 풀린다
 */
app.put('/api/sessions/:id/rest', async (req, res) => {
  const sessionId = req.params.id
  const isRestRequested = (req.body as { isResting?: unknown } | undefined)?.isResting
  if (!isSessionId(sessionId)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  if (typeof isRestRequested !== 'boolean') {
    res.status(400).json({ message: 'isResting must be true or false' })
    return
  }
  const now = new Date().toISOString()
  const { sessions } = await snapshotPayload()
  const session = sessions.find((s) => s.id === sessionId)
  if (!session) {
    res.status(404).json({ message: 'Session not found' })
    return
  }
  const conflict = restConflict(session, isRestRequested)
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  setRestedAt(sessionId, isRestRequested ? now : null, new Set(sessions.map((s) => s.id)))
  res.json({})
  void broadcast()
})

/** 대화 마크의 key = 말풍선의 data-jump-key (메시지 ID: jsonl uuid 등) */
const CHAT_MARK_KEY = /^[A-Za-z0-9_.:-]{1,128}$/

/** 마크 경로의 세션 ID·key 꼴. 틀리면 400 을 보내고 false */
function isValidMarkRequest(req: Request, res: Response, hasKey: boolean): boolean {
  if (!isSessionId(req.params.id as string)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return false
  }
  if (hasKey && !CHAT_MARK_KEY.test(req.params.key as string)) {
    res.status(400).json({ message: 'Mark key must be 1–128 letters, digits or _ . : -' })
    return false
  }
  return true
}

/**
 * 대화 탭 말풍선 마크 (hq.json chatMarks). 세션 목록·SSE 에는 싣지 않고 대화 탭이 열 때 받는다. 근무·휴식·퇴근·외부 세션 모두 된다.
 * 응답 marks 는 마크한 순서 그대로 (대화 순서는 화면이 정한다)
 */
app.get('/api/sessions/:id/marks', (req, res) => {
  if (!isValidMarkRequest(req, res, false)) return
  res.set('Cache-Control', 'no-store').json({ marks: listChatMarks(req.params.id) })
})

/** 마크 더하기. 이미 있으면 그대로 */
app.put('/api/sessions/:id/marks/:key', (req, res) => {
  if (!isValidMarkRequest(req, res, true)) return
  res.json({ marks: addChatMark(req.params.id, req.params.key) })
})

/** 마크 지우기. 없어도 성공 */
app.delete('/api/sessions/:id/marks/:key', (req, res) => {
  if (!isValidMarkRequest(req, res, true)) return
  res.json({ marks: removeChatMark(req.params.id, req.params.key) })
})

/** 지운 것으로 표시할 수 있는 claude.ai Artifact 주소 (화면 artifacts.ts·messages.ts 의 주소 꼴 전체) */
const ARTIFACT_PAGE_URL = /^https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]{1,128}$/

/** body 의 url 이 Artifact 주소면 그 글, 아니면 400 을 보내고 null */
function artifactUrlOf(req: Request, res: Response): string | null {
  const url = (req.body as { url?: unknown } | undefined)?.url
  if (typeof url === 'string' && ARTIFACT_PAGE_URL.test(url)) return url
  res.status(400).json({ message: 'Invalid artifact URL' })
  return null
}

/**
 * 사람이 Pray 에서 "지운 것" 으로 표시한 Artifact (hq.json deletedArtifacts). claude.ai 의 것은 건드리지 않는다.
 * 모든 세션에 걸리고 SSE 에는 싣지 않는다 — 대화 탭이 열 때 받는다. 응답 deleted 는 표시한 순서
 */
app.get('/api/artifacts/deleted', (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ deleted: listDeletedArtifacts() })
})

/** 표시하기 `{ url }`. 이미 있으면 그대로 */
app.put('/api/artifacts/deleted', (req, res) => {
  const url = artifactUrlOf(req, res)
  if (url) res.json({ deleted: markArtifactDeleted(url) })
})

/** 표시 지우기 `{ url }`. 없어도 성공 */
app.delete('/api/artifacts/deleted', (req, res) => {
  const url = artifactUrlOf(req, res)
  if (url) res.json({ deleted: unmarkArtifactDeleted(url) })
})

/**
 * 웹 세션 끝내기 (화면 종료 버튼, Hand over 로 바뀌는 옛 지시자). 호스트가 기록을 정리됨(dismissed) 퇴근으로 옮긴다.
 * 호스트 연결이 없어 못 보냈으면 false
 */
function endWebSession(sessionId: string): boolean {
  return host.send({ type: 'kill', sessionId })
}

/** 웹 세션 종료 */
app.delete('/api/sessions/:id', (req, res) => {
  endWebSession(req.params.id)
  res.json({})
})

/**
 * 퇴근한 웹 세션 다시 출근: 호스트가 퇴근 기록의 cwd·extraArgs 그대로 --resume 한다.
 * 팀장·파트장(--mcp-config 가 있는 것)은 지금도 그 팀·파트의 지시자일 때만 — 옛 팀장이 팀장 도구를 들고 돌아오지 않게
 */
app.post('/api/sessions/:id/resume', resumeRoute)
async function resumeRoute(req: Request<{ id: string }>, res: Response): Promise<void> {
  const sessionId = req.params.id
  const record = listOffDuty().find((r) => r.sessionId === sessionId)
  if (!record) {
    res.status(404).json({ message: 'No off-duty record' })
    return
  }
  const { sessions } = await snapshotPayload()
  if (sessions.some((s) => s.id === sessionId && s.isAlive)) {
    res.status(409).json({ message: 'Already on duty' })
    return
  }
  if (!existsSync(record.cwd)) {
    res.status(409).json({ message: `Folder not found: ${record.cwd}` })
    return
  }
  if (!host.isReachable) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  const isCommander = record.extraArgs?.includes('--mcp-config') ?? false
  const teams = listTeams()
  const isStillCommander = teams.some(
    (t) => t.leadSessionId === sessionId || t.parts.some((p) => p.leadSessionId === sessionId),
  )
  // 비서도 --mcp-config 가 있다. 지금 비서면 다시 출근할 수 있고, Hand over 로 바뀐 옛 비서는 안 된다 (토큰이 바뀌어 도구가 없다)
  const isAssistantNow = readAssistant()?.sessionId === sessionId
  if (!isAssistantNow && record.extraArgs?.some((arg) => arg.includes('PRAY_ASSISTANT_TOKEN'))) {
    res.status(409).json({ message: "Can't clock in: the assistant was handed over" })
    return
  }
  if (isCommander && !isStillCommander && !isAssistantNow) {
    res.status(409).json({ message: "Can't clock in: the lead has changed" })
    return
  }
  if (!host.send({ type: 'resume', sessionId })) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  res.json({})
}

/** 퇴근 기록을 지운다 (목록에서 빠짐). 호스트가 그 세션 이름도 같이 지운다 */
app.delete('/api/sessions/:id/off-duty', (req, res) => {
  if (!listOffDuty().some((r) => r.sessionId === req.params.id)) {
    res.status(404).json({ message: 'No off-duty record' })
    return
  }
  if (!host.send({ type: 'forget', sessionId: req.params.id })) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  res.json({})
})

app.post('/api/sessions/:id/input', (req, res) => {
  const { data, isTerminal } = req.body as { data?: string; isTerminal?: unknown }
  if (typeof data !== 'string') {
    res.status(400).end()
    return
  }
  // 인계 중에는 대화 입력 상자의 보내기를 막는다. 터미널 탭 키는 통과 — 긴 인계 글이 입력창에 걸렸을 때 Enter 를 칠 탈출구라서
  if (isTerminal !== true && activeHandover(req.params.id)) {
    res.status(409).json({ message: HANDOVER_BLOCK_MESSAGE })
    return
  }
  // 대기 메시지 취소가 입력칸을 다루는 동안 다른 키가 끼면 꺼낸 글·다시 넣는 글과 섞인다
  if (unqueues.has(req.params.id)) {
    res.status(409).json({ message: 'Cancelling a queued message' })
    return
  }
  // 예약 보내기가 글을 쓰고 Enter 를 기다리는 동안 대화 입력 상자의 글이 끼면 한 글로 합쳐진다. 터미널 탭 키는 통과 (인계 중과 같은 탈출구)
  if (isTerminal !== true && scheduledSender.isTyping(req.params.id)) {
    res.status(409).json({ message: SCHEDULED_TYPING_MESSAGE })
    return
  }
  lastInputAt.set(req.params.id, Date.now())
  host.send({ type: 'input', sessionId: req.params.id, data })
  res.json({})
  if (isTerminal !== true && shellCommands.onInput(req.params.id, data)) startShellTurn(req.params.id)
  // 터미널 탭의 Esc 로 멈춘 차례에도 Stop 훅이 오지 않는다. 멈추지 않는 Esc(목록 닫기 등)면 계속 busy 라 working 그대로다
  const state = hookStates.get(req.params.id)
  if (isTerminal === true && data === ESC_KEY && state?.status === 'working') void watchShellTurn(req.params.id, state.workingSince)
})

/** 셸 명령을 보낸 뒤 pid 기록을 보기 시작하기까지 (실측으로 1초 안에 busy 가 된다) 와 보는 간격 */
const SHELL_WATCH_MS = 2_000

/** 셸 모드 명령은 UserPromptSubmit 훅이 오지 않아 서버가 새 차례로 만든다 (작업 중 표시·[Stop]·모델 변경 막기가 보통 차례와 같게) */
function startShellTurn(sessionId: string): void {
  const session = host.sessions.find((s) => s.sessionId === sessionId)
  const previous = hookStates.get(sessionId)
  const next = session && applyShellStarted(previous, session.cwd)
  if (!next || next === previous) return
  hookStates.set(sessionId, next)
  endRest(sessionId)
  void broadcast()
  setTimeout(() => void watchShellTurn(sessionId, next.workingSince), SHELL_WATCH_MS)
}

/**
 * 셸 차례와 터미널 탭에서 Esc 를 누른 차례의 끝을 pid 기록으로도 본다: 터미널 탭의 Esc 나 설정 `respondToBashCommands: false` 에서는 Stop 이 오지 않아 working 으로 남는다.
 * 아직 그 차례가 working 인데 Claude Code 가 쉬고 있으면 my-turn 으로 돌린다. 기록에 상태가 없는 옛 Claude Code 는 그만둔다. 요청 밖이라 던지지 않는다
 */
async function watchShellTurn(sessionId: string, turnStartedAt: string | null): Promise<void> {
  try {
    while (host.sessions.some((s) => s.sessionId === sessionId)) {
      const activity = (await findLiveSession(sessionId))?.activity
      const state = hookStates.get(sessionId)
      if (!activity || state?.status !== 'working' || state.workingSince !== turnStartedAt) return
      if (activity.status === 'idle' || activity.status === 'shell') {
        const next = applyInterrupted(state, turnStartedAt)
        if (next) hookStates.set(sessionId, next)
        void broadcast()
        return
      }
      await sleep(SHELL_WATCH_MS)
    }
  } catch (error) {
    console.error(`셸 차례 보기 실패 (${sessionId.slice(0, 8)}): ${error}`)
  }
}

/** 빈 입력칸의 ↑: 사람이 친 대기 메시지를 전부 입력칸에 꺼낸다 (Esc·Ctrl+C 는 작업 중인 차례를 멈추므로 쓰지 않는다) */
const UP_KEY = '\x1b[A'
/** ↑ 뒤 꺼냄 알림을 기다리는 시간. 안 오면(이미 받아서 꺼낼 게 없었거나 mod 가 안 붙음) jsonl 로만 판정한다 */
const UNQUEUE_POP_TIMEOUT_MS = 3_000
/** 다시 넣기까지 전체 시간. 넘으면 실패로 끝내고 진행 상태를 비운다 */
const UNQUEUE_TIMEOUT_MS = 10_000
/** 진행이 끝난 뒤 jsonl 에 꺼냄·받아들임이 적히기를 기다리는 시간 */
const UNQUEUE_RECORD_TIMEOUT_MS = 3_000
const UNQUEUE_POLL_MS = 100

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * 대기 중인 마지막 메시지 취소. body { text } = 화면의 마지막 "대기 중" 말풍선 글 (jsonl 의 마지막 대기 글과 같아야 한다).
 * pty 에 ↑ 를 보내 대기 글을 전부 입력칸에 꺼내고, mod 의 입력칸 알림에 답해 마지막 것만 빼고 하나씩 다시 넣는다 (unqueue.ts).
 * 끝나면 { outcome: cancelled·accepted·stuck·failed }. 진행 중에는 그 세션의 /input 을 409 로 막는다
 */
app.post('/api/sessions/:id/queue/cancel-last', async (req, res) => {
  const sessionId = req.params.id
  const { text } = (req.body ?? {}) as { text?: unknown }
  if (typeof text !== 'string' || !text) {
    res.status(400).json({ message: 'text required' })
    return
  }
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not a web session' })
    return
  }
  if (hookStates.get(sessionId)?.status !== 'working' || heldQuestions.has(sessionId)) {
    res.status(409).json({ message: 'Can only cancel while claude is working' })
    return
  }
  const { prompts: queued, end } = (await queuedOf(sessionId)) ?? { prompts: [], end: 0 }
  // 위 await 사이에 다른 취소가 시작됐을 수 있어 여기서 본다
  if (unqueues.has(sessionId)) {
    res.status(409).json({ message: 'Already cancelling' })
    return
  }
  // 중지 중에 ↑ 가 들어가면 멈춘 뒤의 입력칸에서 이전 입력 기록을 불러온다
  if (interrupts.has(sessionId)) {
    res.status(409).json({ message: 'Stopping' })
    return
  }
  // 입력칸에 명령 글이 있으면 ↑ 가 대기열을 꺼내지 않는다
  if (btwTyping.has(sessionId)) {
    res.status(409).json({ message: 'Sending a side question' })
    return
  }
  if (scheduledSender.isTyping(sessionId)) {
    res.status(409).json({ message: SCHEDULED_TYPING_MESSAGE })
    return
  }
  // 지금 보내기를 기다리는 동안 ↑ 가 들어가면 대기열이 이미 비어 이전 입력 기록을 불러올 수 있다
  if (sendNows.has(sessionId)) {
    res.status(409).json({ message: 'Sending queued messages now' })
    return
  }
  const shown = queued.map((item) => shellCommands.restore(sessionId, item.text))
  if (shown.at(-1) !== text) {
    res.status(409).json({ message: 'Not the last queued message (claude may have received it)' })
    return
  }
  // ↑ 는 같은 모드의 것만 꺼내고, 다시 넣으면 셸 명령이 보통 글로 간다 (실측)
  if (queued.length > 1 && queued.some((item, index) => shown[index] !== item.text)) {
    res.status(409).json({ message: "Can't cancel while a shell command is queued with other messages" })
    return
  }
  const progress: UnqueueProgress = { queued: queued.map((item) => item.raw), step: { kind: 'popping' } }
  const target = progress.queued.at(-1)!
  unqueues.set(sessionId, progress)
  try {
    if (!host.send({ type: 'input', sessionId, data: UP_KEY })) {
      res.status(503).json({ message: 'Not connected to session host' })
      return
    }
    const startedAt = Date.now()
    while (unqueues.get(sessionId) === progress) {
      const { kind } = progress.step
      const elapsed = Date.now() - startedAt
      if (kind === 'done' || kind === 'stuck' || elapsed >= UNQUEUE_TIMEOUT_MS) break
      if (kind === 'popping' && elapsed >= UNQUEUE_POP_TIMEOUT_MS) break
      await sleep(UNQUEUE_POLL_MS)
    }
    // 여기서 비워야 늦게 온 알림이 Enter 를 보내지 않는다
    if (unqueues.get(sessionId) === progress) unqueues.delete(sessionId)
    const step = progress.step
    let judgement: QueueJudgement = 'unknown'
    const deadline = Date.now() + UNQUEUE_RECORD_TIMEOUT_MS
    while (step.kind !== 'stuck') {
      judgement = judgeQueue((await findTranscriptFrom(sessionId, end)) ?? '', 0, target)
      if (judgement !== 'unknown' || Date.now() >= deadline) break
      await sleep(UNQUEUE_POLL_MS)
    }
    res.json({ outcome: decideOutcome(step, judgement) })
  } finally {
    if (unqueues.get(sessionId) === progress) unqueues.delete(sessionId)
  }
})

/** 중지 키. Claude Code CLI 에서 작업 중에 누르는 Esc 와 같다. Ctrl+C 는 두 번 들어가면 claude 가 종료돼 쓰지 않는다 */
const ESC_KEY = '\x1b'
/** Esc 뒤 jsonl 에 중지가 적히기를 기다리는 시간 (실측은 0.1초 안). 안 적히면 응답 전 중지였는지로 가린다 (interrupt.ts) */
const INTERRUPT_RECORD_TIMEOUT_MS = 3_000
const INTERRUPT_POLL_MS = 100
/** 중지·거절 판정에 읽는 jsonl 끝부분. 전체를 읽으면 512MB 를 넘는 세션에서 실패해 늘 unknown 이고 working 이 남는다 */
const INTERRUPT_TAIL_BYTES = 16 * 1024 * 1024

/** Esc 를 보내기 전 jsonl 끝부분의 시작 바이트. 뒤에 다시 읽을 때도 같은 자리부터 읽어야 줄 번호가 맞는다 */
async function interruptTailStart(sessionId: string): Promise<number> {
  return Math.max(0, ((await findTranscriptFile(sessionId))?.size ?? 0) - INTERRUPT_TAIL_BYTES)
}

/**
 * 대기 중인 사람 쪽 글과, 그 뒤 결말을 읽기 시작할 바이트 (마지막 줄이 쓰다 만 줄이면 그 줄의 처음). jsonl 이 없거나 비었거나 못 읽으면 null.
 * 대기 글은 끝부분 밖에 있을 수 있어 대화 API 와 같은 해석 캐시로 본다 (큰 파일도 덧붙은 것만 읽는다)
 */
async function queuedOf(sessionId: string): Promise<{ prompts: QueuedPrompt[]; end: number } | null> {
  const file = await findTranscriptFile(sessionId)
  return file && file.size > 0 ? transcriptMessages.queued(file.path, file.size, file.mtimeMs) : null
}

/**
 * 작업 중인 claude 를 멈춘다 (pty 에 Esc 하나). 근무 중인 웹 세션이 working 이고 승인 대기·질문 중·대기 메시지 취소 중이 아닐 때만
 * (승인 대기·질문에서 Esc 는 도구 거부·질문 거절이다). Claude Code 는 중지에 Stop 훅을 보내지 않으므로 jsonl 로 결말을 보고
 * 멈췄으면(stopped·restored) 서버가 상태를 my-turn 으로 돌린다. 팀원이면 running task 를 실패로 끝낸다.
 * 응답 전에 멈춰 보낸 글이 Claude Code 입력칸에 돌아오면 mod 의 입력칸 알림에 답해 그 입력칸을 비우고, 비운 것이 확인되면 그 글을 text 로 준다
 * (화면이 웹 입력칸에 넣는다. 안 비우면 다음에 보내는 글과 이어 붙는다).
 * 끝나면 { outcome: stopped·continued·restored·unknown, text? } (interrupt.ts). 화면은 /input 으로 Esc 를 직접 보내지 않는다
 */
app.post('/api/sessions/:id/interrupt', (req, res) => interruptRoute(req, res))
/** keepsScreenMode: 비서의 PC 조작만 멈추고 모드는 남긴다 (전체보기의 Interrupt) */
async function interruptRoute(req: Request<{ id: string }>, res: Response, keepsScreenMode = false): Promise<void> {
  const sessionId = req.params.id
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not a web session' })
    return
  }
  // 비서의 [Stop] 은 비서가 하던 PC 조작도 멈추고 모드도 끈다 (중지를 받을 수 없는 때라도)
  if (sessionId === screenControlSessionId) {
    if (keepsScreenMode) screenControl.stopKeepingMode()
    else screenControl.stop('user')
  }
  const conflict = interrupts.has(sessionId) ? 'Already stopping' : interruptConflict(sessionId)
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  const box: InterruptBox = { restoredText: null, isCleared: false }
  interrupts.set(sessionId, box)
  try {
    const tailStart = await interruptTailStart(sessionId)
    const jsonl = (await findTranscriptFrom(sessionId, tailStart)) ?? ''
    // 위 await 사이에 차례가 끝났거나 질문·대기 취소가 시작됐을 수 있어 다시 본다
    const lateConflict = interruptConflict(sessionId)
    if (lateConflict) {
      res.status(409).json({ message: lateConflict })
      return
    }
    const turnStartedAt = hookStates.get(sessionId)?.workingSince ?? null
    // 마지막 조각이 쓰다 만 줄이면 그 줄부터 본다
    const fromLine = jsonl.split('\n').length - 1
    const wasAwaitingFirstResponse = isAwaitingFirstResponse(jsonl)
    if (!host.send({ type: 'input', sessionId, data: ESC_KEY })) {
      res.status(503).json({ message: 'Not connected to session host' })
      return
    }
    let judgement: InterruptJudgement = 'unknown'
    const deadline = Date.now() + INTERRUPT_RECORD_TIMEOUT_MS
    // 돌아온 글을 비웠으면 jsonl 에 남을 것이 없어 기다리지 않는다
    while (!box.isCleared) {
      judgement = judgeInterrupt((await findTranscriptFrom(sessionId, tailStart)) ?? '', fromLine)
      if (judgement !== 'unknown' || Date.now() >= deadline) break
      await sleep(INTERRUPT_POLL_MS)
    }
    // 여기서 비워야 늦게 온 알림에 비우라고 답하지 않는다
    interrupts.delete(sessionId)
    const outcome = decideInterrupt(judgement, wasAwaitingFirstResponse, box.isCleared)
    // 대기 메시지로 이어서 일해도(continued) 지시받은 일은 멈췄다. 기록이 없으면(unknown) 멈췄는지 몰라 그대로 둔다
    if (outcome !== 'unknown') tasks.markInterrupted(sessionId)
    if (outcome === 'stopped' || outcome === 'restored') {
      const next = applyInterrupted(hookStates.get(sessionId), turnStartedAt)
      if (next) hookStates.set(sessionId, next)
    }
    // 비운 것이 확인된 글만 준다 (비우지 못했으면 아직 Claude Code 입력칸에 있어 화면에 넣으면 두 곳에 있게 된다)
    const restoredText = box.isCleared && box.restoredText !== null ? shellCommands.restore(sessionId, box.restoredText) : null
    res.json(restoredText !== null ? { outcome, text: restoredText } : { outcome })
    void broadcast()
    // 화면 입력칸으로 넘긴 글은 대화에서도 뺀다 (응답을 늦추지 않게 응답 뒤에). 중지 줄이 남은 것(stopped 등)은 claude 가 받은 글이라 둔다
    if (restoredText !== null && outcome === 'restored') void hideRestoredPrompt(sessionId, restoredText)
  } finally {
    interrupts.delete(sessionId)
  }
}

/** 돌아온 글의 jsonl 줄을 기다리는 시간. 보통 보낼 때 이미 적혀 있지만 보낸 직후(0.1초 안) 중지하면 아직 없을 수 있다 */
const RESTORED_PROMPT_TIMEOUT_MS = 1_000

/**
 * 응답 전 중지로 화면 입력칸에 넘긴 글(text)의 jsonl 줄을 찾아(restoredPromptId) 대화에서 빼고 화면이 대화를 다시 받게 알린다.
 * 그 사이 다시 보냈으면(working) 그 줄이 다시 보낸 글일 수 있어 그만둔다. 요청 처리 밖이라 던지지 않는다
 */
async function hideRestoredPrompt(sessionId: string, text: string): Promise<void> {
  try {
    const deadline = Date.now() + RESTORED_PROMPT_TIMEOUT_MS
    const tailStart = await interruptTailStart(sessionId)
    while (hookStates.get(sessionId)?.status !== 'working' && host.sessions.some((s) => s.sessionId === sessionId)) {
      const uuid = restoredPromptId((await findTranscriptFrom(sessionId, tailStart)) ?? '', text)
      if (uuid) {
        const ids = restoredPrompts.get(sessionId) ?? new Set<string>()
        restoredPrompts.set(sessionId, ids.add(uuid))
        for (const res of subscribers) sendSse(res, 'transcript', { sessionId })
        return
      }
      if (Date.now() >= deadline) return
      await sleep(INTERRUPT_POLL_MS)
    }
  } catch (error) {
    console.error(`되돌린 글 가리기 실패 (${sessionId.slice(0, 8)}): ${error}`)
  }
}

/** 중지할 수 없는 이유 (409 문구). 없으면 null. 진행 중인 중지(interrupts)는 부르는 쪽이 본다 (중지 도중의 재확인에는 자기 자신이 들어 있다) */
function interruptConflict(sessionId: string): string | null {
  const status = hookStates.get(sessionId)?.status
  if (heldQuestions.has(sessionId) || status === 'needs-approval') return "Can't stop while it needs approval or is asking a question (Esc would reject the tool or question)"
  if (status !== 'working') return 'Can only stop while claude is working'
  if (unqueues.has(sessionId)) return 'Cancelling a queued message'
  if (btwTyping.has(sessionId)) return 'Sending a side question'
  if (scheduledSender.isTyping(sessionId)) return SCHEDULED_TYPING_MESSAGE
  return null
}

/** 지금 보내기 뒤 jsonl 에 받아들임이 적히기를 기다리는 시간 (실측 0~0.8초) */
const SEND_NOW_RECORD_TIMEOUT_MS = 3_000
/** 대기 글이 jsonl 에 아직 없을 때 기다리는 시간 (화면이 Enter 를 보낸 바로 뒤 지금 보내기를 부를 때) */
const SEND_NOW_QUEUE_WAIT_MS = 1_000
const SEND_NOW_POLL_MS = 100
/** 지금 보내기가 진행 중인 세션 (키를 보내고 jsonl 결말을 기다리는 동안. 대기 취소의 ↑ 가 섞이지 않게) */
const sendNows = new Set<string>()

/**
 * 대기 메시지 지금 보내기 (CLI 의 Ctrl+X Ctrl+S, sendNow.ts). 근무 중인 웹 세션이 working 이고 사람이 친 대기 메시지가 있을 때만
 * pty 에 Ctrl+X Ctrl+S 를 보낸다 — claude 는 도는 Bash 를 백그라운드로 넘기거나 쓰던 응답을 잘라 대기 메시지를 전부 바로 받는다.
 * 차례를 멈추지 않으므로 상태는 고치지 않는다 (다음 훅이 평소대로). 끝나면 { outcome: sent·unknown }
 */
app.post('/api/sessions/:id/send-now', async (req, res) => {
  const sessionId = req.params.id
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not a web session' })
    return
  }
  const conflict = sendNows.has(sessionId) ? 'Already sending now' : sendNowConflict(sessionId)
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  sendNows.add(sessionId)
  try {
    // 화면이 Enter 바로 뒤에 부르면 enqueue 줄이 아직 없을 수 있어 잠깐 기다린다
    let queued = await queuedOf(sessionId)
    const queueDeadline = Date.now() + SEND_NOW_QUEUE_WAIT_MS
    while (!queued?.prompts.length && Date.now() < queueDeadline) {
      await sleep(SEND_NOW_POLL_MS)
      queued = await queuedOf(sessionId)
    }
    // 위 await 사이에 차례가 끝났거나 승인·질문·대기 취소가 시작됐을 수 있어 다시 본다
    const lateConflict = sendNowConflict(sessionId) ?? (!queued?.prompts.length ? 'Nothing queued (claude may have taken it already)' : null)
    if (lateConflict) {
      res.status(409).json({ message: lateConflict })
      return
    }
    const end = queued?.end ?? 0
    if (!host.send({ type: 'input', sessionId, data: SEND_NOW_KEYS })) {
      res.status(503).json({ message: 'Not connected to session host' })
      return
    }
    let judgement: SendNowJudgement = 'unknown'
    const deadline = Date.now() + SEND_NOW_RECORD_TIMEOUT_MS
    while (true) {
      judgement = judgeSendNow((await findTranscriptFrom(sessionId, end)) ?? '', 0)
      if (judgement !== 'unknown' || Date.now() >= deadline) break
      await sleep(SEND_NOW_POLL_MS)
    }
    res.json({ outcome: judgement })
  } finally {
    sendNows.delete(sessionId)
  }
})

/** 지금 보낼 수 없는 이유 (409 문구). 없으면 null. 승인·질문 화면에 Ctrl+X Ctrl+S 가 무엇을 하는지는 재지 않아 막는다 */
function sendNowConflict(sessionId: string): string | null {
  if (activeHandover(sessionId)) return HANDOVER_BLOCK_MESSAGE
  const status = hookStates.get(sessionId)?.status
  if (heldQuestions.has(sessionId) || status === 'needs-approval') return "Can't send now while claude needs approval or is asking a question"
  if (status !== 'working') return 'Can only send now while claude is working'
  if (unqueues.has(sessionId)) return 'Cancelling a queued message'
  if (interrupts.has(sessionId)) return 'Stopping'
  if (btwTyping.has(sessionId)) return 'Sending a side question'
  if (scheduledSender.isTyping(sessionId)) return SCHEDULED_TYPING_MESSAGE
  return null
}

/** mod 가 실행하는 slash command (mod/hooks/register.ts 의 BTW_COMMAND) */
const BTW_COMMAND = 'pray-btw'
/** 명령 글을 쓰고 Enter 까지 (화면 대화 탭의 SUBMIT_ENTER_DELAY_MS 와 같다 — 이어 보내면 \r 이 줄바꿈이 된다) */
const BTW_ENTER_DELAY_MS = 300

/** 문답이 바뀌었다고 화면에 알린다. 화면은 그 세션 목록을 다시 받는다 */
function broadcastBtw(sessionId: string): void {
  for (const res of subscribers) sendSse(res, 'btw', { sessionId })
}

/** 그 세션의 문답과 시간 초과 타이머를 지운다 (exit·지우기). 지운 것이 있으면 true */
function clearBtw(sessionId: string): boolean {
  for (const [requestId, entry] of btwTimers) {
    if (entry.sessionId !== sessionId) continue
    clearTimeout(entry.timer)
    btwTimers.delete(requestId)
  }
  return btw.clear(sessionId)
}

/** 곁가지 질문을 보낼 수 없는 이유 (409 문구). 키를 pty 에 쓰므로 승인·질문 화면이나 입력칸을 다루는 동안은 막는다 */
function btwConflict(sessionId: string): string | null {
  if (activeHandover(sessionId)) return HANDOVER_BLOCK_MESSAGE
  if (heldQuestions.has(sessionId) || hookStates.get(sessionId)?.status === 'needs-approval') {
    return "Can't ask while claude needs approval or is asking a question"
  }
  if (unqueues.has(sessionId)) return "Can't ask while cancelling a queued message"
  if (interrupts.has(sessionId)) return "Can't ask while stopping"
  if (btwTyping.has(sessionId) || btw.hasPending(sessionId)) return 'Still answering the last side question'
  if (scheduledSender.isTyping(sessionId)) return "Can't ask while sending a scheduled message"
  return null
}

/**
 * 곁가지 질문 `{ question }` (Claude Code /btw 와 같은 일. btw.ts). 근무 중인 웹 세션만. 작업 중에도 된다 — 명령이 immediate 라 차례를 멈추지 않는다.
 * pty 에 `/pray-btw <요청 ID>` 를 쓰고 300ms 뒤 Enter 를 보낸 다음 `{ requestId }` 로 답한다 (화면이 Enter 까지 기다려 다음 보내기와 섞이지 않게).
 * 답은 mod 가 `POST /api/hook/btw/:requestId` 로 보내고, BTW_TIMEOUT_MS 안에 안 오면 실패로 끝낸다. 바뀔 때마다 SSE `btw { sessionId }`
 */
app.post('/api/sessions/:id/btw', async (req, res) => {
  const sessionId = req.params.id
  const question = parseBtwQuestion(((req.body ?? {}) as { question?: unknown }).question)
  if (question === null) {
    res.status(400).json({ message: 'Question must be 1 to 4000 characters' })
    return
  }
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not an on-duty web session' })
    return
  }
  const conflict = btwConflict(sessionId)
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  const requestId = randomUUID()
  btw.ask(sessionId, requestId, question)
  if (!host.send({ type: 'input', sessionId, data: `/${BTW_COMMAND} ${requestId}` })) {
    btw.remove(sessionId, requestId)
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  const timer = setTimeout(() => {
    btwTimers.delete(requestId)
    if (btw.settle(sessionId, requestId, { isAnswered: false, message: BTW_TIMEOUT_MESSAGE })) broadcastBtw(sessionId)
  }, BTW_TIMEOUT_MS)
  btwTimers.set(requestId, { sessionId, timer })
  broadcastBtw(sessionId)
  await sleep(BTW_ENTER_DELAY_MS)
  host.send({ type: 'input', sessionId, data: '\r' })
  res.json({ requestId })
})

/** 그 세션의 곁가지 문답 (오래된 것 먼저) */
app.get('/api/sessions/:id/btw', (req, res) => {
  res.json({ items: btw.list(req.params.id) })
})

/** 그 세션의 곁가지 문답을 지운다. 답을 기다리던 것도 지워 늦게 온 답은 버려진다 */
app.delete('/api/sessions/:id/btw', (req, res) => {
  if (clearBtw(req.params.id)) broadcastBtw(req.params.id)
  res.json({})
})

/**
 * 근무 중인 웹 세션의 모델·effort 바꾸기 `{ model, effort }` (model = haiku·sonnet·opus·fable, effort = low…max 또는 null = 사용자 전역 설정).
 * 세션 안에서 /model·/effort 를 보내면 사용자 전역 설정(~/.claude/settings.json)의 기본값까지 바뀌어서, 호스트가 hq 기록의 extraArgs 를
 * 바꿔 claude 를 --resume 으로 다시 띄운다 (restart-session). 지금 기록 값과 같으면 아무것도 안 하고 { isRestarted: false },
 * 다르면 다시 뜨기를 기다리지 않고 { isRestarted: true }. 끄면 사라지는 것(진행 중인 차례·대기 메시지·백그라운드 shell·MCP 호출·에이전트)이 있으면 409
 */
app.put('/api/sessions/:id/model', modelRoute)
async function modelRoute(req: Request<{ id: string }>, res: Response): Promise<void> {
  const sessionId = req.params.id
  if (!isSessionId(sessionId)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  // model 은 null 이 안 된다: --model 없이 resume 하면 마지막 응답의 모델이 그대로라 "기본값" 이 뜻이 없다
  const choice = parseMemberModelChoice((req.body ?? {}) as { model?: unknown; effort?: unknown })
  if (!choice?.model) {
    res.status(400).json({ message: 'model (haiku, sonnet, opus or fable) and effort (low, medium, high, xhigh, max or null) required' })
    return
  }
  if (!host.isReachable) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not an on-duty web session' })
    return
  }
  // hq.json 을 못 읽으면 Express 5 가 500 으로 끝낸다
  const record = listWebSessions().find((r) => r.sessionId === sessionId)
  if (!record) {
    res.status(404).json({ message: 'No web session record' })
    return
  }
  const extraArgs = record.extraArgs ?? []
  const current = modelSettingOf(extraArgs)
  if (current.model === choice.model && current.effort === choice.effort) {
    res.json({ isRestarted: false })
    return
  }
  const transcript = await restartFactsOf(sessionId)
  // 위 await 사이에 차례가 시작됐거나 질문·대기 취소·중지가 시작됐을 수 있어 그 뒤에 본다
  const conflict = modelChangeConflict(sessionId, transcript)
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  if (!host.send({ type: 'restart-session', sessionId, extraArgs: withModelSetting(extraArgs, choice) })) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  res.json({ isRestarted: true })
}

/**
 * 근무 중인 웹 세션의 shell 거두기 끄기 `{ isOff }` — 켜면 claude 를 env CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1 로, 끄면 그 변수 없이
 * 같은 extraArgs 로 --resume 해 다시 띄운다 (restart-session 의 isShellReapOff. 호스트가 hq 기록에 남겨 이후 resume 에도 그대로).
 * 지금 기록 값과 같으면 { isRestarted: false }, 아니면 다시 뜨기를 기다리지 않고 { isRestarted: true }. 모델 변경과 같은 404·409·503
 */
app.put('/api/sessions/:id/shell-reap', async (req, res) => {
  const sessionId = req.params.id
  if (!isSessionId(sessionId)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  const { isOff } = (req.body ?? {}) as { isOff?: unknown }
  if (typeof isOff !== 'boolean') {
    res.status(400).json({ message: 'isOff (boolean) required' })
    return
  }
  if (!host.isReachable) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not an on-duty web session' })
    return
  }
  const record = listWebSessions().find((r) => r.sessionId === sessionId)
  if (!record) {
    res.status(404).json({ message: 'No web session record' })
    return
  }
  if ((record.isShellReapOff === true) === isOff) {
    res.json({ isRestarted: false })
    return
  }
  const transcript = await restartFactsOf(sessionId)
  const conflict = modelChangeConflict(sessionId, transcript, 'restart')
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  if (!host.send({ type: 'restart-session', sessionId, extraArgs: record.extraArgs ?? [], isShellReapOff: isOff })) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  res.json({ isRestarted: true })
})

/**
 * 근무 중인 웹 세션을 같은 extraArgs 로 끄고 --resume 으로 다시 띄운다 (restart-session. 화면은 Claude Code 업데이트 안내 줄의 [Restart] —
 * 다시 뜬 claude 는 지금 설치된 버전이다). 모델 변경과 같은 404·409·503 이고 다시 뜨기를 기다리지 않고 {}
 */
app.post('/api/sessions/:id/restart', async (req, res) => {
  const sessionId = req.params.id
  if (!isSessionId(sessionId)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  if (!host.isReachable) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not an on-duty web session' })
    return
  }
  const record = listWebSessions().find((r) => r.sessionId === sessionId)
  if (!record) {
    res.status(404).json({ message: 'No web session record' })
    return
  }
  const transcript = await restartFactsOf(sessionId)
  const conflict = modelChangeConflict(sessionId, transcript, 'restart')
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  if (!host.send({ type: 'restart-session', sessionId, extraArgs: record.extraArgs ?? [] })) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  res.json({})
})

/** 끄면 사라지는 것 중 jsonl 로 아는 것 */
interface RestartFacts {
  queued: QueuedPrompt[]
  background: Pick<TranscriptAnalysis, 'shells' | 'backgroundTasks'>
}

/** 대기 글도 백그라운드 작업도 파일 끝에서 멀리 시작했을 수 있어 전체를 이어 읽는 캐시로 본다. jsonl 이 없거나 비었거나 못 읽으면 null */
async function restartFactsOf(sessionId: string): Promise<RestartFacts | null> {
  const [queued, background] = await Promise.all([queuedOf(sessionId), findTranscriptAnalysis(sessionId)])
  return queued && background && { queued: queued.prompts, background }
}

/**
 * 모델·effort 를 바꾸려고 claude 를 끌 수 없는 이유 (409 문구, 화면이 그대로 보인다). 없으면 null.
 * 끄면 진행 중인 차례·붙잡은 질문·대기 메시지(프로세스 메모리에만 있다)·백그라운드 작업(shell·MCP 호출·에이전트)이 사라진다.
 * 그냥 다시 띄우기(POST /restart)도 같은 판정이고 문구의 동사만 action 으로 바꾼다
 */
function modelChangeConflict(sessionId: string, transcript: RestartFacts | null, action = 'change the model'): string | null {
  const status = hookStates.get(sessionId)?.status
  if (heldQuestions.has(sessionId)) return `Can't ${action} while claude is asking a question`
  if (status === 'working') return `Can't ${action} while claude is working`
  if (status === 'needs-approval') return `Can't ${action} while claude needs approval`
  if (unqueues.has(sessionId)) return `Can't ${action} while cancelling a queued message`
  if (interrupts.has(sessionId)) return `Can't ${action} while stopping`
  if (sendNows.has(sessionId)) return `Can't ${action} while sending a queued message now`
  if (scheduledSender.isTyping(sessionId)) return `Can't ${action} while sending a scheduled message`
  // 대화가 한 번도 없으면 jsonl 이 없어 resume 할 수 없다 (끄면 호스트가 기록을 지운다)
  if (!transcript) return `Can't ${action} before the first message`
  if (transcript.queued.length) return `Can't ${action} while messages are queued`
  if (transcript.background.shells.length) return `Can't ${action} while background shells are running`
  // 백그라운드로 넘어간 MCP 호출(팀장의 team_wait 등)·백그라운드 에이전트도 프로세스와 같이 끝난다
  if (transcript.background.backgroundTasks.length) return `Can't ${action} while background tasks are running`
  return null
}

/**
 * 붙잡은 AskUserQuestion 에 답한다. { answers: { [질문문]: string[] } } = 고른 라벨·직접 입력한 글,
 * { cancel: true } = 질문 취소, { chat: true } = 선택지 대신 대화로 답하기 (둘 다 deny)
 */
app.post('/api/sessions/:id/answer', answerRoute)
function answerRoute(req: Request<{ id: string }>, res: Response): void {
  const sessionId = req.params.id
  const held = heldQuestions.get(sessionId)
  if (!held) {
    res.status(409).json({ message: 'No question to answer' })
    return
  }
  const { answers, cancel, chat } = (req.body ?? {}) as { answers?: unknown; cancel?: unknown; chat?: unknown }
  let decision: PermissionDecision
  if (cancel === true) decision = denyDecision(CANCEL_MESSAGE)
  else if (chat === true) decision = denyDecision(chatMessage(held.questions))
  else {
    const built = buildAnswers(held.questions, answers)
    if (!built.ok) {
      res.status(400).json({ message: built.message })
      return
    }
    decision = allowDecision(held.toolInput, built.answers)
  }
  releaseQuestion(sessionId, decision)
  // deny 에는 PostToolUse 가 오지 않아 Stop 까지 needs-approval(질문 없음)로 남으므로 바로 working 으로 돌린다
  if (decision.hookSpecificOutput.decision.behavior === 'deny') {
    const next = applyQuestionDenied(hookStates.get(sessionId))
    if (next) hookStates.set(sessionId, next)
  }
  res.json({})
  void broadcast()
}

/** 승인 화면 키. Enter = 기본 선택 "1. Yes", Esc = 거절 (도구 실행 중 중지와 같은 결말 — 실측) */
const APPROVE_KEY = '\r'
/** 거절(Esc)이 jsonl 에 적히기를 기다리는 중인 세션. 그동안 같은 세션의 다른 승인·거절은 409 */
const approvals = new Set<string>()

/**
 * 대화 탭 승인 막대 `{ decision: 'approve' | 'deny' }`. 근무 중인 웹 세션이 승인 대기일 때만 pty 에 Enter·Esc 를 보내고 상태를 바로 고친다
 * (승인한 도구가 끝나야 PostToolUse 가 오고, 거절에는 훅이 하나도 오지 않아 — 실측 — 막대가 오래 남았다).
 * approve → working 으로 돌리고 `{}`. deny → 작업 중지처럼 jsonl 을 최대 3초 지켜봐(judgeInterrupt) `{ outcome }`:
 * stopped(중지 줄) → my-turn, continued(대기 메시지로 바로 이어 일함) → working, unknown(기록 없음) → 그대로
 */
app.post('/api/sessions/:id/approval', approvalRoute)
async function approvalRoute(req: Request<{ id: string }>, res: Response): Promise<void> {
  const sessionId = req.params.id
  const { decision } = (req.body ?? {}) as { decision?: unknown }
  if (!isSessionId(sessionId) || (decision !== 'approve' && decision !== 'deny')) {
    res.status(400).json({ message: "Decision must be 'approve' or 'deny'" })
    return
  }
  if (!host.sessions.some((s) => s.sessionId === sessionId)) {
    res.status(404).json({ message: 'Not a web session' })
    return
  }
  const conflict = approvals.has(sessionId) ? 'Already answering' : approvalConflict(sessionId)
  if (conflict) {
    res.status(409).json({ message: conflict })
    return
  }
  // 이 승인 요청을 받은 시각. 그 사이 다른 훅·새 승인 요청이 오면 상태를 고치지 않는다
  const requestedAt = hookStates.get(sessionId)!.updatedAt
  if (decision === 'approve') {
    if (!host.send({ type: 'input', sessionId, data: APPROVE_KEY })) {
      res.status(503).json({ message: 'Not connected to session host' })
      return
    }
    const next = applyApprovalAnswered(hookStates.get(sessionId), requestedAt)
    if (next) hookStates.set(sessionId, next)
    res.json({})
    void broadcast()
    return
  }
  approvals.add(sessionId)
  try {
    const tailStart = await interruptTailStart(sessionId)
    const jsonl = (await findTranscriptFrom(sessionId, tailStart)) ?? ''
    // 위 await 사이에 터미널에서 답했거나 새 승인 요청이 왔을 수 있어 다시 본다
    const lateConflict = approvalConflict(sessionId) ?? (hookStates.get(sessionId)?.updatedAt !== requestedAt ? 'The approval request changed' : null)
    if (lateConflict) {
      res.status(409).json({ message: lateConflict })
      return
    }
    // 마지막 조각이 쓰다 만 줄이면 그 줄부터 본다
    const fromLine = jsonl.split('\n').length - 1
    if (!host.send({ type: 'input', sessionId, data: ESC_KEY })) {
      res.status(503).json({ message: 'Not connected to session host' })
      return
    }
    let judgement: InterruptJudgement = 'unknown'
    const deadline = Date.now() + INTERRUPT_RECORD_TIMEOUT_MS
    while (true) {
      judgement = judgeInterrupt((await findTranscriptFrom(sessionId, tailStart)) ?? '', fromLine)
      if (judgement !== 'unknown' || Date.now() >= deadline) break
      await sleep(INTERRUPT_POLL_MS)
    }
    approvals.delete(sessionId)
    // 거절로 차례가 멈췄다 (Stop 이 안 와 팀원 task 가 running 으로 남는다). 대기 메시지로 이어 일해도 지시받은 일은 멈췄다
    if (judgement !== 'unknown') tasks.markInterrupted(sessionId)
    const next =
      judgement === 'stopped'
        ? applyApprovalDenied(hookStates.get(sessionId), requestedAt)
        : judgement === 'continued'
          ? applyApprovalAnswered(hookStates.get(sessionId), requestedAt)
          : undefined
    if (next) hookStates.set(sessionId, next)
    res.json({ outcome: judgement })
    void broadcast()
  } finally {
    approvals.delete(sessionId)
  }
}

/** 승인 막대로 답할 수 없는 이유 (409 문구). 없으면 null. 진행 중인 거절(approvals)은 부르는 쪽이 본다 */
function approvalConflict(sessionId: string): string | null {
  // /input 과 같다: 인계 중에는 터미널 탭 키만 통과
  if (activeHandover(sessionId)) return HANDOVER_BLOCK_MESSAGE
  if (heldQuestions.has(sessionId)) return 'Answer the question in the question card'
  const hook = hookStates.get(sessionId)
  if (hook?.status !== 'needs-approval') return 'Not waiting for approval'
  // 질문 화면에서 Enter 는 1번 선택지로 답하고 Esc 는 질문을 거절한다
  if (hook.pendingTool === 'AskUserQuestion') return 'Answer the question in the Terminal tab'
  if (unqueues.has(sessionId)) return 'Cancelling a queued message'
  if (interrupts.has(sessionId)) return 'Stopping'
  if (btwTyping.has(sessionId)) return 'Sending a side question'
  if (scheduledSender.isTyping(sessionId)) return SCHEDULED_TYPING_MESSAGE
  return null
}

app.post('/api/sessions/:id/resize', (req, res) => {
  const { cols, rows } = req.body as { cols?: number; rows?: number }
  if (typeof cols !== 'number' || typeof rows !== 'number') {
    res.status(400).end()
    return
  }
  host.send({ type: 'resize', sessionId: req.params.id, cols, rows })
  res.json({})
})

app.get('/api/sessions/:id/stream', (req, res) => {
  const sessionId = req.params.id
  openSse(res)
  const onMessage = (message: HostMessage) => {
    if (!('sessionId' in message) || message.sessionId !== sessionId) return
    if (message.type === 'snapshot' || message.type === 'output') sendSse(res, message.type, message.data)
    if (message.type === 'exit') sendSse(res, 'exit', message.exitCode)
    if (message.type === 'error') sendSse(res, 'error', message.message)
  }
  host.on('message', onMessage)
  req.on('close', () => host.off('message', onMessage))
  if (!host.send({ type: 'attach', sessionId })) sendSse(res, 'error', 'Not connected to session host')
})

/** 팀 폴더의 형상관리 판정(5분 캐시). 화면 전용 파생 필드라 hq.json 에는 저장하지 않는다 */
const vcsOf = makeVcsCache({ ttlMs: 5 * 60_000 })

/**
 * 팀·파트의 직전 지시자 jsonl 이 있는지 (화면이 "Carry over previous lead's history" 칸을 보일지. 파생 필드라 hq.json 에는 저장하지 않는다).
 * broadcast 마다 불려서 projects 폴더를 훑지 않고 지시자 폴더의 프로젝트 폴더에 파일이 있는지만 본다 (실제 인계는 handOverHistory 가 다시 찾는다)
 */
function hasPreviousLead(leadSessionId: string | undefined, cwd: string): boolean {
  return Boolean(leadSessionId) && existsSync(leadTranscriptPath(projectsDir, cwd, leadSessionId!))
}

function readOfficeWithVcs() {
  const office = readOffice()
  return {
    ...office,
    teams: office.teams.map((team) => ({
      ...team,
      vcs: vcsOf(team.cwd),
      hasPreviousLead: hasPreviousLead(team.leadSessionId, team.cwd),
      parts: team.parts.map((part) => ({ ...part, hasPreviousLead: hasPreviousLead(part.leadSessionId, part.worktree?.cwd ?? team.cwd) })),
    })),
  }
}

function broadcastOffice(): void {
  const office = readOfficeWithVcs()
  for (const res of subscribers) sendSse(res, 'office', office)
}

const readUsage = makeUsageCache(60_000)

// 계정 사용량 (5시간·주간 한도). 비공식 OAuth 엔드포인트, 60초 캐시
app.get('/api/usage', async (_req, res) => {
  res.json(await readUsage())
})

// ---------- Claude 계정 로그인·로그아웃·전환 (한 번에 한 계정이 기본 폴더에. 보관함 ~/.claude/pray/accounts.json) ----------

const accountStore = makeAccountStore({ runClaude: runClaudeAuth, onChange: () => readUsage.clear() })
const accountLogins = makeLoginManager({ saveLogin: (configDir) => accountStore.saveLogin(configDir) })
accountStore.startWatching()

/** AccountError 는 그 상태코드와 문구 그대로. 그 밖은 500 (토큰이 든 파일 내용은 오류 문구에 없다) */
function sendAccountError(res: Response, error: unknown): void {
  if (error instanceof AccountError) {
    res.status(error.status).json(accountErrorBody(error))
    return
  }
  console.error(`계정 요청 실패: ${(error as Error).message}`)
  res.status(500).json({ message: `Account request failed: ${(error as Error).message}` })
}

app.get('/api/accounts', async (_req, res) => {
  try {
    res.json(await accountStore.list())
  } catch (error) {
    sendAccountError(res, error)
  }
})

app.post('/api/accounts/login', async (_req, res) => {
  try {
    res.json(await accountLogins.start())
  } catch (error) {
    sendAccountError(res, error)
  }
})

app.post('/api/accounts/login/:loginId/code', async (req, res) => {
  const { code } = (req.body ?? {}) as { code?: unknown }
  try {
    res.json({ account: await accountLogins.submitCode(req.params.loginId, code) })
  } catch (error) {
    sendAccountError(res, error)
  }
})

app.delete('/api/accounts/login/:loginId', async (req, res) => {
  await accountLogins.cancel(req.params.loginId)
  res.status(204).end()
})

app.post('/api/accounts/logout', async (_req, res) => {
  try {
    await accountStore.logout()
    res.json({})
  } catch (error) {
    sendAccountError(res, error)
  }
})

/** 전환하면 프롬프트 캐시가 깨질 세션과 그 문맥 크기, 작업 중인 세션 (세션 정보만. 계정 파일은 읽지 않는다) */
app.get('/api/accounts/switch-impact', async (_req, res) => {
  let sessions
  try {
    sessions = (await snapshotPayload()).sessions
  } catch (error) {
    console.error(`전환 영향 계산 실패: ${error}`)
    res.status(500).json({ message: "Couldn't read the session list" })
    return
  }
  const candidates = await Promise.all(
    sessions
      .filter((s) => s.attendance === 'present')
      .map(async (s) => ({ ...s, contextTokens: (await findTranscriptSummary(s.id))?.contextTokens ?? null })),
  )
  res.json(switchImpact(candidates, Date.now()))
})

app.post('/api/accounts/:id/switch', async (req, res) => {
  try {
    const account = await accountStore.switchTo(req.params.id)
    // 전환을 마친 뒤 다시 센다. 근무 중인 웹 세션 = 호스트 목록 (hq.json 을 읽지 않아 전환 뒤에 실패하지 않는다)
    // 목록과 같은 표시 상태로 센다: 백그라운드 작업을 기다리는(waiting) 세션과 jsonl 로 일하는 중이라 본 세션(훅을 모를 때)도 바쁘다.
    // done·my-turn 의 구분은 여기서 필요 없어 팀원 task 는 보지 않는다
    const live = await listLiveSessions()
    const webSessions = await Promise.all(
      host.sessions.map(async (s) => {
        const hook = hookStates.get(s.sessionId)
        const analysis = await findTranscriptAnalysis(s.sessionId)
        const status = sessionStatus(
          hook,
          'present',
          () => ({
            hasRunningBackground: hasWakingTask(analysis?.backgroundTasks ?? []),
            latestTask: null,
            lastAssistantText: hook?.lastAssistantText ?? analysis?.summary.lastAssistantText ?? null,
          }),
          analysis?.summary.turn ?? null,
          live.find((l) => l.sessionId === s.sessionId)?.activity ?? null,
        )
        return { kind: 'web' as const, attendance: 'present' as const, status }
      }),
    )
    res.json({ account, hasBusyWebSessions: hasBusyWebSessions(webSessions) })
  } catch (error) {
    sendAccountError(res, error)
  }
})

app.delete('/api/accounts/:id', async (req, res) => {
  try {
    await accountStore.remove(req.params.id)
    res.json({})
  } catch (error) {
    sendAccountError(res, error)
  }
})

// ---------- 팀 (같은 폴더의 세션 묶음. 팀장 세션이 MCP 도구로도 호출) ----------

const MEMBER_FIRST_INPUT_DELAY_MS = 4_000
/** 지시문 전송 뒤 pty 출력이 이 시간 동안 없으면 "붙여넣기 처리가 끝났다" 로 보고 Enter 를 보낸다 */
const SUBMIT_QUIET_MS = 700
/** 출력이 계속 나와도 이 시간이 지나면 Enter 를 보낸다 */
const SUBMIT_MAX_WAIT_MS = 8_000
const SUBMIT_POLL_MS = 100
/** 세션별 마지막 pty 출력 시각 (ms). 아래 host.on('message') 에서 기록 */
const lastOutputAt = new Map<string, number>()

/**
 * 지시문을 팀원 터미널에 입력하고 제출한다. 지시문과 Enter 를 한 번에 보내면 긴 글을 Claude Code TUI 가
 * 붙여넣기로 묶어 끝의 \r 까지 흡수해 제출되지 않고, 고정 간격(300ms~2초)도 불안정했다. TUI 가 붙여넣기를
 * 처리하는 동안은 출력이 이어지므로, 출력이 SUBMIT_QUIET_MS 동안 멈춘 뒤 \r 을 보낸다 (상한 SUBMIT_MAX_WAIT_MS).
 * 반환값은 지시문 전송 성공 여부 (호스트 연결 끊김이면 false)
 */
function submitInstruction(sessionId: string, instruction: string): boolean {
  if (!host.send({ type: 'input', sessionId, data: instruction })) return false
  const sentAt = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    const quietSince = Math.max(lastOutputAt.get(sessionId) ?? 0, sentAt)
    if (now - quietSince < SUBMIT_QUIET_MS && now - sentAt < SUBMIT_MAX_WAIT_MS) return
    clearInterval(timer)
    host.send({ type: 'input', sessionId, data: '\r' })
  }, SUBMIT_POLL_MS)
  return true
}

/**
 * submitInstruction 과 같은 방식(글 → 출력이 700ms 조용하거나 8초 → Enter)의 Promise 판 (예약 보내기).
 * Enter 직전에 shouldBlockEnter 를 다시 불러 이유가 있으면 Enter 를 보내지 않는다 (그 사이 승인 창·질문이 뜨면 Enter 가 그 창의 답이 된다)
 */
function submitText(sessionId: string, text: string, shouldBlockEnter: () => string | null): Promise<SubmitOutcome> {
  if (!host.send({ type: 'input', sessionId, data: text })) return Promise.resolve({ kind: 'not-written' })
  const sentAt = Date.now()
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      const now = Date.now()
      const quietSince = Math.max(lastOutputAt.get(sessionId) ?? 0, sentAt)
      if (now - quietSince < SUBMIT_QUIET_MS && now - sentAt < SUBMIT_MAX_WAIT_MS) return
      clearInterval(timer)
      const reason = shouldBlockEnter()
      if (reason) {
        resolve({ kind: 'blocked', reason })
        return
      }
      resolve(host.send({ type: 'input', sessionId, data: '\r' }) ? { kind: 'entered' } : { kind: 'blocked', reason: 'host-unreachable' })
    }, SUBMIT_POLL_MS)
  })
}

/** 팀원에게 보낸 지시를 instructions.jsonl 에 남긴다. 요청 처리 안에서 부르고, 실패해도 로그만 남겨 지시는 그대로 진행한다 */
function recordInstruction(sessionId: string, fromSessionId: string | null, text: string): void {
  try {
    appendFileSync(instructionLogPath, `${JSON.stringify({ sessionId, fromSessionId, text, at: new Date().toISOString() })}\n`)
  } catch (error) {
    console.error(`지시 기록 실패 (${sessionId.slice(0, 8)}): ${error}`)
  }
}

function findTeam(teamId: string): Team | undefined {
  return listTeams().find((t) => t.id === teamId)
}

/** 지휘 단위(팀 직속 또는 파트)의 지금 leadSessionId 를 hq.json 에서 다시 읽는다 */
function unitLeadId(teamId: string, partId: string | null): string | undefined {
  const team = findTeam(teamId)
  return partId ? team?.parts.find((p) => p.id === partId)?.leadSessionId : team?.leadSessionId
}

/** 근무 중인지: 호스트 목록 또는 살아 있는 pid 기록 (세션 목록의 isAlive 와 같은 기준) */
async function isPresentSession(sessionId: string): Promise<boolean> {
  return host.sessions.some((s) => s.sessionId === sessionId) || (await isLiveSession(sessionId))
}

/** 요청의 지휘 단위. partId 가 없으면 null (팀 직속), 있으면 그 파트, 모르는 파트면 undefined */
function unitPart(team: Team, partId: unknown): Part | null | undefined {
  if (typeof partId !== 'string' || !partId) return null
  return team.parts.find((p) => p.id === partId)
}

/** 팀 API 공통: 팀과 ?partId= 지휘 단위를 찾는다. 없으면 404 를 보내고 null */
function findUnit(teamId: string, partId: unknown, res: Response): { team: Team; part: Part | null } | null {
  const team = findTeam(teamId)
  if (!team) {
    res.status(404).json({ message: 'Team not found' })
    return null
  }
  const part = unitPart(team, partId)
  if (part === undefined) {
    res.status(404).json({ message: 'Part not found' })
    return null
  }
  return { team, part }
}

/** task 를 만들고 팀원 터미널에 지시문을 입력한다. 팀원 = 같은 지휘 단위의 웹 세션 */
async function assignTask(team: Team, part: Part | null, sessionId: string, instruction: string, res: Response): Promise<void> {
  const { sessions } = await snapshotPayload()
  const member = sessions.find((s) => s.id === sessionId)
  if (!member || member.teamId !== team.id) {
    res.status(404).json({ message: 'Not a session of this team' })
    return
  }
  if (member.partId !== (part?.id ?? null)) {
    res.status(403).json({ message: "Can't instruct a session in another unit (directly under the team or another part)" })
    return
  }
  if (member.role !== 'member') {
    res.status(404).json({ message: 'Not a member (web session)' })
    return
  }
  // 휴식·퇴근 세션도 kind 가 web 이라 role 이 member 다. 받아 주면 입력이 갈 곳이 없어 13초 뒤 failed 가 된다
  if (!member.isAlive) {
    res.status(409).json({ message: "Can't instruct a member on break or off duty" })
    return
  }
  let task
  try {
    task = tasks.assign(team.id, sessionId, instruction, part?.id ?? null, {
      contextTokens: member.contextTokens,
      idleSince: idleSinceOf(member.status, member.turnEndedAt),
    })
  } catch (error) {
    if (error instanceof TaskConflictError) {
      res.status(409).json({ message: error.message })
      return
    }
    throw error
  }
  if (!submitInstruction(sessionId, instruction)) {
    tasks.markExited(sessionId)
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  recordInstruction(sessionId, (part ? part.leadSessionId : team.leadSessionId) ?? null, instruction)
  res.json(task)
}

/**
 * x·y(섬 앵커)는 화면이 빈 자리를 찾아 준다. 없으면 hq 가 정한다.
 * gitInit 이 true 면 (이 PC 에서만) 팀 폴더에 `git init -b main` 을 하고 성공해야 팀을 만든다. 거절 순서는 gitInitRejection
 */
app.post('/api/team', async (req, res) => {
  const { name, cwd, groupId, x, y, gitInit } = req.body as { name?: string; cwd?: string; groupId?: string; x?: unknown; y?: unknown; gitInit?: unknown }
  if (!name?.trim() || !cwd?.trim() || !groupId || (gitInit !== undefined && typeof gitInit !== 'boolean')) {
    res.status(400).json({ message: 'name, cwd and groupId required' })
    return
  }
  // Focus Zone 전용 폴더는 쓰고 버리는 세션 자리라 팀을 두지 않는다 (git init 보다 먼저)
  if (isInFocusDir(cwd.trim(), focusDirOf(dataDir()))) {
    res.status(400).json({ message: "Teams can't use the Focus Zone folder" })
    return
  }
  if (gitInit) {
    const isLocal = isThisPcRequest(req)
    const folder = isLocal ? normalizeFolderPath(cwd.trim()) : null
    const state = folder ? await folderState(folder) : 'missing'
    const office = isLocal ? readOffice() : { groups: [], teams: [] }
    const rejection = gitInitRejection({
      isLocal,
      folder,
      state,
      hasGroup: office.groups.some((group) => group.id === groupId),
      hasTeam: folder !== null && office.teams.some((team) => normalizeCwd(team.cwd) === normalizeCwd(folder)),
      vcs: state === 'folder' && folder ? detectVcs(folder) : null,
    })
    if (rejection) {
      res.status(rejection.status).json({ message: rejection.message })
      return
    }
    try {
      await runGitInit(folder!)
    } catch (error) {
      if (error instanceof GitInitError) {
        res.status(500).json({ message: error.message })
        return
      }
      throw error
    }
    vcsOf.forget(folder!)
  }
  try {
    res.json(addTeam({ name: name.trim(), cwd: cwd.trim(), groupId, x, y }))
  } catch (error) {
    // hq 오류 문구는 한국어라 화면용 영어 문구로 바꿔 보낸다 (아래 hq 오류도 같다)
    if (error instanceof TeamConflictError) {
      res.status(409).json({ message: `A team for this folder already exists: ${cwd.trim()}` })
      return
    }
    if (error instanceof GroupNotFoundError) {
      res.status(400).json({ message: 'Group not found' })
      return
    }
    throw error
  }
  broadcastOffice()
})

/** 지휘 단위(?partId= 없으면 팀 직속)의 세션과 task. 팀장·파트장 MCP 의 team_status 가 부른다 */
app.get('/api/team/:teamId', async (req, res) => {
  const unit = findUnit(req.params.teamId, req.query.partId, res)
  if (!unit) return
  const { team, part } = unit
  const { sessions } = await snapshotPayload()
  // 근무 중인 세션만 전체 꼴, 휴식·퇴근은 짧은 꼴 (teamStatusMembers)
  const members = teamStatusMembers(sessions.filter((s) => s.teamId === team.id && s.partId === (part?.id ?? null)))
  // 할 일은 싣지 않는다 (팀장 토큰 절약)
  const { todos: _todos, ...teamWithoutTodos } = team
  res.json({ ...teamWithoutTodos, vcs: vcsOf(team.cwd), part, ...members, tasks: teamStatusTasks(tasks.listByUnit(team.id, part?.id ?? null)) })
})

app.patch('/api/team/:teamId', (req, res) => {
  const team = updateTeam(req.params.teamId, req.body as TeamPatch)
  if (!team) {
    res.status(404).json({ message: 'Team not found' })
    return
  }
  res.json(team)
  broadcastOffice()
})

/** 팀 기록만 지운다. 세션은 그대로 (무소속이 됨) */
app.delete('/api/team/:teamId', (req, res) => {
  if (!removeTeam(req.params.teamId)) {
    res.status(404).json({ message: 'Team not found' })
    return
  }
  res.json({})
  broadcastOffice()
})

/** 팀 폴더를 이 PC 의 Windows 탐색기로 연다. Origin 검사는 위 전역 미들웨어가 한다 */
app.post('/api/team/:teamId/open-folder', async (req, res) => {
  const isLocal = isThisPcRequest(req)
  const team = isLocal ? findTeam(req.params.teamId) : undefined
  const isDirectory = team ? await stat(team.cwd).then((info) => info.isDirectory(), () => false) : false
  const rejection = openFolderRejection({ isLocal, hasTeam: team !== undefined, isDirectory })
  if (rejection) {
    res.status(rejection.status).json({ message: rejection.message })
    return
  }
  openInExplorer(team!.cwd)
  res.json({})
})

/**
 * 팀 만들기 창의 폴더 고르기 (이 PC 전용 — 다른 PC 는 경로를 직접 적는다). `?path=` 가 비면 드라이브 목록, 있으면 그 폴더의 하위 폴더.
 * parent: 위 폴더, ''(드라이브 루트 → 드라이브 목록), null(드라이브 목록 자체). vcsAbove: 이 폴더나 그 위의 저장소(git init 가능 여부)
 */
app.get('/api/fs/dirs', async (req, res) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: 'Folder browsing works only on this PC' })
    return
  }
  res.set('Cache-Control', 'no-store')
  const raw = req.query.path
  const teamNames = teamNameMap(readOffice().teams)
  if (raw === undefined || raw === '') {
    res.json({ path: null, parent: null, entries: await listDrives(teamNames), isTruncated: false, hiddenCount: 0, vcsAbove: null, teamName: null })
    return
  }
  const folder = normalizeFolderPath(raw)
  if (!folder) {
    res.status(400).json({ message: 'Path must be an absolute folder path like D:\\work' })
    return
  }
  const state = await folderState(folder)
  if (state !== 'folder') {
    res.status(404).json({ message: state === 'missing' ? `Folder not found: ${folder}` : `Not a folder: ${folder}` })
    return
  }
  try {
    // skipEntries=1: 목록 없이 이 폴더 판정만 (팀 만들기 창이 적힌 경로의 git init 가능 여부를 물을 때)
    const listing = req.query.skipEntries === '1' ? { entries: [], isTruncated: false, hiddenCount: 0 } : await listSubfolders(folder, teamNames)
    res.json({ path: folder, parent: parentFolderOf(folder), ...listing, vcsAbove: detectVcs(folder), teamName: teamNames.get(normalizeCwd(folder)) ?? null })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') res.status(404).json({ message: `Folder not found: ${folder}` })
    else res.status(code === 'EPERM' || code === 'EACCES' ? 403 : 500).json({ message: `Couldn't read this folder (${code ?? 'error'})` })
  }
})

/** 폴더 고르기 창의 New folder (이 PC 전용). parent 안에 하나만 만든다 — parent 가 없으면 404 */
app.post('/api/fs/mkdir', async (req, res) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: 'Folders can be created only on this PC' })
    return
  }
  const { parent, name } = req.body as { parent?: unknown; name?: unknown }
  const folder = normalizeFolderPath(parent)
  if (!folder) {
    res.status(400).json({ message: 'Parent must be an absolute folder path like D:\\work' })
    return
  }
  const nameError = folderNameError(name)
  if (nameError) {
    res.status(400).json({ message: nameError })
    return
  }
  if ((await folderState(folder)) !== 'folder') {
    res.status(404).json({ message: `Folder not found: ${folder}` })
    return
  }
  try {
    res.json({ path: await createFolder(folder, name as string) })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') res.status(409).json({ message: `"${name as string}" already exists in this folder` })
    else if (code === 'ENOENT') res.status(404).json({ message: `Folder not found: ${folder}` })
    else res.status(500).json({ message: `Couldn't create the folder (${code ?? 'error'})` })
  }
})

app.put('/api/team/:teamId/desks/:sessionId', (req, res) => {
  const { dx, dy } = req.body as { dx?: number; dy?: number }
  if (typeof dx !== 'number' || typeof dy !== 'number') {
    res.status(400).end()
    return
  }
  if (!setDesk(req.params.teamId, req.params.sessionId, { dx, dy })) {
    res.status(404).json({ message: 'Team not found' })
    return
  }
  res.json({})
  broadcastOffice()
})

/**
 * 방금 이름을 붙인 팀원 (세션 ID → 팀·이름). 호스트가 띄워 세션 목록에 나타나기 전에 같은 팀 팀원을 또 만들면
 * (팀장이 도구를 동시에 부르면) 목록만 봐서는 이름이 겹치므로 잠깐 들고 있는다
 */
const recentMemberNames = new Map<string, { teamId: string; name: string }>()
const RECENT_MEMBER_NAME_MS = 60_000

/** 같은 팀(파트 포함)에 쓰인 이름: 근무·휴식·퇴근 세션 이름 + 방금 붙인 팀원 이름. pickMemberName 이 이 이름들을 피한다 */
async function usedMemberNames(teamId: string): Promise<string[]> {
  const { sessions } = await snapshotPayload()
  return [
    ...sessions.filter((s) => s.teamId === teamId && s.name).map((s) => s.name!),
    ...[...recentMemberNames.values()].filter((recent) => recent.teamId === teamId).map((recent) => recent.name),
  ]
}

/**
 * 세션 추가 모달에 미리 채울 이름 → { name, gender }. name 은 이름만이고 역할은 붙이지 않는다 (화면이 역할 칸에 따로 넣는다).
 * ?role= 은 꼴만 확인한다. 이름 회피는 팀 전체 기준 (?partId= 는 확인만 한다).
 * ?gender=male|female 이면 그 성별 이름만(그 밖의 값은 무시), ?exclude= (여럿 가능) 는 쓰인 이름처럼 피한다 — 화면의 이름 다시 뽑기가 방금 보인 이름을 다시 내지 않게.
 * 추천만 하고 recentMemberNames 에 넣지 않는다 — 모달을 열기만 하고 닫을 수 있어서
 */
app.get('/api/team/:teamId/member-name', async (req, res) => {
  const unit = findUnit(req.params.teamId, req.query.partId, res)
  if (!unit) return
  const role = parseMemberRole(req.query.role)
  if (!role) {
    res.status(400).json({ message: 'role must be 1–12 characters with no [ ] or line breaks (e.g. Dev, Lead, PL)' })
    return
  }
  const exclude = ([] as unknown[]).concat(req.query.exclude ?? []).filter((value): value is string => typeof value === 'string')
  res.json(pickMemberName([...(await usedMemberNames(unit.team.id)), ...exclude], Math.random, parseGender(req.query.gender)))
})

/**
 * 지휘 단위로 팀원 세션을 띄운다. 팀 직속·worktree 파트는 cwd 판정으로 자동 합류, worktree 없는 파트는 소속을 기록.
 * role 이 있으면 역할(position)로 저장하고 이름은 서버가 골라 성별과 같이 기록한다 (같은 팀 근무·휴식·퇴근 세션에 쓰인 이름은 피한다).
 * name 만 오면 그대로 쓴다 (role 인자가 생기기 전의 팀장 MCP). 옛 꼴 "[역할] 이름" 이면 역할과 이름으로 나눈다.
 * model·effort 가 오면 --model·--effort 로 넘긴다 (빼면 사용자 기본값. 목록 밖이면 400)
 */
app.post('/api/team/:teamId/members', async (req, res) => {
  const unit = findUnit(req.params.teamId, req.query.partId, res)
  if (!unit) return
  const { team, part } = unit
  const cwd = part?.worktree?.cwd ?? team.cwd
  const { name, role, instruction, permissionMode, model, effort } = req.body as {
    name?: unknown
    role?: unknown
    instruction?: string
    permissionMode?: string
    model?: unknown
    effort?: unknown
  }
  const modelChoice = parseMemberModelChoice({ model, effort })
  if (!modelChoice) {
    res.status(400).json({ message: 'model must be haiku, sonnet, opus or fable, and effort low, medium, high, xhigh or max (omit for the default)' })
    return
  }
  const sessionId = randomUUID()
  let memberName: string | null
  let memberPosition: string | null
  let memberGender: SessionGender | null = null
  if (role != null) {
    memberPosition = parseMemberRole(role)
    if (!memberPosition) {
      res.status(400).json({ message: 'role must be 1–12 characters with no [ ] or line breaks (e.g. FE, BE, QA)' })
      return
    }
    ;({ name: memberName, gender: memberGender } = pickMemberName(await usedMemberNames(team.id)))
  } else if (typeof name === 'string' && name.trim()) {
    ;({ name: memberName, position: memberPosition } = nameAndPosition(name, null))
  } else {
    res.status(400).json({ message: 'role or name required' })
    return
  }
  // claude 쪽 세션 이름(터미널 제목·resume 목록)에는 역할을 붙여 둔다. Pray 화면은 이 값을 읽지 않는다
  const claudeName = memberName ? withPosition(memberName, memberPosition) : `[${memberPosition}]`
  const extraArgs = memberExtraArgs(claudeName, permissionMode ?? 'bypassPermissions', modelChoice)
  const character = await autoCharacterFor({ id: sessionId, gender: memberGender, teamId: team.id })
  // 인물은 spawn 을 보내기 전에 쓴다 — 뒤에 쓰면 호스트가 같은 때 webSessions 를 쓰며(Windows rename 재시도로 길어진다) 덮어써 사라진다(시험 서버 실측)
  if (character) setCharacter(sessionId, character)
  if (part && !part.worktree) setPartOf(team.id, sessionId, part.id)
  // 신뢰 기록은 POST /api/sessions 와 같다. 실패는 결과로 지시자에게 알린다
  const isTrustFailed = markFolderTrusted(cwd) === false
  if (!host.send({ type: 'spawn', sessionId, cwd, extraArgs })) {
    if (part && !part.worktree) setPartOf(team.id, sessionId, null)
    recentCharacters.delete(sessionId)
    if (character) setCharacter(sessionId, null)
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  if (memberName) {
    recentMemberNames.set(sessionId, { teamId: team.id, name: memberName })
    setTimeout(() => recentMemberNames.delete(sessionId), RECENT_MEMBER_NAME_MS)
  }
  // 팀원 이름·역할을 화면에도 보이게
  setSessionName(sessionId, memberName)
  if (memberPosition) setPosition(sessionId, memberPosition)
  if (memberGender) setGender(sessionId, memberGender)
  taskLog.record({
    kind: 'spawn',
    teamId: team.id,
    partId: part?.id ?? null,
    sessionId,
    position: memberPosition,
    model: modelChoice.model,
    effort: modelChoice.effort,
    contextTokens: null,
    idleSince: null,
  })
  const member = { sessionId, name: memberName, position: memberPosition, cwd }
  if (!instruction) {
    res.json({ member, task: null, isTrustFailed })
    return
  }
  // 아래 타이머 안에서 던지면 서버가 죽으므로 기록은 요청 처리 중인 여기서 남긴다
  recordInstruction(sessionId, (part ? part.leadSessionId : team.leadSessionId) ?? null, instruction)
  // claude 가 뜨기 전에 입력하면 사라진다. 첫 프롬프트는 호스트가 띄운 뒤 보내도록 지연
  setTimeout(() => {
    const task = tasks.assign(team.id, sessionId, instruction, part?.id ?? null)
    submitInstruction(sessionId, instruction)
    res.json({ member, task, isTrustFailed })
  }, MEMBER_FIRST_INPUT_DELAY_MS)
})

/** 팀원 세션 종료 (team_dismiss). 호스트가 기록을 팀장이 정리(released) 퇴근으로 옮긴다 — 보관 기간이 짧다 */
app.delete('/api/team/:teamId/members/:sessionId', async (req, res) => {
  const unit = findUnit(req.params.teamId, req.query.partId, res)
  if (!unit) return
  const { sessionId } = req.params
  // 지휘 단위의 팀원(웹 세션)만 정리한다. 안 보면 지시자가 다른 팀·파트의 세션이나 자기 자신을 끌 수 있다 (assignTask 와 같은 판정)
  const session = (await snapshotPayload()).sessions.find((s) => s.id === sessionId)
  if (!session || session.teamId !== unit.team.id) {
    res.status(404).json({ message: 'Not a session of this team' })
    return
  }
  if (session.partId !== (unit.part?.id ?? null)) {
    res.status(403).json({ message: "Can't dismiss a session in another unit (directly under the team or another part)" })
    return
  }
  if (session.role !== 'member') {
    res.status(404).json({ message: 'Not a member (web session)' })
    return
  }
  // 운영 기록: 정리 직전 값
  taskLog.record({
    kind: 'dismiss',
    teamId: unit.team.id,
    partId: unit.part?.id ?? null,
    sessionId,
    position: session.position,
    model: session.model,
    effort: session.effort,
    contextTokens: session.contextTokens,
    idleSince: idleSinceOf(session.status, session.turnEndedAt),
  })
  host.send({ type: 'kill', sessionId, isReleased: true })
  tasks.markExited(sessionId)
  res.json({})
})

app.post('/api/team/:teamId/tasks', async (req, res) => {
  const unit = findUnit(req.params.teamId, req.query.partId, res)
  if (!unit) return
  const { sessionId, instruction } = req.body as { sessionId?: string; instruction?: string }
  if (!sessionId || !instruction?.trim()) {
    res.status(400).json({ message: 'sessionId and instruction required' })
    return
  }
  await assignTask(unit.team, unit.part, sessionId, instruction.trim(), res)
})

/** 화면 Tasks 창용 이름 찾기. 세션 목록(근무·휴식·퇴근)에 있는 것만 */
async function memberLookup(): Promise<MemberLookup> {
  const { sessions } = await snapshotPayload()
  const byId = new Map(sessions.map((s) => [s.id, { name: s.name ?? s.title ?? s.id.slice(0, 8), position: s.position }]))
  return (sessionId) => byId.get(sessionId) ?? null
}

/** 화면 Tasks 창: 팀 하나(모든 파트)의 task 목록(지시 앞부분만)과 팀원 spawn·dismiss 기록 → TaskHistory */
app.get('/api/team/:teamId/tasks', async (req, res) => {
  const team = findTeam(req.params.teamId)
  if (!team) {
    res.status(404).json({ message: 'Team not found' })
    return
  }
  res.set('Cache-Control', 'no-store')
  res.json(taskHistoryOf(team.id, tasks.list(), taskLog.listEvents(), await memberLookup()))
})

/** 화면 Tasks 창: task 하나 전문 (지시·결과) → { task } */
app.get('/api/team/:teamId/tasks/:taskId', async (req, res) => {
  const team = findTeam(req.params.teamId)
  if (!team) {
    res.status(404).json({ message: 'Team not found' })
    return
  }
  const task = taskDetailOf(team.id, tasks.get(req.params.taskId), await memberLookup())
  if (!task) {
    res.status(404).json({ message: 'Task not found' })
    return
  }
  res.set('Cache-Control', 'no-store')
  res.json({ task })
})

/** 오늘 한 일 창의 폴더별 커밋 캐시 (60초)·jsonl 사용량 읽기 (파일별, 늘어난 바이트만) → dayCommits.ts·dayUsage.ts */
const dayCommitsOf = makeDayCommitsCache()
const readDayUsage = makeDayUsageReader()

/**
 * 화면 Today 창: 그날(이 PC 의 로컬 자정 기준, `?date=YYYY-MM-DD`, 빼면 오늘, 오늘부터 7일 전까지) 팀마다 커밋·task·토큰·끝낸 할 일·팀원 들고 남
 * + 내 책상 끝낸 할 일 → DailyReport. 날짜 꼴·범위 400. 규칙 → .claude/rules/daily.md
 */
app.get('/api/daily', async (req, res) => {
  const result = await buildDailyReport(req.query.date)
  if (result.status === 200) res.set('Cache-Control', 'no-store')
  res.status(result.status).json(result.body)
})

/** Today 창·비서 assistant_daily 가 같이 쓰는 오늘 한 일. 실패는 status·{ message } (화면 영어 문구) */
async function buildDailyReport(dateParam: unknown): Promise<{ status: 200; body: DailyReportBody } | { status: 400 | 500; body: { message: string } }> {
  const now = new Date()
  const range = parseDayParam(dateParam, now)
  if (!range) return { status: 400, body: { message: 'Invalid date' } }
  let office: ReturnType<typeof readOffice>
  let records: { sessionId: string; cwd: string; extraArgs?: string[] }[]
  let sessions: Awaited<ReturnType<typeof snapshotPayload>>['sessions']
  try {
    office = readOffice()
    records = [...listWebSessions(), ...listOffDuty()]
    sessions = (await snapshotPayload()).sessions
  } catch (error) {
    console.error(`오늘 한 일 읽기 실패: ${error}`)
    return { status: 500, body: { message: "Couldn't read teams or sessions" } }
  }
  const names = new Map(sessions.map((s) => [s.id, { name: s.name ?? s.title ?? s.id.slice(0, 8), position: s.position }]))
  const lookup: MemberLookup = (sessionId) => names.get(sessionId) ?? null
  const allTasks = tasks.list()
  const events = taskLog.listEvents()
  const from = range.from.getTime()
  const to = range.to.getTime()
  try {
    const teams = await Promise.all(
      office.teams.map(async (team) => {
        const folders = [team.cwd, ...team.parts.flatMap((part) => (part.worktree ? [part.worktree.cwd] : []))]
        const folderKeys = new Set(folders.map(normalizeCwd))
        const teamTasks = allTasks.filter((task) => task.teamId === team.id)
        const memberIds = new Set([
          ...sessions.filter((s) => s.teamId === team.id && s.role === 'member').map((s) => s.id),
          ...teamTasks.map((task) => task.memberSessionId),
          ...events.filter((event) => event.teamId === team.id).map((event) => event.sessionId),
        ])
        const leadIds = leadIdsOf(team, records, (cwd) => folderKeys.has(normalizeCwd(cwd)))
        const [commits, usage] = await Promise.all([
          teamDayCommits(team, range.from, range.to, dayCommitsOf),
          dayUsageOfDirs(
            folders.map((cwd) => join(projectsDir, projectSlug(cwd))),
            from,
            to,
            readDayUsage,
          ),
        ])
        return {
          teamId: team.id,
          name: team.name,
          commits,
          tasks: dailyTasksOf(team.id, teamTasks, range, lookup),
          tokens: dailyTokensOf(usage, { leadIds, memberIds }, lookup),
          todosDone: dailyTodosOf(team.todos, range),
          events: dailyEventsOf(team.id, events, range),
        }
      }),
    )
    return {
      status: 200,
      body: {
        today: localDateKey(now),
        oldestDate: oldestDateOf(now),
        date: range.date,
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        myDesk: { todosDone: dailyTodosOf(office.todos, range) },
        teams,
      },
    }
  } catch (error) {
    console.error(`오늘 한 일 만들기 실패: ${error}`)
    return { status: 500, body: { message: "Couldn't build the daily report" } }
  }
}

/**
 * task 완료까지 롱폴링 → { task, pendingTaskIds }. taskId 가 'any' 면 지휘 단위의 아무 task 하나, `?taskIds=a,b` 면 그중 먼저 끝나는 것.
 * 타임아웃·모르는 task 는 task null. 헤더를 바로 보내고 공백을 흘리며 기다린다 (taskWait.ts)
 */
app.get('/api/team/:teamId/tasks/:taskId/wait', async (req, res) => {
  const unit = findUnit(req.params.teamId, req.query.partId, res)
  if (!unit) return
  const { taskIds, timeoutSec } = parseWaitRequest(req.params.taskId, req.query)
  const partId = unit.part?.id ?? null
  req.socket.setTimeout(0)
  await respondJsonAfter(res, async (signal) => {
    const task = await tasks.wait(unit.team.id, taskIds, timeoutSec * 1000, partId, signal)
    return { task, pendingTaskIds: tasks.pendingIds(unit.team.id, taskIds, partId) }
  })
})

// ---------- 파트 (팀 안의 선택적 지휘 단위) ----------

/**
 * 파트를 만든다. isWorktree 면 저장소 옆 형제 폴더에 worktree·브랜치를 만들고 ~/.claude.json 에 신뢰 표시를 남긴다.
 * 그 자리에 이미 이 저장소의 worktree 나 브랜치 part/<슬러그> 가 있으면 그것으로 연결한다 (응답 isLinked)
 */
app.post('/api/team/:teamId/parts', async (req, res) => {
  const team = findTeam(req.params.teamId)
  if (!team) {
    res.status(404).json({ message: 'Team not found' })
    return
  }
  const { name, isWorktree } = req.body as { name?: string; isWorktree?: boolean }
  if (!name?.trim()) {
    res.status(400).json({ message: 'name required' })
    return
  }
  let worktree: Part['worktree']
  let isTrusted = false
  let isLinked = false
  if (isWorktree) {
    const takenFolders = listTeams().flatMap((t) => t.parts.flatMap((p) => (p.worktree ? [p.worktree.cwd] : [])))
    try {
      const prepared = await createWorktree(team.cwd, worktreeSlug(name, randomUUID().slice(0, 8)), takenFolders)
      worktree = { cwd: prepared.cwd, branch: prepared.branch }
      isLinked = prepared.isLinked
    } catch (error) {
      if (error instanceof WorktreeError) {
        res.status(error.status).json({ message: error.message })
        return
      }
      throw error
    }
    isTrusted = markTrusted(worktree.cwd)
  }
  const part = addPart(team.id, { name, worktree })
  res.json({ part, isTrusted, isLinked })
  broadcastOffice()
})

app.patch('/api/team/:teamId/parts/:partId', (req, res) => {
  const part = updatePart(req.params.teamId, req.params.partId, req.body as PartPatch)
  if (!part) {
    res.status(404).json({ message: 'Part not found' })
    return
  }
  res.json(part)
  broadcastOffice()
})

/**
 * 파트 기록과 소속 기록을 지운다. worktree 파트면 그 폴더(git worktree remove)와 브랜치도 지운다:
 * 그 폴더(하위 폴더 포함)에 근무 중인 세션이 있거나 커밋하지 않은 변경이 있으면 409, 브랜치가 HEAD 에 병합되지 않았으면
 * ?branch=delete(-D)·keep 이 없을 때 409 { code: 'branch-unmerged', branch }. 지우던 중 git 이 실패하면 500 { message, isPartRemoved }
 */
app.delete('/api/team/:teamId/parts/:partId', async (req, res) => {
  const team = findTeam(req.params.teamId)
  const part = team?.parts.find((p) => p.id === req.params.partId)
  if (!team || !part) {
    res.status(404).json({ message: 'Part not found' })
    return
  }
  const finish = () => {
    removePart(team.id, part.id)
    broadcastOffice()
    void broadcast()
  }
  if (!part.worktree) {
    finish()
    res.json({})
    return
  }
  const { branch } = req.query
  const choice: BranchChoice = branch === 'delete' || branch === 'keep' ? branch : null
  if (branch !== undefined && choice === null) {
    res.status(400).json({ message: 'branch must be delete or keep' })
    return
  }
  // 하위 폴더에서 일하는 세션도 막는다 — Windows 에서 폴더를 쓰는 프로세스가 있으면 git 이 파일만 지우고 폴더를 못 지운다
  const folder = normalizeCwd(part.worktree.cwd)
  const { sessions } = await snapshotPayload()
  const busy = sessions.filter((s) => {
    const cwd = normalizeCwd(s.cwd)
    return s.isAlive && (cwd === folder || cwd.startsWith(`${folder}/`))
  })
  if (busy.length > 0) {
    const names = busy.map((s) => s.name ?? s.title ?? s.id.slice(0, 8)).join(', ')
    res.status(409).json({ message: `End the sessions in the worktree folder first: ${busy.length} on duty (${names})` })
    return
  }
  let removal
  try {
    removal = await removeWorktree(team.cwd, part.worktree, choice)
  } catch (error) {
    if (error instanceof WorktreeError) {
      res.status(error.status).json({ message: error.message })
      return
    }
    throw error
  }
  if (removal.outcome === 'dirty') {
    res.status(409).json({ message: `Uncommitted changes, so nothing was deleted (commit or clean up, then try again): ${part.worktree.cwd}` })
    return
  }
  if (removal.outcome === 'branch-unmerged') {
    const unmerged = part.worktree.branch
    res.status(409).json({ code: 'branch-unmerged', branch: unmerged, message: `Branch ${unmerged} is not merged` })
    return
  }
  if (removal.outcome === 'failed') {
    if (removal.isWorktreeGone) finish()
    const record = removal.isWorktreeGone ? 'Part record deleted' : 'Part record kept'
    res.status(500).json({ message: `${removal.message}. ${record}`, isPartRemoved: removal.isWorktreeGone })
    return
  }
  finish()
  res.json({ folder: removal.folder, branch: removal.branch })
})

/** 팀 폴더 세션의 파트 이동 (partId null = 팀 직속). worktree 세션은 폴더로 정해지고, 지시자는 옮기면 지휘를 잃어 거부 */
app.put('/api/team/:teamId/partOf/:sessionId', async (req, res) => {
  const team = findTeam(req.params.teamId)
  if (!team) {
    res.status(404).json({ message: 'Team not found' })
    return
  }
  const { partId } = req.body as { partId?: unknown }
  if (partId !== null && typeof partId !== 'string') {
    res.status(400).json({ message: 'partId required (null = directly under the team)' })
    return
  }
  const sessionId = req.params.sessionId
  const { sessions } = await snapshotPayload()
  const session = sessions.find((s) => s.id === sessionId)
  if (!session || session.teamId !== team.id) {
    res.status(404).json({ message: 'Not a session of this team' })
    return
  }
  if (normalizeCwd(session.cwd) !== normalizeCwd(team.cwd)) {
    res.status(409).json({ message: "A session in a worktree folder belongs to that part by folder and can't be moved" })
    return
  }
  if (team.leadSessionId === sessionId || team.parts.some((p) => p.leadSessionId === sessionId)) {
    res.status(409).json({ message: "Leads and part leads can't be moved (unassign first)" })
    return
  }
  try {
    setPartOf(team.id, sessionId, partId)
  } catch (error) {
    if (error instanceof PartNotFoundError) {
      res.status(404).json({ message: 'Part not found' })
      return
    }
    if (error instanceof WorktreePartError) {
      res.status(409).json({ message: "A worktree part's members are set by folder and can't be changed" })
      return
    }
    throw error
  }
  res.json({})
  broadcastOffice()
  void broadcast()
})

/** 호스트에게 스스로 종료하라고 보낸다. 트레이 앱이 새 코드로 다시 띄운다 (작업 스케줄러 방식에서는 다시 뜨지 않음) */
app.post('/api/host/restart', (_req, res) => {
  if (!host.send({ type: 'restart' })) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  res.json({})
})

/** 서버가 스스로 종료한다. 트레이 앱이 새 코드로 다시 띄운다 (작업 스케줄러 방식·npm run dev 에서는 다시 뜨지 않음) */
app.post('/api/server/restart', (_req, res) => {
  // 0 은 "의도한 중지" 라 트레이가 다시 띄우지 않는다. 응답을 다 보낸 뒤 나간다
  res.on('finish', () => {
    console.log('restart 요청 → 종료 코드 2 로 나감 (트레이 앱이 다시 띄움)')
    process.exit(2)
  })
  res.json({})
})

app.get('/api/office', (_req, res) => {
  res.json(readOfficeWithVcs())
})

/** 팀이 없는 그룹만 지운다 (팀이 있으면 409) */
app.delete('/api/groups/:id', (req, res) => {
  try {
    if (!removeGroup(req.params.id)) {
      res.status(404).json({ message: 'Group not found' })
      return
    }
  } catch (error) {
    if (error instanceof GroupNotEmptyError) {
      res.status(409).json({ message: "Can't delete a group that has teams. Move or delete its teams first" })
      return
    }
    throw error
  }
  res.json({})
  broadcastOffice()
})

/** x·y 는 화면이 빈 자리를 찾아 준다. 없으면 hq 가 정한다 */
app.post('/api/groups', (req, res) => {
  const { name, x, y } = req.body as { name?: string; x?: unknown; y?: unknown }
  if (!name?.trim()) {
    res.status(400).json({ message: 'Name required' })
    return
  }
  res.json(addGroup(name.trim(), { x, y }))
  broadcastOffice()
})

/** 목록의 그룹 순서. ids 는 지금 있는 그룹 전부 (다르면 400) */
app.put('/api/groups/order', (req, res) => {
  const { ids } = req.body as { ids?: unknown }
  if (!isIdList(ids)) {
    res.status(400).json({ message: 'ids (array of strings) required' })
    return
  }
  try {
    res.json(reorderGroups(ids))
  } catch (error) {
    if (error instanceof OrderMismatchError) {
      res.status(400).json({ message: "IDs don't match the current list (missing, unknown or duplicate). Reload and try again" })
      return
    }
    throw error
  }
  broadcastOffice()
})

/** 목록의 한 그룹 안 팀 순서. ids 는 그 그룹 팀 전부 (다르면 400, 그룹이 없으면 404) */
app.put('/api/groups/:groupId/teams/order', (req, res) => {
  const { ids } = req.body as { ids?: unknown }
  if (!isIdList(ids)) {
    res.status(400).json({ message: 'ids (array of strings) required' })
    return
  }
  try {
    const teams = reorderTeams(req.params.groupId, ids)
    if (!teams) {
      res.status(404).json({ message: 'Group not found' })
      return
    }
    res.json(teams)
  } catch (error) {
    if (error instanceof OrderMismatchError) {
      res.status(400).json({ message: "IDs don't match the current list (missing, unknown or duplicate). Reload and try again" })
      return
    }
    throw error
  }
  broadcastOffice()
})

function isIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string')
}

/** x·y 가 바뀌면 그 그룹 팀들의 앵커도 같은 만큼 옮긴다 (hq updateGroup) */
app.patch('/api/groups/:id', (req, res) => {
  const group = updateGroup(req.params.id, req.body as Partial<Omit<Group, 'id'>>)
  if (!group) {
    res.status(404).end()
    return
  }
  res.json(group)
  broadcastOffice()
})

// ---------- 할 일: 팀 할 일·내 책상 (배열 순서 = 표시 순서. hq 가 늘 [할 일…, 완료…] 로 나눠 둔다) ----------

const TODO_TEXT_MESSAGE = 'Text must be 1 to 500 characters'

/**
 * 할 일 API 다섯 개를 basePath 아래에 단다. 팀 할 일(`/api/team/:teamId/todos`)과 내 책상(`/api/todos`)은 규칙·응답이 같고
 * scopeOf 가 요청에서 범위를 고른다. 범위가 없으면(팀 없음) 404 "Team not found" — 내 책상은 늘 있다.
 * `order`·`done` 이 `:todoId` 로 잡히지 않게 그 라우트들을 앞에 둔다
 */
function addTodoRoutes(basePath: string, scopeOf: (req: Request) => TodoScope): void {
  /** 할 일 구역 맨 끝(첫 완료 앞)에 넣는다 */
  app.post(basePath, (req, res) => {
    const text = parseTodoText(((req.body ?? {}) as { text?: unknown }).text)
    if (text === null) {
      res.status(400).json({ message: TODO_TEXT_MESSAGE })
      return
    }
    const todo = addTodo(scopeOf(req), text)
    if (!todo) {
      res.status(404).json({ message: 'Team not found' })
      return
    }
    res.json({ todo })
    broadcastOffice()
  })

  /** 할 일(미완료) 구역 순서. ids 는 지금 할 일 전부 (다르면 400). 완료 구역은 그대로 */
  app.put(`${basePath}/order`, (req, res) => {
    const { ids } = (req.body ?? {}) as { ids?: unknown }
    if (!isIdList(ids)) {
      res.status(400).json({ message: 'ids (array of strings) required' })
      return
    }
    try {
      if (!reorderTodos(scopeOf(req), ids)) {
        res.status(404).json({ message: 'Team not found' })
        return
      }
    } catch (error) {
      if (error instanceof OrderMismatchError) {
        res.status(400).json({ message: "IDs don't match the current list (missing, unknown or duplicate). Reload and try again" })
        return
      }
      throw error
    }
    res.json({})
    broadcastOffice()
  })

  /** 글·완료·우선순위 변경. 완료가 되면 맨 끝, 되돌리면 할 일 구역 맨 끝으로, 우선순위는 제자리 (hq updateTodo) */
  app.patch(`${basePath}/:todoId`, (req, res) => {
    const body = (req.body ?? {}) as { text?: unknown; isDone?: unknown; priority?: unknown }
    if (body.text === undefined && body.isDone === undefined && body.priority === undefined) {
      res.status(400).json({ message: 'text, isDone or priority required' })
      return
    }
    if (body.isDone !== undefined && typeof body.isDone !== 'boolean') {
      res.status(400).json({ message: 'isDone must be true or false' })
      return
    }
    const priority = body.priority
    if (priority !== undefined && priority !== null && !isTodoPriority(priority)) {
      res.status(400).json({ message: 'Priority must be critical, high, medium, low or null' })
      return
    }
    const text = body.text === undefined ? undefined : parseTodoText(body.text)
    if (text === null) {
      res.status(400).json({ message: TODO_TEXT_MESSAGE })
      return
    }
    try {
      const todo = updateTodo(scopeOf(req), req.params.todoId, {
        text,
        isDone: typeof body.isDone === 'boolean' ? body.isDone : undefined,
        priority,
      })
      if (!todo) {
        res.status(404).json({ message: 'Team not found' })
        return
      }
      res.json({ todo })
    } catch (error) {
      if (error instanceof TodoNotFoundError) {
        res.status(404).json({ message: 'To-do not found' })
        return
      }
      throw error
    }
    broadcastOffice()
  })

  /** 완료한 할 일 모두 삭제. 할 일 ID 는 randomUUID 앞 8자리 hex 라 "done" 과 겹치지 않는다 */
  app.delete(`${basePath}/done`, (req, res) => {
    const removedCount = clearDoneTodos(scopeOf(req))
    if (removedCount === null) {
      res.status(404).json({ message: 'Team not found' })
      return
    }
    res.json({ removed: removedCount })
    if (removedCount > 0) broadcastOffice()
  })

  app.delete(`${basePath}/:todoId`, (req, res) => {
    try {
      if (!removeTodo(scopeOf(req), req.params.todoId)) {
        res.status(404).json({ message: 'Team not found' })
        return
      }
    } catch (error) {
      if (error instanceof TodoNotFoundError) {
        res.status(404).json({ message: 'To-do not found' })
        return
      }
      throw error
    }
    res.json({})
    broadcastOffice()
  })
}

addTodoRoutes('/api/team/:teamId/todos', (req) => teamScope(req.params.teamId as string))
/** 팀과 무관한 내 할 일 (화면 All TODOs 의 "My desk"). hq.json 최상위 todos */
addTodoRoutes('/api/todos', () => DESK_SCOPE)

// ---------- 알림 (hq.json 최상위 reminders. 울리면 확인하거나 미룰 때까지 사람에게만 알린다 — 규칙은 @pray/host/reminder) ----------

const REMINDER_AT_MESSAGES = {
  format: 'Time must be a date and time like 2026-11-12T15:30 (this PC time) or an ISO time with Z or an offset',
  past: 'Time must be in the future',
  'too-far': 'Time must be within a year',
} as const

/** 목록 (넣은 순서). 화면은 office SSE 로 받고, 이 경로는 트레이 폴링용 */
app.get('/api/reminders', (_req, res) => {
  res.json({ reminders: listReminders() })
})

/** 등록 요청 본문 { text, at } 검증 (사람·리드 공용). 틀리면 400 을 보내고 null. at 은 UTC ISO 로 바꾼다 */
function parseReminderBody(body: unknown, res: Response): { text: string; at: string } | null {
  const { text: rawText, at: rawAt } = (body ?? {}) as { text?: unknown; at?: unknown }
  const text = parseTodoText(rawText)
  if (text === null) {
    res.status(400).json({ message: TODO_TEXT_MESSAGE })
    return null
  }
  const parsed = parseReminderAt(rawAt, new Date())
  if ('error' in parsed) {
    res.status(400).json({ message: REMINDER_AT_MESSAGES[parsed.error] })
    return null
  }
  return { text, at: parsed.at }
}

/** 사람이 화면에서 등록. 지난 시각(1분 넘게)·1년 넘게 먼 시각은 400 */
app.post('/api/reminders', (req, res) => {
  const input = parseReminderBody(req.body, res)
  if (!input) return
  res.json({ reminder: addReminder(input.text, input.at, { kind: 'user' }) })
  broadcastOffice()
})

/**
 * 팀장·파트장 MCP team_remind 가 등록 (?partId= 면 파트장). 팀·파트가 없으면 404. 만든 이는 그 지휘 단위의 지금 지시자
 * (MCP 는 자기 세션 ID 를 몰라 leadSessionId 로 채운다. 지시자가 없으면 null). 글·시각 검증은 사람 등록과 같다
 */
app.post('/api/team/:teamId/reminders', (req, res) => {
  const unit = findUnit(req.params.teamId, req.query.partId, res)
  if (!unit) return
  const input = parseReminderBody(req.body, res)
  if (!input) return
  const { team, part } = unit
  const sessionId = (part ? part.leadSessionId : team.leadSessionId) ?? null
  res.json({ reminder: addReminder(input.text, input.at, { kind: 'lead', teamId: team.id, partId: part?.id ?? null, sessionId }) })
  broadcastOffice()
})

/** 확인·확인 취소 `{ isAcknowledged }` 또는 미루기 `{ snoozeUntil }` (하나만). 아직 울리지 않은 것은 409 (지우기는 DELETE), 미루기는 이미 확인한 것도 409 */
app.patch('/api/reminders/:reminderId', (req, res) => {
  const { isAcknowledged, snoozeUntil } = (req.body ?? {}) as { isAcknowledged?: unknown; snoozeUntil?: unknown }
  if ((isAcknowledged === undefined) === (snoozeUntil === undefined)) {
    res.status(400).json({ message: 'Send either isAcknowledged or snoozeUntil' })
    return
  }
  let until: string | null = null
  if (snoozeUntil !== undefined) {
    const parsed = parseReminderAt(snoozeUntil, new Date())
    if ('error' in parsed) {
      res.status(400).json({ message: REMINDER_AT_MESSAGES[parsed.error] })
      return
    }
    until = parsed.at
  } else if (typeof isAcknowledged !== 'boolean') {
    res.status(400).json({ message: 'isAcknowledged must be true or false' })
    return
  }
  try {
    res.json({ reminder: until === null ? acknowledgeReminder(req.params.reminderId, isAcknowledged === true) : snoozeReminder(req.params.reminderId, until) })
  } catch (error) {
    if (error instanceof ReminderNotFoundError) {
      res.status(404).json({ message: 'Reminder not found' })
      return
    }
    if (error instanceof ReminderNotFiredError) {
      res.status(409).json({ message: "This reminder hasn't fired yet" })
      return
    }
    if (error instanceof ReminderAcknowledgedError) {
      res.status(409).json({ message: 'This reminder is already done' })
      return
    }
    throw error
  }
  broadcastOffice()
  syncReminderNotices()
})

/** 울렸든 아니든 지운다 */
app.delete('/api/reminders/:reminderId', (req, res) => {
  try {
    removeReminder(req.params.reminderId)
  } catch (error) {
    if (error instanceof ReminderNotFoundError) {
      res.status(404).json({ message: 'Reminder not found' })
      return
    }
    throw error
  }
  res.json({})
  broadcastOffice()
  syncReminderNotices()
})

/** 알림 스트림(폰)에 지금 알림 목록을 넘긴다: 새 회차를 알리고, 확인·미루기·삭제된 것을 걷는다. 던지지 않는다 (hq 를 못 읽으면 다음 30초 회차에) */
function syncReminderNotices(): void {
  try {
    void noticeStream.syncReminders(listReminders())
  } catch {
    // 다음 회차에
  }
}

/** 알림 울리기 간격. 화면 입력이 분 단위라 30초면 충분하고 hq.json 읽기를 줄인다 */
const REMINDER_TICK_MS = 30_000
/** hq.json 을 못 읽어 울리기를 건너뛰는 중. 30초마다 같은 로그가 쌓이지 않게 상태가 바뀔 때만 로그를 남긴다 */
let isReminderTickFailing = false

/**
 * 시각이 된 알림을 울리고(firedAt) 확인한 지 7일 지난 것을 지운다. 울린 것이 있으면 화면에 office 를 다시 보낸다 (트레이는 /api/reminders 를 폴링한다).
 * 5분마다 다시 울리기는 저장 없이 firedAt 으로 센다 — 폰은 여기서(syncReminderNotices), 트레이는 자기 폴링에서.
 * 요청 처리 밖(시작·주기)에서 불리므로 던지지 않는다 — hq.json 을 못 읽으면 그 회차만 건너뛴다
 */
function fireReminders(): void {
  try {
    const { fired, prunedCount } = fireDueReminders()
    if (isReminderTickFailing) console.log('알림 울리기 복구')
    isReminderTickFailing = false
    for (const reminder of fired) console.log(`알림 ${reminder.id} 울림${reminder.isLate ? ' (늦음)' : ''} (예정 ${reminder.at})`)
    if (prunedCount > 0) console.log(`확인한 지 보관 기간이 지난 알림 ${prunedCount}개를 지움`)
    if (fired.length > 0) broadcastOffice()
    syncReminderNotices()
  } catch (error) {
    if (!isReminderTickFailing) console.error(`알림 울리기 실패 (${REMINDER_TICK_MS / 1000}초 뒤 다시): ${error}`)
    isReminderTickFailing = true
  }
}

// ---------- 예약 보내기 (hq.json 최상위 scheduledMessages. 정한 시각에 웹 세션 입력으로 글을 한 번 보낸다 — 꼴은 @pray/host/scheduledMessage, 판정은 scheduledSend.ts) ----------

const SCHEDULED_TEXT_MESSAGES = {
  length: 'Text must be 1 to 10,000 characters',
  slash: "Text can't start with / (slash commands aren't sent)",
  backslash: "Text can't end with \\",
} as const

/** 예약 보내기 회차 간격 (알림과 같은 30초) */
const SCHEDULED_TICK_MS = 30_000

/** 세션에서 진행 중인 서버 일 (그동안 pty 에 글을 쓰면 섞인다) */
function sessionActivity(sessionId: string): SessionActivity | null {
  if (activeHandover(sessionId)) return 'handover'
  if (unqueues.has(sessionId)) return 'unqueue'
  if (interrupts.has(sessionId)) return 'interrupt'
  if (btwTyping.has(sessionId)) return 'btw'
  if (approvals.has(sessionId)) return 'approval'
  return null
}

/** 예약 보내기 판정 칸 (회차와 비서 보내기가 같이 쓴다). hq 를 읽어 던질 수 있다 */
function scheduledContextOf(sessionId: string): Omit<SendContext, 'now' | 'lastDeferReason'> {
  const isOnHost = host.sessions.some((s) => s.sessionId === sessionId)
  const attendance = isOnHost
    ? 'present'
    : listWebSessions().some((s) => s.sessionId === sessionId)
      ? 'break'
      : listOffDuty().some((s) => s.sessionId === sessionId)
        ? 'off'
        : 'missing'
  return {
    isHostReachable: host.isReachable,
    attendance,
    hookStatus: hookStates.get(sessionId)?.status ?? null,
    hasHeldQuestion: heldQuestions.has(sessionId),
    activity: sessionActivity(sessionId),
    lastInputAt: lastInputAt.get(sessionId) ?? null,
  }
}

const scheduledSender = new ScheduledSender({
  now: () => new Date(),
  sleep,
  tidy: (now, isStartup) => tidyScheduledMessages(now, isStartup),
  update: updateScheduledMessage,
  contextOf: scheduledContextOf,
  submit: submitText,
  enterContextOf: (sessionId) => ({
    isHostReachable: host.isReachable,
    isOnHost: host.sessions.some((s) => s.sessionId === sessionId),
    hookStatus: hookStates.get(sessionId)?.status ?? null,
    hasHeldQuestion: heldQuestions.has(sessionId),
  }),
  lastPromptAt: (sessionId) => hookStates.get(sessionId)?.lastPromptAt ?? null,
  onChange: () => {
    try {
      broadcastOffice()
    } catch (error) {
      console.error(`예약 보내기 화면 갱신 실패: ${error}`)
    }
  },
  // 비서가 보낸 것(지금 보내기·예약)은 실제로 글을 쓸 때 지켜보기를 시작한다 (자동 보고) — 미뤄지거나 예약이면 그때까지 기다리지 않는다
  onSubmitting: (message) => {
    if (assistantSendIds.has(message.id)) reportWatches.watch(message.sessionId, Date.now(), message.text)
  },
  onSettled: (message, outcome) => {
    if (!assistantSendIds.has(message.id)) return
    if (outcome === 'entered') assistantSendIds.delete(message.id)
    else reportWatches.unwatch(message.sessionId)
    if (outcome === 'failed') assistantSendIds.delete(message.id)
  },
  log: (line) => console.log(line),
  logError: (line) => console.error(line),
})

/** 목록 (넣은 순서). 화면은 office SSE 로도 받는다 */
app.get('/api/scheduled-messages', (_req, res) => {
  res.json({ scheduledMessages: listScheduledMessages() })
})

/** 사람이 등록 { sessionId, text, at }. 웹 세션(근무·휴식·퇴근 기록)만 — 외부 세션은 409, 어디에도 없으면 404 */
app.post('/api/scheduled-messages', async (req, res) => {
  const { sessionId, text: rawText, at: rawAt } = (req.body ?? {}) as { sessionId?: unknown; text?: unknown; at?: unknown }
  if (typeof sessionId !== 'string' || !isSessionId(sessionId)) {
    res.status(400).json({ message: 'Invalid session ID' })
    return
  }
  const text = parseScheduledText(rawText)
  if ('error' in text) {
    res.status(400).json({ message: SCHEDULED_TEXT_MESSAGES[text.error] })
    return
  }
  const at = parseReminderAt(rawAt, new Date())
  if ('error' in at) {
    res.status(400).json({ message: REMINDER_AT_MESSAGES[at.error] })
    return
  }
  const isWeb =
    host.sessions.some((s) => s.sessionId === sessionId) ||
    listWebSessions().some((s) => s.sessionId === sessionId) ||
    listOffDuty().some((s) => s.sessionId === sessionId)
  if (!isWeb) {
    if (await isLiveSession(sessionId)) res.status(409).json({ message: 'Only web sessions can get scheduled messages' })
    else res.status(404).json({ message: 'Session not found' })
    return
  }
  res.json({ scheduledMessage: addScheduledMessage(sessionId, text.text, at.at) })
  broadcastOffice()
})

/** 실패 확인·확인 취소. 실패가 아니면 409 */
app.patch('/api/scheduled-messages/:messageId', (req, res) => {
  const { isAcknowledged } = (req.body ?? {}) as { isAcknowledged?: unknown }
  if (typeof isAcknowledged !== 'boolean') {
    res.status(400).json({ message: 'isAcknowledged must be true or false' })
    return
  }
  try {
    res.json({ scheduledMessage: acknowledgeScheduledMessage(req.params.messageId, isAcknowledged) })
  } catch (error) {
    if (error instanceof ScheduledMessageNotFoundError) {
      res.status(404).json({ message: 'Scheduled message not found' })
      return
    }
    if (error instanceof ScheduledMessageNotFailedError) {
      res.status(409).json({ message: 'Only failed messages can be acknowledged' })
      return
    }
    throw error
  }
  broadcastOffice()
})

/** 보내기 전·보낸 뒤·실패 어느 것이든 지운다. 보내는 중이면 409 */
app.delete('/api/scheduled-messages/:messageId', (req, res) => {
  try {
    removeScheduledMessage(req.params.messageId)
  } catch (error) {
    if (error instanceof ScheduledMessageNotFoundError) {
      res.status(404).json({ message: 'Scheduled message not found' })
      return
    }
    if (error instanceof ScheduledMessageSendingError) {
      res.status(409).json({ message: 'This message is being sent' })
      return
    }
    throw error
  }
  res.json({})
  broadcastOffice()
})

// ---------- 비서 (Pray 가 만든 전용 웹 세션. 규칙은 assistant.ts·assistantPrompt.ts, 저장은 hq.json assistant) ----------

/** 비서 세션의 확인 2단계 (서버 메모리) */
const assistantGate = new ConfirmGate()
/** assistantGate 가 세던 비서 세션. 비서가 새로 만들어지면 센 것을 버린다 */
let assistantGateSessionId: string | null = null
/** 비서를 바꾸는 중인 마지막 일 (Live·늘 띄우기·Hand over 가 겹쳐 둘을 만들지 않게. runAssistantStep) */
let assistantStarting: Promise<unknown> | null = null
/** 늘 띄우기 간격 */
const ASSISTANT_KEEP_ALIVE_MS = 60_000
/** 호스트가 붙은 뒤 첫 늘 띄우기까지 (호스트 세션 목록을 기다린다) */
const ASSISTANT_FIRST_CHECK_DELAY_MS = 3_000
/** 비서 보내기 결과를 기다리는 최대 시간 (예약 보내기의 Enter 최대 8초 + UserPromptSubmit 확인 15초) */
const ASSISTANT_SEND_WAIT_MS = 25_000
/** 비서 보내기 연출을 받는 화면들 (앱 전체 Live 의 따라가기) */
const liveShows = new LiveShowHub()
/** 사람이 비서를 끊은 횟수 (보내기 확인이 기다리는 사이 끊겼는지) */
let assistantInterruptCount = 0
/** 비서의 지금 보내기가 만든, 아직 보내지 않았을 수 있는 예약 메시지 ID. 끊으면 지운다 */
const assistantSendNowIds = new Set<string>()
/** 끊겨서 멈춘 비서 세션. 그 세션에 하는 다음 사람 말에 INTERRUPTED_NOTE 를 붙인다 */
let interruptedAssistantId: string | null = null
let interruptedAt = 0
/** 진행 중인 비서 끊기 수. 그동안 온 사람 말은 끊기 전에 친 말의 늦은 훅일 수 있어 PC 조작을 다시 시작할 새 말로 보지 않는다 */
let runningAssistantInterrupts = 0
/** 끊은 뒤 사람의 새 말을 기다리며 자동 보고를 붙잡는 최대 시간 (보고가 먼저 들어가면 새 말이 그 뒤로 밀린다) */
const REPORT_HOLD_MS = 60_000
/** PC 조작 (screenControl.ts). 상태가 바뀔 때마다 전역 SSE `screen-control` 로 알린다 */
const screenControl = new ScreenControl({
  openDriver: () => openScreenHelper(),
  now: Date.now,
  sleep: abortableSleep,
  onChange: (state) => {
    if (!screenControl.isCardUp) screenLive.close()
    for (const sub of subscribers) sendSse(sub, 'screen-control', state)
  },
  log: (id, at, entry) => appendScreenLog(join(dataDir(), 'logs', 'screen-control.log'), id, at, entry),
})
/** 다른 기기의 카드가 끌어가는 연속 화면 (screenLive.ts) */
const screenLive = new ScreenLive({ openDriver: () => openScreenHelper(), now: Date.now, isUp: () => screenControl.isCardUp })
/** 지금 조작을 시작했거나 모드가 묶인 비서 세션. 그 세션이 끝나거나 바뀌면(/clear·Hand over) 조작도 멈추고 모드도 끈다 */
let screenControlSessionId: string | null = null
/** 비서가 지시한 세션 지켜보기 (자동 보고, assistantReport.ts). 서버 메모리 */
const reportWatches = new ReportWatches()
/**
 * 비서가 보낸 예약 메시지 ID (지금 보내기도 지금 시각의 예약이다). 보낼 때 지켜보기를 시작하고(scheduledSender onSubmitting) 끝나면 뺀다.
 * 서버 메모리라 서버 ↻ 뒤 보내는 비서 예약은 지켜보지 않는다. 사람이 지운 것은 보내지 않아 남지만 작은 ID 하나다
 */
const assistantSendIds = new Set<string>()
/** 비서에게 아직 못 보낸 보고 */
const reportOutbox = new ReportOutbox<{ sessionId: string; kind: ReportKind }>()
/** 보고를 보내 보는 간격 (비서가 바쁘거나 승인 대기·사람이 입력 중이면 다음에) */
const REPORT_FLUSH_MS = 2_000
let isFlushingReports = false

/**
 * 지켜보던 세션의 차례가 끝났다: 지시가 대기열에 들어가 아직 꺼내지지 않았으면 이 끝은 앞 차례의 것이라 다음 Stop 을 기다린다.
 * 대기열을 꺼낼 때는 훅이 없어 jsonl 로 가른다 (queueTraceOf). jsonl 을 못 읽으면 보고한다 (보고를 놓치는 것보다 낫다)
 */
async function judgeReportTurnEnd(sessionId: string): Promise<void> {
  const text = reportWatches.textOf(sessionId)
  let trace: QueueTrace | null = null
  try {
    const since = reportWatches.sinceOf(sessionId) ?? 0
    const transcript = text === null ? null : await findTranscriptSince(sessionId, since - TRACE_SLACK_MS)
    if (transcript?.text && text !== null) trace = queueTraceOf(transcript.text, text, since)
  } catch (error) {
    console.error(`비서 보고 차례 판정 실패 (${sessionId.slice(0, 8)}): ${error}`)
  }
  const kind = reportWatches.onTurnEnd(sessionId, trace, Date.now())
  if (!kind && trace?.isQueued) console.log(`비서 보고 미룸 → ${sessionId.slice(0, 8)} (지시가 대기열에 있어 다음 차례 끝을 기다림)`)
  queueReport(sessionId, kind)
}

/** 지켜보던 세션에 알릴 일이 생겼다. 비서 자신은 지켜보지 않는다 */
function queueReport(sessionId: string, kind: ReportKind | null): void {
  if (!kind) return
  reportOutbox.push({ sessionId, kind })
  console.log(`비서 보고 대기 → ${sessionId.slice(0, 8)} ${kind}`)
  void flushReports()
}

/**
 * 모인 보고를 비서에게 한 줄로 보낸다 — 예약 보내기와 같은 판정(sendDecision)·같은 보내기 길(ScheduledSender.sendText):
 * 비서가 차례 중이면 Claude Code 대기열로, 승인 대기·질문·사람이 2초 안에 입력·다른 동작 중·휴식·퇴근이면 다음에 다시 본다 (퇴근 비서는 늘 띄우기가 되살린다).
 * 요청 처리 밖이라 던지지 않는다
 */
async function flushReports(): Promise<void> {
  if (isFlushingReports || reportOutbox.size === 0) return
  isFlushingReports = true
  let items: { sessionId: string; kind: ReportKind }[] = []
  try {
    const assistantId = readAssistant()?.sessionId ?? null
    if (!assistantId) return
    if (interruptedAssistantId === assistantId && Date.now() - interruptedAt < REPORT_HOLD_MS) return
    const decision = sendDecision({ at: new Date().toISOString() }, { ...scheduledContextOf(assistantId), now: new Date(), lastDeferReason: null })
    if (decision.kind !== 'send') return
    items = reportOutbox.take().filter((item) => item.sessionId !== assistantId)
    if (items.length === 0) return
    const { sessions } = await snapshotPayload()
    const named = items.map((item) => {
      const session = sessions.find((s) => s.id === item.sessionId)
      return { ...item, name: session ? spokenNameOf(session) : item.sessionId.slice(0, 8) }
    })
    const outcome = await scheduledSender.sendText(assistantId, reportText(named))
    if (outcome.kind === 'entered') console.log(`비서 보고 보냄 (${items.length}개)`)
    else if (outcome.kind === 'blocked') console.log(`비서 보고: Enter 직전에 막힘 (${outcome.reason}) — 글은 비서 입력칸에 남음`)
    else {
      reportOutbox.putBack(items)
      items = []
    }
  } catch (error) {
    if (items.length) reportOutbox.putBack(items)
    console.error(`비서 보고 보내기 실패 (다음에 다시): ${error}`)
  } finally {
    isFlushingReports = false
  }
}
setInterval(() => void flushReports(), REPORT_FLUSH_MS)

type AssistantOpenResult = { sessionId: string; state: 'present' | 'break' | 'resumed' | 'created' } | { error: 'host-unreachable' }

/** 지금 고른 비서 인물의 이름 (Amy·Pray). hq.json 을 못 읽으면 던진다 */
function currentAssistantName(): string {
  return assistantNameOf(assistantCharacterOf(readAssistantCharacter()))
}

/** 비서 전용 폴더 (설정 폴더 안. 팀 폴더가 아니라 Focus Zone 에 보인다) */
function assistantDir(): string {
  return join(dataDir(), 'assistant')
}

/** 비서 세션의 UserPromptSubmit = 사람의 새 입력 (확인 2단계가 센다). 화면에서 짚어 둔 자리가 있으면 그 말과 함께 비서에게 줄 글을 준다 */
function noteAssistantPrompt(sessionId: string, prompt: unknown): string | null {
  let assistantId: string | null
  try {
    assistantId = readAssistant()?.sessionId ?? null
  } catch (error) {
    // 훅 처리는 계속한다. 못 세면 확인이 통과하지 않을 뿐이다 (안전한 쪽)
    console.error(`비서 기록 읽기 실패 (훅): ${error}`)
    return null
  }
  if (!assistantId || sessionId !== assistantId) return null
  if (assistantGateSessionId !== assistantId) {
    assistantGate.reset()
    assistantGateSessionId = assistantId
  }
  if (!assistantGate.notePrompt(prompt)) return null
  const interrupted = interruptedAssistantId === sessionId ? INTERRUPTED_NOTE : null
  interruptedAssistantId = null
  if (runningAssistantInterrupts === 0) screenControl.noteHumanPrompt()
  if (sessionId !== screenControlSessionId || typeof prompt !== 'string') return interrupted
  screenControl.hear(prompt)
  const pointed = screenLive.screen && screenControl.takePoint(screenLive.screen)
  return [interrupted, pointed].filter(Boolean).join('\n') || null
}

/**
 * 비서를 띄워 둔다 (assistantPlanOf): 근무·휴식이면 그대로, 퇴근 기록이면 resume, 기록이 없으면(처음·대화 없이 끝나 지워짐) 새로 만든다.
 * 동시에 불리면 하나를 기다린다 (Hand over 도 같은 줄). hq.json 을 못 읽으면 던진다
 */
function ensureAssistant(): Promise<AssistantOpenResult> {
  return runAssistantStep(startAssistant)
}

/** 비서를 바꾸는 일(띄우기·Hand over)을 한 번에 하나씩 */
function runAssistantStep<T extends AssistantOpenResult | AssistantHandOverResult>(step: () => Promise<T>): Promise<T> {
  const previous = assistantStarting ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(step)
  const settled = next.finally(() => {
    if (assistantStarting === settled) assistantStarting = null
  })
  assistantStarting = settled
  return next
}

async function startAssistant(): Promise<AssistantOpenResult> {
  const record = readAssistant()
  const offDuty = record ? listOffDuty().find((r) => r.sessionId === record.sessionId) : undefined
  const plan = assistantPlanOf({
    hasRecord: record !== null,
    isRunning: record !== null && host.sessions.some((s) => s.sessionId === record.sessionId),
    isOnBreak: record !== null && listWebSessions().some((s) => s.sessionId === record.sessionId),
    hasOffDutyWithFolder: offDuty !== undefined && existsSync(offDuty.cwd),
  })
  if (record && (plan === 'present' || plan === 'break')) return { sessionId: record.sessionId, state: plan }
  if (record && plan === 'resume') {
    if (!host.send({ type: 'resume', sessionId: record.sessionId })) return { error: 'host-unreachable' }
    console.log(`비서 다시 출근 (${record.sessionId.slice(0, 8)}${offDuty ? `, 퇴근 이유 ${offDuty.reason}` : ''})`)
    return { sessionId: record.sessionId, state: 'resumed' }
  }
  if (!host.isReachable) return { error: 'host-unreachable' }
  const next = prepareAssistant(currentAssistantName(), ASSISTANT_POSITION)
  if (!sendAssistantSpawn(next)) return { error: 'host-unreachable' }
  const { sessionId } = next
  console.log(`비서 새로 만듦 (${sessionId.slice(0, 8)}${record ? `, 이전 ${record.sessionId.slice(0, 8)}` : ''})`)
  return { sessionId, state: 'created' }
}

/**
 * 새 비서 세션을 준비한다: 새 ID·새 토큰을 hq.json assistant 에 넣고(이 순간부터 옛 비서는 비서가 아니다 — 목록 isAssistant·토큰·비서실이 새 세션으로),
 * 이름·역할, 폴더 신뢰. 인물은 저장하지 않는다 (비서는 늘 전용 인물 → dotLookOf).
 * **hq.json 쓰기는 호스트에 kill·spawn 을 보내기 전에 끝낸다** — 보낸 뒤에 쓰면 호스트가 같은 때 webSessions·offDuty 를 쓰며 서로 덮어쓴다 (→ office-art.md 팀원 spawn)
 */
function prepareAssistant(name: string, position: string): { sessionId: string; token: string; cwd: string } {
  const cwd = assistantDir()
  mkdirSync(cwd, { recursive: true })
  const sessionId = randomUUID()
  const token = newAssistantToken()
  setAssistant({ sessionId, token, createdAt: new Date().toISOString() })
  assistantGate.reset()
  assistantGateSessionId = sessionId
  setSessionName(sessionId, name)
  setPosition(sessionId, position)
  if (markFolderTrusted(cwd) === false) console.error(`비서 폴더 신뢰 기록 실패: ${cwd}`)
  return { sessionId, token, cwd }
}

/** 준비한 비서를 띄운다. 호스트에 못 보냈으면 false */
function sendAssistantSpawn({ sessionId, token, cwd }: { sessionId: string; token: string; cwd: string }): boolean {
  return host.send({ type: 'spawn', sessionId, cwd, extraArgs: assistantExtraArgs(token, `http://127.0.0.1:${PORT}`) })
}

type AssistantHandOverResult = { sessionId: string; previousSessionId: string } | { error: 'host-unreachable' | 'no-assistant' | 'on-break' | 'handing-over' }

/**
 * 비서 Hand over: 지금 비서를 끝내고(화면 종료와 같은 kill, dismissed 퇴근) 새 세션을 비서로 띄운 뒤 옛 비서 히스토리를 첫 메시지로 보낸다 (지시자 인계와 같은 handOverHistory).
 * 이름은 고른 인물(Amy·Pray), 역할은 늘 Assistant, 인물·비서실·도구는 hq.json assistant 를 따라 새 세션으로 간다. 옛 비서는 토큰이 바뀌어 도구를 못 쓰고 다시 출근도 막힌다
 */
async function handOverAssistant(): Promise<AssistantHandOverResult> {
  const record = readAssistant()
  if (!record) return { error: 'no-assistant' }
  if (!host.isReachable) return { error: 'host-unreachable' }
  const oldId = record.sessionId
  if (activeHandover(oldId)) return { error: 'handing-over' }
  const isRunning = host.sessions.some((s) => s.sessionId === oldId)
  // 휴식 중인 비서는 kill 이 닿지 않고 호스트가 나중에 되살려 비서 아닌 옛 세션이 다시 뜬다
  if (!isRunning && listWebSessions().some((s) => s.sessionId === oldId)) return { error: 'on-break' }
  const name = currentAssistantName()
  const next = prepareAssistant(name, ASSISTANT_POSITION)
  // 옛 비서를 먼저 끝낸다 (같은 폴더의 두 claude 가 겹치는 때를 줄인다). 못 보냈으면 옛 비서를 되돌린다
  if (isRunning && !endWebSession(oldId)) {
    setAssistant(record)
    return { error: 'host-unreachable' }
  }
  if (!sendAssistantSpawn(next)) return { error: 'host-unreachable' }
  const { sessionId } = next
  console.log(`비서 Hand over (${oldId.slice(0, 8)} → ${sessionId.slice(0, 8)})`)
  handovers.set(sessionId, startHandover(oldId, name, Date.now()))
  void handOverHistory(sessionId, oldId, 'assistant')
  return { sessionId, previousSessionId: oldId }
}

/** 늘 띄우기 다시 시도 간격 (같은 실패를 1분마다 되풀이하지 않게) */
const assistantRetry = new AssistantRetry()
/** 늘 띄우기 실패 로그를 실패·복구로 바뀔 때만 */
let isAssistantKeepFailing = false

/**
 * 늘 띄우기 (서버가 뜨고 호스트가 붙을 때, 그 뒤 1분마다). 비서는 늘 있는 고정 직원이라 처음부터 만들고, 사람이 화면에서 끝낸 것도 다시 띄운다.
 * 호스트가 없으면 조용히 넘어가고, 띄웠는데 다음 점검에도 근무가 아니면 간격을 늘린다 (AssistantRetry). 요청 처리 밖이라 던지지 않는다
 */
async function keepAssistantAlive(): Promise<void> {
  if (!host.isReachable) return
  try {
    const now = Date.now()
    const record = readAssistant()
    const isAlive = record !== null && (host.sessions.some((s) => s.sessionId === record.sessionId) || listWebSessions().some((s) => s.sessionId === record.sessionId))
    if (isAlive) {
      assistantRetry.noteAlive()
      isAssistantKeepFailing = false
      return
    }
    if (!assistantRetry.canTry(now)) return
    const result = await ensureAssistant()
    if ('error' in result) return
    if (result.state === 'present' || result.state === 'break') {
      assistantRetry.noteAlive()
      return
    }
    if (assistantRetry.failures > 0) console.error(`비서가 떠 있지 않아 다시 띄움 (연달아 ${assistantRetry.failures}번째, 다음 시도는 점점 늦게)`)
    assistantRetry.noteStarted(now)
    void broadcast()
    isAssistantKeepFailing = false
  } catch (error) {
    if (!isAssistantKeepFailing) console.error(`비서 늘 띄우기 실패: ${error}`)
    isAssistantKeepFailing = true
  }
}

/**
 * 설정 창 Assistant 탭의 비서 인물 고르기: { character: 'amy' | 'pray' } → { character }. hq.json assistant.character 에 둔다 (모든 기기의 목록·사무실·트레이 얼굴이 같게).
 * 이름도 이 인물을 따른다(목록이 내보낼 때). 떠 있는 비서의 jsonl·지침은 바꾸지 않는다
 */
app.put('/api/assistant/character', (req, res) => {
  const character = (req.body as { character?: unknown } | undefined)?.character
  if (!isAssistantCharacter(character)) {
    res.status(400).json({ message: 'Character must be amy or pray' })
    return
  }
  setAssistantCharacter(character satisfies AssistantCharacterId)
  res.json({ character })
  void broadcast()
})

/** Live 가 비서를 잡을 때 (목록에 근무·휴식 비서가 없으면): 비서를 띄워 두고 그 세션 ID 를 준다 (없으면 만든다) */
app.post('/api/assistant', async (_req, res) => {
  const result = await ensureAssistant()
  if ('error' in result) {
    res.status(503).json({ message: 'Not connected to session host' })
    return
  }
  res.json(result)
  void broadcast()
})

/** 화면 Hand over: 새 세션이 비서를 잇는다 → { sessionId, previousSessionId } */
app.post('/api/assistant/hand-over', async (_req, res) => {
  let result: AssistantHandOverResult
  try {
    result = await runAssistantStep(handOverAssistant)
  } catch (error) {
    console.error(`비서 Hand over 실패: ${error}`)
    res.status(500).json({ message: "Couldn't hand over the assistant" })
    return
  }
  if ('error' in result) {
    const [status, message] = {
      'host-unreachable': [503, 'Not connected to session host'],
      'no-assistant': [404, 'There is no assistant yet'],
      'on-break': [409, 'The assistant is on a break — hand over once it is back'],
      'handing-over': [409, 'The assistant is still taking over — wait for its reply'],
    }[result.error] as [number, string]
    res.status(status).json({ message })
    return
  }
  res.json(result)
  void broadcast()
})

/**
 * 비서 MCP 전용 경로: 이 PC 요청이고 비서 토큰(hq.json assistant.token, 그 세션 --mcp-config env 에만 있다)이 맞아야 한다.
 * 다른 세션(리드·팀원)의 MCP 에는 토큰이 없어 이 도구를 못 쓴다. 문구는 비서 claude 가 읽어 한국어다
 */
app.use('/api/assistant/tools', (req, res, next) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: '비서 도구는 이 PC 에서만 쓸 수 있다' })
    return
  }
  let token: string | null
  try {
    token = readAssistant()?.token ?? null
  } catch (error) {
    console.error(`비서 기록 읽기 실패: ${error}`)
    res.status(500).json({ message: 'hq.json 을 읽지 못했다' })
    return
  }
  if (!isAssistantToken(req.get(ASSISTANT_TOKEN_HEADER), token)) {
    res.status(403).json({ message: '비서 세션만 쓸 수 있는 도구다' })
    return
  }
  next()
})

app.get('/api/assistant/tools/overview', async (_req, res) => {
  const { sessions, isHostReachable } = await snapshotPayload()
  res.json({ isHostReachable, ...overviewOf(sessions, listTeams(), readAssistant()?.sessionId ?? null, listAssistantFocusSessions()) })
})

app.get('/api/assistant/tools/sessions/:id/conversation', async (req, res) => {
  const count = parseReadCount(req.query.count)
  if (count === null) {
    res.status(400).json({ message: 'count 는 1~20 정수' })
    return
  }
  const { sessions } = await snapshotPayload()
  const session = sessions.find((s) => s.id === req.params.id)
  if (!session) {
    res.status(404).json({ message: '그 세션이 목록에 없다 (assistant_overview 의 sessionId 를 써라)' })
    return
  }
  const messages = await chatMessagesOf(session.id)
  const held = heldQuestions.get(session.id)
  const hook = hookStates.get(session.id)
  // 무엇을 기다리는지 (승인 막대·질문 카드에 답하려면 사람에게 이것을 말하고 확인을 받는다)
  const waiting = held
    ? { kind: 'question', questions: held.questions.map((q) => ({ question: q.question, options: q.options.map((o) => o.label), multiSelect: q.multiSelect })) }
    : hook?.status === 'needs-approval' && session.attendance === 'present'
      ? hook.pendingTool === 'AskUserQuestion'
        ? { kind: 'question', questions: null, note: '서버가 질문을 붙잡지 못했다 (재시작 등). 사람이 터미널 탭에서 답해야 한다' }
        : { kind: 'approval', tool: hook.pendingTool, input: pendingToolInputOf(messages, hook.pendingTool) }
      : null
  res.json({
    name: spokenNameOf(session),
    status: session.status,
    attendance: session.attendance,
    waiting,
    messages: recentConversationOf(messages, count),
  })
})

app.get('/api/assistant/tools/daily', async (req, res) => {
  const result = await buildDailyReport(req.query.date)
  if (result.status !== 200) {
    res.status(result.status).json({ message: result.status === 400 ? '날짜는 YYYY-MM-DD, 오늘부터 7일 전까지' : '오늘 한 일을 만들지 못했다' })
    return
  }
  res.json(dailySummaryOf(result.body))
})

/** 사람에게만 가는 알림. 확인 없이 등록한다 (다른 세션에 영향이 없다). 만든 이는 사람(user) — 비서가 사람 대신 등록한 것 */
app.post('/api/assistant/tools/reminders', (req, res) => {
  const { text: rawText, at: rawAt } = (req.body ?? {}) as { text?: unknown; at?: unknown }
  const text = parseTodoText(rawText)
  if (text === null) {
    res.status(400).json({ message: '알림 글은 1~500자' })
    return
  }
  const at = parseReminderAt(rawAt, new Date())
  if ('error' in at) {
    res.status(400).json({ message: `시각이 틀렸다 (${at.error})` })
    return
  }
  res.json({ reminder: addReminder(text, at.at, { kind: 'user' }) })
  broadcastOffice()
})

/** 보낼 수 있는 대상인지: 웹 세션(휴식이면 돌아온 뒤, 퇴근이면 바로 보내기일 때만 — 다시 출근시킨 뒤), 비서 자신 아님. 틀리면 그 이유 (비서가 읽는다) */
async function sendTargetProblem(sessionId: string, isScheduled: boolean): Promise<{ status: number; message: string } | null> {
  if (!isSessionId(sessionId)) return { status: 400, message: 'sessionId 꼴이 틀렸다' }
  if (sessionId === readAssistant()?.sessionId) return { status: 400, message: '비서 자신에게는 보낼 수 없다' }
  const { sessions } = await snapshotPayload()
  const session = sessions.find((s) => s.id === sessionId)
  if (!session) return { status: 404, message: '그 세션이 목록에 없다' }
  if (session.kind !== 'web') return { status: 409, message: '외부 세션(터미널·IDE)에는 보낼 수 없다. 관찰만 한다' }
  if (session.attendance === 'off' && isScheduled) return { status: 409, message: '퇴근한 세션에는 예약하지 않는다. 바로 보내기로 다시 출근시켜 보내라' }
  return null
}

/** 다시 출근 뒤 호스트 목록에 오기를 기다리는 최대 시간 */
const CLOCK_IN_WAIT_MS = 30_000
/** 호스트 목록에 온 뒤 claude 입력칸이 뜨기를 기다리는 시간 (팀원 첫 지시를 4초 뒤 치는 것과 같은 까닭. resume 은 SessionStart 훅이 오지 않아 알 길이 없다) */
const CLOCK_IN_SETTLE_MS = 5_000

/**
 * 퇴근 세션에 보내기 전 다시 출근: 화면 Clock in 과 같은 resumeRoute(리드가 바뀜·넘겨준 비서·폴더 없음 409 등 그대로) →
 * 호스트 목록에 올 때까지(최대 30초) → 5초 더. 실패면 비서가 읽을 이유
 */
async function clockInForSend(sessionId: string): Promise<{ status: number; message: string } | null> {
  const result = await invokeRoute(resumeRoute, sessionId, {})
  if (result.status !== 200) return { status: result.status, message: routeFailureText('다시 출근시키지 못해 보내지 않았다', result.status, result.body) }
  console.log(`비서 보내기: 다시 출근 → ${sessionId.slice(0, 8)}`)
  const deadline = Date.now() + CLOCK_IN_WAIT_MS
  while (!host.sessions.some((s) => s.sessionId === sessionId)) {
    if (Date.now() >= deadline) return { status: 504, message: '다시 출근은 보냈지만 30초 안에 뜨지 않아 보내지 않았다. 잠시 뒤 assistant_overview 로 보고 다시 보내라' }
    await sleep(500)
  }
  await sleep(CLOCK_IN_SETTLE_MS)
  return null
}

/**
 * 보내기 1단계: 확인 ID 를 만들고 사람에게 읽어 줄 글을 준다. 아무것도 보내지 않는다.
 * at 이 있으면 예약 보내기(그 시각), 없으면 확인 뒤 바로 보낸다. 새 prepare 는 앞 것을 버린다
 */
app.post('/api/assistant/tools/sends', async (req, res) => {
  const { sessionId, text: rawText, at: rawAt } = (req.body ?? {}) as { sessionId?: unknown; text?: unknown; at?: unknown }
  if (typeof sessionId !== 'string') {
    res.status(400).json({ message: 'sessionId 가 필요하다' })
    return
  }
  const text = parseScheduledText(rawText)
  if ('error' in text) {
    res.status(400).json({ message: text.error === 'length' ? '글은 1~10,000자' : text.error === 'slash' ? '/ 로 시작하는 글(슬래시 명령)은 보내지 않는다' : '글이 \\ 로 끝나면 안 된다' })
    return
  }
  let at: string | null = null
  if (rawAt !== undefined && rawAt !== null && rawAt !== '') {
    const parsed = parseReminderAt(rawAt, new Date())
    if ('error' in parsed) {
      res.status(400).json({ message: `예약 시각이 틀렸다 (${parsed.error})` })
      return
    }
    at = parsed.at
  }
  const problem = await sendTargetProblem(sessionId, at !== null)
  if (problem) {
    res.status(problem.status).json({ message: problem.message })
    return
  }
  const { sessions } = await snapshotPayload()
  const target = sessions.find((s) => s.id === sessionId)!
  const now = Date.now()
  const isClockIn = target.attendance === 'off'
  const pending = assistantGate.prepare({ kind: 'send', id: randomUUID().slice(0, 8), targetId: sessionId, text: text.text, at, isClockIn }, now)
  // 비서가 새로 만들어진 직후라 아직 센 것이 없으면 지금 비서로 맞춘다
  assistantGateSessionId ??= readAssistant()?.sessionId ?? null
  const targetName = spokenNameOf(target)
  res.json({
    confirmId: pending.id,
    target: targetName,
    at,
    expiresAt: new Date(now + CONFIRM_TTL_MS).toISOString(),
    readBack: at
      ? `${targetName} 에게 ${localTimeText(new Date(at))} 에 이렇게 보낼게요: ${text.text}`
      : isClockIn
        ? `${targetName} 은(는) 퇴근해 있어요. 다시 출근시킨 뒤 이렇게 보낼게요: ${text.text}`
        : target.attendance === 'break'
          ? `${targetName} 은(는) 휴식 중이라 돌아오면 이렇게 보낼게요: ${text.text}`
          : `${targetName} 에게 이렇게 보낼게요: ${text.text}`,
    targetStatus: target.status,
    attendance: target.attendance,
    next: '이 readBack 을 사람에게 읽어 주고 보낼지 물은 뒤 차례를 끝내라. 사람이 승낙하면 그 다음 차례에 assistant_confirm_send 를 불러라.',
  })
})

/**
 * 보내기 2단계: prepare 뒤 사람이 정확히 한 번 말한 뒤에만 통과 (ConfirmGate). 통과하면 예약 보내기 경로로 보낸다 —
 * 바로 보내기도 지금 시각의 예약 메시지를 만들고 회차를 한 번 돌린다 (승인 대기·질문·다른 입력 중이면 미루고, 글 → 조용해지면 Enter → UserPromptSubmit 확인. 규칙은 scheduledSend.ts)
 */
app.post('/api/assistant/tools/sends/:confirmId/confirm', async (req, res) => {
  const outcome = assistantGate.confirm('send', req.params.confirmId, Date.now())
  if ('rejection' in outcome) {
    console.log(`비서 보내기 확인 거절 (${req.params.confirmId}): ${outcome.rejection}`)
    res.status(409).json({ message: CONFIRM_REJECTION_MESSAGES[outcome.rejection], code: outcome.rejection })
    return
  }
  const send = outcome.confirmed
  const problem = await sendTargetProblem(send.targetId, send.at !== null)
  if (problem) {
    res.status(problem.status).json({ message: `확인은 됐지만 보낼 수 없다: ${problem.message}` })
    return
  }
  const assistantId = readAssistant()?.sessionId ?? null
  const interruptCount = assistantInterruptCount
  if (send.isClockIn) {
    const clockIn = await clockInForSend(send.targetId)
    if (clockIn) {
      res.status(clockIn.status).json({ message: clockIn.message })
      return
    }
  }
  // 다시 출근을 기다리는 사이 사람이 끊었다
  if (interruptCount !== assistantInterruptCount) {
    res.json({ outcome: 'removed', note: '보내기 전에 사람이 끊었다' })
    return
  }
  // 받는 세션 대화에 "비서가 보낸 지시" 말풍선으로 보이게 (팀장 지시와 같은 기록)
  recordInstruction(send.targetId, assistantId, send.text)
  if (send.at) {
    const message = addScheduledMessage(send.targetId, send.text, send.at, new Date())
    assistantSendIds.add(message.id)
    broadcastOffice()
    console.log(`비서 보내기 확인 → ${send.targetId.slice(0, 8)} (예약 ${send.at}, 메시지 ${message.id})`)
    res.json({ outcome: 'scheduled', at: localTimeText(new Date(send.at)), scheduledMessageId: message.id })
    return
  }
  const { sessions: confirmSessions } = await snapshotPayload()
  const target = confirmSessions.find((s) => s.id === send.targetId)
  console.log(`비서 보내기 확인 → ${send.targetId.slice(0, 8)} (지금${liveShows.followerCount > 0 ? `, Live 따라가는 화면 ${liveShows.followerCount}개` : ''})`)
  // 지금 보내기: Live 로 따라가는 화면이 있으면 연출(그 세션 열기·입력칸에 치기)을 먼저 알리고 그 시간만큼 뒤에 보낸다 (liveShow.ts)
  // 카드·입력칸에 보이는 이름은 역할 없이 (화면이 역할 칩을 따로 둔다)
  let sendNowId: string | null = null
  const result = await sendNowWithShow(send.text, send.targetId, target?.name ?? target?.title ?? send.targetId.slice(0, 8), currentAssistantName(), {
    now: () => Date.now(),
    sleep,
    hub: liveShows,
    decide: () => sendDecision({ at: new Date().toISOString() }, { ...scheduledContextOf(send.targetId), now: new Date(), lastDeferReason: null }),
    add: (at) => {
      const message = addScheduledMessage(send.targetId, send.text, at, new Date())
      // 이 지시로 시작한 차례가 끝나거나 승인·질문을 기다리면 비서에게 알린다 (글을 쓸 때 지켜보기 시작)
      assistantSendIds.add(message.id)
      assistantSendNowIds.add(message.id)
      sendNowId = message.id
      broadcastOffice()
      return message.id
    },
    // 보내기 직전 받는 세션이 차례 중이었으면 글은 대기열에 들어간다 (그 차례가 끝난 뒤 읽는다)
    isTargetWorking: () => hookStates.get(send.targetId)?.status === 'working',
    tick: async () => {
      await Promise.all(scheduledSender.tick())
    },
    statusOf: (id) => listScheduledMessages().find((m) => m.id === id) ?? null,
    resultWaitMs: ASSISTANT_SEND_WAIT_MS,
  }).finally(() => {
    if (sendNowId) assistantSendNowIds.delete(sendNowId)
  })
  if (result.outcome === 'removed') res.json({ ...result, note: '보내기 전에 사람이 지웠다' })
  else if (result.outcome === 'sent')
    res.json({ ...result, note: 'isQueued' in result && result.isQueued ? '받는 세션이 작업 중이라 대기열에 들어갔다. 지금 차례가 끝난 뒤 읽는다' : '받는 세션이 바로 읽기 시작했다' })
  else if (result.outcome === 'deferred')
    res.json({ ...result, note: '지금은 보낼 수 없어 미뤘다 (승인 대기·질문·다른 입력 중 등). 30초마다 다시 보고, 60분 안에 못 보내면 실패로 사람에게 알린다' })
  else res.json(result)
})

/** 팀 폴더의 지금 상태 (폴더·위 폴더·저장소). 폴더가 없으면 위 폴더가 든 저장소를 본다 — 그 안에 만들면 그 저장소 안이다 */
async function teamFolderFactsOf(folder: string): Promise<TeamFolderFacts> {
  const state = await folderState(folder)
  const parent = parentFolderOf(folder)
  const parentState = parent ? await folderState(parent) : 'missing'
  const vcs = state === 'folder' ? detectVcs(folder) : parentState === 'folder' ? detectVcs(parent) : null
  return { state, parentState, vcs }
}

/** 팀 만들기 판정: 입력·그룹·같은 폴더 팀·폴더 상태 (prepare 와 confirm 이 같이 쓴다) */
async function assistantTeamCheck(plan: TeamPlan): Promise<{ steps: TeamSteps } | { problem: { status: number; message: string } }> {
  const problem = teamPlanProblem(plan, readOffice(), focusDirOf(dataDir()))
  if (problem) return { problem }
  const steps = teamStepsOf(plan, await teamFolderFactsOf(plan.folder))
  return 'problem' in steps ? steps : { steps }
}

/**
 * 팀 만들기 1단계: 만들 팀(폴더·git init·그룹)을 정하고 사람에게 읽어 줄 글을 준다. 아무것도 만들지 않는다.
 * 이 PC + 비서 토큰은 위 미들웨어가 본다 (폴더 만들기·git init 은 이 PC 에서만 되는 일)
 */
app.post('/api/assistant/tools/teams', async (req, res) => {
  const body = (req.body ?? {}) as { name?: unknown; folder?: unknown; group?: unknown; gitInit?: unknown; startLead?: unknown; leadPrompt?: unknown }
  const parsed = teamPlanOf(body, readOffice())
  if ('problem' in parsed) {
    res.status(parsed.problem.status).json({ message: parsed.problem.message })
    return
  }
  const checked = await assistantTeamCheck(parsed.plan)
  if ('problem' in checked) {
    res.status(checked.problem.status).json({ message: checked.problem.message })
    return
  }
  const now = Date.now()
  const pending = assistantGate.prepare({ kind: 'create-team', id: randomUUID().slice(0, 8), plan: parsed.plan }, now)
  assistantGateSessionId ??= readAssistant()?.sessionId ?? null
  const { steps } = checked
  res.json({
    confirmId: pending.id,
    team: parsed.plan.name,
    group: parsed.plan.groupName,
    folder: parsed.plan.folder,
    willCreateFolder: steps.createFolder,
    git: steps.git,
    repoRoot: steps.vcs?.root ?? null,
    startLead: parsed.plan.startLead,
    leadPrompt: parsed.plan.leadPrompt,
    expiresAt: new Date(now + CONFIRM_TTL_MS).toISOString(),
    readBack: teamReadBackOf(parsed.plan, steps),
    next: '이 readBack 을 사람에게 읽어 주고 만들지 물은 뒤 차례를 끝내라. 사람이 승낙하면 그 다음 차례에 assistant_confirm_create_team 을 불러라.',
  })
})

/** 새 팀 섬 앵커: 화면 팀 만들기 창과 같은 규칙(spotForNewTeam — 그룹 안 왼쪽 위에서 가장 가까운 빈 자리). 그룹이 없으면 null(hq 기본값) */
async function newTeamSpot(groupId: string): Promise<{ x: number; y: number } | null> {
  const { sessions } = await snapshotPayload()
  return spotForNewTeam(layoutOffice(readOfficeWithVcs(), sessions), groupId)
}

/** 화면이 팀장을 띄울 때 붙이는 역할 (web sessionPosition.ts LEAD_POSITION) */
const LEAD_POSITION = 'Lead'

type TeamLeadStart = { outcome: 'started'; name: string; sessionId: string; isTrustFailed: boolean } | { outcome: 'failed'; reason: string }

/**
 * 팀장 띄우기: 화면과 같은 길 — 이름은 이름 추천(member-name)과 같은 pickMemberName(같은 팀에 쓰인 이름 피함), 역할 Lead, 성별 같이,
 * 인물은 자동 배정, 모델·effort 는 넘기지 않아 사용자 기본값 (화면 세션 추가 창도 넘기지 않는다). 실패는 던지지 않고 이유를 돌려준다
 */
async function startTeamLead(teamId: string, prompt: string | null): Promise<TeamLeadStart> {
  try {
    const picked = pickMemberName(await usedMemberNames(teamId))
    const assistantId = readAssistant()?.sessionId ?? null
    // 첫 지시가 있으면 spawn prompt 로 넘기고(Focus Zone 과 같다) 그 차례를 지켜본다 (자동 보고). 없으면 지켜볼 지시가 없다
    const result = await startWebSession({ teamId, isLead: true, name: picked.name, gender: picked.gender, position: LEAD_POSITION, prompt: prompt ?? undefined }, (sessionId) => {
      if (!prompt) return
      reportWatches.watch(sessionId, Date.now(), prompt)
      recordInstruction(sessionId, assistantId, prompt)
    })
    if ('message' in result) return { outcome: 'failed', reason: `${result.message} (${result.status})` }
    return { outcome: 'started', name: picked.name, sessionId: result.sessionId, isTrustFailed: result.isTrustFailed }
  } catch (error) {
    console.error(`비서 팀장 띄우기 실패 (${teamId}): ${error}`)
    return { outcome: 'failed', reason: String(error) }
  }
}

/** 팀장 결과를 비서가 사람에게 말할 한 줄 (비서 claude 가 읽는다) */
function teamLeadNote(lead: TeamLeadStart | null, prompt: string | null): string {
  if (!lead) return '팀장은 띄우지 않았다 (startLead false). 필요하면 사람이 화면에서 띄운다'
  if (lead.outcome === 'failed') return `팀은 만들었지만 팀장을 띄우지 못했다: ${lead.reason}. 사람에게 알리고 화면에서 띄우시라고 한다`
  const trust = lead.isTrustFailed ? ' 폴더 신뢰 기록에 실패해 터미널 탭에서 신뢰를 허용해야 할 수 있다.' : ''
  return `팀장 ${lead.name} 을(를) 띄웠다 (뜨는 데 몇 초 걸린다).${prompt ? ' 첫 지시를 넘겼고, 끝나면 보고가 온다.' : ''}${trust}`
}

/**
 * 팀 만들기 2단계: prepare 뒤 사람이 정확히 한 번 말한 뒤에만 (ConfirmGate). 폴더·그룹·팀을 다시 보고
 * 폴더 만들기(한 단계) → git init(저장소 안이면 건너뜀) → addTeam(자리는 화면과 같은 빈 자리) → startLead 면 팀장 띄우기.
 * git init 이 실패하면 팀을 만들지 않는다 (/api/team 과 같다). 팀장 띄우기가 실패해도 팀은 남기고 결과 lead 에 이유를 싣는다
 */
app.post('/api/assistant/tools/teams/:confirmId/confirm', async (req, res) => {
  const outcome = assistantGate.confirm('create-team', req.params.confirmId, Date.now())
  if ('rejection' in outcome) {
    console.log(`비서 팀 만들기 확인 거절 (${req.params.confirmId}): ${outcome.rejection}`)
    res.status(409).json({ message: CONFIRM_REJECTION_MESSAGES[outcome.rejection], code: outcome.rejection })
    return
  }
  const { plan } = outcome.confirmed
  const checked = await assistantTeamCheck(plan)
  if ('problem' in checked) {
    res.status(checked.problem.status).json({ message: `확인은 됐지만 만들 수 없다: ${checked.problem.message}` })
    return
  }
  const { steps } = checked
  let isFolderCreated = false
  if (steps.createFolder) {
    try {
      await createFolder(parentFolderOf(plan.folder), win32.basename(plan.folder))
      isFolderCreated = true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      // 그 사이 누가 만들었으면 그대로 쓴다
      if (code !== 'EEXIST' || (await folderState(plan.folder)) !== 'folder') {
        res.status(500).json({ message: `폴더를 만들지 못했다 (${code ?? String(error)}): ${plan.folder}` })
        return
      }
    }
  }
  const folderNote = isFolderCreated ? '폴더는 만들었지만' : '폴더는 있지만'
  if (steps.git === 'init') {
    try {
      await runGitInit(plan.folder)
    } catch (error) {
      if (!(error instanceof GitInitError)) throw error
      res.status(500).json({ message: `${folderNote} git init 이 실패해 팀은 만들지 않았다: ${error.message}`, isFolderCreated })
      return
    }
    vcsOf.forget(plan.folder)
  }
  let team: { id: string; name: string }
  try {
    const spot = await newTeamSpot(plan.groupId)
    team = addTeam({ name: plan.name, cwd: plan.folder, groupId: plan.groupId, ...spot })
  } catch (error) {
    if (error instanceof TeamConflictError || error instanceof GroupNotFoundError) {
      const why = error instanceof TeamConflictError ? '같은 폴더 팀이 그 사이 생겼다' : '그룹이 그 사이 없어졌다'
      res.status(409).json({ message: `${folderNote}${steps.git === 'init' ? '(git init 함)' : ''} 팀은 만들지 못했다: ${why}`, isFolderCreated })
      return
    }
    throw error
  }
  broadcastOffice()
  const lead = plan.startLead ? await startTeamLead(team.id, plan.leadPrompt) : null
  const leadLog = !lead ? '안 띄움' : lead.outcome === 'started' ? `${lead.name} ${lead.sessionId.slice(0, 8)}` : `실패 ${lead.reason}`
  console.log(`비서 팀 만들기 → ${team.name} (${plan.folder}, 그룹 ${plan.groupName}, 폴더 ${isFolderCreated ? '만듦' : '있음'}, git ${steps.git}, 팀장 ${leadLog})`)
  res.json({
    outcome: 'created',
    team: team.name,
    teamId: team.id,
    group: plan.groupName,
    folder: plan.folder,
    isFolderCreated,
    git: steps.git === 'init' ? 'initialized' : steps.git === 'skip-repo' ? 'skipped-existing-repo' : 'off',
    repoRoot: steps.git === 'skip-repo' ? (steps.vcs?.root ?? null) : null,
    lead: lead ?? { outcome: 'off' },
    note: teamLeadNote(lead, plan.leadPrompt),
  })
})

/**
 * Focus Zone 임시 세션 1단계: 첫 지시·이름·역할을 보고 사람에게 읽어 줄 글을 준다. 아무것도 만들지 않는다.
 * 첫 지시는 보내기와 같은 꼴 검사(parseScheduledText) + `-` 로 시작 거절 (claude 실행 인자로 넘기므로)
 */
app.post('/api/assistant/tools/focus-sessions', (req, res) => {
  const { prompt: rawPrompt, name, role } = (req.body ?? {}) as { prompt?: unknown; name?: unknown; role?: unknown }
  const text = parseScheduledText(rawPrompt)
  if ('error' in text) {
    res.status(400).json({ message: text.error === 'length' ? '첫 지시는 1~10,000자' : text.error === 'slash' ? '/ 로 시작하는 글(슬래시 명령)은 첫 지시로 쓰지 않는다' : '글이 \\ 로 끝나면 안 된다' })
    return
  }
  const parsed = focusSessionPlanOf(text.text, name, parsePositionInput(role))
  if ('problem' in parsed) {
    res.status(parsed.problem.status).json({ message: parsed.problem.message })
    return
  }
  if (!host.isReachable) {
    res.status(503).json({ message: '세션 호스트에 연결되어 있지 않아 지금은 만들 수 없다. 잠시 뒤 다시 해라' })
    return
  }
  const now = Date.now()
  const pending = assistantGate.prepare({ kind: 'focus-session', id: randomUUID().slice(0, 8), ...parsed.plan }, now)
  assistantGateSessionId ??= readAssistant()?.sessionId ?? null
  res.json({
    confirmId: pending.id,
    name: parsed.plan.name,
    role: parsed.plan.position,
    expiresAt: new Date(now + CONFIRM_TTL_MS).toISOString(),
    readBack: focusReadBackOf(parsed.plan),
    next: '이 readBack 을 사람에게 읽어 주고 만들지 물은 뒤 차례를 끝내라. 사람이 승낙하면 그 다음 차례에 assistant_confirm_focus_session 을 불러라.',
  })
})

/**
 * Focus Zone 임시 세션 2단계 (ConfirmGate, 확인 한 번으로 만들기 + 첫 지시). 화면 Focus Zone 새 세션과 같은 startWebSession({ focus: true })
 * — focus 폴더·신뢰·인물 자동 배정·이름·역할이 모두 그 안이다. 첫 지시는 그 함수의 prompt(claude 실행 인자)로 넘겨 claude 가 뜨면서 바로 받는다
 * (pty 에 치지 않으므로 뜨기를 기다리거나 붙여넣기·Enter 시점을 맞출 일이 없고, extraArgs 가 아니라 resume 때 다시 보내지 않는다).
 * spawn 직전에 hq assistantFocusSessions 에 적고(끝내기 도구의 허락) 지시 말풍선 기록을 남긴다
 */
app.post('/api/assistant/tools/focus-sessions/:confirmId/confirm', async (req, res) => {
  const outcome = assistantGate.confirm('focus-session', req.params.confirmId, Date.now())
  if ('rejection' in outcome) {
    console.log(`비서 Focus Zone 세션 확인 거절 (${req.params.confirmId}): ${outcome.rejection}`)
    res.status(409).json({ message: CONFIRM_REJECTION_MESSAGES[outcome.rejection], code: outcome.rejection })
    return
  }
  const plan = outcome.confirmed
  const assistantId = readAssistant()?.sessionId ?? null
  let folder = ''
  let result: Awaited<ReturnType<typeof startWebSession>>
  try {
    result = await startWebSession({ focus: true, name: plan.name ?? undefined, position: plan.position ?? undefined, prompt: plan.prompt }, (sessionId, cwd) => {
      folder = cwd
      addAssistantFocusSession(sessionId)
      reportWatches.watch(sessionId, Date.now(), plan.prompt)
      // 받는 세션 대화에 "비서가 보낸 지시" 말풍선으로 보이게 (보내기와 같은 기록)
      recordInstruction(sessionId, assistantId, plan.prompt)
    })
  } catch (error) {
    console.error(`비서 Focus Zone 세션 만들기 실패: ${error}`)
    res.status(500).json({ message: `확인은 됐지만 세션을 만들지 못했다: ${String(error)}` })
    return
  }
  if ('message' in result) {
    res.status(result.status).json({ message: `확인은 됐지만 세션을 만들지 못했다: ${result.message} (${result.status})` })
    return
  }
  console.log(`비서 Focus Zone 세션 → ${result.sessionId.slice(0, 8)} (${folder})`)
  const trust = result.isTrustFailed ? ' 폴더 신뢰 기록에 실패해 터미널 탭에서 신뢰를 허용해야 할 수 있다.' : ''
  res.json({
    outcome: 'created',
    sessionId: result.sessionId,
    name: plan.name,
    role: plan.position,
    folder,
    isTrustFailed: result.isTrustFailed,
    note: `세션을 띄우고 첫 지시를 넘겼다 (뜨는 데 몇 초 걸린다). 이름을 주지 않았으면 첫 대화 뒤 자동 제목이 붙는다. 진행은 assistant_overview·assistant_read_session 으로 보고, 결과를 사람에게 전한 뒤 assistant_end_focus_session 으로 끝내라.${trust}`,
  })
})

/**
 * 비서가 만든 Focus Zone 임시 세션 끝내기 (확인 없음). 비서가 만든 기록이 있고 cwd 가 focus 폴더 아래이고 차례 중이 아닐 때만 (focusEndProblem).
 * 화면 End 와 같은 endWebSession(kill) — focus 폴더 세션이라 호스트가 퇴근 기록 없이 지우고(폴더는 남는다) 비서 기록도 같이 뺀다
 */
app.delete('/api/assistant/tools/focus-sessions/:sessionId', async (req, res) => {
  const { sessionId } = req.params
  if (!isSessionId(sessionId)) {
    res.status(400).json({ message: 'sessionId 꼴이 틀렸다' })
    return
  }
  const { sessions } = await snapshotPayload()
  const session = sessions.find((s) => s.id === sessionId)
  const cwd = session?.cwd ?? null
  const problem = focusEndProblem({
    isCreatedByAssistant: listAssistantFocusSessions().includes(sessionId),
    isListed: Boolean(session),
    attendance: session?.attendance ?? null,
    isInFocusDir: cwd !== null && isInFocusDir(cwd, focusDirOf(dataDir())),
    hookStatus: hookStates.get(sessionId)?.status ?? null,
  })
  if (problem || !session) {
    res.status(problem?.status ?? 404).json({ message: problem?.message ?? '그 세션이 목록에 없다' })
    return
  }
  if (!endWebSession(sessionId)) {
    res.status(503).json({ message: '세션 호스트에 연결되어 있지 않아 끝내지 못했다. 잠시 뒤 다시 해라' })
    return
  }
  console.log(`비서 Focus Zone 세션 끝내기 → ${sessionId.slice(0, 8)}`)
  res.json({ outcome: 'ended', name: spokenNameOf(session), note: '세션을 끝냈다. 기록 없이 목록에서 빠진다 (폴더는 남는다)' })
})

// ---------- 비서 도구: 화면에서 하던 일 대신 하기 (모두 확인 2단계. 실제 일은 화면이 부르는 같은 라우트·함수가 한다) ----------

/** 화면 라우트를 서버 안에서 부른다 (판정·409·상태 고치기를 그대로 쓰려고). 응답 상태와 본문을 돌려준다 */
async function invokeRoute(
  handler: (req: Request<{ id: string }>, res: Response) => unknown,
  sessionId: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  let status = 200
  let sent: unknown = {}
  const res = {
    status(code: number) {
      status = code
      return res
    },
    json(value: unknown) {
      sent = value
      return res
    },
  }
  await handler({ params: { id: sessionId }, body, query: {} } as unknown as Request<{ id: string }>, res as unknown as Response)
  return { status, body: sent && typeof sent === 'object' ? (sent as Record<string, unknown>) : {} }
}

/** 근무 중인 웹 세션(비서 자신 아님)만. 틀리면 비서가 읽는 이유 */
async function onDutyWebTarget(sessionId: unknown): Promise<{ session: Session } | { problem: { status: number; message: string } }> {
  if (typeof sessionId !== 'string' || !isSessionId(sessionId)) return { problem: { status: 400, message: 'sessionId 꼴이 틀렸다' } }
  if (sessionId === readAssistant()?.sessionId) return { problem: { status: 400, message: '비서 자신에게는 할 수 없다' } }
  const { sessions } = await snapshotPayload()
  const session = sessions.find((s) => s.id === sessionId)
  if (!session) return { problem: { status: 404, message: '그 세션이 목록에 없다' } }
  if (session.kind !== 'web') return { problem: { status: 409, message: '외부 세션(터미널·IDE)은 관찰만 한다' } }
  if (session.attendance !== 'present') return { problem: { status: 409, message: session.attendance === 'off' ? '퇴근한 세션이다' : '휴식 중(호스트 재시작 중)이다. 잠시 뒤 다시 해라' } }
  return { session }
}

function sendProblem(res: Response, problem: { status: number; message: string }): void {
  res.status(problem.status).json({ message: problem.message })
}

/** prepare 공통: 게이트에 넣고 확인 ID·만료·readBack·next 를 준다 */
function prepareConfirm(res: Response, action: AssistantAction, readBack: string, verb: string, extra: Record<string, unknown> = {}): void {
  const now = Date.now()
  const pending = assistantGate.prepare({ ...action, id: randomUUID().slice(0, 8) }, now)
  assistantGateSessionId ??= readAssistant()?.sessionId ?? null
  res.json({ confirmId: pending.id, ...extra, expiresAt: new Date(now + CONFIRM_TTL_MS).toISOString(), readBack, next: confirmNextOf(action.kind, verb) })
}

/** confirm 공통: 거절이면 409 로 답하고 null */
function confirmOrReject<K extends AssistantAction['kind']>(res: Response, kind: K, confirmId: string): Extract<PendingConfirm, { kind: K }> | null {
  const outcome = assistantGate.confirm(kind, confirmId, Date.now())
  if ('rejection' in outcome) {
    console.log(`비서 ${kind} 확인 거절 (${confirmId}): ${outcome.rejection}`)
    res.status(409).json({ message: CONFIRM_REJECTION_MESSAGES[outcome.rejection], code: outcome.rejection })
    return null
  }
  return outcome.confirmed
}

/** 승인 막대 답하기 1단계 `{ sessionId, decision: approve·deny }` */
app.post('/api/assistant/tools/approvals', async (req, res) => {
  const { sessionId, decision } = (req.body ?? {}) as { sessionId?: unknown; decision?: unknown }
  if (decision !== 'approve' && decision !== 'deny') {
    res.status(400).json({ message: "decision 은 'approve' 또는 'deny'" })
    return
  }
  const target = await onDutyWebTarget(sessionId)
  if ('problem' in target) return sendProblem(res, target.problem)
  const hook = hookStates.get(target.session.id)
  if (heldQuestions.has(target.session.id) || hook?.pendingTool === 'AskUserQuestion') {
    res.status(409).json({ message: '승인이 아니라 질문 카드다. assistant_prepare_answer 로 답한다' })
    return
  }
  if (hook?.status !== 'needs-approval') {
    res.status(409).json({ message: '승인을 기다리는 중이 아니다' })
    return
  }
  const name = spokenNameOf(target.session)
  const tool = hook.pendingTool ?? '도구'
  const input = pendingToolInputOf(await chatMessagesOf(target.session.id), hook.pendingTool)
  const readBack = decision === 'approve' ? `${name} 의 ${tool} 사용을 승인할게요.` : `${name} 의 ${tool} 사용을 거절할게요. 거절하면 그 차례가 멈춰요.`
  prepareConfirm(res, { kind: 'approval', targetId: target.session.id, decision }, readBack, decision === 'approve' ? '승인할지' : '거절할지', { target: name, tool, input })
})

app.post('/api/assistant/tools/approvals/:confirmId/confirm', async (req, res) => {
  const action = confirmOrReject(res, 'approval', req.params.confirmId)
  if (!action) return
  const result = await invokeRoute(approvalRoute, action.targetId, { decision: action.decision })
  if (result.status !== 200) {
    res.status(result.status).json({ message: routeFailureText('답하지 못했다', result.status, result.body) })
    return
  }
  console.log(`비서 승인 막대 → ${action.targetId.slice(0, 8)} ${action.decision}`)
  if (action.decision === 'approve') res.json({ outcome: 'approved', note: '승인했다. 그 세션이 이어서 일한다' })
  else res.json({ outcome: 'denied', stopped: result.body.outcome ?? 'unknown', note: result.body.outcome === 'stopped' ? '거절했고 그 차례가 멈췄다' : result.body.outcome === 'continued' ? '거절했고 대기 메시지로 이어서 일한다' : '거절을 보냈지만 멈췄는지 확인하지 못했다' })
})

/** 질문 카드 답하기 1단계 `{ sessionId, answers: { 질문문: 라벨·글 | [라벨·글] } }` — 질문·선택지는 assistant_read_session 의 waiting */
app.post('/api/assistant/tools/answers', async (req, res) => {
  const { sessionId, answers: rawAnswers } = (req.body ?? {}) as { sessionId?: unknown; answers?: unknown }
  const target = await onDutyWebTarget(sessionId)
  if ('problem' in target) return sendProblem(res, target.problem)
  const held = heldQuestions.get(target.session.id)
  if (!held) {
    res.status(409).json({ message: '답할 질문 카드가 없다 (이미 답했거나, 서버가 재시작돼 질문을 놓쳤으면 사람이 터미널 탭에서 답해야 한다)' })
    return
  }
  const answers = parseAnswerInput(rawAnswers)
  const built = answers ? buildAnswers(held.questions, answers) : null
  if (!answers || !built?.ok) {
    res.status(400).json({ message: `answers 는 { 질문문 그대로: 고른 라벨 또는 직접 쓴 글 배열 } 이고 모든 질문에 답해야 한다. 질문: ${held.questions.map((q) => q.question).join(' / ')}${built && !built.ok ? ` (${built.message})` : ''}` })
    return
  }
  const name = spokenNameOf(target.session)
  const spoken = Object.entries(answers).map(([q, a]) => `"${q}" 에 ${a.join(', ')}`).join(', ')
  prepareConfirm(res, { kind: 'answer', targetId: target.session.id, answers }, `${name} 의 질문에 이렇게 답할게요: ${spoken}.`, '이렇게 답할지', { target: name })
})

app.post('/api/assistant/tools/answers/:confirmId/confirm', async (req, res) => {
  const action = confirmOrReject(res, 'answer', req.params.confirmId)
  if (!action) return
  const result = await invokeRoute(answerRoute, action.targetId, { answers: action.answers })
  if (result.status !== 200) {
    res.status(result.status).json({ message: routeFailureText('답하지 못했다', result.status, result.body) })
    return
  }
  console.log(`비서 질문 답 → ${action.targetId.slice(0, 8)}`)
  res.json({ outcome: 'answered', note: '답을 보냈다. 그 세션이 이어서 일한다' })
})

/** 작업 중지 1단계 `{ sessionId }` */
app.post('/api/assistant/tools/stops', async (req, res) => {
  const target = await onDutyWebTarget((req.body ?? {}).sessionId)
  if ('problem' in target) return sendProblem(res, target.problem)
  const conflict = interruptConflict(target.session.id)
  if (conflict) {
    res.status(409).json({ message: `지금은 멈출 수 없다: ${conflict}` })
    return
  }
  const name = spokenNameOf(target.session)
  prepareConfirm(res, { kind: 'stop', targetId: target.session.id }, `${name} 의 지금 작업을 멈출게요.`, '멈출지', { target: name })
})

app.post('/api/assistant/tools/stops/:confirmId/confirm', async (req, res) => {
  const action = confirmOrReject(res, 'stop', req.params.confirmId)
  if (!action) return
  const result = await invokeRoute(interruptRoute, action.targetId, {})
  if (result.status !== 200) {
    res.status(result.status).json({ message: routeFailureText('멈추지 못했다', result.status, result.body) })
    return
  }
  const outcome = String(result.body.outcome ?? 'unknown')
  console.log(`비서 중지 → ${action.targetId.slice(0, 8)} ${outcome}`)
  const notes: Record<string, string> = {
    stopped: '멈췄다',
    continued: '멈췄고 대기 메시지로 이어서 일한다',
    restored: '응답 전이라 멈췄고 보냈던 글은 입력칸으로 돌아갔다',
    unknown: '멈춤을 보냈지만 멈췄는지 확인하지 못했다',
  }
  res.json({ outcome, note: notes[outcome] ?? notes.unknown })
})

/** 모델·effort 바꾸기 1단계 `{ sessionId, model: haiku·sonnet·opus·fable, effort?: low·medium·high·xhigh·max }` (effort 를 빼면 기본값) */
app.post('/api/assistant/tools/models', async (req, res) => {
  const { sessionId, model, effort } = (req.body ?? {}) as { sessionId?: unknown; model?: unknown; effort?: unknown }
  const choice = parseMemberModelChoice({ model, effort })
  if (!choice?.model) {
    res.status(400).json({ message: 'model 은 haiku·sonnet·opus·fable, effort 는 low·medium·high·xhigh·max 또는 빼기(기본값)' })
    return
  }
  const target = await onDutyWebTarget(sessionId)
  if ('problem' in target) return sendProblem(res, target.problem)
  const record = listWebSessions().find((r) => r.sessionId === target.session.id)
  const current = record ? modelSettingOf(record.extraArgs ?? []) : null
  if (current && current.model === choice.model && current.effort === choice.effort) {
    res.status(409).json({ message: '이미 그 모델·effort 다' })
    return
  }
  const conflict = modelChangeConflict(target.session.id, await restartFactsOf(target.session.id))
  if (conflict) {
    res.status(409).json({ message: `지금은 바꿀 수 없다: ${conflict}` })
    return
  }
  const name = spokenNameOf(target.session)
  const label = `${choice.model}${choice.effort ? ` · ${choice.effort}` : ''}`
  prepareConfirm(
    res,
    { kind: 'model', targetId: target.session.id, model: choice.model, effort: choice.effort },
    `${name} 의 모델을 ${label} 로 바꿀게요. 세션이 몇 초 다시 떠요.`,
    '바꿀지',
    { target: name, model: choice.model, effort: choice.effort },
  )
})

app.post('/api/assistant/tools/models/:confirmId/confirm', async (req, res) => {
  const action = confirmOrReject(res, 'model', req.params.confirmId)
  if (!action) return
  const result = await invokeRoute(modelRoute, action.targetId, { model: action.model, effort: action.effort })
  if (result.status !== 200) {
    res.status(result.status).json({ message: routeFailureText('바꾸지 못했다', result.status, result.body) })
    return
  }
  console.log(`비서 모델 바꾸기 → ${action.targetId.slice(0, 8)} ${action.model}·${action.effort ?? '기본'}`)
  res.json({ outcome: result.body.isRestarted ? 'restarted' : 'unchanged', note: result.body.isRestarted ? '바꿨다. 세션이 몇 초 다시 뜬다' : '이미 그 값이었다' })
})

/** 세션 끝내기 1단계 `{ sessionId }` (화면 End 와 같다. 퇴근 기록이 남아 다시 출근할 수 있다. Focus Zone 임시 세션은 기록 없이 빠진다) */
app.post('/api/assistant/tools/session-ends', async (req, res) => {
  const target = await onDutyWebTarget((req.body ?? {}).sessionId)
  if ('problem' in target) return sendProblem(res, target.problem)
  const name = spokenNameOf(target.session)
  const status = hookStates.get(target.session.id)?.status
  const busy = status === 'working' || status === 'needs-approval' ? ' 지금 하던 차례도 멈춰요.' : ''
  prepareConfirm(res, { kind: 'end-session', targetId: target.session.id }, `${name} 세션을 끝낼게요.${busy}`, '끝낼지', { target: name, status: target.session.status })
})

app.post('/api/assistant/tools/session-ends/:confirmId/confirm', async (req, res) => {
  const action = confirmOrReject(res, 'end-session', req.params.confirmId)
  if (!action) return
  const target = await onDutyWebTarget(action.targetId)
  if ('problem' in target) {
    res.status(target.problem.status).json({ message: `확인은 됐지만 끝낼 수 없다: ${target.problem.message}` })
    return
  }
  if (!endWebSession(action.targetId)) {
    res.status(503).json({ message: '세션 호스트에 연결되어 있지 않아 끝내지 못했다. 잠시 뒤 다시 해라' })
    return
  }
  reportWatches.unwatch(action.targetId)
  console.log(`비서 세션 끝내기 → ${action.targetId.slice(0, 8)}`)
  res.json({ outcome: 'ended', name: spokenNameOf(target.session), note: '끝냈다. 퇴근 기록이 남아 다시 출근시킬 수 있다 (Focus Zone 임시 세션은 기록 없이 빠진다)' })
})

/**
 * 팀(파트) 새 팀원 세션 1단계 `{ team, part?, prompt?, name?, role? }` — 화면 팀 "+" 의 Member 와 같은 startWebSession.
 * 이름을 안 주면 이름 추천과 같은 pickMemberName 으로 지금 정해 readBack 에 싣는다. 첫 지시는 Focus Zone 처럼 실행 인자 prompt
 */
app.post('/api/assistant/tools/team-sessions', async (req, res) => {
  const { team, part, prompt: rawPrompt, name, role } = (req.body ?? {}) as { team?: unknown; part?: unknown; prompt?: unknown; name?: unknown; role?: unknown }
  const place = teamTargetOf(listTeams(), team, part)
  if ('problem' in place) return sendProblem(res, place.problem)
  let prompt: string | null = null
  if (rawPrompt !== undefined && rawPrompt !== null && rawPrompt !== '') {
    const text = parseScheduledText(rawPrompt)
    if ('error' in text) {
      res.status(400).json({ message: text.error === 'length' ? '첫 지시는 1~10,000자' : text.error === 'slash' ? '/ 로 시작하는 글(슬래시 명령)은 첫 지시로 쓰지 않는다' : '글이 \\ 로 끝나면 안 된다' })
      return
    }
    prompt = text.text
  }
  const parsed = focusSessionPlanOf(prompt ?? '첫 지시 없음', name, role === undefined || role === null || role === '' ? 'Dev' : parsePositionInput(role))
  if ('problem' in parsed) return sendProblem(res, parsed.problem)
  if (!host.isReachable) {
    res.status(503).json({ message: '세션 호스트에 연결되어 있지 않아 지금은 띄울 수 없다. 잠시 뒤 다시 해라' })
    return
  }
  const chosenName = parsed.plan.name ?? pickMemberName(await usedMemberNames(place.teamId)).name
  const placeText = place.partName ? `${place.teamName} 팀 ${place.partName} 파트` : `${place.teamName} 팀`
  prepareConfirm(
    res,
    { kind: 'start-session', teamId: place.teamId, partId: place.partId, prompt, name: chosenName, position: parsed.plan.position },
    startSessionReadBackOf(placeText, chosenName, parsed.plan.position, prompt),
    '띄울지',
    { team: place.teamName, part: place.partName, name: chosenName, role: parsed.plan.position },
  )
})

app.post('/api/assistant/tools/team-sessions/:confirmId/confirm', async (req, res) => {
  const action = confirmOrReject(res, 'start-session', req.params.confirmId)
  if (!action) return
  const assistantId = readAssistant()?.sessionId ?? null
  let result: Awaited<ReturnType<typeof startWebSession>>
  try {
    result = await startWebSession(
      { teamId: action.teamId, partId: action.partId ?? undefined, name: action.name ?? undefined, position: action.position ?? undefined, prompt: action.prompt ?? undefined },
      (sessionId) => {
        if (!action.prompt) return
        reportWatches.watch(sessionId, Date.now(), action.prompt)
        recordInstruction(sessionId, assistantId, action.prompt)
      },
    )
  } catch (error) {
    console.error(`비서 팀 세션 띄우기 실패: ${error}`)
    res.status(500).json({ message: `확인은 됐지만 세션을 띄우지 못했다: ${String(error)}` })
    return
  }
  if ('message' in result) {
    res.status(result.status).json({ message: `확인은 됐지만 세션을 띄우지 못했다: ${result.message} (${result.status})` })
    return
  }
  console.log(`비서 팀 세션 → ${result.sessionId.slice(0, 8)} (${action.teamId})`)
  const trust = result.isTrustFailed ? ' 폴더 신뢰 기록에 실패해 터미널 탭에서 신뢰를 허용해야 할 수 있다.' : ''
  res.json({
    outcome: 'started',
    sessionId: result.sessionId,
    name: action.name,
    note: `${action.name} 을(를) 띄웠다 (뜨는 데 몇 초 걸린다).${action.prompt ? ' 첫 지시를 넘겼고, 끝나면 보고가 온다.' : ''}${trust}`,
  })
})

/**
 * 세션을 화면에 열기 `{ sessionId }` (확인 없음 — 보기만 하고 세션에 아무것도 보내지 않는다). 열린 화면 중 지금 보이는 화면이
 * 그 세션 패널(대화 탭)을 연다 (App.tsx 'assistant-open'). Files 탭에 저장 안 한 편집이 있는 화면은 그대로 둔다
 */
app.post('/api/assistant/tools/open-session', async (req, res) => {
  const { sessionId } = (req.body ?? {}) as { sessionId?: unknown }
  if (typeof sessionId !== 'string' || !isSessionId(sessionId)) {
    res.status(400).json({ message: 'sessionId 꼴이 틀렸다' })
    return
  }
  const { sessions } = await snapshotPayload()
  const session = sessions.find((s) => s.id === sessionId)
  if (!session) {
    res.status(404).json({ message: '그 세션이 목록에 없다' })
    return
  }
  for (const sub of subscribers) sendSse(sub, 'assistant-open', { sessionId })
  console.log(`비서 화면 열기 → ${sessionId.slice(0, 8)} (화면 ${subscribers.size}개)`)
  res.json({ outcome: subscribers.size > 0 ? 'opened' : 'no-screen', note: subscribers.size > 0 ? `열려 있는 Pray 화면에 ${spokenNameOf(session)} 을(를) 띄웠다` : '열려 있는 Pray 화면이 없다' })
})

// ---------- PC 조작 (screenControl.ts). 시작만 확인 2단계이고(모드 중이면 확인 없이), 보기·동작·끝은 시작한 조작이 있을 때만 된다 ----------

/** 거절(ScreenRefusal)이면 그 상태로 답한다. 그 밖의 오류는 500 */
async function answerScreen(res: Response, work: () => unknown): Promise<void> {
  try {
    res.json(await work())
  } catch (error) {
    if (error instanceof ScreenRefusal) {
      res.status(error.status).json({ message: error.message, code: error.code })
      return
    }
    console.error(`PC 조작 실패: ${error}`)
    res.status(500).json({ message: 'PC 조작이 실패했다. 서버 로그를 봐야 한다' })
  }
}

const SCREEN_START_NOTE = 'assistant_screen_look 으로 화면을 보고 시작해라. 다 했으면 assistant_screen_finish 를 꼭 불러라'

function startScreenControl(goal: string): void {
  const { id, isMode } = screenControl.start(goal)
  screenControlSessionId = readAssistant()?.sessionId ?? null
  console.log(`PC 조작 시작 (${id}${isMode ? ', 모드' : ''})`)
}

/** 앞 읽기가 끝난 뒤 다음 읽기 (늦게 끝난 옛 읽기가 새 말을 덮지 않게) */
let screenSaidReading: Promise<void> = Promise.resolve()

/**
 * 비서 jsonl 이 바뀌었다: 카드가 떠 있으면 비서의 마지막 말을 싣는다. Stop 훅이 아니라 jsonl 감시로 읽는 이유: 차례 도중의 말도
 * 나오는 대로 보이고, 실제 claude 는 Stop 훅보다 늦게 그 차례 답 줄을 쓴다. 요청 처리 밖이라 던지지 않는다
 */
function refreshScreenSaid(sessionId: string): void {
  const isWanted = () => sessionId === screenControlSessionId && screenControl.isCardUp
  if (!isWanted()) return
  screenSaidReading = screenSaidReading.then(async () => {
    try {
      const file = isWanted() ? await findTranscriptFile(sessionId) : null
      const messages = file ? await transcriptMessages.read(file.path, file.size, file.mtimeMs) : null
      const said = messages && lastSaidOf(messages, screenControl.talkSince)
      if (said && isWanted()) screenControl.say(said)
    } catch (error) {
      console.error(`PC 조작: 비서의 말을 읽지 못함: ${error}`)
    }
  })
}

/** PC 조작 1단계 `{ goal }` (아직 아무것도 하지 않는다). 모드 중이면 켠 것이 승낙이라 바로 시작한다 */
app.post('/api/assistant/tools/screen-control', async (req, res) => {
  // 모드는 켠 비서 세션의 것이다 (바뀐 비서의 옛 세션이 아직 끝나지 않은 틈)
  if (screenControl.state().isMode && screenControlSessionId !== readAssistant()?.sessionId) screenControl.stop('assistant')
  let goal: string
  try {
    goal = screenControl.checkStart((req.body as { goal?: unknown } | undefined)?.goal)
  } catch (error) {
    if (!(error instanceof ScreenRefusal)) throw error
    res.status(error.status).json({ message: error.message, code: error.code })
    return
  }
  // 잠긴 화면은 잠금 배경만 찍히고 입력도 못 넣는다 (폰에서 시켰을 때 흔하다)
  if (isPcLocked(pcActivity, Date.now())) {
    res.status(409).json({ message: '이 PC 화면이 잠겨 있어 조작할 수 없다. 사람이 PC 잠금을 풀어야 한다고 알려라', code: 'blocked' })
    return
  }
  if (screenControl.state().isMode) {
    await answerScreen(res, () => {
      startScreenControl(goal)
      return { outcome: 'started', goal, note: `PC 조작 모드가 켜져 있어 확인 없이 바로 시작했다. 사람에게 다시 묻지 말고 ${SCREEN_START_NOTE}` }
    })
    return
  }
  prepareConfirm(res, { kind: 'screen-control', goal }, `이 PC 의 마우스와 키보드를 제가 움직여서 이렇게 할게요: ${goal}. 하는 동안 마우스를 움직이시면 바로 멈춰요.`, '시작할지')
})

app.post('/api/assistant/tools/screen-control/:confirmId/confirm', async (req, res) => {
  const action = confirmOrReject(res, 'screen-control', req.params.confirmId)
  if (!action) return
  await answerScreen(res, () => {
    startScreenControl(action.goal)
    return { outcome: 'started', goal: action.goal, note: SCREEN_START_NOTE }
  })
})

/** 모드를 켤 수 없는 까닭: message 는 화면(영어), text·code 는 비서가 받는다 */
interface ScreenModeProblem {
  message: string
  text: string
  code: 'not-running' | 'blocked' | 'active'
}

/** 모드를 켠다. 이미 켜져 있으면 그대로 */
function turnOnScreenMode(): ScreenModeProblem | null {
  if (screenControl.state().isMode) return null
  const problem = screenModeProblem()
  if (problem) return problem
  const { modeId } = screenControl.turnOnMode()
  screenControlSessionId = readAssistant()?.sessionId ?? null
  console.log(`PC 조작 모드 켜짐 (${modeId})`)
  return null
}

function screenModeProblem(): ScreenModeProblem | null {
  const assistantId = readAssistant()?.sessionId
  if (!host.sessions.some((session) => session.sessionId === assistantId)) return { message: "The assistant isn't running", text: '비서 세션이 근무 중이 아니다', code: 'not-running' }
  if (isPcLocked(pcActivity, Date.now())) return { message: 'This PC is locked', text: '이 PC 화면이 잠겨 있어 켤 수 없다. 사람이 PC 잠금을 풀어야 한다고 알려라', code: 'blocked' }
  if (screenControl.isActive) return { message: 'PC control is already running', text: '확인받고 시작한 PC 조작이 진행 중이다. assistant_screen_finish 로 끝낸 뒤 켜라', code: 'active' }
  return null
}

const SCREEN_MODE_ON_NOTE = 'PC 조작 모드가 켜져 있다. 이제 PC 조작 지시는 되읽거나 묻지 말고 assistant_prepare_screen_control 로 바로 시작해라'

/** PC 조작 모드 켜기 1단계 (아직 켜지 않는다) */
app.post('/api/assistant/tools/screen-mode', (_req, res) => {
  if (screenControl.state().isMode) {
    res.json({ outcome: 'already-on', note: SCREEN_MODE_ON_NOTE })
    return
  }
  const problem = screenModeProblem()
  if (problem) {
    res.status(409).json({ message: problem.text, code: problem.code })
    return
  }
  const readBack = 'PC 조작 모드를 켤까요? 켜 두는 동안에는 시키시는 일마다 묻지 않고 바로 이 PC 의 마우스와 키보드를 움직여요. 마우스를 움직이시면 하던 일만 멈추고, 모드 종료라고 하시거나 Stop 을 누르시면 모드가 꺼져요.'
  prepareConfirm(res, { kind: 'screen-mode' }, readBack, '켤지')
})

app.post('/api/assistant/tools/screen-mode/:confirmId/confirm', (req, res) => {
  if (!confirmOrReject(res, 'screen-mode', req.params.confirmId)) return
  const problem = turnOnScreenMode()
  if (problem) {
    res.status(409).json({ message: `확인은 됐지만 켤 수 없다: ${problem.text}`, code: problem.code })
    return
  }
  res.json({ outcome: 'on', note: SCREEN_MODE_ON_NOTE })
})

/** 모드 끄기 (확인 없음 — 안전한 쪽이다). 하던 조작도 멈춘다 */
app.delete('/api/assistant/tools/screen-mode', (_req, res) => {
  if (!screenControl.turnOffMode()) {
    res.json({ outcome: 'not-on', note: 'PC 조작 모드가 켜져 있지 않다. 진행 중인 조작이 있으면 assistant_screen_finish 로 끝내라' })
    return
  }
  console.log('PC 조작 모드 꺼짐 (비서)')
  res.json({ outcome: 'off', note: 'PC 조작 모드를 껐다. 하던 조작도 멈췄다. 이제 PC 조작은 지시마다 확인을 받는다' })
})

/** 보기. `{ region }` 을 주면 그 부분만 확대 (보기 전용) */
app.post('/api/assistant/tools/screen/look', (req, res) => answerScreen(res, () => screenControl.look((req.body as { region?: unknown } | undefined)?.region)))

app.post('/api/assistant/tools/screen/act', (req, res) =>
  answerScreen(res, async () => {
    const { view, partial } = await screenControl.act((req.body ?? {}) as Record<string, unknown>)
    // 묶음이 도중에 막힘. 막힌 동작은 일부만 들어갔을 수 있다 (긴 글)
    if (partial) {
      const note = `동작 ${partial.totalCount}개 중 ${partial.doneCount}개까지 하고 ${partial.doneCount + 1}번째에서 막혀 나머지는 하지 않았다. ${view ? '함께 온 지금 화면을 보고 이어서 해라' : '화면도 찍지 못했다. assistant_screen_look 으로 다시 봐라'}`
      return { outcome: 'partial', ...partial, image: null, ...view, note }
    }
    return view ? { outcome: 'done', ...view } : { outcome: 'done', image: null, note: '동작은 했지만 화면을 찍지 못했다. assistant_screen_look 으로 다시 봐라' }
  }),
)

app.post('/api/assistant/tools/screen/finish', (req, res) =>
  answerScreen(res, async () => {
    const state = await screenControl.finish((req.body as { summary?: unknown } | undefined)?.summary)
    console.log(`PC 조작 끝 (${state.id}, 동작 메모 ${state.notes.length}개)`)
    return state.isMode ? { outcome: 'finished', note: 'PC 조작 모드는 그대로 켜져 있다' } : { outcome: 'finished' }
  }),
)

/** 화면·트레이가 보는 PC 조작 상태. 바뀔 때는 전역 SSE `screen-control` 로 같은 꼴이 간다 */
app.get('/api/screen-control', (_req, res) => {
  res.set('Cache-Control', 'no-store')
  res.json(screenControl.state())
})

/** 지금 이 PC 화면 (JPEG). 다른 기기의 카드가 되풀이해 끌어간다. 받은 그림의 ETag 를 If-None-Match 로 보내면 화면이 그대로일 때 304. 커서 자리는 그림에 없어 200·304 모두 머리로 싣는다. 카드가 떠 있지 않으면 404 */
app.get('/api/screen-control/frame', async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const frame = await screenLive.frame()
    if (!frame) {
      res.status(404).json({ message: 'No screen capture' })
      return
    }
    const tag = `"${frame.tag}"`
    res.set({ ETag: tag, 'X-Content-Type-Options': 'nosniff' })
    const cursor = cursorHeader(frame.cursor)
    if (cursor) res.set('X-Screen-Cursor', cursor)
    if (req.get('If-None-Match') === tag) {
      res.status(304).end()
      return
    }
    res.set('Content-Type', 'image/jpeg')
    res.send(frame.jpeg)
  } catch {
    // 잠금 화면 등. 되풀이해 오는 요청이라 로그를 남기지 않는다 (도우미가 죽은 것은 ScreenLive 가 남긴다)
    res.status(503).json({ message: "Couldn't capture the screen" })
  }
})

/** 화면 그림에서 한 곳 짚기 `{ x, y }`(전체 화면의 0~1 비율). 다음에 비서에게 하는 말과 함께 간다 (noteAssistantPrompt) */
app.post('/api/screen-control/point', (req, res) => {
  const point = parsePointed(req.body)
  if (!point) {
    res.status(400).json({ message: 'Expected { x, y } between 0 and 1' })
    return
  }
  // 본 화면이 없으면 짚을 것도 없다 (좌표를 바꿀 화면 크기를 모른다)
  if (!screenLive.screen || !screenControl.setPoint(point)) {
    res.status(409).json({ message: "The screen isn't being shown" })
    return
  }
  res.json({ state: screenControl.state() })
})

/** 짚은 자리 지우기. 없어도 200 */
app.delete('/api/screen-control/point', (_req, res) => {
  screenControl.setPoint(null)
  res.json({ state: screenControl.state() })
})

/** 화면 버튼으로 모드 켜기. 누른 것이 승낙이라 확인이 없다. 어느 기기에서든 (로그인한 폰도) */
app.post('/api/screen-control/mode', (_req, res) => {
  const problem = turnOnScreenMode()
  if (problem) {
    res.status(409).json({ message: problem.message })
    return
  }
  res.json({ isOn: true, state: screenControl.state() })
})

/**
 * 비서 끊기 (카드의 Interrupt). 확인을 기다리던 일을 버리고, 아직 보내지 않은 지금 보내기를 지우고, PC 조작을 멈추고(모드도 끈다), 하던 차례를 기존 중지로 멈춘다.
 * 본문 { keepMode: true }(전체보기의 Interrupt)면 하던 조작만 멈추고 모드는 남긴다 — 사람이 새로 말해야 다시 조작한다.
 * 대기하던 말로 이어지면 그것도 멈춘다 (interruptUntilStopped). 응답은 중지 라우트와 같은 꼴 (승인·질문 대기는 409 — Esc 를 보내지 않는다)
 */
app.post('/api/assistant/interrupt', async (req, res) => {
  const sessionId = readAssistant()?.sessionId
  if (!sessionId) {
    res.status(404).json({ message: 'No assistant session' })
    return
  }
  assistantInterruptCount += 1
  assistantGate.drop()
  for (const id of assistantSendNowIds) {
    try {
      removeScheduledMessage(id)
    } catch (error) {
      // 이미 치고 있거나 보낸 것은 되돌릴 수 없다
      if (!(error instanceof ScheduledMessageSendingError) && !(error instanceof ScheduledMessageNotFoundError)) throw error
    }
  }
  broadcastOffice()
  const keepsScreenMode = (req.body as { keepMode?: unknown } | undefined)?.keepMode === true
  runningAssistantInterrupts += 1
  let result: RouteResult
  try {
    result = await interruptUntilStopped(() => invokeRoute((request, response) => interruptRoute(request, response, keepsScreenMode), sessionId, {}), sleep)
  } finally {
    runningAssistantInterrupts -= 1
  }
  const { outcome } = result.body
  if (outcome === 'stopped' || outcome === 'restored') {
    interruptedAssistantId = sessionId
    interruptedAt = Date.now()
  }
  console.log(`비서 끊기: ${result.status} ${outcome ?? result.body.message ?? ''}`)
  res.status(result.status).json(result.body)
})

/** 멈추기. 하던 조작을 멈추고 모드도 끈다. 어느 기기에서든 (로그인한 폰도). 둘 다 없으면 isStopped false 로 200 */
app.post('/api/screen-control/stop', (_req, res) => {
  const isStopped = screenControl.stop('user')
  if (isStopped) console.log('PC 조작 멈춤 (Stop)')
  res.json({ isStopped, state: screenControl.state() })
})

/**
 * 새 차례가 시작되면 쉬게 한 기록을 지운다. 시각 비교(rest.ts)만으로도 풀리지만, 훅에만 남은 차례(jsonl 에 줄이 없는 것)는 서버를 재시작하면
 * 잊혀 쉬는 표시가 되살아난다. hq.json 을 못 읽거나 못 써도 훅 처리는 계속한다
 */
function endRest(sessionId: string): void {
  try {
    setRestedAt(sessionId, null)
  } catch (error) {
    console.error(`쉬게 한 기록 지우기 실패 (${sessionId.slice(0, 8)}): ${error}`)
  }
}

app.post('/api/hook', (req, res) => {
  const payload = req.body as HookPayload
  if (!payload?.session_id || !payload.hook_event_name) {
    res.status(400).end()
    return
  }
  const next = applyHook(hookStates.get(payload.session_id), payload)
  if (next) hookStates.set(payload.session_id, next)
  tasks.applyHook(payload)
  updateHandover(payload.session_id, (state) => applyHandoverHook(state, payload.hook_event_name))
  // 질문 도구가 끝났거나(터미널에서 먼저 답한 경우 포함) 차례·세션이 끝나면 붙잡은 질문은 쓸모없다
  const event = payload.hook_event_name
  if (event === 'UserPromptSubmit') endRest(payload.session_id)
  const context = event === 'UserPromptSubmit' ? noteAssistantPrompt(payload.session_id, (payload as { prompt?: unknown }).prompt) : null
  const reported = reportWatches.onHook(payload.session_id, event, typeof payload.tool_name === 'string' ? payload.tool_name : null, Date.now())
  if (reported === 'turn-end') void judgeReportTurnEnd(payload.session_id)
  else queueReport(payload.session_id, reported)
  if ((event === 'PostToolUse' && payload.tool_name === 'AskUserQuestion') || event === 'Stop' || event === 'SessionEnd') {
    releaseQuestion(payload.session_id)
  }
  // additionalContext 는 사람의 말을 바꾸지 않고 비서에게만 간다 (차례 도중 대기열에 넣은 말에도 붙는다)
  res.json(context ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: context } } : {})
  void broadcast()
})

/**
 * mod 가 보낸 세션 키 → 지금 세션 ID. mod 는 자식 env PRAY_SESSION(띄울 때의 ID)을 보내서 `/clear` 뒤에는 옛 ID 다 —
 * 호스트 목록의 launchId 로 지금 ID 를 찾는다 (옛 호스트는 launchId 가 없어 그대로)
 */
function modSessionId(sessionId: string): string {
  return host.sessions.find((s) => s.sessionId === sessionId || s.launchId === sessionId)?.sessionId ?? sessionId
}

/**
 * 입력칸의 Claude Code 다음 입력 제안. 웹 세션에 불러온 mod(mod/hooks/register.ts)가 제안이 놓일 때 글을, 보낼 때 null 을 보낸다.
 * 위 인증 미들웨어의 예외가 아니다 — mod 는 같은 PC 에서 와 loopback 으로 통과하고, 예외로 두면 다른 PC 가 아무 세션 제안이나 써넣는다
 */
app.post('/api/hook/suggestion', (req, res) => {
  const body = req.body as { sessionId?: unknown } | undefined
  const resolved = body && typeof body === 'object' && typeof body.sessionId === 'string' ? { ...body, sessionId: modSessionId(body.sessionId) } : req.body
  const update = applySuggestion(suggestions, new Set(host.sessions.map((s) => s.sessionId)), resolved)
  if (update === 'invalid') {
    res.status(400).end()
    return
  }
  res.status(204).end()
  if (update === 'changed') void broadcast()
})

/**
 * mod 가 알리는 입력칸 변경 (↑ 로 꺼냄·응답 전 중지로 글이 돌아옴(engine)·자기 fill·빈 입력칸) `{ sessionId, text, origin }`.
 * 대기 메시지 취소나 중지가 진행 중일 때만 답한다: { fill } = 입력칸을 그 글로 바꿔라.
 * 대기 취소는 fill 한 글이 그대로 들어온 것을 확인하면 서버가 pty 에 Enter 를 보낸다. 중지는 돌아온 글을 기억하고 { fill: '' } 로 비운다.
 * 진행 중인 것이 없으면 {} (평소에는 아무 일도 없다). suggestion 과 같은 이유로 인증 예외가 아니다 (mod 는 loopback 으로 통과)
 */
app.post('/api/hook/prompt-box', (req, res) => {
  const { sessionId: modId, text, origin } = (req.body ?? {}) as { sessionId?: unknown; text?: unknown; origin?: unknown }
  if (typeof modId !== 'string' || typeof text !== 'string' || typeof origin !== 'string') {
    res.status(400).end()
    return
  }
  const sessionId = modSessionId(modId)
  const progress = unqueues.get(sessionId)
  if (!progress) {
    const box = interrupts.get(sessionId)
    if (!box) {
      res.json({})
      return
    }
    const answer = answerInterruptBox(box, text, origin)
    // 중지 라우트가 같은 객체를 지켜본다
    Object.assign(box, answer.box)
    res.json(answer.reply)
    return
  }
  const answer = answerBox(progress, text, origin)
  progress.step = answer.step
  if (answer.isEnterNeeded) host.send({ type: 'input', sessionId, data: '\r' })
  res.json(answer.reply)
})

/**
 * mod 가 곁가지 질문을 받아 간다 (`/pray-btw <요청 ID>` 를 실행할 때). `?sessionId=` 의 pending 요청이면 `{ question, history }`, 아니면 404.
 * suggestion 과 같은 이유로 인증 예외가 아니다 (mod 는 loopback 으로 통과)
 */
app.get('/api/hook/btw/:requestId', (req, res) => {
  const request = btw.request(modSessionId(String(req.query.sessionId ?? '')), req.params.requestId)
  if (!request) {
    res.status(404).json({ message: 'Unknown side question' })
    return
  }
  res.json(request)
})

/** mod 가 보낸 fork 결과 (ModelForkResult 그대로). pending 요청이 아니면(지움·시간 초과) 404 */
app.post('/api/hook/btw/:requestId', (req, res) => {
  const sessionId = modSessionId(String(req.query.sessionId ?? ''))
  const { requestId } = req.params
  const result = parseBtwResult(req.body)
  if (!result) {
    res.status(400).end()
    return
  }
  if (!btw.settle(sessionId, requestId, result)) {
    res.status(404).json({ message: 'Unknown side question' })
    return
  }
  const entry = btwTimers.get(requestId)
  if (entry) clearTimeout(entry.timer)
  btwTimers.delete(requestId)
  const usage = (req.body as { usage?: { cache_read_input_tokens?: unknown } }).usage
  console.log(`곁가지 질문 ${result.isAnswered ? '답' : `실패: ${result.message}`} (${sessionId.slice(0, 8)}, 캐시 읽기 ${usage?.cache_read_input_tokens ?? '?'})`)
  res.status(204).end()
  broadcastBtw(sessionId)
})

/**
 * PermissionRequest(matcher AskUserQuestion) 훅. 웹 세션이면 응답하지 않고 붙잡아 두고 답하기 API 를 기다린다
 * (훅 timeout 1시간). 외부 세션은 관찰만이라 바로 {} (결정 없음 → 터미널 화면이 받는다)
 */
app.post('/api/hook/ask', (req, res) => {
  const payload = (req.body ?? {}) as Partial<HookPayload> & { tool_input?: unknown }
  const sessionId = payload.session_id
  const questions = parseQuestions(payload.tool_input)
  const isAsk = payload.hook_event_name === 'PermissionRequest' && payload.tool_name === 'AskUserQuestion'
  const isWeb = host.sessions.some((s) => s.sessionId === sessionId)
  if (!sessionId || !isAsk || !questions || !isWeb) {
    res.json({})
    return
  }
  req.socket.setTimeout(0)
  releaseQuestion(sessionId)
  heldQuestions.set(sessionId, {
    questions,
    toolInput: payload.tool_input as Record<string, unknown>,
    res,
    at: new Date().toISOString(),
  })
  queueReport(sessionId, reportWatches.onQuestion(sessionId, Date.now()))
  // 응답 전에 연결이 닫히면(훅 timeout·Claude Code 가 요청 취소) 지우기만 한다. 응답한 뒤의 close 는 이미 지워져 무시된다
  res.on('close', () => {
    if (heldQuestions.get(sessionId)?.res !== res) return
    heldQuestions.delete(sessionId)
    void broadcast()
  })
  void broadcast()
})

/**
 * 앱 전체 Live 로 따라가는 화면 (Live 켜짐 + 따라가기 켬). 연결이 열려 있는 동안만 "따라가는 화면" 이다 — 비서의 지금 보내기가 연출(show)을 먼저 알리고 기다린다.
 * 화면이 닫히면 연결이 닫혀 빠진다 (liveShow.ts)
 */
app.get('/api/assistant/live-follow', (req, res) => {
  openSse(res)
  const remove = liveShows.add({ write: (chunk) => res.write(chunk) })
  req.on('close', remove)
})

app.get('/api/events', (req, res) => {
  openSse(res)
  subscribers.add(res)
  req.on('close', () => subscribers.delete(res))
  sendSse(res, 'screen-control', screenControl.state())
  void broadcast()
})

/** 트레이가 마지막으로 알린 이 PC 의 입력 상태 (메모리. 서버를 다시 켜면 다음 알림까지 모른다 = 폰에 보낸다) → pcActivity.ts */
let pcActivity: PcActivity | null = null

/**
 * 알림 이벤트 스트림 (안드로이드 앱). 구독자가 있을 때만 3초마다 세션 목록으로 트레이와 같은 판정을 하고, 울린 알림(Reminders)도 싣는다.
 * 꺼 둔 종류(notifications.json)와 사람이 이 PC 를 쓰는 중(트레이가 알린 유휴 시간 2분 안)에 생긴 것은 버린다. Last-Event-ID 머리(또는 ?lastEventId=) 뒤의 최근 것(50개·10분)을 먼저 보낸다 → noticeStream.ts
 */
const noticeStream = new NoticeStream({
  readSessions: async () => (await snapshotPayload()).sessions,
  readOffice: () => {
    try {
      return { teams: listTeams() }
    } catch {
      return null
    }
  },
  readSettings: () => readNotificationSettings(notificationSettingsPath()),
  isPcInUse: () => isPcInUse(pcActivity, Date.now()),
})

/** 트레이가 5초마다 이 PC 의 Windows 유휴 시간·잠김을 알린다. 이 PC 만 (다른 기기가 꾸며 폰 알림을 막지 못하게) */
app.put('/api/notifications/pc-activity', (req, res) => {
  if (!isThisPcRequest(req)) {
    res.status(403).json({ message: 'Only the tray app on this PC can report activity' })
    return
  }
  const activity = parsePcActivity(req.body, Date.now())
  if (!activity) {
    res.status(400).json({ message: 'Expected { idleSeconds, isLocked }' })
    return
  }
  // 비서가 넣은 입력(PC 조작)은 사람이 쓰는 것으로 치지 않는다
  pcActivity = humanActivityOf(pcActivity, activity, controlledUntilMs(screenControl.state()))
  res.json({ ok: true })
})

app.get('/api/notifications/stream', (req, res) => {
  openSse(res)
  const queryId = typeof req.query.lastEventId === 'string' ? req.query.lastEventId : null
  const unsubscribe = noticeStream.subscribe({ write: (chunk) => res.write(chunk) }, req.get('Last-Event-ID') ?? queryId)
  req.on('close', unsubscribe)
})

host.on('reachable', (isReachable: boolean) => {
  // 연결이 끊기면 웹 세션 목록도 빈다. 호스트가 재시작했으면 세션이 --resume 으로 새로 떠 옛 제안은 쓸모없다
  if (!isReachable) {
    suggestions.clear()
    unqueues.clear()
    restoredPrompts.clear()
    shellCommands.clear()
    for (const { timer } of btwTimers.values()) clearTimeout(timer)
    btwTimers.clear()
    for (const sessionId of btw.clearAll()) broadcastBtw(sessionId)
    screenControl.stop('assistant')
  } else {
    // 붙은 뒤 호스트의 세션 목록이 먼저 와야 근무 중인 비서를 없다고 보지 않는다
    setTimeout(() => void keepAssistantAlive(), ASSISTANT_FIRST_CHECK_DELAY_MS)
  }
  void broadcast()
})
/**
 * 그 세션 프로세스·대화에 묶인 서버 메모리를 버린다: 끝났을 때(exit)와 `/clear` 로 ID 가 바뀌었을 때(rename 의 옛 ID — 새 대화라
 * 제안·진행 중인 대기 취소·되돌린 글·곁가지 문답·붙잡은 질문·인계 중 표시는 이어지지 않고, 팀원의 running task 는 실패로 끝난다)
 */
function forgetSessionProcess(sessionId: string): void {
  lastOutputAt.delete(sessionId)
  suggestions.delete(sessionId)
  unqueues.delete(sessionId)
  restoredPrompts.delete(sessionId)
  shellCommands.delete(sessionId)
  if (clearBtw(sessionId)) broadcastBtw(sessionId)
  tasks.markExited(sessionId)
  releaseQuestion(sessionId)
  handovers.delete(sessionId)
  if (sessionId === screenControlSessionId) screenControl.stop('assistant')
}

host.on('message', (message: HostMessage) => {
  if (message.type === 'output') lastOutputAt.set(message.sessionId, Date.now())
  if (message.type === 'exit') forgetSessionProcess(message.sessionId)
  if (message.type === 'rename') {
    // hq.json(이름·역할·비서 자리·지시자·예약 대상 등)은 호스트가 이미 바꿨다. 옛 ID 의 훅 상태는 SessionEnd(clear) 라 목록에서 빠지며 버린다
    console.log(`세션 ID 바뀜 (/clear) ${message.from.slice(0, 8)} → ${message.to.slice(0, 8)}`)
    forgetSessionProcess(message.from)
    hookStates.delete(message.from)
    reportWatches.rename(message.from, message.to)
  }
  if (message.type === 'sessions' || message.type === 'exit' || message.type === 'rename') void broadcast()
})
host.start()

const watcher = new TranscriptWatcher(projectsDir)
watcher.on('change', (sessionId: string) => {
  for (const res of subscribers) sendSse(res, 'transcript', { sessionId })
  refreshScreenSaid(sessionId)
})

/**
 * 재시작 전에 running 이던 task 를 jsonl 로 정리한다 (teamState.ts restoredOutcome). 그 사이 못 받은 Stop 때문에 영영 running 으로 남지 않게.
 * 요청 처리 밖이라 목록(hq.json)을 못 읽으면 로그만 남기고 5초 뒤 다시 한다
 */
let isReconcileFailing = false
async function reconcileRestoredTasks(): Promise<void> {
  if (!tasks.hasUnreconciled()) return
  try {
    const { sessions } = await snapshotPayload()
    const members = new Map<string, RestoredMember>()
    for (const task of tasks.list()) {
      if (task.status !== 'running' || members.has(task.memberSessionId)) continue
      const session = sessions.find((s) => s.id === task.memberSessionId)
      const summary = session ? await findTranscriptSummary(session.id) : null
      members.set(task.memberSessionId, {
        isAlive: session?.isAlive ?? false,
        turnEndedAt: summary?.turnEndedAt ?? null,
        turn: summary?.turn ?? null,
      })
    }
    tasks.reconcileRestored((id) => members.get(id) ?? null)
    isReconcileFailing = false
  } catch (error) {
    if (!isReconcileFailing) console.error(`되살린 task 정리 실패 (5초 뒤 다시): ${error}`)
    isReconcileFailing = true
  }
}
void reconcileRestoredTasks()

setInterval(() => void broadcast(), 5000)
// 목록이 그대로면 보내는 것이 없어, 죽은 연결을 알아채고 프록시·OS 가 유휴 연결을 끊지 않게 15초마다 보낸다 (흔한 유휴 한도 60초보다 짧게, 알림 스트림과 같은 간격).
// 전역 SSE 는 이름 있는 이벤트 `ping` 이다 — 화면은 주석 줄을 못 봐서, 이걸 받은 뒤 45초 넘게 아무것도 안 오면 죽은 연결로 보고 새로 연다 (web/src/eventStream.ts).
// 따라가는 화면 SSE 는 주석 줄 그대로 (알림 스트림의 `: ping` 은 noticeStream.ts 가 따로 보내고 안드로이드 앱이 주석으로 읽는다)
setInterval(() => {
  for (const res of subscribers) res.write(EVENTS_PING)
  liveShows.ping(NOTICE_PING)
}, NOTICE_PING_MS)
setInterval(() => void reconcileRestoredTasks(), 5000)
setInterval(() => tasks.expireUnacknowledged(), 1000)
setInterval(() => {
  void screenControl.tick()
  screenLive.tick()
}, SCREEN_TICK_MS)

// 예전 그룹 대기 메모(waitingNote)를 할 일로 한 번 옮긴다. 요청 처리 밖이라 hq.json 을 못 읽어도 죽지 않게 로그만 (다음 시작 때 다시 한다)
try {
  const migratedCount = migrateWaitingNotes()
  if (migratedCount > 0) console.log(`그룹 대기 메모 ${migratedCount}개를 할 일로 옮김`)
} catch (error) {
  console.error(`그룹 대기 메모 옮기기 실패: ${error}`)
}
// 그룹 할 일을 팀 할 일로 한 번 옮긴다. 위와 같이 실패는 로그만 (다음 시작 때 다시 한다)
try {
  const { moves, leftBehind } = migrateGroupTodosToTeams()
  for (const move of moves) console.log(`그룹 ${move.groupId} 의 할 일 ${move.count}개를 팀 ${move.teamId} 로 옮김`)
  for (const left of leftBehind) console.log(`팀이 없는 그룹 ${left.groupId} 의 할 일 ${left.count}개는 옮기지 않고 둠`)
} catch (error) {
  console.error(`그룹 할 일 옮기기 실패: ${error}`)
}
// 옛 세션 이름 "[역할] 이름" 을 역할과 이름으로 한 번 나눈다. 위와 같이 실패는 로그만 (다음 시작 때 다시 한다)
try {
  const migratedCount = migratePositionNames()
  if (migratedCount > 0) console.log(`세션 이름 ${migratedCount}개에서 역할을 떼어 따로 저장함`)
} catch (error) {
  console.error(`세션 이름 역할 옮기기 실패: ${error}`)
}
// 꺼져 있던 사이 시각이 지난 알림은 지금 늦음으로 한 번 울린다. 그 뒤 30초마다
fireReminders()
setInterval(fireReminders, REMINDER_TICK_MS)
// 보내는 중에 꺼졌던 것은 interrupted 실패로, 꺼져 있던 사이 지난 것은 60분 안이면 늦게 보낸다 (호스트가 아직 안 붙었으면 다음 회차). 그 뒤 30초마다
void scheduledSender.tick(true)
setInterval(() => void scheduledSender.tick(), SCHEDULED_TICK_MS)
// 비서는 늘 띄워 둔다: 호스트가 붙으면(서버 시작 포함) 목록이 오도록 잠깐 뒤에, 그 뒤 1분마다 (호스트가 없으면 다음 회차)
setInterval(() => void keepAssistantAlive(), ASSISTANT_KEEP_ALIVE_MS)

// 빌드된 웹이 있으면 서버 하나로 화면까지 제공한다 (개발 중에는 Vite 4711 을 쓴다)
const webDist = appWebDist ?? join(import.meta.dirname, '..', '..', 'web', 'dist')
if (existsSync(webDist)) {
  app.use(express.static(webDist))
  app.get('/{*path}', (_req, res) => res.sendFile(join(webDist, 'index.html')))
}

/**
 * 세션 요약 캐시(TranscriptCache)를 미리 데운다 — 서버를 켠 뒤 첫 목록은 큰 jsonl 을 처음부터 읽어 첫 화면 요청이 기다렸다.
 * 그 사이 온 요청은 같은 파일을 다시 읽지 않고 읽는 중인 것을 기다린다. 요청 처리 밖이라 던지지 않는다 (hq.json 을 못 읽어도 로그만)
 */
async function warmSessionSummaries(): Promise<void> {
  const startedAt = Date.now()
  try {
    const { sessions } = await snapshotPayload()
    console.log(`세션 요약 미리 읽기: ${sessions.length}개 세션, ${Date.now() - startedAt}ms`)
  } catch (error) {
    console.error(`세션 요약 미리 읽기 실패: ${error}`)
  }
}

app.listen(PORT, config.bind, () => {
  console.log(`Pray server http://${config.bind}:${PORT} (메일 로그인 ${sendCode ? '사용' : '미설정'})`)
  void warmSessionSummaries()
  checkHooks()
  setInterval(checkHooks, HOOK_CHECK_MS).unref()
  void refreshTailscaleHostNames()
  setInterval(() => void refreshTailscaleHostNames(), TAILSCALE_NAMES_REFRESH_MS).unref()
})

/**
 * Tailscale serve 전용 리스너 (config `tailscaleServe`, serveListener.ts). 127.0.0.1 에만 열고 여기로 받은 요청은 늘 원격이다 —
 * `tailscale serve --bg --https=443 http://127.0.0.1:<port>` 로 다른 기기가 https(보안 컨텍스트, 마이크)로 연다. 4710 과 같은 app 을 쓴다
 */
if (config.tailscaleServe) {
  const { port } = config.tailscaleServe
  const serveServer = createServer(app)
  // 요청을 읽기 전에 표시한다 (Node 의 연결 처리보다 먼저)
  serveServer.prependListener('connection', markServeSocket)
  serveServer.keepAliveTimeout = SERVE_KEEP_ALIVE_MS
  // 포트가 쓰이는 중 등. 안 들으면 서버가 죽는다 — 4710 은 그대로 돈다
  serveServer.on('error', (error) => console.error(`Tailscale serve 리스너를 열지 못함 (${SERVE_LISTENER_HOST}:${port}): ${error.message}`))
  serveServer.listen(port, SERVE_LISTENER_HOST, () => {
    isServeListening = true
    console.log(`Tailscale serve 리스너 http://${SERVE_LISTENER_HOST}:${port} (Host 가 이 PC 의 MagicDNS 이름인 https 요청만, 로그인 필요)`)
  })
}
