import { describe, expect, it } from 'vitest'
import { toastActionOf, toastHtml, type ToastPage } from './toastHtml'
import { testToastWaitDelay, TEST_TOAST } from './testToast'

const page = (patch: Partial<ToastPage['card']> = {}, rest: Partial<ToastPage> = {}): string =>
  toastHtml({
    card: { title: 'Park · Done', body: 'All tests pass', attribution: 'Pray › Web', iconDataUrl: 'data:image/png;base64,AAAA', ...patch },
    size: 'standard',
    theme: null,
    fontCss: '',
    soundUrl: null,
    ...rest,
  })

describe('toastHtml', () => {
  it('제목·본문·회색 줄을 이스케이프해 넣는다 (claude·사람이 쓴 글)', () => {
    const html = page({ title: '<img src=x onerror=alert(1)>', body: '"a" & \'b\' </p><script>bad()</script>', attribution: '<b>Team</b>' })
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<script>bad')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('&quot;a&quot; &amp; &#39;b&#39; &lt;/p&gt;&lt;script&gt;bad()&lt;/script&gt;')
    expect(html).toContain('&lt;b&gt;Team&lt;/b&gt;')
  })

  it('CSP 로 외부 내용·다른 스크립트를 막는다', () => {
    expect(page()).toContain(`content="default-src 'none'; img-src data:;`)
  })

  it('Compact 는 회색 줄이 없다', () => {
    expect(page()).toContain('class="place"')
    expect(page({}, { size: 'compact' })).not.toContain('class="place"')
  })

  it('Reminders 버튼·묶음 줄·소리', () => {
    expect(page({ hasReminderActions: true })).toContain('data-send="snooze-tomorrow"')
    expect(page()).not.toContain('data-send="done"')
    const more = page({ lines: ['a', 'b', 'c', 'd', 'e', 'f'] })
    expect(more).toContain('<li>d</li>')
    expect(more).not.toContain('<li>e</li>')
    expect(more).toContain('+2 more')
    expect(page({}, { soundUrl: 'file:///C:/Windows/Media/x.wav' })).toContain('<audio src="file:///C:/Windows/Media/x.wav" autoplay>')
    expect(page()).not.toContain('<audio')
  })
})

describe('toastActionOf', () => {
  it('페이지가 바꾼 제목만 동작으로 읽는다', () => {
    expect(toastActionOf('pray-toast:1:open')).toEqual({ kind: 'open' })
    expect(toastActionOf('pray-toast:12:close')).toEqual({ kind: 'close' })
    expect(toastActionOf('pray-toast:2:hover-on')).toEqual({ kind: 'hover', isOver: true })
    expect(toastActionOf('pray-toast:3:hover-off')).toEqual({ kind: 'hover', isOver: false })
    expect(toastActionOf('pray-toast:4:done')).toEqual({ kind: 'done' })
    expect(toastActionOf('pray-toast:5:snooze-1h')).toEqual({ kind: 'snooze', choice: '1h' })
    expect(toastActionOf('pray-toast:5:snooze-2h')).toBeNull()
    expect(toastActionOf('Pray')).toBeNull()
    expect(toastActionOf('pray-toast:x:open')).toBeNull()
  })
})

describe('testToast', () => {
  it('고정 문구에 Test 가 드러난다', () => {
    expect(TEST_TOAST.title).toContain('Test')
  })

  it('기다리기 재시도 간격은 3초부터 두 배, 30초까지', () => {
    expect([1, 2, 3, 4, 5, 10].map(testToastWaitDelay)).toEqual([3000, 6000, 12_000, 24_000, 30_000, 30_000])
  })
})
