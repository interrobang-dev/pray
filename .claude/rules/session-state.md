---
paths:
  - "server/src/hookState*.ts"
  - "server/src/turnEnd*.ts"
  - "server/src/turnOutcome*.ts"
  - "server/src/rest*.ts"
  - "server/src/sessions*.ts"
  - "server/src/transcript*.ts"
  - "server/src/liveSessions*.ts"
  - "server/src/switchImpact*.ts"
  - "server/src/noticeStream*.ts"
  - "server/src/types.ts"
  - "host/src/sessionNotice*.ts"
  - "desktop/src/notify*.ts"
  - "web/src/types*.ts"
  - "web/src/rest*.ts"
  - "web/src/dotState*.ts"
  - "web/src/needsYou*.ts"
---

# 세션 상태 (근무·휴식·퇴근, 훅 상태, 표시 상태)

세션 목록 순서, 생존 판정, 근무·휴식·퇴근, 훅으로 바뀌는 상태, 화면에 보이는 표시 상태(jsonl 차례·waiting·done·my-turn·쉬게 하기)의 규칙 전문이다. 서버·화면·트레이·팀 기능이 모두 이 규칙을 따른다. 루트 `CLAUDE.md` "핵심 개념 (공통)" 은 이 규칙의 요약이라 규칙을 고치면 둘 다 고친다.

다른 파일에 있는 항목:
- `sessions.ts`·`transcript.ts`·`hookState.ts`·`turnEnd.ts`·`shells.ts` 모듈 설명 → server-api.md
- 작업 중지·대기 메시지 취소·승인 막대 → queue-interrupt.md
- 인물 상태·라운지 판정(`dotState.ts`) → office.md
- 알림 판정(`notify.ts`·`sessionNotice.ts`) → host.md

## 핵심 개념

- **세션 목록 순서는 생성순이고 활동으로 바뀌지 않는다.** 왼쪽 목록(Focus Zone·Off Duty·팀 카드·파트)과 사무실 책상·부스 자리 배정(`officeLayout.ts` 는 서버 순서를 filter 만 해서 그대로 쓴다)이 모두 같은 순서라, 작업을 해도 줄과 책상이 움직이지 않는다. 상태는 색 점·배지·아이콘으로 본다. 라운지(차례가 끝난 최근순)·퇴근 거리(최근 퇴근순)·Shells(시작 순)는 자기 순서가 따로 있다
- **세션 생존 판정**은 `~/.claude/sessions/*.json`의 pid 로 한다. jsonl 수정 시각은 쓰지 않는다 (비활성 세션도 파일은 남아 있어서 부정확)
- **근무·휴식·퇴근** (`Session.attendance`, 화면과의 약속): 근무(present) = pid 기록이나 호스트 목록에 있음. 휴식(break) = `hq.json.webSessions` 에 있는데 프로세스 없음 (호스트·트레이 재시작 중. 호스트가 다시 뜨면 `--resume` 으로 저절로 돌아온다). 퇴근(off) = 끝난 웹 세션 (`hq.json.offDuty`. 다시 출근할 수 있다. 단 Focus Zone 폴더 아래 웹 세션은 끝나면 기록 없이 빠진다 → office.md 로비). 목록에서 빠지는 것: 퇴근 기록 삭제(손·보관 기간: 팀장이 정리한 팀원(released) 6시간, 그 밖(exit·dismissed·error) 7일. released 는 팀장이 팀원을 계속 만들고 정리해서 쌓인다), 끝난 외부(터미널·IDE) 세션, 대화가 한 번도 없던 웹 세션
- **상태**는 훅 이벤트로만 바뀐다. `UserPromptSubmit`→working, `PermissionRequest`→needs-approval, `PostToolUse`→working(승인 해제), `Stop`→my-turn, `StopFailure`→my-turn, `SessionEnd`→ended. **API 오류(연결 끊김 "API Error: Connection lost mid-response"·사용 한도 "You've hit your 5-hour limit"·로그인 만료 등)로 끝난 차례에는 Stop 이 오지 않고 StopFailure 만 온다** (2.1.334 바이너리: `api_error` 로 돌아가기 전에 StopFailure 훅만 부른다. 실제 jsonl 에는 `model: "<synthetic>"`·`isApiErrorMessage: true`·`error`(server_error·rate_limit·authentication_failed) 응답 뒤 `turn_duration` 만 남고 사람의 다음 지시를 기다렸다) — 안 받으면 working 에 남아 대화 탭 "..." 가 계속 뜨고, [Stop] 은 쉬고 있는 claude 에 Esc 를 보내도 새 중지 줄이 안 생겨 unknown 으로 그대로다. StopFailure 의 `last_assistant_message` 는 오류 문구라 `lastAssistantText` 로 쓰지 않고 `isInterrupted` 를 켠다 (아래 turnEnd ③ 으로 my-turn). 훅이 한 번도 안 온 세션은 `unknown`. **근무 중인데 ended 면 끝나기 직전(`statusBeforeEnd`)이 my-turn 이면 my-turn, 아니면 idle 로 보인다** (`displayStatus`): 호스트 재시작 때 claude 가 끝나며 SessionEnd 가 오고 `--resume` 으로 다시 떠도 SessionStart 훅이 오지 않아서다. 휴식·퇴근은 그대로 ended, 서버 재시작 뒤에는 훅 상태가 없어 unknown. **다만 이 unknown·idle 은 표시 상태에서 jsonl 의 마지막 차례(`TranscriptSummary.turn`)로 다시 만든다** (아래 "표시 상태"). **`workingSince`(이번 차례 시작 시각)는 `UserPromptSubmit` 때 정하고** `PostToolUse`·`PermissionRequest` 는 같은 차례라 잇고, 그 밖의 이벤트는 null. `updatedAt` 은 도구를 쓸 때마다 바뀌어 시작 시각으로 못 쓴다. 이전 값이 없는데 `PostToolUse` 가 오면(서버 재시작 직후) 지어내지 않고 null — 화면은 시간 없이 "Working" 만 띄운다. **예외: 웹 중지는 훅이 오지 않아(실측) 서버가 jsonl 로 멈춘 것을 확인하고 my-turn 으로 돌린다** (→ queue-interrupt.md 작업 중지). 작업 중에 보낸 메시지는 대기열에 들어갈 때 UserPromptSubmit 이 온다(실측) — 그래서 그때 `workingSince` 가 새로 정해진다
- **표시 상태(`Session.status`)는 훅 상태에 waiting·done 을 더하고, 훅으로 차례를 알 수 없으면 jsonl 로 다시 만들고, 사람이 쉬게 했으면 idle 로 바꾼 것이다** (`sessionStatus` → `isResting`). 훅 상태(`HookState.status`, `HookStatus`)는 그대로 두고 세션 목록이 내보낼 때만 계산한다.
  - **jsonl 의 마지막 차례 `turn`** (`transcript.ts`, 요약 캐시에 같이 든다): 주 대화 줄(사이드체인·메타·압축 요약·`<` 로 시작하는 글·synthetic 응답 제외)의 마지막 줄로 정한다. `ended` = 도구 호출 없고 `stop_reason` 이 `tool_use`·null 이 아닌 claude 응답(그 차례의 마지막 글 `text`, 글이 없었으면 null), `interrupted` = 중지 줄·API 오류 응답(synthetic 이지만 `isApiErrorMessage: true` 인 것만. 그 밖의 synthetic 은 빼던 대로), 그 밖의 사람 입력(`queued_command` 포함)·도구 결과·도구 호출·스트리밍 조각은 차례 중간이라 그 뒤에 프로세스 경계 `cost-state` 가 있으면 `cut`, 없으면 `in-progress`, 대화 없음 `none`. 경계 판단은 shells.ts·대기열과 같다 (`cost-state` 는 프로세스가 세션을 떠날 때만 남는다)
  - **jsonl 을 쓰는 때**: 근무 중이고 ① 훅 상태가 없거나 unknown ② ended 인데 `statusBeforeEnd` 가 my-turn 이 아님(unknown·null·idle·working·needs-approval). 그 밖(훅 상태가 있는 평소 경우, `statusBeforeEnd` my-turn, 휴식·퇴근)은 jsonl 을 안 본다. 결과: `ended` → 그 차례의 마지막 글로 아래 turnEnd 규칙 / `interrupted`·`cut` → my-turn / `in-progress` → ①은 working(프로세스가 살아 있으니 일하는 중으로 본다. `workingSince` 는 null, 다음 훅이 고친다) — **단 Claude Code 의 pid 기록(`liveSessions.ts` 의 `activity`) `status` 가 `idle`·`shell` 이고 `statusUpdatedAt`(ms) 이 그 차례를 연 사람 입력 줄 시각(`turn.inputAt`, transcript.ts)보다 뒤면 my-turn** (`isIdleSince`. 답·중지 줄·Stop 없이 요청이 끊겨 jsonl 이 프롬프트 + `api-request` 로 끝난 채 Claude Code 는 3초 뒤 idle 이던 사례가 서버 ↻ 뒤 몇 시간 working 으로 보였다. 끝난 말이 없어 interrupted 처럼 my-turn. 값은 2.1.335 바이너리 `T2`: 응답 받는 중 `busy`, 승인·질문 같은 창 `waiting`, 쉼 `idle`, 쉬는데 백그라운드 shell 이 돎 `shell`. busy·waiting·모르는 값·`status` 가 없는 옛 Claude Code·입력 시각을 모름은 working 그대로. 외부 세션도 같고, 계정 전환의 `hasBusyWebSessions` 도 같은 판정), ②는 my-turn(프로세스가 죽었다 다시 떠 차례가 끊겼고, 사람이 이어서 지시해야 한다) / `none` → ①은 unknown, ②는 idle
  - **turnEnd 규칙**: my-turn 인 근무 중 세션(훅 my-turn, 근무 중 ended 의 `statusBeforeEnd` my-turn 포함)과 위 `ended` 결과를 이 순서로 가른다 (`turnEnd.ts`): ① **waiting** — jsonl 에 안 끝난 백그라운드 MCP 호출·백그라운드 에이전트가 있다 (`hasWakingTask`). 끝나면 claude 가 알림으로 깨어 이어서 일한다. 백그라운드 shell 은 넣지 않는다 — dev 서버처럼 끝나지 않는 shell 이 많아 세션이 내내 waiting 으로 보였다 (shell 은 Shells 표시로 본다) ② **done** — 팀원(`role` member)의 가장 최근 task 가 done 이고 그 뒤 새 차례가 없다 (task 는 그 차례의 Stop 에서 끝나므로 `finishedAt` ≥ 마지막 UserPromptSubmit `lastPromptAt` 이면 같은 차례. `lastPromptAt` 을 못 봤으면 task 를 믿는다). 물음으로 끝나도 done — 팀원의 물음은 팀장이 team_wait 결과로 받는다 ③ **my-turn** — 웹 중지·API 오류로 멈췄거나(`isInterrupted`) 마지막 말(`lastAssistantText`. jsonl 판정이면 그 차례의 글)이 없거나 빈 글 ④ **my-turn** — 마지막 말의 끝 6줄(끝의 `*_\`` ·공백을 떼고 빈 줄이 된 것은 세지 않는다) 안에 `?`·`？` 가 있다 ⑤ 그 밖은 **done**. 휴식·퇴근·훅이 있는 평소 working·needs-approval·idle 은 가르지 않는다
  - **쉬게 하기(Rest, `rest.ts`)**: 사람이 쉬게 한 시각(`hq.json` `restedAt`, 세션 ID → ISO)이 있고 근무 중이며 위 결과가 done·my-turn·idle·unknown 이고, 그 시각 뒤에 새 차례가 없으면(마지막 UserPromptSubmit `lastPromptAt` 과 jsonl 마지막 대화 줄 `turnEndedAt` 이 모두 그 시각 이하. cost-state·메타·알림 줄로는 안 풀린다) idle + `Session.isResting: true`. working·waiting·needs-approval 은 그대로. 새 차례면 저절로 풀리고 되살아나지 않는다 — UserPromptSubmit 훅이 오면 기록도 지운다(시각만 보면 jsonl 에 줄이 안 남는 차례는 서버를 재시작하면 잊힌다). 휴식·퇴근 중에는 원래 상태이고 기록은 남아, 호스트 재시작(`--resume`)·다시 출근 뒤 이어진다. claude 에 보내는 것은 없고 외부 세션도 된다. 화면은 8시간을 기다리지 않고 바로 라운지 (→ `office.md`)
  - 대기 메시지 취소·중지·모델 변경 409·`modelChangeConflict` 같은 서버 판정은 훅 상태를 본다 (jsonl 판정을 쓰지 않는다). 바쁨(`isBusy`: 계정 전환 경고·전환 뒤 호스트 재시작 확인 `hasBusyWebSessions`)은 이 표시 상태를 따라 waiting 도 넣고 jsonl 로 working 이 된 세션도 센다. 물음표 규칙은 어림이다: "알려 주시면 진행하겠습니다" 처럼 물음표 없이 묻는 글은 done, 끝 6줄 코드·URL 의 `?` 는 my-turn 이 된다. task 는 `~/.claude/pray/team-tasks.json` 에 남아(끝난 것 7일) 서버를 재시작해도 ② 로 본다 (재시작 동안 running 이던 task 는 jsonl 로 메운다 → `team.md` 의 `teamState.ts`)
- **웹 세션의 `/clear` 는 같은 claude 프로세스가 새 세션 ID 로 바뀌는 것이라 Pray 가 새 ID 를 따라간다** (실측 2.1.335, node-pty: 옛 ID 로 SessionEnd `reason: "clear"` 만 오고 SessionStart(source clear) http 훅은 오지 않는다 · `~/.claude/sessions/<pid>.json` 의 sessionId 가 바로 새 ID 가 된다 · 새 jsonl 앞쪽에 `{"type":"derived-from","sessions":[{"id":"<옛 ID>","via":"clear"}]}` 가 남는다(compact·resume 의 derived-from 은 ID 가 같다) · 옛 jsonl 끝에 `cost-state` · `--resume <새 ID>` 는 /clear 뒤 대화로 이어진다 · http 훅의 `headers` 에 `$PRAY_SESSION`(`allowedEnvVars`)을 넣으면 /clear 뒤에도 띄울 때의 ID 가 실린다 — 쓰지 않았다). 따라가지 않으면 목록에 옛 ID 웹 세션과 새 ID 외부 세션이 둘로 보이고, 대화창은 옛 jsonl 만, 비서 확인 2단계는 새 ID 의 UserPromptSubmit 을 못 세고(`no-reply`), 호스트 재시작 때 옛 ID 로 resume 해 /clear 전으로 돌아간다. **누가 바꾸나**: 호스트가 1초마다 근무 중 pty 의 pid 기록을 보고(`PtyPool.syncSessionIds`) 다르면 hq.json 에서 그 ID 로 묶인 것을 한 번에 옮기고(`renameSessionId` → host.md) pty 키를 바꾼 뒤 `rename { from, to }` 를 서버에 알린다. 호스트가 꺼져 있던 사이(옛 호스트 코드 때 포함)의 /clear 는 시작 때 jsonl derived-from 사슬로 잇는다(`latestClearedId`). 훅 cwd·시각으로 짐작하지 않는다 (같은 폴더 세션이 여럿일 수 있다). 옮기는 것: 웹 세션 기록(`formerSessionIds` 에 옛 ID)·이름·역할·인물·성별·대화 마크·쉬게 한 시각·비서 자리·팀·파트 지시자·파트 소속·예약 보내기 대상·리드가 등록한 알림. 서버 메모리는 옛 ID 를 exit 처럼 버린다(제안·진행 중인 대기 취소·되돌린 글·곁가지 문답·붙잡은 질문·인계 중·훅 상태, 팀원 running task 는 실패) — 새 ID 의 훅 상태는 /clear 뒤 첫 훅부터다(그 전엔 unknown → jsonl 은 대화 없음). mod 는 자식 env `PRAY_SESSION`(띄울 때 ID)을 계속 보내므로 서버가 호스트 목록의 `launchId` 로 지금 ID 로 바꿔 받는다(`modSessionId`). 화면은 `Session.formerIds` 로 옛 ID 로 고른 패널·남긴 세션·알림 해시를 새 ID 로 옮긴다(`currentSessionId`). **대화창은 새 jsonl 부터다** (터미널의 /clear 처럼. 옛 대화는 jsonl 로 남고 Pray 에서 이어 보이지 않는다). 외부 세션은 관찰만이라 따로 하지 않는다 — pid 기록이 새 ID 라 새 외부 세션으로 보이고 옛 ID 는 빠진다 (그 ID 에 붙인 이름·마크는 남지 않는다). 호스트가 바꾸기 전 최대 1초는 옛 ID 웹·새 ID 외부 두 줄이 보일 수 있다
- 훅은 `type: "http"`로 서버에 직접 POST 한다. 서버가 꺼져 있으면 그 사이 이벤트는 유실되고 Claude Code 쪽엔 영향 없다 (non-blocking). timeout 2초 (질문 훅만 3600초)
- 훅 상태는 서버 메모리에만 있다. 서버 재시작 시 전부 `unknown`에서 다시 시작. 상태 표시에만 쓰고 목록에 넣는 기준은 아니다 (그래서 목록은 서버를 재시작해도 그대로다)
