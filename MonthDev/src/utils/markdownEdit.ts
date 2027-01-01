import { dirname, relativePath } from './path'
import { colorStyleOf } from './markdownColor'
import { parseColumnWidths, serializeColumnWidths } from './markdownTable'

/**
 * 预览区「所见即所得」编辑的逆过程：把渲染并编辑过的 DOM 还原成 Markdown 源码。
 * 与 utils/markdown.ts 的渲染规则对齐（标题 id、代码块语言、mermaid 容器、图片改写过的 src 等）。
 *
 * 文本不再做反斜杠转义：预览里输入的内容要当 Markdown 源码看，
 * 这样在渲染结果上敲 `# 标题`、`*斜体*` 就能当场渲染出来。
 */

export interface MarkdownEditContext {
  projectId: string
  path: string
}

/** 块级容器标签：这些节点单独成段，其余节点按行内内容拼在一起 */
const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'UL',
  'OL',
  'LI',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'TABLE',
  'HR',
  'SECTION',
  'ARTICLE',
  'FIGURE',
])

/** 行内文本：不做转义，只把不间断空格换回普通空格 */
function inlineText(text: string): string {
  return text.replace(/\u00a0/g, ' ')
}

/** 行内代码：内容里本身带反引号时用更长的围栏包起来 */
function codeSpan(text: string): string {
  const value = text.replace(/\u00a0/g, ' ').replace(/\n/g, ' ')
  const ticks = /`+/.exec(value)
  const fence = '`'.repeat((ticks?.[0].length ?? 0) + 1)
  const pad = value.startsWith('`') || value.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${value}${pad}${fence}`
}

function safeDecode(value: string): string {
  try {
    return decodeURI(value)
  } catch {
    return value
  }
}

/** URL 里有空白或括号时用 <> 包起来，否则 Markdown 会解析错 */
function wrapUrl(value: string): string {
  return /[\s()<>]/.test(value) ? `<${value}>` : value
}

function linkHref(value: string): string {
  const href = value.trim()
  if (!href) return ''
  // markdown-it 渲染时对链接做过一次 URL 编码，写回源码时还原，避免中文路径变成 %XX
  return safeDecode(href)
}

/** 图片 src 还原成相对当前文档的路径：预览里相对图片被改成了 /api/projects/:id/raw?path=... */
function imageSrc(value: string, context: MarkdownEditContext): string {
  const src = value.trim()
  const match = /^\/api\/projects\/([^/]+)\/raw\?path=(.+)$/.exec(src)
  if (!match || match[1] !== context.projectId) return safeDecode(src)
  let target = match[2] ?? ''
  try {
    target = decodeURIComponent(target)
  } catch {
    // 不是合法转义序列时按原样使用
  }
  return target ? relativePath(dirname(context.path), target) : src
}

function wrapInline(text: string, marker: string): string {
  const matched = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)
  const lead = matched?.[1] ?? ''
  const core = matched?.[2] ?? ''
  const trail = matched?.[3] ?? ''
  if (!core) return text
  return `${lead}${marker}${core}${marker}${trail}`
}

function inlineChildren(node: Node, context: MarkdownEditContext): string {
  return Array.from(node.childNodes)
    .map((child) => inline(child, context))
    .join('')
}

function inline(node: ChildNode, context: MarkdownEditContext): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return inlineText(node.textContent ?? '')
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const el = node as HTMLElement
  const tag = el.tagName

  if (tag === 'BR') return '  \n'
  if (tag === 'IMG') {
    const src = imageSrc(el.getAttribute('src') ?? '', context)
    if (!src) return ''
    const alt = inlineText(el.getAttribute('alt') ?? '')
    return `![${alt}](${wrapUrl(src)})`
  }
  if (tag === 'CODE') return codeSpan(el.textContent ?? '')
  if (tag === 'A') {
    const text = inlineChildren(el, context)
    const href = linkHref(el.getAttribute('href') ?? '')
    if (!href) return text
    return `[${text || href}](${wrapUrl(href)})`
  }
  if (tag === 'STRONG' || tag === 'B') return wrapInline(inlineChildren(el, context), '**')
  if (tag === 'EM' || tag === 'I') return wrapInline(inlineChildren(el, context), '*')
  if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
    return wrapInline(inlineChildren(el, context), '~~')
  }
  if (tag === 'SPAN') {
    // 只保留文字颜色 / 底色（预览区右键上色的结果），其余 span 拆成普通行内内容
    const style = colorStyleOf(el)
    const text = inlineChildren(el, context)
    return style ? `<span style="${style}">${text}</span>` : text
  }
  if (tag === 'INPUT' && el.getAttribute('type') === 'checkbox') {
    return (el as HTMLInputElement).checked ? '[x] ' : '[ ] '
  }
  return inlineChildren(el, context)
}

/** mermaid 容器里的源码（视图模式下图表画在 canvas 里，源码始终留在 DOM 中） */
function mermaidFence(el: HTMLElement): string {
  const source = (el.querySelector('.md-mermaid__source')?.textContent ?? '').replace(/\n$/, '')
  if (!source.trim()) return ''
  const ticks = /`{3,}/.exec(source)
  const fence = '`'.repeat(Math.max(3, (ticks?.[0].length ?? 0) + 1))
  return `${fence}mermaid\n${source}\n${fence}`
}

function codeFence(pre: HTMLElement): string {
  const code = pre.querySelector('code')
  const lang = /language-([\w+#.-]+)/.exec(code?.className ?? '')?.[1] ?? ''
  const text = (code?.textContent ?? pre.textContent ?? '').replace(/\n$/, '')
  const ticks = /`{3,}/.exec(text)
  const fence = '`'.repeat(Math.max(3, (ticks?.[0].length ?? 0) + 1))
  return `${fence}${lang}\n${text}\n${fence}`
}

function listBlock(el: HTMLElement, context: MarkdownEditContext, ordered: boolean): string {
  const items = Array.from(el.children).filter(
    (child): child is HTMLElement => child.tagName === 'LI',
  )
  return items
    .map((li, index) => {
      const prefix = ordered ? `${index + 1}. ` : '- '
      const indent = ' '.repeat(prefix.length)
      const body = listItem(li, context)
      const lines = body.split('\n')
      return prefix + lines.map((line, i) => (i === 0 || !line ? line : indent + line)).join('\n')
    })
    .join('\n')
}

/** 列表项：行内内容与嵌套列表分开处理，嵌套列表跟着外层缩进 */
function listItem(li: HTMLElement, context: MarkdownEditContext): string {
  const parts: string[] = []
  let buffer: ChildNode[] = []

  const flush = () => {
    if (!buffer.length) return
    const text = buffer.map((child) => inline(child, context)).join('').trim()
    buffer = []
    if (text) parts.push(text)
  }

  for (const child of Array.from(li.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as HTMLElement
      if (el.tagName === 'UL' || el.tagName === 'OL') {
        flush()
        parts.push(listBlock(el, context, el.tagName === 'OL'))
        continue
      }
      if (
        el.classList.contains('md-mermaid') ||
        el.tagName === 'PRE' ||
        el.tagName === 'BLOCKQUOTE' ||
        el.tagName === 'TABLE' ||
        el.tagName === 'HR'
      ) {
        flush()
        parts.push(block(el, context))
        continue
      }
      // 松散列表项（li 里包了 p）或浏览器在 li 里包的一层 div：内容继续按行内拼接
      if (el.tagName === 'P' || el.tagName === 'DIV') {
        buffer.push(...Array.from(el.childNodes))
        continue
      }
    }
    buffer.push(child)
  }
  flush()
  return parts.join('\n')
}

function cellText(cell: HTMLElement, context: MarkdownEditContext): string {
  // 单元格里不能换行，竖线需要转义
  return inlineChildren(cell, context)
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

function tableBlock(table: HTMLElement, context: MarkdownEditContext): string {
  const rows: string[][] = []
  for (const tr of Array.from(table.querySelectorAll('tr'))) {
    const cells = Array.from(tr.children).filter(
      (child): child is HTMLElement => child.tagName === 'TH' || child.tagName === 'TD',
    )
    if (!cells.length) continue
    rows.push(cells.map((cell) => cellText(cell, context)))
  }
  const head = rows[0]
  if (!head) return ''

  const width = Math.max(...rows.map((row) => row.length))
  const pad = (row: string[]) => [...row, ...Array.from({ length: width - row.length }, () => '')]
  const lines = [pad(head), Array.from({ length: width }, () => '---'), ...rows.slice(1).map(pad)]
  // 列宽存成表格上方的一行注释（见 utils/markdownTable.ts）；单元格上的内联宽度不写回源码
  const stored = parseColumnWidths(table.getAttribute('data-col-widths') ?? '')
  const widths = stored.length ? `<!-- md-table: ${serializeColumnWidths(stored)} -->\n` : ''
  return widths + lines.map((row) => `| ${row.join(' | ')} |`).join('\n')
}

function isBlockNode(node: ChildNode): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE) return false
  const el = node as HTMLElement
  return BLOCK_TAGS.has(el.tagName) || el.classList.contains('md-mermaid')
}

function hasBlockChild(el: HTMLElement): boolean {
  return Array.from(el.children).some((child) => isBlockNode(child))
}

/** 只去掉前导空白：行尾空白要保留，`# `、`- ` 这类还没写完的标记靠它存下去 */
function stripLeading(text: string): string {
  return text.replace(/^[ \t\n\r]+/, '')
}

function blockChildren(node: Node, context: MarkdownEditContext): string {
  const parts: string[] = []
  let buffer: ChildNode[] = []

  const flush = () => {
    if (!buffer.length) return
    const text = stripLeading(buffer.map((child) => inline(child, context)).join(''))
    buffer = []
    if (text.trim()) parts.push(text)
  }

  for (const child of Array.from(node.childNodes)) {
    if (isBlockNode(child)) {
      flush()
      const chunk = block(child, context)
      if (chunk.trim()) parts.push(chunk)
    } else {
      buffer.push(child)
    }
  }
  flush()
  return parts.join('\n\n')
}

function block(node: ChildNode, context: MarkdownEditContext): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return stripLeading(inline(node, context))
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const el = node as HTMLElement
  if (el.classList.contains('md-mermaid')) return mermaidFence(el)
  const tag = el.tagName

  if (/^H[1-6]$/.test(tag)) {
    const text = inlineChildren(el, context).replace(/\s+/g, ' ').trim()
    const hashes = '#'.repeat(Number(tag.slice(1)))
    // 空标题也得把 # 留下，否则刚敲下的 # 在下一文重渲染时会被当成空块丢掉
    return text ? `${hashes} ${text}` : hashes
  }
  if (tag === 'HR') return '---'
  if (tag === 'BLOCKQUOTE') {
    const inner = blockChildren(el, context)
    if (!inner) return '>'
    return inner
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n')
  }
  if (tag === 'PRE') return codeFence(el)
  if (tag === 'UL' || tag === 'OL') return listBlock(el, context, tag === 'OL')
  if (tag === 'TABLE') return tableBlock(el, context)
  if (hasBlockChild(el)) return blockChildren(el, context)

  const text = stripLeading(inlineChildren(el, context))
  return text.trim() ? text : ''
}

/**
 * 拼一段图片 Markdown：alt 里的 ] 要转义，
 * 路径带空白或括号（如 `image (2).png`）时必须用 <> 包起来，
 * 否则 markdown-it 解析不出图片，只会当普通文字显示。
 */
export function imageMarkdown(alt: string, src: string): string {
  const text = alt.replace(/[[\]]/g, (char) => `\\${char}`)
  return `![${text}](${wrapUrl(src)})`
}

/** 把预览区编辑后的 DOM 还原成 Markdown 源码 */
export function htmlToMarkdownEditable(root: Node, context: MarkdownEditContext): string {
  return blockChildren(root, context)
}
