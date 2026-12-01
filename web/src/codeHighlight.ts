import { useEffect, useSyncExternalStore } from 'react'
import type { Options } from 'react-markdown'

/**
 * 마크다운 코드 블록 문법 강조(rehype-highlight + highlight.js)를 첫 JS 에서 떼어 따로 받는다. 받기 전에는 색 없이 보이고,
 * 받으면 강조할 코드 블록이 있는 글만 다시 그린다. 못 받으면 색 없이 두고 다음에 그런 글을 그릴 때 다시 받는다
 */
type Plugin = NonNullable<Options['rehypePlugins']>[number]

let plugin: Plugin | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

export function loadCodeHighlight(): Promise<void> {
  loading ??= import('rehype-highlight').then(
    (module) => {
      // 언어가 표시된 코드 블록만 칠한다. 자동 추측(detect)은 엉뚱한 언어로 칠하기 쉬워 끈다
      plugin = [module.default, { detect: false }]
      for (const listener of listeners) listener()
    },
    () => {
      loading = null
    },
  )
  return loading
}

/** 언어가 표시된 코드 블록이 있을 수 있는 글인지 (넉넉하게. 없는데 true 인 것은 괜찮다) */
export function hasCodeLanguage(text: string): boolean {
  return /(?:```|~~~)[ \t]*[^\s`~]/.test(text)
}

/** 이 글에 쓸 강조 플러그인. 받기 전이거나 강조할 것이 없는 글이면 null */
export function useCodeHighlight(text: string): Plugin | null {
  const isNeeded = hasCodeLanguage(text)
  const current = useSyncExternalStore(subscribe, () => (isNeeded ? plugin : null))
  useEffect(() => {
    if (isNeeded) void loadCodeHighlight()
  }, [isNeeded])
  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
