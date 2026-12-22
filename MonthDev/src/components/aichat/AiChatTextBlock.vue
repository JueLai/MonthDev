<script setup lang="ts">
import { computed, ref } from 'vue'
import MarkdownIt from 'markdown-it'
import type { AiChatBlock as ChatBlock } from '../../stores/aiChat'
import { mermaidPlugin } from '../../utils/markdownMermaid'
import { useMermaidRender } from '../../utils/mermaid'

type TextBlock = Extract<ChatBlock, { type: 'text' }>

const props = defineProps<{
  block: TextBlock
}>()

const emit = defineEmits<{
  (e: 'open-file', path: string): void
  (e: 'preview-image', src: string): void
}>()

const PATH_EXT_RE =
  /\.(vue|tsx?|jsx?|mjs|cjs|json|jsonc|md|mdx|css|scss|less|html|htm|svg|png|jpe?g|gif|webp|ico|py|java|kt|go|rs|c|cc|cpp|h|hpp|cs|php|rb|swift|dart|sh|ps1|bat|cmd|yml|yaml|toml|ini|env|xml|sql|txt|lock|conf|cfg)$/i

/** 判断 Markdown 行内代码是否像项目内文件路径（已知扩展名且不含空白） */
function looksLikePath(text: string): boolean {
  if (!text || /\s/.test(text) || !PATH_EXT_RE.test(text)) return false
  // 路径允许中文等非 ASCII 字符（如 docs/dev/MonthDev自举开发指南.md）
  return /^[\p{L}\p{N}_.@/-][\p{L}\p{N}_.@/-]*$/u.test(text)
}

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true })
mermaidPlugin(markdown)

const linkOpen =
  markdown.renderer.rules.link_open ??
  ((tokens, index, options, _, self) => self.renderToken(tokens, index, options))
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  // 只有外部链接新窗口打开；项目内的文件链接由点击拦截在应用内跳转
  const href = String(tokens[index].attrGet('href') ?? '')
  if (isExternalHref(href)) {
    tokens[index].attrSet('target', '_blank')
    tokens[index].attrSet('rel', 'noopener noreferrer')
  }
  return linkOpen(tokens, index, options, env, self)
}

const rawCodeInline =
  markdown.renderer.rules.code_inline ??
  ((tokens, index, options, _, self) => self.renderToken(tokens, index, options))
markdown.renderer.rules.code_inline = (tokens, index, options, env, self) => {
  const token = tokens[index]
  if (token && looksLikePath(token.content)) {
    token.attrJoin('class', 'ai-chat__code-path')
    token.attrSet('title', '打开文件')
  }
  return rawCodeInline(tokens, index, options, env, self)
}

/** 表格外包一层滚动容器，窄面板下宽表格横向滚动而不撑破布局 */
markdown.renderer.rules.table_open = () => '<div class="ai-chat__table-wrap"><table>\n'
markdown.renderer.rules.table_close = () => '</table></div>\n'

function renderText(text: string) {
  return markdown.render(text)
}

const html = computed(() => renderText(props.block.text))
const root = ref<HTMLElement | null>(null)
useMermaidRender(root)

/** 外部链接（http/https/mailto 等协议或 // 开头）直接用新窗口打开 */
function isExternalHref(href: string): boolean {
  const value = href.trim()
  if (!value) return false
  return /^(?:https?:)?\/\//i.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)
}

/**
 * 对话正文里的链接转项目内文件路径：去掉 #锚点、查询串与前导 / 与 ./，
 * 并还原百分号转义（如 docs/dev/xxx.md）。
 */
function linkToProjectPath(href: string): string {
  const value = href.trim().split('#')[0]?.split('?')[0] ?? ''
  let path = value.replace(/\\/g, '/')
  try {
    path = decodeURIComponent(path)
  } catch {
    // 非法的转义序列按原样使用
  }
  return path.replace(/^\/+/, '').replace(/^\.\//, '')
}

/** 点击正文中可识别的文件路径或项目内链接时在编辑器打开对应文件 */
function handleTextClick(event: MouseEvent) {
  const element = event.target instanceof Element ? event.target : null
  if (!element) return

  const link = element.closest('a[href]')
  if (link) {
    const href = link.getAttribute('href') ?? ''
    // 外部链接保留新窗口打开；纯锚点链接不跳页也不打开文件
    if (isExternalHref(href)) return
    event.preventDefault()
    const path = linkToProjectPath(href)
    if (path) emit('open-file', path)
    return
  }

  const target = element.closest('code.ai-chat__code-path')
  if (!target) return
  emit('open-file', (target.textContent ?? '').trim())
}

/** 双击正文中的图片时交给外层放大预览 */
function handleTextDblclick(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target.closest('img') : null
  const src = target?.getAttribute('src') ?? ''
  if (!src) return
  emit('preview-image', src)
}
</script>

<template>
  <div
    ref="root"
    class="ai-chat__text"
    v-html="html"
    @click="handleTextClick"
    @dblclick="handleTextDblclick"
  />
</template>

<style scoped>
.ai-chat__text {
  flex-shrink: 0;
  margin: 0;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.7;
  word-break: break-word;
}

.ai-chat__text :deep(p) {
  margin: 0 0 6px;
}

.ai-chat__text :deep(p:last-child) {
  margin-bottom: 0;
}

.ai-chat__text :deep(img) {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 6px 0;
  border-radius: 8px;
  cursor: zoom-in;
}

/* 对话内 Markdown 标题收敛到正文字号附近，避免占用过多垂直空间 */
.ai-chat__text :deep(h1),
.ai-chat__text :deep(h2),
.ai-chat__text :deep(h3),
.ai-chat__text :deep(h4),
.ai-chat__text :deep(h5),
.ai-chat__text :deep(h6) {
  margin: 10px 0 6px;
  font-weight: 600;
  line-height: 1.5;
}

.ai-chat__text :deep(h1),
.ai-chat__text :deep(h2) {
  font-size: 14px;
}

.ai-chat__text :deep(h3),
.ai-chat__text :deep(h4) {
  font-size: 12.5px;
}

.ai-chat__text :deep(h5),
.ai-chat__text :deep(h6) {
  font-size: 12px;
  color: var(--text-muted);
}

.ai-chat__text :deep(h1:first-child),
.ai-chat__text :deep(h2:first-child),
.ai-chat__text :deep(h3:first-child),
.ai-chat__text :deep(h4:first-child),
.ai-chat__text :deep(h5:first-child),
.ai-chat__text :deep(h6:first-child) {
  margin-top: 0;
}

.ai-chat__text :deep(ul),
.ai-chat__text :deep(ol) {
  margin: 4px 0;
  padding-left: 18px;
}

.ai-chat__text :deep(li) {
  margin: 2px 0;
}

.ai-chat__text :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-hover);
  font-family: var(--font-mono);
  font-size: 11.5px;
  word-break: break-word;
}

.ai-chat__text :deep(code.ai-chat__code-path) {
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.ai-chat__text :deep(code.ai-chat__code-path:hover) {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.ai-chat__text :deep(pre) {
  margin: 6px 0;
  padding: 8px 9px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.6;
}

.ai-chat__text :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: inherit;
}

.ai-chat__text :deep(a) {
  color: var(--accent);
}

.ai-chat__text :deep(.ai-chat__table-wrap) {
  margin: 6px 0;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.ai-chat__text :deep(table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
  line-height: 1.5;
}

.ai-chat__text :deep(th),
.ai-chat__text :deep(td) {
  padding: 5px 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
  white-space: nowrap;
}

.ai-chat__text :deep(th) {
  background: var(--surface-muted);
  color: var(--text-muted);
  font-weight: 600;
}

.ai-chat__text :deep(tbody tr:last-child td) {
  border-bottom: none;
}

@media (prefers-reduced-motion: reduce) {
  .ai-chat__text :deep(code.ai-chat__code-path) {
    transition: none;
  }
}
</style>
