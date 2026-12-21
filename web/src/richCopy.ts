import Markdown, { type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { decodeSafely } from './chatImageUrl'
import { codeBlockText } from './codeText'

/**
 * 말풍선 "Copy"(보이는 모양) 의 글 만들기 (순수): 마크다운 → 서식 붙여넣기용 깨끗한 HTML 과 기호 없는 글.
 * 화면의 DOM 을 떼지 않고 마크다운에서 다시 만든다 — 테마 색·클래스·버튼·강조 span 이 처음부터 없다. 누를 때만 부른다
 */

/** 여기서 쓰는 hast 노드 꼴 (raw = 마크다운 속 raw HTML. 화면처럼 글자로 둔다) */
interface Node {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

/** react-markdown 의 파서를 그대로 쓴다 (unified·mdast 는 직접 의존이 아니다): rehype 자리에서 나무를 가로채고 빈 나무를 돌려준다 */
function parse(markdown: string): Node {
  let tree: Node = { type: 'root', children: [] }
  const rehypePlugins: Options['rehypePlugins'] = [
    () => (root) => {
      tree = root as Node
      return { type: 'root', children: [] }
    },
  ]
  Markdown({ children: markdown, remarkPlugins: [[remarkGfm, { singleTilde: false }]], rehypePlugins }) // 대화 탭(Markdown.tsx)과 같게 ~ 하나는 취소선 아님
  return tree
}

export function markdownToRich(markdown: string): { html: string; text: string } {
  const root = parse(markdown)
  return { html: htmlOf(root.children, 'root'), text: joinBlocks(blocksOf(root.children ?? [], false)) }
}

/** 붙여넣은 곳에서도 열리는 주소만 (이 PC 경로·javascript: 는 글자로) */
function safeHref(node: Node): string | null {
  const href = node.properties?.href
  return typeof href === 'string' && /^(?:https?:\/\/|mailto:)/i.test(href) ? href : null
}

/** 글자로 바꿔 넣는 요소: 체크박스·그림(alt 만 — 주소는 넣지 않는다)·각주 표시. 아니면 null */
function substituteText(node: Node): string | null {
  const properties = node.properties ?? {}
  if (node.tagName === 'input') return properties.checked ? '☑' : '☐'
  if (node.tagName === 'img') return typeof properties.alt === 'string' ? properties.alt : ''
  if (node.tagName === 'a' && 'dataFootnoteBackref' in properties) return ''
  if (node.tagName === 'a' && 'dataFootnoteRef' in properties) return `[${inlineText(node.children ?? [])}]`
  return null
}

// ── HTML ──

const HTML_TAGS = new Set('h1 h2 h3 h4 h5 h6 p strong em del ul ol li table thead tbody tr th td code pre blockquote'.split(' '))
/** 이 안의 줄바꿈 글자는 태그 사이 줄바꿈일 뿐이다 */
const BLOCK_PARENTS = new Set('root ul ol blockquote table thead tbody tr section'.split(' '))

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function htmlOf(nodes: Node[] = [], parent: string): string {
  return nodes.map((node) => nodeHtml(node, parent)).join('')
}

function nodeHtml(node: Node, parent: string): string {
  if (node.type === 'raw') return parent === 'root' ? `<p>${escapeHtml(node.value ?? '')}</p>` : escapeHtml(node.value ?? '')
  if (node.type === 'text') return BLOCK_PARENTS.has(parent) && !node.value?.trim() ? '' : escapeHtml(node.value ?? '')
  const tag = node.tagName ?? ''
  const substitute = substituteText(node)
  if (substitute !== null) return escapeHtml(substitute)
  if (tag === 'br' || tag === 'hr') return `<${tag}>`
  // 코드 블록: 언어 클래스 없이 글만
  if (tag === 'pre') return `<pre><code>${escapeHtml(codeBlockText(node))}</code></pre>`
  const inner = htmlOf(node.children, tag)
  if (tag === 'a') {
    const href = safeHref(node)
    return href === null ? inner : `<a href="${escapeHtml(href)}">${inner}</a>`
  }
  if (!HTML_TAGS.has(tag)) return inner
  return `<${tag}${htmlAttributes(tag, node.properties ?? {})}>${inner}</${tag}>`
}

function htmlAttributes(tag: string, properties: Record<string, unknown>): string {
  // 붙였을 때 줄이 보이게. 색을 주지 않아 붙인 곳의 글자색을 따른다
  if (tag === 'table') return ' border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse"'
  if (tag === 'ol' && typeof properties.start === 'number') return ` start="${properties.start}"`
  if ((tag === 'th' || tag === 'td') && /^(?:left|center|right)$/.test(String(properties.align))) return ` align="${String(properties.align)}"`
  return ''
}

// ── 글 ──

/** 글 덩어리. gap = 앞 덩어리와의 줄바꿈 수(2 = 빈 줄 하나), isVerbatim = 들여쓰지 않는 것(코드 블록) */
interface Block {
  text: string
  gap: number
  isVerbatim?: boolean
}

const BLOCK_TAGS = new Set('h1 h2 h3 h4 h5 h6 p ul ol table pre blockquote hr section div'.split(' '))

function joinBlocks(blocks: Block[]): string {
  return blocks.map((block, index) => (index === 0 ? '' : '\n'.repeat(block.gap)) + block.text).join('')
}

/** 글 안의 줄바꿈은 화면처럼 공백, `<br>` 만 줄바꿈 */
function inlineText(nodes: Node[]): string {
  return nodes.map(inlineNodeText).join('').replace(/[ \t]*\n[ \t]*/g, '\n').trim()
}

function inlineNodeText(node: Node): string {
  if (node.type === 'text' || node.type === 'raw') return (node.value ?? '').replace(/[ \t]*\r?\n[ \t]*/g, ' ')
  if (node.tagName === 'br') return '\n'
  const substitute = substituteText(node)
  if (substitute !== null) return substitute
  const label = (node.children ?? []).map(inlineNodeText).join('')
  return node.tagName === 'a' ? linkText(label, safeHref(node)) : label
}

function linkText(label: string, href: string | null): string {
  if (href === null) return label
  const address = href.replace(/^mailto:/i, '')
  return sameAddress(label, address) ? label : `${label} (${address})`
}

/** 링크 글이 주소 그대로인지 (파서가 주소를 퍼센트 인코딩하고 `www.` 앞에 http:// 를 붙인다) */
function sameAddress(label: string, address: string): boolean {
  const shown = decodeSafely(label)
  const target = decodeSafely(address)
  return shown === target || `http://${shown}` === target
}

function blocksOf(nodes: Node[], isInItem: boolean): Block[] {
  const blocks: Block[] = []
  let run: Node[] = []
  const flush = () => {
    const text = inlineText(run)
    run = []
    if (text) blocks.push({ text, gap: 2 })
  }
  for (const node of nodes) {
    if (!BLOCK_TAGS.has(node.tagName ?? '')) {
      run.push(node)
      continue
    }
    flush()
    blocks.push(...blockOf(node, isInItem))
  }
  flush()
  return blocks
}

function blockOf(node: Node, isInItem: boolean): Block[] {
  const children = node.children ?? []
  switch (node.tagName) {
    case 'ul':
    case 'ol':
      return listBlocks(node, isInItem)
    case 'pre':
      return [{ text: codeBlockText(node), gap: 2, isVerbatim: true }]
    case 'table':
      return [{ text: tableRows(node).join('\n'), gap: 2 }]
    case 'hr':
      return []
    default:
      return blocksOf(children, isInItem)
  }
}

function tableRows(node: Node): string[] {
  if (node.tagName !== 'tr') return (node.children ?? []).flatMap(tableRows)
  const cells = (node.children ?? []).filter((cell) => cell.tagName === 'th' || cell.tagName === 'td')
  return [cells.map((cell) => inlineText(cell.children ?? []).replace(/\s+/g, ' ')).join('\t')]
}

function listBlocks(list: Node, isInItem: boolean): Block[] {
  const start = list.properties?.start
  let number = typeof start === 'number' ? start : 1
  const result: Block[] = []
  for (const item of (list.children ?? []).filter((child) => child.tagName === 'li')) {
    const blocks = blocksOf(item.children ?? [], true)
    // 글머리표 자리는 체크박스가 대신한다
    const marker = list.tagName === 'ol' ? `${number++}. ` : isTaskItem(item) ? '' : '• '
    const indent = ' '.repeat(marker.length || 2)
    if (!blocks[0] || blocks[0].isVerbatim) blocks.unshift({ text: '', gap: 1 })
    blocks.forEach((block, index) => {
      const gap = index > 0 ? (blocks[index - 1].text === '' ? 1 : block.gap) : result.length > 0 || isInItem ? 1 : 2
      const text = block.isVerbatim ? block.text : block.text.replace(/^(?=.)/gm, indent)
      result.push({ ...block, gap, text: index === 0 ? (marker + text.slice(indent.length)).trimEnd() : text })
    })
  }
  return result
}

function isTaskItem(item: Node): boolean {
  const className = item.properties?.className
  return Array.isArray(className) && className.includes('task-list-item')
}
