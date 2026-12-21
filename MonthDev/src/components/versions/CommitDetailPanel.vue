<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ChevronDown, ChevronUp, FileText, GitCommitHorizontal, LoaderCircle, X } from 'lucide-vue-next'
import type { CommitDetail } from '../../api/git'
import { formatRelativeTime } from '../../utils/time'
import { renderMarkdown } from '../../utils/markdown'
import { useMermaidRender } from '../../utils/mermaid'
import { collapseHeight } from '../../utils/collapse'
import PatchView from './PatchView.vue'
import UiAvatar from '../ui/UiAvatar.vue'

const props = withDefaults(
  defineProps<{
    detail: CommitDetail | null
    loading?: boolean
    diff: { path: string; patch: string } | null
    diffLoading?: boolean
    activePath?: string
  }>(),
  {
    loading: false,
    diffLoading: false,
    activePath: '',
  },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select-file', path: string): void
}>()

const activeFile = computed(() =>
  props.detail?.files.find((file) => file.path === props.activePath),
)

/** 提交信息区可折叠，折叠后让出高度给 diff。 */
const summaryCollapsed = ref(false)

/** 提交信息渲染容器，用于把其中的 mermaid 代码块画成图表 */
const bodyRef = ref<HTMLElement | null>(null)
useMermaidRender(bodyRef)

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <section class="detail" aria-label="提交详情">
    <header class="detail__head">
      <span class="detail__icon">
        <GitCommitHorizontal :size="14" />
      </span>
      <span class="detail__title">提交详情</span>
      <span v-if="detail" class="detail__sha">{{ detail.short_sha }}</span>
      <button type="button" class="detail__close" aria-label="关闭提交详情" @click="emit('close')">
        <X :size="15" />
      </button>
    </header>

    <div v-if="loading" class="detail__loading">
      <LoaderCircle :size="18" />
    </div>

    <div v-else-if="detail" class="detail__content">
      <section class="detail__summary" :class="{ 'is-collapsed': summaryCollapsed }">
        <div class="detail__summary-head">
          <h3 class="detail__message">{{ detail.message }}</h3>
          <button
            type="button"
            class="detail__toggle"
            :title="summaryCollapsed ? '展开提交信息' : '收起提交信息'"
            :aria-expanded="!summaryCollapsed"
            @click="summaryCollapsed = !summaryCollapsed"
          >
            <ChevronDown v-if="summaryCollapsed" :size="14" />
            <ChevronUp v-else :size="14" />
          </button>
        </div>
        <Transition v-bind="collapseHeight">
          <div v-if="!summaryCollapsed" class="detail__summary-body">
            <div
              v-if="detail.body"
              ref="bodyRef"
              class="detail__body"
              v-html="renderMarkdown(detail.body)"
            />
            <div class="detail__meta">
              <UiAvatar
                :src="detail.author_avatar"
                :name="detail.author_name"
                :size="24"
              />
              <div class="detail__author">
                <span>{{ detail.author_name }}</span>
                <span>{{ detail.author_email }}</span>
              </div>
              <span class="detail__date" :title="detail.authored_at">
                {{ formatRelativeTime(detail.authored_at) }}
              </span>
            </div>
            <div class="detail__stats">
              <span>{{ detail.files_changed }} 个文件</span>
              <span class="is-add">+{{ detail.insertions }}</span>
              <span class="is-del">-{{ detail.deletions }}</span>
              <span class="detail__full-sha">{{ detail.sha }}</span>
            </div>
          </div>
        </Transition>
      </section>

      <section class="detail__files">
        <button
          v-for="file in detail.files"
          :key="file.path"
          type="button"
          class="file-row"
          :class="{ 'is-active': file.path === activePath }"
          :title="file.path"
          @click="emit('select-file', file.path)"
        >
          <FileText :size="13" />
          <span class="file-row__path">{{ file.path }}</span>
          <span v-if="!file.binary" class="file-row__stats">
            <span class="is-add">+{{ file.additions }}</span>
            <span class="is-del">-{{ file.deletions }}</span>
          </span>
          <span v-else class="file-row__binary">二进制</span>
        </button>
      </section>

      <section class="detail__diff">
        <div v-if="diffLoading" class="detail__diff-loading">
          <LoaderCircle :size="16" />
        </div>
        <PatchView v-else :patch="diff?.patch ?? ''" :binary="Boolean(activeFile?.binary)" />
      </section>
    </div>
  </section>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
}

.detail__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  height: 40px;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid var(--border);
}

.detail__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
}

.detail__title {
  font-size: 13px;
  font-weight: 600;
}

.detail__sha {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail__close {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  margin-left: auto;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.detail__close:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.detail__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.detail__loading {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-subtle);
  animation: detail-spin 800ms linear infinite;
}

.detail__content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.detail__summary {
  flex-shrink: 0;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
}

.detail__summary-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

/* 提交信息区限高，超出时内部滚动，避免挤压下方 diff */
.detail__summary-body {
  max-height: 220px;
  overflow-y: auto;
}

.detail__message {
  flex: 1;
  min-width: 0;
  margin: 0;
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
  word-break: break-word;
}

.detail__summary.is-collapsed .detail__message {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail__toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.detail__toggle:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.detail__toggle:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.detail__body {
  margin: 6px 0 0;
  padding: 0;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
}

.detail__body :deep(p) {
  margin: 0 0 6px;
}

.detail__body :deep(p:last-child) {
  margin-bottom: 0;
}

.detail__body :deep(ul),
.detail__body :deep(ol) {
  margin: 0 0 6px;
  padding-left: 18px;
}

.detail__body :deep(li) {
  margin: 2px 0;
}

.detail__body :deep(strong) {
  color: var(--text);
  font-weight: 600;
}

.detail__body :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-hover);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
}

.detail__body :deep(pre) {
  margin: 0 0 6px;
  padding: 6px 8px;
  overflow-x: auto;
  border-radius: 4px;
  background: var(--surface-hover);
}

.detail__body :deep(pre code) {
  padding: 0;
  background: transparent;
}

.detail__body :deep(h1),
.detail__body :deep(h2),
.detail__body :deep(h3),
.detail__body :deep(h4),
.detail__body :deep(h5),
.detail__body :deep(h6) {
  margin: 8px 0 4px;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
}

.detail__body :deep(h1:first-child),
.detail__body :deep(h2:first-child),
.detail__body :deep(h3:first-child) {
  margin-top: 0;
}

.detail__body :deep(blockquote) {
  margin: 0 0 6px;
  padding-left: 8px;
  border-left: 2px solid var(--border-strong);
  color: var(--text-muted);
}

.detail__body :deep(hr) {
  margin: 8px 0;
  border: none;
  border-top: 1px solid var(--border);
}

.detail__body :deep(a) {
  color: var(--info);
  text-decoration: underline;
}

.detail__meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.detail__author {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
}

.detail__author span:last-child {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail__date {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.detail__stats {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.detail__full-sha {
  overflow: hidden;
  margin-left: auto;
  color: var(--text-disabled);
  font-family: ui-monospace, Consolas, monospace;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail__files {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex-shrink: 0;
  max-height: 132px;
  overflow-y: auto;
  padding: 5px 6px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-muted);
}

.file-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 25px;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.file-row:hover {
  background: var(--surface-hover);
}

.file-row.is-active {
  background: var(--surface-active);
  color: var(--text);
}

.file-row:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.file-row__path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-row__stats {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.file-row__binary {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.is-add {
  color: var(--success);
}

.is-del {
  color: var(--danger);
}

.detail__diff {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--surface);
}

.detail__diff-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 80px;
  color: var(--text-subtle);
  animation: detail-spin 800ms linear infinite;
}

@keyframes detail-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .detail__loading,
  .detail__diff-loading {
    animation: none;
  }
}
</style>
