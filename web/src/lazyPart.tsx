import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { isBuildReplaced } from './buildCheck'
import { composerDraft } from './composerDraft'
import { alertDialog, confirmDialog } from './Dialog'
import { hasUnsavedEdit } from './unsavedEdits'

/**
 * 첫 JS 에서 떼어 낸 화면 조각 (사무실·터미널·Files). 처음 그릴 때(또는 preload 로 미리) 받는다.
 * React.lazy 를 쓰지 않는 이유: 이미 받은 조각도 처음에는 한 번 기다림 화면을 거치고, 실패를 기억해 다시 받지 못하고, 실패하면 화면 전체가 빈다.
 * 이것은 받아 둔 조각이면 바로 그리고, 실패하면 그 자리에만 안내를 보인다 (다른 탭·목록·대화는 그대로)
 */
export function lazyPart<P extends object>(
  load: () => Promise<ComponentType<P>>,
  { name, placeholder, failedClassName = '' }: { name: string; placeholder: ReactNode; failedClassName?: string },
) {
  let Part: ComponentType<P> | null = null
  let loading: Promise<void> | null = null
  function start(): Promise<void> {
    loading ??= load().then(
      (loaded) => {
        Part = loaded
      },
      (error: unknown) => {
        loading = null
        throw error
      },
    )
    return loading
  }

  function LazyPart(props: P) {
    const [status, setStatus] = useState<'loading' | 'ready' | 'failed' | 'replaced'>(Part ? 'ready' : 'loading')
    useEffect(() => {
      if (status !== 'loading') return
      let isCurrent = true
      start().then(
        () => isCurrent && setStatus('ready'),
        async (error: unknown) => {
          console.error(`${name} 조각을 받지 못했다`, error)
          const isReplaced = await isBuildReplaced()
          if (isCurrent) setStatus(isReplaced ? 'replaced' : 'failed')
        },
      )
      return () => {
        isCurrent = false
      }
    }, [status])

    if (Part) return <Part {...props} />
    if (status === 'loading' || status === 'ready') return placeholder
    return (
      <div className={`part-failed ${failedClassName}`} role="status">
        <p>{status === 'replaced' ? 'Pray was updated. Reload to continue.' : `Couldn't load ${name}.`}</p>
        <div>
          {/* Chrome 은 실패한 동적 import 를 기억하지 않아 같은 주소를 다시 받는다. 기억하는 브라우저를 위해 Reload 도 둔다 */}
          {status === 'failed' && (
            <button type="button" onClick={() => setStatus('loading')}>
              Try again
            </button>
          )}
          <button type="button" onClick={() => void reloadPage()}>
            Reload
          </button>
        </div>
      </div>
    )
  }

  /** 미리 받기. 실패해도 조용히 둔다 (그릴 때 다시 받는다) */
  return Object.assign(LazyPart, { preload: () => start().catch(() => {}) })
}

/** 조각의 기다림 표시: 금방 받으면 안 보이게 늦게 나타난다 (style.css) */
export function PartLoading() {
  return (
    <p className="hint part-loading" role="status">
      Loading…
    </p>
  )
}

/** 사람이 누른 새로고침. 저장 안 한 편집이 있으면 막고(트레이 창은 beforeunload 확인 창이 안 떠 눌러도 반응이 없다), 입력칸에 쓰던 글이 있으면 묻는다 */
export async function reloadPage() {
  if (hasUnsavedEdit()) {
    await alertDialog('Save or discard your changes in Files first.', { title: 'Unsaved changes' })
    return
  }
  if (composerDraft.text.trim() !== '') {
    const isAllowed = await confirmDialog('The message you are typing will be lost.', { title: 'Reload Pray?', confirmLabel: 'Reload' })
    if (!isAllowed) return
  }
  window.location.reload()
}

/** 첫 화면을 그린 뒤 한가할 때(늦어도 10초 안에) 하나씩 차례로 받는다. 데이터 절약 모드면 받지 않는다. 멈추는 함수를 준다 */
export function preloadWhenIdle(loads: (() => Promise<unknown>)[]): () => void {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return () => {}
  let isStopped = false
  const run = async () => {
    for (const load of loads) {
      if (isStopped) return
      await load()
    }
  }
  // Safari 에는 requestIdleCallback 이 없다
  const hasIdle = typeof window.requestIdleCallback === 'function'
  const id = hasIdle ? window.requestIdleCallback(() => void run(), { timeout: 10_000 }) : window.setTimeout(() => void run(), 2000)
  return () => {
    isStopped = true
    if (hasIdle) window.cancelIdleCallback(id)
    else window.clearTimeout(id)
  }
}
