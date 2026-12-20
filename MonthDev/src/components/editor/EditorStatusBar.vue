<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  SquareTerminal,
} from 'lucide-vue-next'
import {
  fetchCommit,
  fetchFileBlame,
  fetchRepos,
  fetchSummary,
  type CommitDetail,
  type GitBlame,
  type GitRepo,
  type GitSummary,
} from '../../api/git'
import { useEditorStore } from '../../stores/editor'
import { useTerminalStore } from '../../stores/terminal'
import { useVersionStore } from '../../stores/version'
import { CONTROL_PANEL_PATH } from '../../types/editor'
import { formatRelativeTime } from '../../utils/time'
import { renderMarkdown } from '../../utils/markdown'
import UiAvatar from '../ui/UiAvatar.vue'

const props = defineProps<{
  projectId: string
  section: string
  path: string | null
  showFileInfo: boolean
  diffMode: boolean
  line: number
  column: number
  tabSize: number
  insertSpaces: boolean
  selectionLines: number
  selectedChars: number
  hasBom: boolean
  content: string
  language: string
}>()

const emit = defineEmits<{
  (e: 'open-versions'): void
  (e: 'open-terminal'): void
}>()

const editorStore = useEditorStore()
const terminalStore = useTerminalStore()
const versionStore = useVersionStore()

/** 光标移动后停顿多久再查询行归属，避免连续移动时频繁调用 git */
const BLAME_DELAY = 250
/** hover 提交信息卡片 */
const TIP_WIDTH = 380
const TIP_GAP = 8
const TIP_SHOW_DELAY = 140
const TIP_HIDE_DELAY = 180

const blame = ref<GitBlame | null>(null)
let blameTimer: number | undefined
let blameToken = 0
let lastPath: string | null = null

const tipPosition = ref<{ left: number; bottom: number } | null>(null)
const tipDetail = ref<CommitDetail | null>(null)
const detailCache = new Map<string, CommitDetail>()
const copiedSha = ref(false)
let showTipTimer: number | undefined
let hideTipTimer: number | undefined
let detailTimer: number | undefined
let copyTimer: number | undefined
let detailToken = 0

function formatBlameTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (Date.now() - date.getTime() < 60_000) return '现在'
  return formatRelativeTime(iso)
}

function formatFullTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

const blameText = computed(() => {
  const value = blame.value
  if (!value) return ''
  if (value.uncommitted) return '未提交的更改'
  const commit = value.commit
  if (!commit) return ''
  const time = formatBlameTime(commit.authored_at)
  return time ? `${commit.author_name} (${time})` : commit.author_name
})

/** 光标在未提交行时只给一个简短 title 提示，已提交行使用富卡片 */
const uncommittedTitle = computed(() =>
  blame.value?.uncommitted ? '该行尚未提交' : undefined,
)

const cursorLabel = computed(() => {
  if (props.selectedChars > 0) {
    if (props.selectionLines > 1) {
      return `已选择 ${props.selectionLines} 行, ${props.selectedChars} 个字符`
    }
    return `已选择 ${props.selectedChars} 个字符`
  }
  return `行 ${props.line}, 列 ${props.column}`
})
const cursorTitle = computed(() => (props.selectedChars > 0 ? '当前选区' : '当前光标位置'))
const indentLabel = computed(() => `${props.insertSpaces ? '空格' : '制表符'}: ${props.tabSize}`)
const encodingLabel = computed(() => (props.hasBom ? 'UTF-8 with BOM' : 'UTF-8'))
const eolLabel = computed(() => (props.content.includes('\r\n') ? 'CRLF' : 'LF'))

// ------------------------------------------------------------ 左侧：仓库 / 保存 / 终端

/** 工作区状态刷新防抖，聚合连续变更 */
const SUMMARY_DELAY = 120
const repos = ref<GitRepo[]>([])
const gitSummary = ref<GitSummary | null>(null)
let reposToken = 0
let summaryToken = 0
let summaryTimer: number | undefined
let summaryKey = ''

/** 优先匹配文件所在的最近仓库；文件不在仓库内时回退到根仓库或第一个仓库。 */
function repoTarget(list: GitRepo[], filePath: string | null): GitRepo | null {
  if (!list.length) return null
  const clean = filePath && filePath !== CONTROL_PANEL_PATH ? filePath : ''
  if (clean) {
    let best: GitRepo | null = null
    for (const repo of list) {
      if (!repo.path || clean === repo.path || clean.startsWith(`${repo.path}/`)) {
        if (!best || repo.path.length > best.path.length) best = repo
      }
    }
    if (best) return best
  }
  return list.find((repo) => repo.path === '') ?? list[0] ?? null
}

const selectedRepo = computed(() => repoTarget(repos.value, props.path))

const effectiveRepo = computed<GitRepo | null>(() => {
  if (props.section === 'versions' && versionStore.projectId === props.projectId) {
    const list = versionStore.repos.length ? versionStore.repos : repos.value
    const match = list.find((item) => item.path === versionStore.repo)
    if (match) return match
  }
  return selectedRepo.value
})

const effectiveSummary = computed<GitSummary | null>(() => {
  if (
    props.section === 'versions' &&
    versionStore.projectId === props.projectId &&
    versionStore.summary
  ) {
    return versionStore.summary
  }
  return gitSummary.value
})

const gitBranch = computed(
  () => effectiveSummary.value?.branch || effectiveRepo.value?.branch || '',
)
const gitDetached = computed(
  () => effectiveSummary.value?.detached ?? effectiveRepo.value?.detached ?? false,
)
const gitAhead = computed(() => effectiveSummary.value?.ahead ?? 0)
const gitBehind = computed(() => effectiveSummary.value?.behind ?? 0)
const gitChanged = computed(
  () => effectiveSummary.value?.changed.total ?? effectiveRepo.value?.changed ?? 0,
)
const gitVisible = computed(() => Boolean(effectiveRepo.value && gitBranch.value))
const gitRepoLabel = computed(() => {
  const repo = effectiveRepo.value
  if (!repo) return ''
  return repo.path ? `${repo.name} · ${gitBranch.value}` : gitBranch.value
})
const gitTitle = computed(() => {
  const repo = effectiveRepo.value
  if (!repo) return ''
  const parts = [
    repo.path ? `仓库：${repo.name}（${repo.path}）` : '项目根仓库',
    `分支：${gitBranch.value}${gitDetached.value ? '（游离 HEAD）' : ''}`,
  ]
  if (gitAhead.value > 0 || gitBehind.value > 0) {
    parts.push(`领先 ${gitAhead.value} 个提交，落后 ${gitBehind.value} 个提交`)
  }
  parts.push(`工作区变更：${gitChanged.value} 个文件`)
  parts.push('点击打开版本管理')
  return parts.join(' · ')
})

function clearSummaryTimer() {
  if (summaryTimer !== undefined) {
    window.clearTimeout(summaryTimer)
    summaryTimer = undefined
  }
}

function scheduleSummaryFetch(projectId: string, repoPath: string | null, delay = SUMMARY_DELAY) {
  const token = ++summaryToken
  clearSummaryTimer()
  if (!projectId || repoPath === null || props.section === 'versions') {
    gitSummary.value = null
    return
  }
  summaryTimer = window.setTimeout(async () => {
    summaryTimer = undefined
    try {
      const summary = await fetchSummary(projectId, repoPath)
      if (token === summaryToken) gitSummary.value = summary
    } catch {
      if (token === summaryToken) gitSummary.value = null
    }
  }, delay)
}

watch(
  () => props.projectId,
  (id) => {
    const token = ++reposToken
    repos.value = []
    gitSummary.value = null
    summaryKey = ''
    if (!id) return
    fetchRepos(id)
      .then((list) => {
        if (token === reposToken) repos.value = list
      })
      .catch(() => {
        if (token === reposToken) repos.value = []
      })
    terminalStore.ensureLoaded(id).catch(() => {
      // 状态栏仅展示会话数量，加载失败时保持隐藏
    })
  },
  { immediate: true },
)

watch(
  () => [props.projectId, selectedRepo.value?.path ?? null, props.section] as const,
  ([projectId, repoPath]) => {
    const key = `${projectId}::${repoPath ?? ''}`
    if (key !== summaryKey) {
      summaryKey = key
      gitSummary.value = null
    }
    scheduleSummaryFetch(projectId, repoPath)
  },
  { immediate: true },
)

const dirtyCount = computed(() => editorStore.tabs.filter((tab) => tab.dirty).length)
watch(dirtyCount, (next, prev) => {
  // 保存完成后工作区变更数可能变化，延迟刷新一次
  if (next >= prev) return
  const projectId = props.projectId
  const repoPath = selectedRepo.value?.path ?? null
  if (!projectId || repoPath === null || props.section === 'versions') return
  scheduleSummaryFetch(projectId, repoPath, 400)
})

const terminalCount = computed(() =>
  terminalStore.projectId === props.projectId ? terminalStore.sessions.length : 0,
)

const tipAuthor = computed(() => tipDetail.value?.author_name || blame.value?.commit?.author_name || '')
const tipAvatar = computed(() => tipDetail.value?.author_avatar ?? '')
const tipMessage = computed(() => tipDetail.value?.message || blame.value?.commit?.message || '')
const tipBody = computed(() => tipDetail.value?.body ?? '')
const tipBodyHtml = computed(() =>
  tipBody.value ? renderMarkdown(tipBody.value, { projectId: props.projectId, path: props.path ?? '' }) : '',
)
const tipAuthoredAt = computed(
  () => tipDetail.value?.authored_at || blame.value?.commit?.authored_at || '',
)
const tipSha = computed(() => tipDetail.value?.sha || blame.value?.commit?.sha || '')
const tipShortSha = computed(
  () => tipDetail.value?.short_sha || blame.value?.commit?.short_sha || '',
)
const tipHasStats = computed(() => tipDetail.value !== null)
const tipStyle = computed(() =>
  tipPosition.value
    ? { left: `${tipPosition.value.left}px`, bottom: `${tipPosition.value.bottom}px` }
    : undefined,
)

function clearBlameTimer() {
  if (blameTimer !== undefined) {
    window.clearTimeout(blameTimer)
    blameTimer = undefined
  }
}

function clearTipTimers() {
  if (showTipTimer !== undefined) {
    window.clearTimeout(showTipTimer)
    showTipTimer = undefined
  }
  if (hideTipTimer !== undefined) {
    window.clearTimeout(hideTipTimer)
    hideTipTimer = undefined
  }
  if (detailTimer !== undefined) {
    window.clearTimeout(detailTimer)
    detailTimer = undefined
  }
}

function hideTip() {
  clearTipTimers()
  detailToken += 1
  tipPosition.value = null
  tipDetail.value = null
  copiedSha.value = false
}

function cancelHideTip() {
  if (hideTipTimer !== undefined) {
    window.clearTimeout(hideTipTimer)
    hideTipTimer = undefined
  }
}

function scheduleHideTip() {
  cancelHideTip()
  hideTipTimer = window.setTimeout(() => {
    hideTipTimer = undefined
    hideTip()
  }, TIP_HIDE_DELAY)
}

function loadDetail(sha: string, repo: string) {
  const token = ++detailToken
  const cacheKey = `${repo}::${sha}`
  const cached = detailCache.get(cacheKey)
  if (cached) {
    tipDetail.value = cached
    return
  }

  tipDetail.value = null
  if (detailTimer !== undefined) window.clearTimeout(detailTimer)
  detailTimer = window.setTimeout(async () => {
    detailTimer = undefined
    try {
      const data = await fetchCommit(props.projectId, sha, repo)
      detailCache.set(cacheKey, data)
      if (token === detailToken) tipDetail.value = data
    } catch {
      // 详情加载失败时仍保留 blame 自带的作者、提交信息与短 SHA
    }
  }, 120)
}

/** 鼠标进入状态栏归属信息后，在状态栏上方弹出提交信息卡片 */
function showTip(event: Event) {
  const commit = blame.value?.commit
  if (!props.projectId || !commit) return
  cancelHideTip()
  if (showTipTimer !== undefined) window.clearTimeout(showTipTimer)

  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  showTipTimer = window.setTimeout(() => {
    showTipTimer = undefined
    const maxLeft = Math.max(8, window.innerWidth - TIP_WIDTH - 8)
    const left = Math.min(Math.max(8, rect.right - TIP_WIDTH), maxLeft)
    tipPosition.value = {
      left,
      bottom: window.innerHeight - rect.top + TIP_GAP,
    }
    loadDetail(commit.sha, blame.value?.repo ?? '')
  }, TIP_SHOW_DELAY)
}

async function copySha() {
  const sha = tipSha.value
  if (!sha) return
  try {
    await navigator.clipboard.writeText(sha)
    copiedSha.value = true
    if (copyTimer !== undefined) window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => {
      copiedSha.value = false
      copyTimer = undefined
    }, 1500)
  } catch {
    // 剪贴板不可用时忽略
  }
}

watch(
  () => [props.projectId, props.path, props.line, props.showFileInfo] as const,
  ([projectId, path, line, show]) => {
    const token = ++blameToken
    clearBlameTimer()
    hideTip()

    if (path !== lastPath || !show) {
      lastPath = path
      blame.value = null
    }
    if (!show || !projectId || !path || line < 1) return

    blameTimer = window.setTimeout(async () => {
      blameTimer = undefined
      try {
        const result = await fetchFileBlame(projectId, path, line)
        if (token === blameToken) blame.value = result
      } catch {
        // 状态栏查询失败时不打断编辑，按无归属信息展示
        if (token === blameToken) blame.value = null
      }
    }, BLAME_DELAY)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  blameToken += 1
  reposToken += 1
  summaryToken += 1
  clearBlameTimer()
  clearSummaryTimer()
  hideTip()
  if (copyTimer !== undefined) window.clearTimeout(copyTimer)
})
</script>

<template>
  <footer class="editor-status-bar" aria-label="编辑器状态栏">
    <div class="editor-status-bar__left">
      <slot />
      <button
        v-if="gitVisible"
        type="button"
        class="status-bar__item status-bar__button"
        :title="gitTitle"
        @click="emit('open-versions')"
      >
        <GitBranch :size="12" />
        <span class="status-bar__text">{{ gitRepoLabel }}</span>
        <span v-if="gitAhead > 0 || gitBehind > 0" class="status-bar__sync">
          <span v-if="gitAhead > 0" class="status-bar__sync-dir">
            <ArrowUp :size="10" />{{ gitAhead }}
          </span>
          <span v-if="gitBehind > 0" class="status-bar__sync-dir">
            <ArrowDown :size="10" />{{ gitBehind }}
          </span>
        </span>
        <span v-if="gitChanged > 0" class="status-bar__changes">
          <span class="status-bar__dot" />
          {{ gitChanged }}
        </span>
      </button>
      <button
        v-if="terminalCount > 0"
        type="button"
        class="status-bar__item status-bar__button"
        :title="`终端会话：${terminalCount} 个，点击打开终端`"
        @click="emit('open-terminal')"
      >
        <SquareTerminal :size="12" />
        <span class="status-bar__text">终端 {{ terminalCount }}</span>
      </button>
    </div>
    <div v-if="diffMode" class="editor-status-bar__right">
      <span class="status-bar__item status-bar__item--mode" title="正在查看文件差异">
        <GitCompareArrows :size="12" />
        <span class="status-bar__text">对比中</span>
      </span>
    </div>
    <div v-else-if="showFileInfo && path" class="editor-status-bar__right">
      <span
        v-if="blameText"
        class="status-bar__item status-bar__item--blame"
        :title="uncommittedTitle"
        :tabindex="blame?.uncommitted ? undefined : 0"
        @mouseenter="showTip"
        @mouseleave="scheduleHideTip"
        @focus="showTip"
        @blur="scheduleHideTip"
      >
        <GitCommitHorizontal :size="13" />
        <span class="status-bar__blame-text">{{ blameText }}</span>
      </span>
      <span class="status-bar__item" :title="cursorTitle">{{ cursorLabel }}</span>
      <span class="status-bar__item" title="缩进方式">{{ indentLabel }}</span>
      <span class="status-bar__item" :title="`文件编码：${encodingLabel}`">{{ encodingLabel }}</span>
      <span class="status-bar__item" title="行尾序列">{{ eolLabel }}</span>
      <span class="status-bar__item" title="文件语言类型">{{ language }}</span>
    </div>

    <Teleport to="body">
      <div
        v-if="tipPosition"
        class="blame-tip"
        :style="[tipStyle, { width: `${TIP_WIDTH}px` }]"
        role="tooltip"
        @pointerenter="cancelHideTip"
        @pointerleave="scheduleHideTip"
      >
        <header class="blame-tip__head">
          <UiAvatar class="blame-tip__avatar" :src="tipAvatar" :name="tipAuthor" :size="16" />
          <span class="blame-tip__author">{{ tipAuthor }}</span>
          <span class="blame-tip__time">
            {{ formatBlameTime(tipAuthoredAt) }}
            <template v-if="formatFullTime(tipAuthoredAt)">
              ({{ formatFullTime(tipAuthoredAt) }})
            </template>
          </span>
        </header>

        <p class="blame-tip__message">{{ tipMessage }}</p>
        <div v-if="tipBodyHtml" class="blame-tip__body" v-html="tipBodyHtml" />

        <template v-if="tipHasStats">
          <div class="blame-tip__divider" />
          <div class="blame-tip__stats">
            <span>已更改 {{ tipDetail?.files_changed ?? 0 }} 个文件，</span>
            <span class="is-add">{{ tipDetail?.insertions ?? 0 }} 行插入(+)</span>
            <span>，</span>
            <span class="is-del">{{ tipDetail?.deletions ?? 0 }} 行删除(-)</span>
          </div>
        </template>

        <div class="blame-tip__divider" />
        <footer class="blame-tip__foot">
          <span class="blame-tip__sha">
            <GitCommitHorizontal :size="12" />
            {{ tipShortSha }}
          </span>
          <button
            type="button"
            class="blame-tip__copy"
            :title="copiedSha ? '已复制' : '复制完整提交标识'"
            @click.stop="copySha"
          >
            <Copy :size="12" />
          </button>
        </footer>
      </div>
    </Teleport>
  </footer>
</template>

<style scoped>
.editor-status-bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 22px;
  padding: 0 8px;
  background: var(--statusbar-bg);
  color: var(--statusbar-text);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
  font-size: 11px;
  line-height: 1;
  user-select: none;
}

.editor-status-bar__left,
.editor-status-bar__right {
  display: flex;
  align-items: center;
  height: 100%;
  min-width: 0;
}

.editor-status-bar__left {
  flex: 1;
  overflow: hidden;
}

.editor-status-bar__right {
  flex-shrink: 0;
  margin-left: auto;
  overflow: hidden;
}

.status-bar__item {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 100%;
  padding: 0 8px;
  white-space: nowrap;
  transition: background-color 120ms ease;
}

.status-bar__item:hover {
  background: var(--statusbar-hover);
}

.status-bar__button {
  border: none;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: inherit;
  cursor: pointer;
}

.status-bar__button:focus-visible {
  outline: 1px solid var(--statusbar-text);
  outline-offset: -1px;
}

.status-bar__text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.status-bar__sync {
  display: flex;
  align-items: center;
  gap: 4px;
}

.status-bar__sync-dir {
  display: inline-flex;
  align-items: center;
  gap: 1px;
}

.status-bar__changes {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.status-bar__dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--statusbar-text);
  opacity: 0.85;
}

.status-bar__item--mode {
  color: var(--statusbar-text);
}

.status-bar__item--blame {
  max-width: 280px;
  min-width: 0;
}

.status-bar__item--blame:focus-visible {
  outline: 1px solid var(--statusbar-text);
  outline-offset: -1px;
}

.status-bar__blame-text {
  overflow: hidden;
  text-overflow: ellipsis;
}

.blame-tip {
  position: fixed;
  z-index: 500;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  max-width: calc(100vw - 16px);
  padding: 10px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  color: var(--text);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
  font-size: 12px;
  line-height: 1.5;
}

.blame-tip__head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.blame-tip__avatar {
  flex-shrink: 0;
}

.blame-tip__author {
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.blame-tip__time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
  white-space: nowrap;
}

.blame-tip__message {
  margin: 0;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  word-break: break-word;
}

.blame-tip__body {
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

.blame-tip__body :deep(p) {
  margin: 0 0 6px;
}

.blame-tip__body :deep(p:last-child) {
  margin-bottom: 0;
}

.blame-tip__body :deep(ul),
.blame-tip__body :deep(ol) {
  margin: 0 0 6px;
  padding-left: 16px;
}

.blame-tip__body :deep(li) {
  margin: 1px 0;
}

.blame-tip__body :deep(li:last-child) {
  margin-bottom: 0;
}

.blame-tip__body :deep(strong) {
  color: var(--text);
  font-weight: 600;
}

.blame-tip__body :deep(code) {
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--surface-hover);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
}

.blame-tip__body :deep(pre) {
  margin: 0 0 6px;
  padding: 6px 8px;
  overflow-x: auto;
  border-radius: 4px;
  background: var(--surface-hover);
}

.blame-tip__body :deep(pre code) {
  padding: 0;
  background: transparent;
  font-size: 11px;
  line-height: 1.55;
}

.blame-tip__body :deep(a) {
  color: var(--info);
  text-decoration: underline;
}

.blame-tip__body::-webkit-scrollbar {
  width: 4px;
}

.blame-tip__body::-webkit-scrollbar-thumb {
  border-radius: 2px;
  background: var(--border-strong);
}

.blame-tip__divider {
  height: 1px;
  background: var(--border);
}

.blame-tip__stats {
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1.5;
}

.blame-tip__stats .is-add {
  color: var(--success);
}

.blame-tip__stats .is-del {
  color: var(--danger);
}

.blame-tip__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.blame-tip__sha {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--info);
  font-size: 11px;
  font-family: ui-monospace, Consolas, monospace;
}

.blame-tip__copy {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.blame-tip__copy:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.blame-tip__copy:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .status-bar__item,
  .blame-tip__copy {
    transition: none;
  }
}
</style>
