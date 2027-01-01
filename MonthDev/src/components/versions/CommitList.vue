<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronRight, X } from 'lucide-vue-next'
import UiSearch from '../ui/UiSearch.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiAvatar from '../ui/UiAvatar.vue'
import { fetchCommit, type CommitDetail, type GitCommit } from '../../api/git'
import { formatRelativeTime } from '../../utils/time'
import { renderMarkdown } from '../../utils/markdown'

const props = withDefaults(
  defineProps<{
    commits: GitCommit[]
    total: number
    loading?: boolean
    hasMore?: boolean
    compact?: boolean
    projectId?: string
    repo?: string
    branchOptions: { label: string; value: string }[]
    branch: string
    query: string
    author: string
    date: string
  }>(),
  {
    loading: false,
    hasMore: false,
    compact: false,
    projectId: '',
    repo: '',
  },
)

const emit = defineEmits<{
  (e: 'branch', value: string): void
  (e: 'search', value: string): void
  (e: 'author', value: string): void
  (e: 'date', value: string): void
  (e: 'clear-date'): void
  (e: 'select', sha: string): void
  (e: 'load-more'): void
}>()

const keyword = ref(props.query)
const authorKeyword = ref(props.author)
let timer: ReturnType<typeof setTimeout> | undefined
let authorTimer: ReturnType<typeof setTimeout> | undefined

const hover = ref<{ sha: string; top: number; left: number } | null>(null)
const hoverDetail = ref<CommitDetail | null>(null)
const hoverLoading = ref(false)
const detailCache = new Map<string, CommitDetail>()
const rootRef = ref<HTMLElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
let hoverTimer: ReturnType<typeof setTimeout> | undefined
let hideTimer: ReturnType<typeof setTimeout> | undefined

const TIP_WIDTH = 300
const TIP_GAP = 10
const TIP_MAX_HEIGHT = 320

const hoveredCommit = computed(() =>
  hover.value ? props.commits.find((commit) => commit.sha === hover.value?.sha) : undefined,
)

function cacheKey(sha: string) {
  return `${props.repo}::${sha}`
}

function showTip(commit: GitCommit, event: Event) {
  if (!props.projectId) return
  cancelHide()
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const listRect = rootRef.value?.getBoundingClientRect()
  // 固定贴在面板左侧，避免浮层遮挡提交行、导致 hover 穿透到其他行
  const left = Math.max(8, (listRect?.left ?? rect.left) - TIP_GAP - TIP_WIDTH)
  const top = Math.min(
    Math.max(8, rect.top),
    Math.max(8, window.innerHeight - TIP_MAX_HEIGHT - 8),
  )
  hover.value = { sha: commit.sha, left, top }

  const cached = detailCache.get(cacheKey(commit.sha))
  hoverDetail.value = cached ?? null
  hoverLoading.value = !cached
  if (cached) return

  if (hoverTimer) clearTimeout(hoverTimer)
  hoverTimer = setTimeout(async () => {
    try {
      const data = await fetchCommit(props.projectId, commit.sha, props.repo)
      detailCache.set(cacheKey(commit.sha), data)
      if (hover.value?.sha === commit.sha) {
        hoverDetail.value = data
        hoverLoading.value = false
      }
    } catch {
      if (hover.value?.sha === commit.sha) hoverLoading.value = false
    }
  }, 180)
}

function cancelHide() {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = undefined
  }
}

/** 让鼠标有时间从提交行横向移动到浮层上。 */
function scheduleHide() {
  cancelHide()
  hideTimer = setTimeout(() => {
    hideTimer = undefined
    hideTip()
  }, 260)
}

function hideTip() {
  cancelHide()
  if (hoverTimer) clearTimeout(hoverTimer)
  hover.value = null
  hoverDetail.value = null
  hoverLoading.value = false
}

/** 距底部多少像素内视为「触底」 */
const LOAD_MORE_THRESHOLD = 120
/** 上一次自动补页时的条数，用来避免后端返回空页时死循环 */
let lastAutoFillLength = -1

/** 滑到底部时自动加载下一页 */
function maybeLoadMore() {
  if (!props.hasMore || props.loading) return
  const el = listRef.value
  if (!el) return
  if (el.scrollHeight - el.scrollTop - el.clientHeight > LOAD_MORE_THRESHOLD) return
  lastAutoFillLength = props.commits.length
  emit('load-more')
}

function onListScroll() {
  hideTip()
  maybeLoadMore()
}

// 一页内容不足满一屏时没法滚动，自动再补一页；条数没变就停，避开空页死循环
watch(
  () => [props.commits.length, props.hasMore, props.loading] as const,
  ([length, hasMore, loading]) => {
    if (!hasMore || loading) return
    if (length === lastAutoFillLength) return
    void nextTick(maybeLoadMore)
  },
)

watch(keyword, (value) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    if (value !== props.query) emit('search', value)
  }, 300)
})

watch(authorKeyword, (value) => {
  if (authorTimer) clearTimeout(authorTimer)
  authorTimer = setTimeout(() => {
    if (value !== props.author) emit('author', value)
  }, 300)
})

watch(
  () => props.query,
  (value) => {
    if (value !== keyword.value) keyword.value = value
  },
)

watch(
  () => props.author,
  (value) => {
    if (value !== authorKeyword.value) authorKeyword.value = value
  },
)

function onDateChange(event: Event) {
  emit('date', (event.target as HTMLInputElement).value)
}

function onBranchChange(value: string | undefined) {
  emit('branch', value ?? '')
}

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
  if (authorTimer) clearTimeout(authorTimer)
  if (hoverTimer) clearTimeout(hoverTimer)
  if (hideTimer) clearTimeout(hideTimer)
})

function cleanRefs(refs: string[]) {
  const values = new Set<string>()
  refs.forEach((ref) => {
    const value = ref.startsWith('HEAD -> ') ? ref.slice(8) : ref
    if (!value || value === 'HEAD' || value.endsWith('/HEAD')) return
    values.add(value)
  })
  return [...values].slice(0, 2)
}
</script>

<template>
  <div ref="rootRef" class="commits" :class="{ 'commits--compact': compact }">
    <header class="commits__head">
      <div v-if="!compact" class="commits__title">
        <span>提交历史</span>
        <span class="commits__total">{{ total }}</span>
      </div>
      <div class="commits__filters">
        <UiSearch v-model="keyword" placeholder="搜索提交信息" />
        <UiSelect
          :model-value="branch"
          :options="branchOptions"
          @update:model-value="onBranchChange"
        />
        <input
          v-model="authorKeyword"
          class="commits__author"
          type="text"
          placeholder="作者"
          aria-label="按作者筛选"
        />
        <span class="commits__date" title="按日期筛选">
          <input
            class="commits__date-input"
            type="date"
            :value="date"
            aria-label="按日期筛选"
            @change="onDateChange"
          />
          <button
            v-if="date"
            type="button"
            aria-label="清除日期筛选"
            @click="emit('clear-date')"
          >
            <X :size="11" />
          </button>
        </span>
      </div>
    </header>

    <div
      ref="listRef"
      class="commits__list"
      @scroll="onListScroll"
      @pointerleave="scheduleHide"
    >
      <template v-if="loading && !commits.length">
        <div v-for="index in 6" :key="index" class="commit-skeleton">
          <span class="commit-skeleton__sha" />
          <span class="commit-skeleton__body">
            <span class="commit-skeleton__line" />
            <span class="commit-skeleton__line is-short" />
          </span>
        </div>
      </template>

      <div v-else-if="!commits.length" class="commits__empty">
        {{ query || date || branch || author ? '没有匹配的提交' : '暂无提交记录' }}
      </div>

      <button
        v-for="commit in commits"
        :key="commit.sha"
        type="button"
        class="commit"
        :class="{ 'commit--compact': compact }"
        @mouseenter="showTip(commit, $event)"
        @focus="showTip(commit, $event)"
        @blur="scheduleHide"
        @click="hideTip(); emit('select', commit.sha)"
      >
        <UiAvatar
          class="commit__avatar"
          :src="commit.author_avatar"
          :name="commit.author_name"
          :size="compact ? 18 : 22"
        />
        <span class="commit__sha">{{ commit.short_sha }}</span>
        <span v-if="compact" class="commit__line">
          <span v-if="cleanRefs(commit.refs)[0]" class="commit__ref">
            {{ cleanRefs(commit.refs)[0] }}
          </span>
          <span class="commit__message">{{ commit.message }}</span>
          <span
            v-if="commit.pushed !== null"
            class="commit__push"
            :class="commit.pushed ? 'is-remote' : 'is-local'"
            :title="commit.pushed ? '已推送到远程仓库' : '仅本地提交，尚未推送到远程'"
          ></span>
          <span class="commit__time">{{ formatRelativeTime(commit.authored_at) }}</span>
        </span>
        <span v-else class="commit__main">
          <span class="commit__message">{{ commit.message }}</span>
          <span class="commit__meta">
            <span v-for="ref in cleanRefs(commit.refs)" :key="ref" class="commit__ref">
              {{ ref }}
            </span>
            <span class="commit__author">{{ commit.author_name }}</span>
            <span
              v-if="commit.pushed !== null"
              class="commit__push"
              :class="commit.pushed ? 'is-remote' : 'is-local'"
              :title="commit.pushed ? '已推送到远程仓库' : '仅本地提交，尚未推送到远程'"
            ></span>
            <span class="commit__time">{{ formatRelativeTime(commit.authored_at) }}</span>
          </span>
        </span>
        <ChevronRight class="commit__arrow" :size="14" />
      </button>
    </div>

    <Teleport to="body">
      <div
        v-if="hover && hoveredCommit"
        class="commit-tip"
        :style="{ top: `${hover.top}px`, left: `${hover.left}px` }"
        role="tooltip"
        @pointerenter="cancelHide"
        @pointerleave="hideTip"
      >
        <header class="commit-tip__head">
          <p class="commit-tip__message">{{ hoveredCommit.message }}</p>
          <span class="commit-tip__time">{{ formatRelativeTime(hoveredCommit.authored_at) }}</span>
        </header>

        <div
          v-if="hoverDetail?.body"
          class="commit-tip__body"
          v-html="renderMarkdown(hoverDetail.body)"
        />

        <footer class="commit-tip__foot">
          <div class="commit-tip__author">
            <UiAvatar
              :src="hoverDetail?.author_avatar ?? hoveredCommit.author_avatar"
              :name="hoverDetail?.author_name ?? hoveredCommit.author_name"
              :size="18"
            />
            <span class="commit-tip__name">
              {{ hoverDetail?.author_name ?? hoveredCommit.author_name }}
            </span>
          </div>
          <div class="commit-tip__stats">
            <template v-if="hoverDetail">
              <span>{{ hoverDetail.files_changed }} 个文件</span>
              <span class="is-add">+{{ hoverDetail.insertions }}</span>
              <span class="is-del">-{{ hoverDetail.deletions }}</span>
            </template>
            <span v-else-if="hoverLoading" class="commit-tip__loading">统计中…</span>
          </div>
        </footer>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.commits {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.commits__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}

.commits__title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.commits__total {
  color: var(--text-subtle);
  font-size: 12px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.commits__filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}

.commits__filters :deep(.ui-search) {
  width: 220px;
}

.commits__author {
  width: 92px;
  height: 24px;
  box-sizing: border-box;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  outline: none;
}

.commits__author::placeholder {
  color: var(--text-subtle);
}

.commits__author:focus {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--border-strong);
}

.commits__date {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 24px;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
  font-size: 12px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.commits__date:focus-within {
  background: var(--surface);
  box-shadow: inset 0 0 0 1px var(--border-strong);
}

.commits__date-input {
  width: 116px;
  height: 24px;
  box-sizing: border-box;
  padding: 0 2px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  color-scheme: light;
  outline: none;
}

.commits__date button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.commits__date button:hover {
  background: var(--surface-active);
  color: var(--text);
}

.commits__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 4px 8px 8px;
}

.commits__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 120px;
  color: var(--text-subtle);
  font-size: 13px;
}

.commit {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.commit:hover {
  background: var(--surface-hover);
}

.commit:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.commit__sha {
  flex-shrink: 0;
  width: 56px;
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
  line-height: 16px;
  text-align: center;
}

.commit__avatar {
  flex-shrink: 0;
}

/* 推送状态圆点：蓝色 = 仅本地提交，绿色 = 已推送到远程 */
.commit__push {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

.commit__push.is-remote {
  background: var(--success);
}

.commit__push.is-local {
  background: var(--accent);
}

.commit__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.commit__message {
  overflow: hidden;
  color: var(--text);
  font-size: 14px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commit__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.4;
}

.commit__ref {
  flex-shrink: 0;
  max-width: 160px;
  overflow: hidden;
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: 3px;
  color: var(--text-muted);
  font-size: 10px;
  line-height: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commit__author,
.commit__time {
  flex-shrink: 0;
  white-space: nowrap;
}

.commit__arrow {
  flex-shrink: 0;
  color: var(--text-disabled);
}

.commit:hover .commit__arrow {
  color: var(--text-muted);
}

.commit-skeleton {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 8px;
}

.commit-skeleton__sha {
  width: 56px;
  height: 18px;
  border-radius: 3px;
  background: var(--surface-hover);
}

.commit-skeleton__body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
}

.commit-skeleton__line {
  width: 46%;
  height: 9px;
  border-radius: 3px;
  background: var(--surface-hover);
}

.commit-skeleton__line.is-short {
  width: 24%;
}

.commits--compact .commits__head {
  justify-content: stretch;
  padding: 8px 10px;
}

.commits--compact .commits__filters {
  flex: 1;
  flex-wrap: wrap;
}

.commits--compact .commits__filters :deep(.ui-search) {
  flex: 1;
  width: auto;
}

.commits--compact .commits__filters :deep(.ui-select) {
  width: 100%;
}

.commits--compact .commits__author {
  flex: 1;
  width: auto;
  min-width: 72px;
}

.commits--compact .commits__list {
  padding: 2px 6px 6px;
}

.commits--compact .commits__empty {
  height: 96px;
}

.commit--compact {
  gap: 8px;
  padding: 5px 6px;
  border-radius: 3px;
}

.commit--compact .commit__sha {
  width: 46px;
  font-size: 10px;
  line-height: 14px;
}

.commit__line {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-width: 0;
}

.commit__line .commit__message {
  flex: 1;
  min-width: 0;
  font-size: 13px;
}

.commit--compact .commit__ref {
  max-width: 88px;
  line-height: 14px;
}

.commit--compact .commit__time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.commit--compact .commit__arrow {
  display: none;
}

.commits--compact .commit-skeleton {
  padding: 6px;
}

.commit-tip {
  position: fixed;
  z-index: 400;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 300px;
  max-width: calc(100vw - 24px);
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  color: var(--text);
  pointer-events: auto;
}

.commit-tip__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.commit-tip__message {
  display: -webkit-box;
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  word-break: break-word;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

.commit-tip__time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.commit-tip__body {
  max-height: 200px;
  margin: 0;
  padding: 6px 8px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
  color: var(--text);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
  overscroll-behavior: contain;
}

.commit-tip__body :deep(p) {
  margin: 0 0 6px;
}

.commit-tip__body :deep(p:last-child) {
  margin-bottom: 0;
}

.commit-tip__body :deep(ul),
.commit-tip__body :deep(ol) {
  margin: 0 0 6px;
  padding-left: 16px;
}

.commit-tip__body :deep(li) {
  margin: 1px 0;
}

.commit-tip__body :deep(li:last-child) {
  margin-bottom: 0;
}

.commit-tip__body :deep(strong) {
  color: var(--text);
  font-weight: 600;
}

.commit-tip__body :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-hover);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
}

.commit-tip__body :deep(pre) {
  margin: 0 0 6px;
  padding: 6px 8px;
  overflow-x: auto;
  border-radius: 4px;
  background: var(--surface-hover);
}

.commit-tip__body :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 11px;
  line-height: 1.55;
}

.commit-tip__body :deep(h1),
.commit-tip__body :deep(h2),
.commit-tip__body :deep(h3),
.commit-tip__body :deep(h4),
.commit-tip__body :deep(h5),
.commit-tip__body :deep(h6) {
  margin: 6px 0 4px;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}

.commit-tip__body :deep(h1:first-child),
.commit-tip__body :deep(h2:first-child),
.commit-tip__body :deep(h3:first-child) {
  margin-top: 0;
}

.commit-tip__body :deep(blockquote) {
  margin: 0 0 6px;
  padding-left: 8px;
  border-left: 2px solid var(--border-strong);
  color: var(--text-muted);
}

.commit-tip__body :deep(hr) {
  margin: 6px 0;
  border: none;
  border-top: 1px solid var(--border);
}

.commit-tip__body :deep(a) {
  color: var(--info);
  text-decoration: underline;
}

.commit-tip__body::-webkit-scrollbar {
  width: 4px;
}

.commit-tip__body::-webkit-scrollbar-thumb {
  border-radius: 2px;
  background: var(--border-strong);
}

.commit-tip__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.commit-tip__author {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
}

.commit-tip__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commit-tip__stats {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.commit-tip .is-add {
  color: var(--success);
}

.commit-tip .is-del {
  color: var(--danger);
}

.commit-tip__loading {
  color: var(--text-subtle);
}

@media (max-width: 900px) {
  .commits__head {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .commits__filters {
    width: 100%;
  }

  .commits__filters :deep(.ui-search) {
    flex: 1;
    width: auto;
  }
}
</style>
