import type MarkdownIt from 'markdown-it'
import { mermaidBlockMode, mermaidTheme, peekMermaidSvg } from './mermaid'

type Markdown = InstanceType<typeof MarkdownIt>

const ICON_ATTRS =
  'xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" ' +
  'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
  'aria-hidden="true"'

/** 视图模式下的按钮图标：切到源码（lucide Code） */
const CODE_ICON =
  `<svg ${ICON_ATTRS} class="md-mermaid__icon-code">` +
  '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>'

/** 源码模式下的按钮图标：切回视图（lucide Eye） */
const VIEW_ICON =
  `<svg ${ICON_ATTRS} class="md-mermaid__icon-view">` +
  '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/>' +
  '<circle cx="12" cy="12" r="3"/></svg>'

/** 复制源码（lucide Copy） */
const COPY_ICON =
  `<svg ${ICON_ATTRS}>` +
  '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>' +
  '<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>'

/** 放大查看（lucide ZoomIn） */
const ZOOM_ICON =
  `<svg ${ICON_ATTRS}>` +
  '<circle cx="11" cy="11" r="8"/><line x1="21" x2="16.65" y1="21" y2="16.65"/>' +
  '<line x1="11" x2="11" y1="8" y2="14"/><line x1="8" x2="14" y1="11" y2="11"/></svg>'

function toolButton(action: string, className: string, title: string, icon: string) {
  return (
    `<button type="button" class="md-mermaid__btn ${className}" ` +
    `data-mermaid-action="${action}" title="${title}" aria-label="${title}">${icon}</button>`
  )
}

/**
 * 把 markdown 里的 ```mermaid 代码块换成图表容器：
 * 源码始终留在 DOM 里（渲染前、语法出错时都能看到），
 * 再由 utils/mermaid.ts 里的 useMermaidRender 画成 SVG，并代理右上角工具按钮的点击。
 */
export function mermaidPlugin(md: Markdown) {
  const fallback = md.renderer.rules.fence

  md.renderer.rules.fence = (tokens, index, options, env, self) => {
    const token = tokens[index]
    const lang = token.info.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
    if (lang !== 'mermaid') {
      return fallback
        ? fallback(tokens, index, options, env, self)
        : self.renderToken(tokens, index, options)
    }

    const source = token.content
    const key = source.trim()
    // 同一份源码在当前主题下已经画过时直接内联 SVG，避免重新渲染时闪回源码；
    // 只有内联了 SVG 才标记主题，否则渲染器会误以为这块已经画过
    const cached = peekMermaidSvg(key)
    const classes = ['md-mermaid']
    if (cached) classes.push('is-rendered')
    // 用户选了“源码”模式时，重新渲染也要保持源码视图
    if (mermaidBlockMode(key) === 'source') classes.push('is-source')
    const attrs =
      ` class="${classes.join(' ')}"` + (cached ? ` data-mermaid-theme="${mermaidTheme()}"` : '')

    const tools =
      '<div class="md-mermaid__tools">' +
      toolButton('toggle', 'md-mermaid__toggle', '切换源码 / 视图', CODE_ICON + VIEW_ICON) +
      toolButton('copy', 'md-mermaid__copy', '复制 Mermaid 源码', COPY_ICON) +
      toolButton('zoom', 'md-mermaid__zoom', '放大查看', ZOOM_ICON) +
      '</div>'

    return (
      `<div${attrs}>` +
      `<div class="md-mermaid__canvas">${cached}</div>` +
      `<pre class="md-mermaid__source"><code>${md.utils.escapeHtml(source)}</code></pre>` +
      tools +
      '</div>\n'
    )
  }
}
