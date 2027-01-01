import MarkdownIt from 'markdown-it'
import { rawImageUrl } from '../api/docs'
import { mermaidPlugin } from './markdownMermaid'
import { colorSpanPlugin } from './markdownColor'
import { tableWidthPlugin } from './markdownTable'
import { dirname } from './path'

export interface MarkdownContext {
  projectId: string
  path: string
}

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
})
mermaidPlugin(markdown)
colorSpanPlugin(markdown)
tableWidthPlugin(markdown)

/** 把标题文本转成锚点 id：保留字母、数字与连字符（含中文），其余字符丢弃。 */
function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 给标题加 id，让文档内的 #锚点 链接（如目录）可以跳转。 */
function headingIdsPlugin(md: typeof markdown): void {
  md.core.ruler.push('heading_ids', (state) => {
    const used = new Map<string, number>()
    const tokens = state.tokens
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]
      if (token.type !== 'heading_open') continue
      const inline = tokens[index + 1]
      const base = slugify(inline?.type === 'inline' ? inline.content : '') || 'section'
      const count = used.get(base) ?? 0
      used.set(base, count + 1)
      token.attrSet('id', count ? `${base}-${count}` : base)
    }
  })
}

headingIdsPlugin(markdown)

function resolveImageSrc(src: string, context: MarkdownContext): string {
  const value = src.trim()
  if (!value) return ''
  if (/^(https?:)?\/\//i.test(value)) return value
  if (/^(?:data:image\/|blob:)/i.test(value)) return value
  if (value.startsWith('/')) return value
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return ''

  // markdown-it 在解析阶段就把路径里的中文等字符做了一次 URL 编码（docs/images/%E5%AF%BC...），
  // 这里先还原再拼接口地址，否则 rawImageUrl 会二次编码，后端收到字面量 %E5 而 404
  const target = safeDecode(value)
  const segments = dirname(context.path).split('/').filter(Boolean)
  for (const part of target.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }

  return rawImageUrl(context.projectId, segments.join('/'))
}

/** 解码 URL 转义序列；不是合法转义序列时按原样返回（文件名里真的带 % 的情况）。 */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

markdown.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index]
  const context = env as unknown as MarkdownContext
  token.attrSet('src', resolveImageSrc(String(token.attrGet('src') ?? ''), context))
  // renderToken 不会渲染子节点，alt 必须自己塞回去，否则图裂时连文字提示都没有
  token.attrSet('alt', token.content)
  token.attrSet('loading', 'lazy')
  return self.renderToken(tokens, index, options)
}

export function renderMarkdown(source: string, context: MarkdownContext): string {
  return markdown.render(source, context as unknown as Record<string, unknown>)
}
