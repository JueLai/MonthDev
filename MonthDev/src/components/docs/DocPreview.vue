<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { renderMarkdown } from '../../utils/markdown'
import { useMermaidRender } from '../../utils/mermaid'
import { resolvePath } from '../../utils/path'

const props = defineProps<{
  content: string
  path: string
  projectId: string
  fullWidth?: boolean
  /** 要对齐到的锚点（跨文档跳转时由父组件传入），完成后通过 anchor-done 通知清除 */
  anchor?: string
}>()

const emit = defineEmits<{
  /** 点击了指向其他文件的链接：path 已解析成相对项目根的路径 */
  (e: 'open-link', payload: { path: string; anchor?: string }): void
  /** 传入的锚点已经滚动到位 */
  (e: 'anchor-done'): void
}>()

const isPlainText = computed(() => props.path.toLowerCase().endsWith('.txt'))
const html = computed(() =>
  isPlainText.value
    ? ''
    : renderMarkdown(props.content, { projectId: props.projectId, path: props.path }),
)

const body = ref<HTMLElement | null>(null)
useMermaidRender(body)

/** 把锚点滚到正文顶部：标题可能尚未渲染（文档还在加载），返回是否成功 */
function scrollToAnchor(anchor: string): boolean {
  const root = body.value
  if (!root) return false
  let id = anchor.trim()
  try {
    id = decodeURIComponent(id)
  } catch {
    // 锚点不是合法的转义序列时按原样使用
  }
  if (!id) return false
  const target = root.querySelector<HTMLElement>(`[id="${id.replace(/"/g, '\\"')}"]`)
  if (!target) return false
  target.scrollIntoView({ block: 'start' })
  return true
}

/** 正文或锚点变化后对齐一次：内容尚未渲染时留着待下次内容变化再试 */
watch(
  [html, () => props.anchor, () => props.path],
  () => {
    const anchor = props.anchor
    if (!anchor) return
    void nextTick(() => {
      if (scrollToAnchor(anchor)) emit('anchor-done')
    })
  },
  { immediate: true, flush: 'post' },
)

interface LinkTarget {
  /** 外部链接 */
  external?: string
  /** 同一文档内的锚点 */
  anchor?: string
  /** 目标文档路径（相对项目根） */
  path?: string
}

function parseLink(href: string): LinkTarget | null {
  const value = href.trim()
  if (!value) return null
  if (/^(?:https?:)?\/\//i.test(value)) {
    return { external: value.startsWith('//') ? `${location.protocol}${value}` : value }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return { external: value }
  const hashIndex = value.indexOf('#')
  const rawPath = (hashIndex === -1 ? value : value.slice(0, hashIndex)).split('?')[0] ?? ''
  const anchor = hashIndex === -1 ? '' : value.slice(hashIndex + 1)
  if (!rawPath) return anchor ? { anchor } : null
  let decoded = rawPath
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    // 非法的转义序列按原样使用
  }
  const path = resolvePath(props.path, decoded)
  if (!path) return null
  return { path, ...(anchor ? { anchor } : {}) }
}

/** 拦截正文里的链接点击：外部链接新窗口打开，文档链接在应用内跳转 */
function handleBodyClick(event: MouseEvent) {
  if (event.button !== 0) return
  const target = event.target as HTMLElement | null
  const link = target?.closest('a[href]') as HTMLAnchorElement | null
  if (!link) return

  const parsed = parseLink(link.getAttribute('href') ?? '')
  if (!parsed) return
  event.preventDefault()
  event.stopPropagation()

  if (parsed.external) {
    window.open(parsed.external, '_blank', 'noopener,noreferrer')
    return
  }
  if (parsed.path) {
    // 指向当前文档时只做锚点滚动，不重新加载
    if (parsed.path === props.path) {
      if (parsed.anchor) scrollToAnchor(parsed.anchor)
      return
    }
    emit('open-link', { path: parsed.path, ...(parsed.anchor ? { anchor: parsed.anchor } : {}) })
    return
  }
  if (parsed.anchor) scrollToAnchor(parsed.anchor)
}
</script>

<template>
  <div class="doc-preview">
    <pre v-if="isPlainText" class="doc-preview__plain" :class="{ 'is-full': fullWidth }">{{ content }}</pre>
    <article
      v-else
      ref="body"
      class="doc-preview__body"
      :class="{ 'is-full': fullWidth }"
      v-html="html"
      @click="handleBodyClick"
    />
  </div>
</template>

<style scoped>
.doc-preview {
  flex: 1;
  min-height: 0;
  padding: 40px 32px 96px;
  overflow-y: auto;
  background: var(--surface);
}

.doc-preview__plain {
  max-width: 708px;
  margin: 0 auto;
  color: var(--text);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.doc-preview__body {
  max-width: 708px;
  margin: 0 auto;
  color: var(--text);
  font-size: 16px;
  line-height: 1.6;
  word-break: break-word;
}

.doc-preview__body.is-full,
.doc-preview__plain.is-full {
  max-width: none;
}

.doc-preview__body :deep(h1) {
  margin: 0 0 16px;
  font-size: 32px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.01em;
}

.doc-preview__body :deep(h2) {
  margin: 32px 0 12px;
  font-size: 24px;
  font-weight: 600;
  line-height: 1.3;
}

.doc-preview__body :deep(h3) {
  margin: 24px 0 8px;
  font-size: 20px;
  font-weight: 500;
  line-height: 1.4;
}

.doc-preview__body :deep(h4),
.doc-preview__body :deep(h5),
.doc-preview__body :deep(h6) {
  margin: 20px 0 8px;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.doc-preview__body :deep(p) {
  margin: 0 0 16px;
}

.doc-preview__body :deep(a) {
  color: var(--accent);
  text-decoration: none;
}

.doc-preview__body :deep(a:hover) {
  text-decoration: underline;
}

.doc-preview__body :deep(code) {
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--surface-hover);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
}

.doc-preview__body :deep(pre) {
  margin: 0 0 16px;
  padding: 16px;
  border-radius: 4px;
  background: var(--bg);
  overflow-x: auto;
}

.doc-preview__body :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 13px;
  line-height: 1.7;
}

.doc-preview__body :deep(blockquote) {
  margin: 0 0 16px;
  padding-left: 16px;
  border-left: 3px solid var(--border);
  color: var(--text-muted);
}

.doc-preview__body :deep(ul),
.doc-preview__body :deep(ol) {
  margin: 0 0 16px;
  padding-left: 24px;
}

.doc-preview__body :deep(li) {
  margin: 4px 0;
}

.doc-preview__body :deep(table) {
  width: 100%;
  margin: 0 0 16px;
  border-collapse: collapse;
  font-size: 14px;
}

.doc-preview__body :deep(th),
.doc-preview__body :deep(td) {
  padding: 8px 12px;
  border: 1px solid var(--border);
  text-align: left;
}

.doc-preview__body :deep(th) {
  background: var(--bg);
  font-weight: 600;
}

.doc-preview__body :deep(img) {
  display: block;
  max-width: 100%;
  margin: 16px 0;
  border-radius: 4px;
}

.doc-preview__body :deep(hr) {
  margin: 24px 0;
  border: none;
  border-top: 1px solid var(--border);
}
</style>
