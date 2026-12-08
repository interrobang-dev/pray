import { useEffect, useRef, useState } from 'react'
import type { NotificationPatch, ToastDurationKey } from '@pray/host/notificationSettings'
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
      <section className="appearance-section">
        <span className="appearance-label">Style</span>
        <Segmented value={settings.toastStyle} options={STYLE_OPTIONS} onChange={(toastStyle) => change({ toastStyle })} />
      </section>
      <section className={`appearance-section notifications-toast${isPray ? '' : ' is-off'}`}>
        <div className="appearance-section">
          <span className="appearance-label">Position</span>
          <Segmented
            value={settings.toastPosition}
            options={POSITION_OPTIONS.map((option) => ({ ...option, isDisabled: !isPray, hint: prayOnly }))}
            onChange={(toastPosition) => change({ toastPosition })}
          />
        </div>
        <div className="appearance-section">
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
