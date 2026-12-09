import { useEffect, useRef, useState } from 'react'
import type { NotificationPatch, ToastDurationKey, ToastPosition, ToastSize, ToastStyle } from '@pray/host/notificationSettings'
import { Segmented } from './Modal'
import {
  DURATION_OPTIONS,
  durationOfOption,
  NOTIFICATION_ROWS,
  parseNotificationSettings,
  POSITION_OPTIONS,
  revertNotificationPatch,
  SIZE_OPTIONS,
  STYLE_OPTIONS,
  withNotificationPatch,
} from './notificationSettings'
import type { NotificationSettings } from './types'

async function errorText(response: Response): Promise<string> {
  const answer = (await response.json().catch(() => null)) as { message?: string } | null
  return answer?.message ?? `HTTP ${response.status}`
}

/**
 * 설정 창 Notifications 탭: 이 PC 트레이 앱의 알림 (`/api/notification-settings`) — 켜기·끄기, 방식(Pray 토스트·Windows 알림),
 * Pray 토스트의 위치·크기·종류별 시간, Test. 열 때 GET, 바꾸면 그 값만 PUT — 화면을 먼저 바꾸고 실패하면 되돌린다.
 * PUT 은 한 줄로 차례대로 보낸다 (응답 순서가 꼬이지 않게)
 */
export function NotificationsTab() {
  const [settings, setSettings] = useState<NotificationSettings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pendingCount = useRef(0)
  const [test, setTest] = useState<{ state: 'sending' } | { state: 'sent' } | { state: 'failed'; message: string } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/notification-settings', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(await errorText(response))
        const parsed = parseNotificationSettings(await response.json().catch(() => null))
        if (!parsed) throw new Error('Unexpected response')
        setSettings(parsed)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setLoadError(error instanceof Error ? error.message : String(error))
      })
    return () => controller.abort()
  }, [])

  function change(patch: NotificationPatch) {
    if (!settings) return
    const previous = settings
    setSaveError(null)
    setSettings((current) => (current ? withNotificationPatch(current, patch) : current))
    pendingCount.current += 1
    queue.current = queue.current.then(async () => {
      try {
        const response = await fetch('/api/notification-settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ settings: patch }),
        })
        if (!response.ok) throw new Error(await errorText(response))
        const parsed = parseNotificationSettings(await response.json().catch(() => null))
        // 더 기다리는 요청이 없을 때만 서버가 합친 값을 따른다 (낙관적으로 바꾼 다른 키를 덮지 않게)
        if (parsed && pendingCount.current === 1) setSettings(parsed)
      } catch (error) {
        setSettings((current) => (current ? revertNotificationPatch(current, patch, previous) : current))
        setSaveError(`Couldn't save notification settings: ${error instanceof Error ? error.message : String(error)}`)
      } finally {
        pendingCount.current -= 1
      }
    })
  }

  /** 이 PC 트레이가 지금 설정대로 시험 알림 하나를 띄운다 (저장 중인 값이 먼저 가도록 PUT 줄 뒤에 보낸다) */
  function sendTest() {
    setTest({ state: 'sending' })
    queue.current = queue.current.then(async () => {
      try {
        const response = await fetch('/api/notification-settings/test', { method: 'POST' })
        if (!response.ok) throw new Error(await errorText(response))
        setTest({ state: 'sent' })
      } catch (error) {
        setTest({ state: 'failed', message: error instanceof Error ? error.message : String(error) })
      }
    })
  }

  if (loadError) {
    return (
      <div className="appearance-scroll">
        <p className="notifications-error" role="alert">
          Couldn't load notification settings: {loadError}
        </p>
      </div>
    )
  }
  if (!settings) {
    return (
      <div className="appearance-scroll">
        <p className="appearance-hint notifications-hint">Loading…</p>
      </div>
    )
  }

  const isAllOn = settings.enabled
  const isPray = settings.toastStyle === 'pray'
  const prayOnly = isPray ? undefined : 'Pray toast only'
  return (
    <div className="appearance-scroll">
      <p className="appearance-hint notifications-hint">Notifications from the Pray tray app on this PC.</p>
      <section className="appearance-section">
        <NotificationRow label="Notifications" description={null} isOn={settings.enabled} isDisabled={false} onToggle={(value) => change({ enabled: value })} />
      </section>
      <section className="appearance-section notifications-toast">
        <ToastPreview style={settings.toastStyle} size={settings.toastSize} position={settings.toastPosition} onChange={(toastPosition) => change({ toastPosition })} />
        <div className="appearance-section">
          <span className="appearance-label">Style</span>
          <Segmented value={settings.toastStyle} options={STYLE_OPTIONS} onChange={(toastStyle) => change({ toastStyle })} />
        </div>
        <div className={`appearance-section${isPray ? '' : ' is-off'}`}>
          <span className="appearance-label">Size</span>
          <Segmented
            value={settings.toastSize}
            options={SIZE_OPTIONS.map((option) => ({ ...option, isDisabled: !isPray, hint: prayOnly ?? option.hint }))}
            onChange={(toastSize) => change({ toastSize })}
          />
        </div>
        {!isPray && <p className="appearance-hint notifications-hint">Position, size and time apply to Pray toasts only.</p>}
      </section>
      <section className={`appearance-section notifications-list${isAllOn ? '' : ' is-off'}`}>
        {NOTIFICATION_ROWS.map((row) => (
          <NotificationRow
            key={row.key}
            label={row.label}
            description={row.description}
            isOn={settings[row.key]}
            isDisabled={!isAllOn}
            onToggle={(value) => change({ [row.key]: value })}
            duration={
              row.durationKey === null
                ? undefined
                : {
                    kind: row.durationKey,
                    value: String(settings.toastDurations[row.durationKey]),
                    isDisabled: !isAllOn || !isPray || !settings[row.key],
                    title: isPray ? 'How long the toast stays' : 'Pray toast only',
                    onChange: (kind, value) => change({ toastDurations: { [kind]: value } }),
                  }
            }
          />
        ))}
      </section>
      <section className="notifications-test">
        <button type="button" onClick={sendTest} disabled={test?.state === 'sending'} title="Show a test notification on this PC with these settings">
          {test?.state === 'sending' ? 'Sending…' : 'Test'}
        </button>
        {test?.state === 'sent' && <span className="appearance-hint notifications-hint">Sent to the tray app</span>}
        {test?.state === 'failed' && (
          <span className="notifications-error" role="alert">
            {test.message}
          </span>
        )}
      </section>
      {saveError && (
        <p className="notifications-error" role="alert">
          {saveError}
        </p>
      )}
    </div>
  )
}

/**
 * 미리보기 화면: 작업 표시줄이 있는 작은 화면에 지금 방식·크기·위치의 토스트를 그린다. Pray 토스트면 화면 위쪽을 4등분한 칸이
 * 버튼이라 모서리를 눌러 위치를 고르고(고르지 않은 모서리는 점선 자리), Windows 알림이면 Windows 가 정하는 오른쪽 아래에
 * Windows 모양으로 그리고 위치는 잠긴다 (골라 둔 값은 남는다)
 */
const POSITION_AT: Record<ToastPosition, { x: 0 | 1; y: 0 | 1 }> = {
  'top-left': { x: 0, y: 0 },
  'top-right': { x: 1, y: 0 },
  'bottom-left': { x: 0, y: 1 },
  'bottom-right': { x: 1, y: 1 },
}

function ToastPreview({
  style,
  size,
  position,
  onChange,
}: {
  style: ToastStyle
  size: ToastSize
  position: ToastPosition
  onChange: (value: ToastPosition) => void
}) {
  const refs = useRef<Partial<Record<ToastPosition, HTMLButtonElement | null>>>({})
  const isPray = style === 'pray'
  /** 화살표 키: 라디오 묶음처럼 옆·위아래 모서리로 옮기고 바로 고른다 */
  function move(event: React.KeyboardEvent, from: ToastPosition) {
    const at = POSITION_AT[from]
    const next = { ...at }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next.x = at.x === 0 ? 1 : 0
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') next.y = at.y === 0 ? 1 : 0
    else return
    event.preventDefault()
    const target = POSITION_OPTIONS.find((option) => POSITION_AT[option.value].x === next.x && POSITION_AT[option.value].y === next.y)
    if (!target) return
    onChange(target.value)
    refs.current[target.value]?.focus()
  }
  const positionLabel = POSITION_OPTIONS.find((option) => option.value === position)?.label ?? ''
  const sizeLabel = SIZE_OPTIONS.find((option) => option.value === size)?.label ?? ''
  return (
    <div className="toast-preview">
      <div className={`toast-screen${isPray ? '' : ' is-windows'}`} role="radiogroup" aria-label="Position">
        {POSITION_OPTIONS.map((option) => {
          const isChecked = option.value === position
          return (
            <button
              key={option.value}
              ref={(element) => {
                refs.current[option.value] = element
              }}
              type="button"
              role="radio"
              aria-checked={isChecked}
              aria-label={option.label}
              title={isPray ? option.label : 'Pray toast only'}
              tabIndex={isChecked ? 0 : -1}
              disabled={!isPray}
              className={`toast-screen-corner is-${option.value}`}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => move(event, option.value)}
            >
              {isPray && (isChecked ? <MiniPrayToast size={size} /> : <span className={`toast-screen-slot is-${size}`} />)}
            </button>
          )
        })}
        {!isPray && <MiniWindowsToast />}
        <span className="toast-screen-taskbar" aria-hidden="true" />
      </div>
      <span className="toast-preview-label">{isPray ? `${positionLabel} · ${sizeLabel}` : 'Windows decides the place and look'}</span>
    </div>
  )
}

/** Pray 토스트 축소판: 얼굴 · 제목 · 한 줄 (Standard 는 + 회색 팀 줄) · × */
function MiniPrayToast({ size }: { size: ToastSize }) {
  return (
    <span className={`mini-toast is-${size}`} aria-hidden="true">
      <span className="mini-toast-face" />
      <span className="mini-toast-lines">
        <span className="mini-toast-line is-title" />
        <span className="mini-toast-line" />
        {size === 'standard' && <span className="mini-toast-line is-muted" />}
      </span>
      <span className="mini-toast-close" />
    </span>
  )
}

/** Windows 알림 축소판: 앱 이름 줄 아래 얼굴 · 제목 · 한 줄, 늘 오른쪽 아래 */
function MiniWindowsToast() {
  return (
    <span className="mini-toast is-windows" aria-hidden="true">
      <span className="mini-toast-app">
        <span className="mini-toast-logo" />
        <span className="mini-toast-line is-muted" />
      </span>
      <span className="mini-toast-body">
        <span className="mini-toast-face" />
        <span className="mini-toast-lines">
          <span className="mini-toast-line is-title" />
          <span className="mini-toast-line" />
        </span>
      </span>
    </span>
  )
}

interface DurationPick {
  kind: ToastDurationKey
  value: string
  isDisabled: boolean
  title: string
  onChange: (kind: ToastDurationKey, value: NonNullable<ReturnType<typeof durationOfOption>>) => void
}

function NotificationRow({
  label,
  description,
  isOn,
  isDisabled,
  onToggle,
  duration,
}: {
  label: string
  description: string | null
  isOn: boolean
  isDisabled: boolean
  onToggle: (isOn: boolean) => void
  duration?: DurationPick
}) {
  return (
    <div className="notification-row">
      <button type="button" role="switch" aria-checked={isOn} aria-label={label} disabled={isDisabled} className="switch" onClick={() => onToggle(!isOn)} />
      <span className="appearance-label">{label}</span>
      {duration && (
        <select
          className="notification-duration"
          aria-label={`${label} toast time`}
          title={duration.title}
          value={duration.value}
          disabled={duration.isDisabled}
          onChange={(event) => {
            const value = durationOfOption(event.target.value)
            if (value !== null) duration.onChange(duration.kind, value)
          }}
        >
          {DURATION_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
      {description && <span className="appearance-hint">{description}</span>}
    </div>
  )
}
