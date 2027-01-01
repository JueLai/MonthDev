import type MarkdownIt from 'markdown-it'
import type { StateCore, StateInline } from 'markdown-it'

/**
 * Markdown 里的文字颜色 / 底色：标准 Markdown 没有颜色语法，这里用行内 HTML 存
 * `<span style="color:#e11d48">文字</span>`（背景色是 `background-color`）。
 *
 * markdown-it 本身开着 `html: false`（文档内容可能来自仓库，不能整段放行原始 HTML），
 * 所以这里只认这一种 span：标签必须带 style，且样式里只保留 color / background-color，
 * 其它属性与样式一律不认（渲染成普通文字）。
 */

type Markdown = InstanceType<typeof MarkdownIt>

/** 颜色作用在文字上还是背景上 */
export type TextColorProp = 'color' | 'background'

const OPEN_RULE = /^<span\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')\s*>/i
const CLOSE_RULE = /^<\/span\s*>/i

const COLOR_OPEN = 'color_span_open'
const COLOR_CLOSE = 'color_span_close'

/**
 * 每个 inline 解析状态里已经开启、还没闭合的 span 层数。
 * markdown-it 15 的 token 是带层级的（开标签压栈、闭标签弹栈），多余的闭标签会把栈弹空，
 * 所以能不能吐闭合 token 必须当场判断。
 */
const openDepth = new WeakMap<StateInline, number>()

/** CSS 颜色值白名单：十六进制、rgb()/rgba()、hsl()/hsla()、颜色关键字 */
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i
const HSL = /^hsla?\([\d\s.,%/+-]+\)$/i
const KEYWORD = /^[a-z]{3,20}$/i

function alphaHex(raw: string | undefined): string {
  if (!raw) return ''
  const value = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw)
  if (!Number.isFinite(value) || value >= 1) return ''
  const channel = Math.max(0, Math.round(value * 255))
  return channel.toString(16).padStart(2, '0')
}

/**
 * 校验收敛一个颜色值，顺手把浏览器规范化出来的 `rgb(225, 29, 72)` 还原成 `#e11d48`，
 * 让写回 Markdown 源码的颜色始终是紧凑、可读的写法。不合法返回 null。
 */
export function normalizeColor(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (HEX.test(value)) return value.toLowerCase()

  const rgb = RGB.exec(value)
  if (rgb) {
    const channels = [rgb[1], rgb[2], rgb[3]].map((part) =>
      Math.max(0, Math.min(255, Math.round(Number(part ?? 0)))),
    )
    const hex = channels.map((part) => part.toString(16).padStart(2, '0')).join('')
    return `#${hex}${alphaHex(rgb[4])}`
  }
  if (HSL.test(value)) return value.replace(/\s+/g, ' ')
  if (KEYWORD.test(value)) return value.toLowerCase()
  return null
}

/** 从行内 style 文本里取出颜色：只认 color 与 background(-color)，其余样式丢掉 */
export function parseColorStyle(style: string): { color?: string; background?: string } {
  const parsed: { color?: string; background?: string } = {}
  for (const declaration of style.split(';')) {
    const separator = declaration.indexOf(':')
    if (separator === -1) continue
    const name = declaration.slice(0, separator).trim().toLowerCase()
    const value = normalizeColor(declaration.slice(separator + 1))
    if (!value) continue
    if (name === 'color') parsed.color = value
    else if (name === 'background-color' || name === 'background') parsed.background = value
  }
  return parsed
}

/** 拼回 style 文本（固定顺序：先文字色再底色）；没有任何颜色时返回空串 */
export function colorStyleText(style: { color?: string; background?: string }): string {
  const parts: string[] = []
  if (style.color) parts.push(`color:${style.color}`)
  if (style.background) parts.push(`background-color:${style.background}`)
  return parts.join(';')
}

/** 读一个 DOM 元素上的内联颜色，拼成写进 Markdown 的 style 文本；没有颜色返回空串 */
export function colorStyleOf(el: HTMLElement): string {
  const style: { color?: string; background?: string } = {}
  const color = el.style.color ? normalizeColor(el.style.color) : null
  const background = el.style.backgroundColor ? normalizeColor(el.style.backgroundColor) : null
  if (color) style.color = color
  if (background) style.background = background
  return colorStyleText(style)
}

function colorSpanRule(state: StateInline, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x3c /* < */) return false
  const rest = state.src.slice(state.pos, state.posMax)
  const depth = openDepth.get(state) ?? 0

  const close = CLOSE_RULE.exec(rest)
  if (close) {
    // 没有对应的开标签：当普通文字处理（不能硬塞一个闭合 token，
    // markdown-it 的分隔符栈会被多余的闭合标签打乱）
    if (depth === 0) return false
    if (!silent) {
      openDepth.set(state, depth - 1)
      const token = state.push(COLOR_CLOSE, 'span', -1)
      // 记下原始写法：标签落单时（见 balanceColorSpans）要按文字原样显示回去
      token.content = close[0]
    }
    state.pos += close[0].length
    return true
  }

  const open = OPEN_RULE.exec(rest)
  if (!open) return false
  const styleText = colorStyleText(parseColorStyle(open[1] ?? open[2] ?? ''))
  if (!styleText) return false
  if (!silent) {
    openDepth.set(state, depth + 1)
    const token = state.push(COLOR_OPEN, 'span', 1)
    token.attrSet('style', styleText)
    token.content = open[0]
  }
  state.pos += open[0].length
  return true
}

/** 落单的开标签退回普通文字：否则一个没闭合的 span 会把颜色漏到整篇文档后面 */
function balanceColorSpans(state: StateCore): void {
  for (const block of state.tokens) {
    const children = block.type === 'inline' ? block.children : null
    if (!children) continue

    const toText = (index: number) => {
      const token = new state.Token('text', '', 0)
      token.content = children[index].content
      children[index] = token
    }

    const opens: number[] = []
    for (let index = 0; index < children.length; index += 1) {
      const type = children[index].type
      if (type === COLOR_OPEN) {
        opens.push(index)
        continue
      }
      if (type === COLOR_CLOSE) {
        opens.pop()
        continue
      }
    }
    for (const index of opens) toText(index)
  }
}

/** 给 markdown-it 加上 `<span style="color:…">` 的行内渲染 */
export function colorSpanPlugin(md: Markdown): void {
  md.inline.ruler.before('html_inline', 'color_span', colorSpanRule)
  md.core.ruler.push('color_span_balance', balanceColorSpans)

  md.renderer.rules[COLOR_OPEN] = (tokens, index) => {
    const style = String(tokens[index].attrGet('style') ?? '')
    return `<span style="${md.utils.escapeHtml(style)}">`
  }
  md.renderer.rules[COLOR_CLOSE] = () => '</span>'
}

function setSpanColor(span: HTMLElement, prop: TextColorProp, color: string): void {
  span.style.setProperty(prop === 'color' ? 'color' : 'background-color', color)
}

/** 选中的正好是某个现成 span 的全部内容：直接改它，避免再套一层 */
function reusableSpan(text: Text, range: Range, root: HTMLElement): HTMLElement | null {
  const parent = text.parentElement
  if (!parent || parent === root || parent.tagName !== 'SPAN') return null
  const bounds = document.createRange()
  bounds.selectNodeContents(parent)
  const coversStart = range.compareBoundaryPoints(Range.START_TO_START, bounds) <= 0
  const coversEnd = range.compareBoundaryPoints(Range.END_TO_END, bounds) >= 0
  return coversStart && coversEnd ? parent : null
}

/** 选区覆盖到的一段文本（按文本节点切开；选区跨行内标签时会返回多段） */
export interface SelectedTextSegment {
  node: Text
  start: number
  end: number
}

/** 当前选区在 root 里覆盖到的文本片段；选区为空或不在 root 内时返回空数组 */
export function selectedTextSegments(root: HTMLElement): SelectedTextSegment[] {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return []
  const range = selection.getRangeAt(0)
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return []

  const segments: SelectedTextSegment[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const text = current as Text
    if (!text.data || !range.intersectsNode(text)) continue
    const start = text === range.startContainer ? range.startOffset : 0
    const end = text === range.endContainer ? range.endOffset : text.data.length
    if (end > start) segments.push({ node: text, start, end })
  }
  return segments
}

/** 把文本节点里的一段切出来：只保留选区那一截，返回它所在的文本节点 */
export function cutTextSegment(segment: SelectedTextSegment): Text {
  let text = segment.node
  if (segment.start > 0) text = text.splitText(segment.start)
  if (segment.end - segment.start < text.data.length) text.splitText(segment.end - segment.start)
  return text
}

/**
 * 把当前选区染成指定颜色（文字色 / 底色）。
 * 逐段文本包一层 `<span style="…">`：选区跨行内标签（加粗、链接）时也能整段落色。
 */
export function applyTextColor(root: HTMLElement, prop: TextColorProp, value: string): boolean {
  const color = normalizeColor(value)
  if (!color) return false

  const segments = selectedTextSegments(root)
  if (!segments.length) return false
  const range = window.getSelection()?.getRangeAt(0) ?? null

  let changed = false
  for (const segment of segments) {
    const text = cutTextSegment(segment)
    const existing = range ? reusableSpan(text, range, root) : null
    if (existing) {
      setSpanColor(existing, prop, color)
      changed = true
      continue
    }

    const span = document.createElement('span')
    setSpanColor(span, prop, color)
    text.replaceWith(span)
    span.appendChild(text)
    changed = true
  }
  return changed
}
