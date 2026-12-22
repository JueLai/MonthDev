import MarkdownIt from 'markdown-it'
import { rawImageUrl } from '../api/docs'
import { mermaidPlugin } from './markdownMermaid'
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

  const segments = dirname(context.path).split('/').filter(Boolean)
  for (const part of value.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }

  return rawImageUrl(context.projectId, segments.join('/'))
}

markdown.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index]
  const context = env as unknown as MarkdownContext
  token.attrSet('src', resolveImageSrc(String(token.attrGet('src') ?? ''), context))
  token.attrSet('loading', 'lazy')
  return self.renderToken(tokens, index, options)
}

export function renderMarkdown(source: string, context: MarkdownContext): string {
  return markdown.render(source, context as unknown as Record<string, unknown>)
}
