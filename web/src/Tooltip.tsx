import { useEffect, useRef } from 'react'
import { findTitled, placeTooltip, restoreTitle, retakeTitle, takeTitle, TITLE_DATA } from './tooltipLogic'

const TIP_ID = 'pray-tooltip'
/** 마우스를 올리고 툴팁이 뜨기까지 */
const SHOW_DELAY = 400
/** 툴팁이 사라진 뒤 이 안에 다른 요소로 옮기면 기다리지 않고 바로 띄운다 (버튼 사이 틈을 지날 때) */
const SWITCH_GRACE = 300

/**
 * 앱 하나뿐인 툴팁. 문서 전체의 `[title]` 을 이벤트 위임으로 잡아 브라우저 기본 툴팁 대신 띄운다 (→ theme.md "툴팁").
 * 요소마다 고치지 않는다 — 새 버튼도 title 만 주면 된다. 터치 기기(hover: none)에서는 아무것도 하지 않는다.
 */
export function Tooltip() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const tip = ref.current
    if (!tip) return
    const noHover = window.matchMedia('(hover: none)')
    if (noHover.matches) return

    let current: Element | null = null // title 을 옮겨 둔 요소 (보이기 전 기다리는 동안 포함)
    let source: 'pointer' | 'focus' = 'pointer'
    let visible = false
    let suppressed = false // 누르기·Esc·스크롤로 숨긴 뒤, 그 요소를 떠날 때까지 다시 띄우지 않는다
    let hiddenAt = 0
    let timer = 0
    let poll = 0
    const observer = new MutationObserver(() => {
      if (!current) return
      const text = retakeTitle(current)
      if (text === null) return
      if (!text.trim()) hide()
      else if (visible) {
        tip.textContent = text
        position()
      }
    })

    const position = () => {
      if (!current) return
      const r = current.getBoundingClientRect()
      const minTop = document.querySelector('.titlebar')?.getBoundingClientRect().bottom ?? 0
      // 앞 자리 그대로 재면 오른쪽 끝에서 폭이 남은 자리만큼 줄어 잰다 — 왼쪽 위에서 잰다
      tip.style.left = '0px'
      tip.style.top = '0px'
      const p = placeTooltip(
        r,
        { width: tip.offsetWidth, height: tip.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight, minTop },
      )
      tip.style.left = `${p.left}px`
      tip.style.top = `${p.top}px`
      tip.dataset.side = p.above ? 'above' : 'below'
    }

    const show = () => {
      window.clearTimeout(timer)
      if (!current || suppressed) return
      tip.textContent = current.getAttribute(TITLE_DATA) ?? ''
      tip.hidden = false
      position()
      tip.classList.add('is-visible')
      visible = true
      window.clearInterval(poll)
      // 요소가 사라지거나 숨거나 움직이면 따라간다 (지우기·접기·대화가 밀려 올라감)
      poll = window.setInterval(() => {
        if (!current || !current.isConnected || current.getClientRects().length === 0) release()
        else position()
      }, 250)
    }

    const hide = () => {
      window.clearTimeout(timer)
      window.clearInterval(poll)
      if (visible) hiddenAt = performance.now()
      visible = false
      tip.classList.remove('is-visible')
      tip.hidden = true
    }

    /** 툴팁을 숨기고 title 을 되돌린다 */
    const release = () => {
      hide()
      observer.disconnect()
      if (current) restoreTitle(current, TIP_ID)
      current = null
      suppressed = false
    }

    const arm = (el: Element, from: 'pointer' | 'focus') => {
      if (el === current) {
        if (from === 'focus' && !visible && !suppressed) show()
        return
      }
      const quick = visible || performance.now() - hiddenAt < SWITCH_GRACE
      release()
      current = el
      source = from
      // 기다리는 동안에도 title 을 빼 둔다 — 브라우저 기본 툴팁이 먼저 뜨지 않게
      takeTitle(el, TIP_ID)
      observer.observe(el, { attributes: true, attributeFilter: ['title'] })
      if (quick) show()
      else timer = window.setTimeout(show, SHOW_DELAY)
    }

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || noHover.matches) return
      const el = findTitled(e.target as Element)
      if (el === current) return
      if (el) arm(el, 'pointer')
      else if (current && source === 'pointer') release()
    }
    const onPointerOut = (e: PointerEvent) => {
      // 창 밖으로 나감
      if (!e.relatedTarget && current && source === 'pointer') release()
    }
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Element
      if (noHover.matches || !(target instanceof Element)) return
      let focusVisible = false
      try {
        focusVisible = target.matches(':focus-visible')
      } catch {
        // :focus-visible 을 모르는 브라우저
      }
      if (!focusVisible) return
      const el = findTitled(target)
      if (el) arm(el, 'focus')
    }
    const onFocusOut = () => {
      if (current && source === 'focus') release()
    }
    const quiet = () => {
      if (!current) return
      hide()
      suppressed = true
    }
    const onScroll = (e: Event) => {
      // 그 요소를 품은 곳이 스크롤될 때만 (대화가 흘러 내려가는 동안 헤더 버튼 툴팁은 그대로)
      const box = e.target
      if (current && (box === document || (box instanceof Node && box.contains(current)))) quiet()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && visible) quiet()
    }

    document.addEventListener('pointerover', onPointerOver)
    document.addEventListener('pointerout', onPointerOut)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    document.addEventListener('pointerdown', quiet, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', release)
    return () => {
      document.removeEventListener('pointerover', onPointerOver)
      document.removeEventListener('pointerout', onPointerOut)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
      document.removeEventListener('pointerdown', quiet, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', release)
      release()
    }
  }, [])
  return <div ref={ref} id={TIP_ID} className="tooltip" role="tooltip" hidden />
}
