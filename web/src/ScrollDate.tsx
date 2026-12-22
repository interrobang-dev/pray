import { useEffect, useRef, useState, type RefObject } from 'react'
import { scrollDateLabel } from './chatTime'

/** 스크롤을 멈춘 뒤 날짜를 남겨 두는 시간 */
const HIDE_DELAY_MS = 1500
/** 대화 맨 위에서 날짜 알약 아래까지. 구분선이 여기까지 올라오면 그 날짜로 바꾼다 (알약이 다른 날짜 구분선을 덮지 않게) */
const LINE_PX = 40

/**
 * 스크롤하는 동안 대화 위쪽 가운데에 뜨는, 지금 보는 곳의 날짜 "Yesterday"·"Nov 12, 2026". 오늘이거나 맨 아래를 보고 있으면 뜨지 않는다
 * (맨 아래를 빼면 답이 써지며 저절로 따라 내려가는 스크롤에 깜빡이지 않는다). 스크롤마다 대화 전체를 다시 그리지 않게 상태를 여기 둔다
 */
export function ScrollDate({ containerRef, startLabel, bottomSlackPx }: { containerRef: RefObject<HTMLDivElement | null>; startLabel: string | null; bottomSlackPx: number }) {
  const [label, setLabel] = useState<string | null>(null)
  const [isVisible, setIsVisible] = useState(false)
  const startLabelRef = useRef(startLabel)
  startLabelRef.current = startLabel

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let timer: ReturnType<typeof setTimeout> | undefined
    function onScroll() {
      if (!container) return
      clearTimeout(timer)
      const isAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight <= bottomSlackPx
      const dividers = [...container.querySelectorAll('.date-divider')].map((element) => ({ label: element.textContent ?? '', top: element.getBoundingClientRect().top }))
      const next = isAtBottom ? null : scrollDateLabel(startLabelRef.current, dividers, container.getBoundingClientRect().top + LINE_PX)
      setIsVisible(next !== null)
      // 사라지는 동안 글자가 비지 않게 마지막 글자는 남겨 둔다
      if (next === null) return
      setLabel(next)
      timer = setTimeout(() => setIsVisible(false), HIDE_DELAY_MS)
    }
    container.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      clearTimeout(timer)
      container.removeEventListener('scroll', onScroll)
    }
  }, [containerRef, bottomSlackPx])

  return (
    <div className={`scroll-date${isVisible ? ' visible' : ''}`} aria-hidden="true">
      {label && <span>{label}</span>}
    </div>
  )
}
