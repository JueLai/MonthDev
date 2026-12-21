<script setup lang="ts">
import { computed, ref } from 'vue'
import { renderMarkdown } from '../../utils/markdown'
import { useMermaidRender } from '../../utils/mermaid'

const props = defineProps<{
  content: string
  path: string
  projectId: string
  fullWidth?: boolean
}>()

const isPlainText = computed(() => props.path.toLowerCase().endsWith('.txt'))
const html = computed(() =>
  isPlainText.value
    ? ''
    : renderMarkdown(props.content, { projectId: props.projectId, path: props.path }),
)

const body = ref<HTMLElement | null>(null)
useMermaidRender(body)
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
