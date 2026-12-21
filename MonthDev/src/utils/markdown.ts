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
