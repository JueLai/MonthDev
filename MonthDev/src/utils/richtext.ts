import MarkdownIt from 'markdown-it'
import { colorSpanPlugin, colorStyleOf } from './markdownColor'

const markdown = new MarkdownIt({ html: false, linkify: true })
colorSpanPlugin(markdown)

/** 富文本区块：这些标签的子节点按块级拼接。 */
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
  'HR',
])

/** Markdown 转 HTML，用于富文本编辑器回填外部值。 */
export function markdownToHtml(source: string): string {
  return markdown.render(source)
}

/** 行内节点转 Markdown。 */
function inlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\u00a0/g, ' ')
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const el = node as HTMLElement
  const tag = el.tagName
  const inner = () => inlineChildren(el)

  if (tag === 'BR') return '\n'
  if (tag === 'IMG') {
    return `![${el.getAttribute('alt') ?? ''}](${el.getAttribute('src') ?? ''})`
  }
  if (tag === 'CODE') return `\`${el.textContent ?? ''}\``
  if (tag === 'A') {
    const text = inner()
    const href = el.getAttribute('href') ?? ''
    return href ? `[${text}](${href})` : text
  }
  if (tag === 'STRONG' || tag === 'B') {
    const text = inner()
    return text.trim() ? `**${text}**` : text
  }
  if (tag === 'EM' || tag === 'I') {
    const text = inner()
    return text.trim() ? `*${text}*` : text
  }
  if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
    const text = inner()
    return text.trim() ? `~~${text}~~` : text
  }
  if (tag === 'SPAN') {
    // 只保留文字颜色 / 底色，其余 span（浏览器粘贴带进来的样式）当普通行内内容处理
    const style = colorStyleOf(el)
    const text = inner()
    return style ? `<span style="${style}">${text}</span>` : text
  }

  return inner()
}

function inlineChildren(node: Node): string {
  return Array.from(node.childNodes).map(inlineNode).join('')
}

/** 块级节点转 Markdown。 */
function blockNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').trim()
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const el = node as HTMLElement
  const tag = el.tagName

  if (/^H[1-6]$/.test(tag)) {
    return `${'#'.repeat(Number(tag.slice(1)))} ${inlineChildren(el).trim()}`
  }
  if (tag === 'BLOCKQUOTE') {
    return blockChildren(el)
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n')
  }
  if (tag === 'PRE') {
    const code = el.querySelector('code')
    const text = (code?.textContent ?? el.textContent ?? '').replace(/\n$/, '')
    return ['```', text, '```'].join('\n')
  }
  if (tag === 'UL' || tag === 'OL') {
    return Array.from(el.children)
      .filter((child) => child.tagName === 'LI')
      .map((child, index) => {
        const prefix = tag === 'OL' ? `${index + 1}. ` : '- '
        const text = childNodeText(child as HTMLElement)
        return prefix + text.split('\n').join('\n  ')
      })
      .join('\n')
  }
  if (tag === 'HR') return '---'
  if (tag === 'P' || tag === 'DIV' || tag === 'LI') return childNodeText(el)

  return inlineChildren(el).trim()
}

function childNodeText(el: HTMLElement): string {
  const mixed = Array.from(el.children).some((child) => BLOCK_TAGS.has(child.tagName))
  if (mixed) return blockChildren(el)
  return inlineChildren(el).trim()
}

function blockChildren(node: Node): string {
  return Array.from(node.childNodes)
    .map(blockNode)
    .filter((text) => text.length)
    .join('\n\n')
    .trim()
}

/** 富文本 HTML 转 Markdown。 */
export function htmlToMarkdown(html: string): string {
  const root = document.createElement('div')
  root.innerHTML = html
  return blockChildren(root).replace(/\n{3,}/g, '\n\n')
}
