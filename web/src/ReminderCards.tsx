import { useLayoutEffect, useRef, useState } from 'react'
import { requestReminder } from './reminderRequest'
import { RemindersIcon } from './RemindersButton'
import { applyReminder, cardArea, creatorLabel, formatFiredDue, reminderCards, remindersOf, snoozeUntil, type CardArea } from './reminders'
import { SnoozeButton } from './SnoozeButton'
import { formatDateTime, type Office, type Reminder, type Session } from './types'

interface Props {
  office: Office
  sessions: Session[]
  now: number
  /** Reminders 창이 열려 있으면 같은 알림이 창에 있어 숨긴다 */
  isHidden: boolean
  onOpenReminders: () => void
  /** 응답 항목을 App 의 office 에 먼저 넣는다 (SSE 가 오면 서버 것으로 바뀐다) */
  onChangeReminders: (update: (reminders: Reminder[]) => Reminder[]) => void
}

/** 세션 패널에서 카드가 가리면 안 되는 위쪽 것들 (머리·돌아가기 띠·검색 막대·Files 탭 막대와 전환·찾기 상자·diff 머리) */
const PANEL_HEADS = '.panel-header, .jump-back, .chat-search, .ws-toolbar, .ws-side-tabs, .ws-search-box, .ws-diff-head'
/** 세션 패널의 내용 칸. 그 아래 끝 밑에 승인 막대·질문 카드·입력 상자·터미널 키 줄이 있다 */
const PANEL_CONTENTS = '.messages-pane, .terminal, .ws-body'

function visibleBoxes(root: Element, selector: string): DOMRect[] {
  return [...root.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()).filter((box) => box.height > 0)
}

/** 카드를 놓을 자리: 패널이 열려 있으면 그 내용 칸, 폰 목록은 탭 줄(All TODOs 보기는 입력칸) 아래, 그 밖은 화면 전체 */
function measureArea(app: HTMLElement): CardArea | null {
  const layout = app.querySelector(':scope > .layout')
  if (!layout) return null
  const { top, right, bottom, left } = layout.getBoundingClientRect()
  const panel = layout.querySelector(':scope > .panel')
  if (panel) {
    const box = panel.getBoundingClientRect()
    return cardArea(
      { top: box.top, right: box.right, bottom: visibleBoxes(panel, PANEL_CONTENTS)[0]?.bottom ?? box.bottom, left: box.left },
      visibleBoxes(panel, PANEL_HEADS).map((head) => head.bottom),
    )
  }
  const isPhone = window.matchMedia('(max-width: 768px)').matches
  return cardArea({ top, right, bottom, left }, isPhone ? visibleBoxes(layout, '.side-tabs, .all-todos-add').map((box) => box.bottom) : [])
}

function isSameArea(a: CardArea | null, b: CardArea | null): boolean {
  if (!a || !b) return a === b
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left
}

/**
 * 울렸고 확인 전인 알림을 화면 위쪽에 떠 있는 카드로 보인다 (Done·Snooze 를 누를 때까지 남는다). 최근 울린 것부터 3개, 나머지는 "+N more".
 * 자리는 화면의 머리·막대 아래, 입력 상자 위 (measureArea). 포커스를 가져가지 않는다 — 뜰 때도, 마우스로 누를 때도
 */
export function ReminderCards({ office, sessions, now, isHidden, onOpenReminders, onChangeReminders }: Props) {
  const { cards, moreCount } = reminderCards(remindersOf(office))
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set())
  const [failures, setFailures] = useState<Readonly<Record<string, string>>>({})
  const [area, setArea] = useState<CardArea | null>(null)
  // 두 번 누름 막기 (state 는 다음 그리기 전까지 옛 값이라 ref 로 본다)
  const sendingRef = useRef(new Set<string>())
  const rootRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const isShown = cards.length > 0

  // 카드가 있는 동안만: 화면이 바뀔 때(탭·패널·띠·승인 막대·창 크기) 한 프레임에 한 번 다시 잰다
  useLayoutEffect(() => {
    const app = rootRef.current?.parentElement
    if (!isShown || !app) return
    let frame = 0
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure)
    }
    const resize = new ResizeObserver(schedule)
    const watched = new Set<Element>()
    function measure() {
      frame = 0
      // 패널을 미는 동안(useSwipeBack.ts)은 밀린 자리를 재지 않게 앞 자리를 둔다 (닫히면 DOM 이 바뀌어 다시 잰다)
      if (app!.querySelector(':scope > .layout[data-swiping]')) return
      const next = measureArea(app!)
      setArea((prev) => (isSameArea(prev, next) ? prev : next))
      // 새로 생긴 것만 지켜본다 (observe 는 처음에 꼭 한 번 불러서, 다시 걸면 매 프레임 잰다)
      const targets = new Set(app!.querySelectorAll(`.layout, .panel, ${PANEL_HEADS}, ${PANEL_CONTENTS}`))
      for (const element of watched) {
        if (targets.has(element)) continue
        resize.unobserve(element)
        watched.delete(element)
      }
      for (const element of targets) {
        if (watched.has(element)) continue
        watched.add(element)
        resize.observe(element)
      }
    }
    const mutation = new MutationObserver(schedule)
    mutation.observe(app, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    measure()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutation.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [isShown])

  async function act(reminder: Reminder, body: { isAcknowledged: true } | { snoozeUntil: string }) {
    if (sendingRef.current.has(reminder.id)) return
    sendingRef.current.add(reminder.id)
    const cardElements = () => [...(rootRef.current?.querySelectorAll<HTMLElement>('.reminder-card') ?? [])]
    const hadFocus = cardElements().some((card) => card.dataset.reminderId === reminder.id && card.contains(document.activeElement))
    setPendingIds((prev) => new Set(prev).add(reminder.id))
    setFailures(({ [reminder.id]: _cleared, ...rest }) => rest)
    const result = await requestReminder(`/api/reminders/${encodeURIComponent(reminder.id)}`, 'PATCH', body)
    sendingRef.current.delete(reminder.id)
    setPendingIds((prev) => new Set([...prev].filter((id) => id !== reminder.id)))
    if (result.failure !== null) {
      const { failure } = result
      setFailures((prev) => ({ ...prev, [reminder.id]: failure }))
      return
    }
    // 키보드로 누르던 카드가 사라지면 포커스를 다음 카드로, 없으면 카드로 오기 전 자리로 (body 로 떨어지면 다음 Enter 를 승인 막대가 받는다)
    // 응답보다 office SSE 가 먼저 와 이미 사라졌을 수 있어 누를 때 본 것(hadFocus)으로 정한다
    if (hadFocus) {
      const next = cardElements().find((card) => card.dataset.reminderId !== reminder.id)?.querySelector<HTMLElement>('.reminder-done')
      ;(next ?? returnFocusRef.current)?.focus()
    }
    const updated = result.reminder
    if (updated) onChangeReminders((reminders) => applyReminder(reminders, updated))
  }

  const style = area
    ? {
        top: area.top,
        right: window.innerWidth - area.right,
        maxWidth: area.right - area.left,
        maxHeight: area.bottom - area.top,
      }
    : undefined

  return (
    <div
      ref={rootRef}
      className={isHidden || !area || !isShown ? 'reminder-cards is-hidden' : 'reminder-cards'}
      style={style}
      role="region"
      aria-label="Fired reminders"
      // 누를 때 입력칸·터미널의 포커스(폰 키보드·한글 조합)를 가져오지 않는다
      onMouseDown={(event) => event.preventDefault()}
      onFocus={(event) => {
        const from = event.relatedTarget
        if (from instanceof HTMLElement && !event.currentTarget.contains(from) && !from.closest('.snooze-menu')) returnFocusRef.current = from
      }}
    >
      <div className="reminder-cards-list" aria-live="polite" aria-relevant="additions">
        {cards.map((reminder) => {
          const isPending = pendingIds.has(reminder.id)
          const failure = failures[reminder.id]
          return (
            // key 에 울린 시각: 미룬 알림이 다시 울리면 새 카드로 나타난다
            <article key={`${reminder.id}|${reminder.firedAt}`} className="reminder-card" data-reminder-id={reminder.id} aria-busy={isPending}>
              <span className="reminder-card-icon">
                <RemindersIcon />
              </span>
              <div className="reminder-card-body">
                <div className="reminder-card-text" title={reminder.text}>
                  {reminder.text}
                </div>
                <div className="reminder-card-meta">
                  <span title={formatDateTime(reminder.at)}>Due {formatFiredDue(reminder.at, now)}</span>
                  {reminder.isLate && <span className="reminders-late"> · Late</span>}
                  {' · '}
                  {creatorLabel(reminder.createdBy, sessions, office.teams)}
                </div>
                {failure && (
                  <div className="reminder-card-error" role="alert">
                    {failure}
                  </div>
                )}
                <div className="reminder-card-actions">
                  <SnoozeButton
                    text={reminder.text}
                    isDisabled={isPending}
                    onSnooze={(kind) => void act(reminder, { snoozeUntil: snoozeUntil(kind, Date.now()) })}
                  />
                  <button
                    type="button"
                    className="reminder-done"
                    aria-label={`Done "${reminder.text}"`}
                    aria-disabled={isPending}
                    onClick={() => void act(reminder, { isAcknowledged: true })}
                  >
                    Done
                  </button>
                </div>
              </div>
            </article>
          )
        })}
      </div>
      {moreCount > 0 && (
        <button type="button" className="reminder-more" onClick={onOpenReminders} title="Open Reminders">
          +{moreCount} more
        </button>
      )}
    </div>
  )
}
