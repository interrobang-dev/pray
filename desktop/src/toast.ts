/** Windows 토스트 XML (Electron Notification 의 toastXml). Electron 을 쓰지 않는 순수 함수 */

export interface ToastContent {
  title: string
  /** 본문. 한 줄로 보이려면 부른 쪽이 잘라서 넣는다 (맨 위 text 의 hint-maxLines 는 Windows 가 무시한다 — 실측) */
  body: string
  /** 아래 작은 회색 줄. 빈 글이면 없음 */
  attribution: string
  /** 왼쪽 원 그림 (file:// URL). null 이면 없음 (앱 아이콘) */
  iconUrl: string | null
}

/**
 * 토스트(본문) 클릭의 launch arguments. Electron 44 는 Activated 의 arguments 에 "type=action"·"type=reply" 가 들어 있으면
 * click 이 아니라 action·reply 로 보내고, COM 활성화 쪽은 "tag=" 로 알림을 찾는다 — 그래서 그런 글자가 없는 값을 쓴다
 */
export const TOAST_OPEN_ARGUMENT = 'open'

/** XML 1.0 에 넣을 수 없는 문자 (탭·줄바꿈·CR 밖의 제어 문자, 짝 없는 서로게이트, U+FFFE·U+FFFF) */
const INVALID_XML_CHARS = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu

/** 글 내용용: 넣을 수 없는 문자를 지우고 & < > " ' 를 바꾼다 */
export function escapeXml(text: string): string {
  return text
    .replace(INVALID_XML_CHARS, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/** 속성 값용: 줄바꿈·탭은 파서가 공백으로 바꾸므로 미리 공백으로 */
function escapeAttribute(text: string): string {
  return escapeXml(text.replace(/[\t\n\r]+/g, ' '))
}

function text(content: string, placement?: string): string {
  return `<text${placement ? ` placement="${placement}"` : ''}>${escapeXml(content)}</text>`
}

export interface ToastOptions {
  /** true 면 `<audio silent="true"/>` 로 소리 없이 (알림 설정 sound false) */
  isSilent?: boolean
  /** true 면 scenario="reminder": 사람이 누르거나 닫을 때까지 화면에 남는다. 버튼이 하나도 없으면 Windows 가 이 값을 무시한다 */
  isReminder?: boolean
  actions?: ToastActions
}

export interface ToastButton {
  content: string
  /**
   * 누르면 앱으로 오는 글. `type=action` 이 들어 있어야 Electron 44 가 click 이 아니라 Notification.handleActivation 으로(userInputs 와 함께) 준다
   * (windows_toast_notification.cc `ToastEventHandler::Invoke` → `HandleToastActivation`)
   */
  argument: string
  /** 이 선택 칸 옆에 붙인다 */
  inputId?: string
}

export interface ToastActions {
  /** 선택 칸 (값은 userInputs[id] 로 온다) */
  select?: { id: string; defaultId: string; choices: { id: string; content: string }[] }
  buttons: ToastButton[]
}

function attributes(values: Record<string, string | undefined>): string {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${name}="${escapeAttribute(value!)}"`)
    .join('')
}

function actionsXml({ select, buttons }: ToastActions): string {
  const parts = ['<actions>']
  if (select) {
    parts.push(`<input${attributes({ id: select.id, type: 'selection', defaultInput: select.defaultId })}>`)
    for (const choice of select.choices) parts.push(`<selection${attributes({ id: choice.id, content: choice.content })}/>`)
    parts.push('</input>')
  }
  for (const button of buttons) {
    parts.push(`<action${attributes({ content: button.content, arguments: button.argument, activationType: 'foreground', 'hint-inputId': button.inputId })}/>`)
  }
  parts.push('</actions>')
  return parts.join('')
}

/** ToastGeneric 한 장: 제목 · 본문 · 작은 회색 줄 · 왼쪽 원 그림. 머리줄은 없고 누르면 launch 로 click 이 온다. 버튼은 options.actions 가 있을 때만 (세션 알림에는 없다) */
export function toastXml(content: ToastContent, options: ToastOptions = {}): string {
  const parts = [`<toast launch="${escapeAttribute(TOAST_OPEN_ARGUMENT)}" activationType="foreground"${options.isReminder ? ' scenario="reminder"' : ''}>`]
  parts.push('<visual><binding template="ToastGeneric">', text(content.title))
  if (content.body) parts.push(text(content.body))
  if (content.attribution) parts.push(text(content.attribution, 'attribution'))
  if (content.iconUrl) parts.push(`<image placement="appLogoOverride" hint-crop="circle" src="${escapeAttribute(content.iconUrl)}"/>`)
  parts.push('</binding></visual>')
  if (options.actions) parts.push(actionsXml(options.actions))
  if (options.isSilent) parts.push('<audio silent="true"/>')
  parts.push('</toast>')
  return parts.join('')
}
