<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  ArrowDown,
  ArrowUp,
  FolderGit2,
  GitBranch,
  RefreshCw,
  Upload,
} from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import CommitList from './CommitList.vue'
import CommitDetailPanel from './CommitDetailPanel.vue'
import BranchPanel from './BranchPanel.vue'
import RemotePanel from './RemotePanel.vue'
import RemoteConfigPanel from './RemoteConfigPanel.vue'
import PushDialog from './PushDialog.vue'
import GiteaPublishDialog from './GiteaPublishDialog.vue'
import ChangesPanel from './ChangesPanel.vue'
import ChangeDetailPanel from './ChangeDetailPanel.vue'
import IgnorePanel from './IgnorePanel.vue'
import { useVersionStore } from '../../stores/version'
import { useWorkspaceStore } from '../../stores/workspace'
import { useToastStore } from '../../stores/toast'
import { listGiteaInstances, type GiteaInstance } from '../../api/gitea'
import { fetchHeatmap, type GitChange, type GitRemote, type GitRepo, type PushInput, type RemoteInput } from '../../api/git'

const props = withDefaults(
  defineProps<{
    projectId: string
    /** 当前是否处于可见分区：不可见时暂停轮询 */
    active?: boolean
  }>(),
  { active: true },
)

const version = useVersionStore()
const workspace = useWorkspaceStore()
const toast = useToastStore()
const route = useRoute()

type TabKey = 'history' | 'branches' | 'remotes' | 'ignore'

const remoteConfigOpen = ref(false)
const editingRemote = ref<GitRemote | null>(null)
const pushDialog = ref(false)
const giteaPublishOpen = ref(false)
const giteaInstances = ref<GiteaInstance[]>([])
const giteaDefaultName = ref('')
const tab = ref<TabKey>('history')
const commitTitle = ref('')
const commitBody = ref('')

const tabs = computed<{ key: TabKey; label: string; count?: number }[]>(() => [
  { key: 'history', label: '历史', count: version.commitTotal },
  { key: 'branches', label: '分支' },
  { key: 'remotes', label: '远程' },
  { key: 'ignore', label: '.gitignore' },
])

const summary = computed(() => version.summary)
const activeChange = computed(() =>
  version.changes.find(
    (change) => change.path === version.changePath && change.staged === version.changeStaged,
  ),
)
const hasRemotes = computed(() => version.remotes.length > 0)
const hasBranches = computed(() =>
  Boolean(version.branches?.local.some((branch) => branch.has_commit)),
)
const busy = computed(() => version.busy)
const initialLoading = computed(() => version.loading.summary && !summary.value)
const activeRemote = computed(() => {
  const recorded = summary.value?.active_remote
  if (recorded) return recorded
  const origin = version.remotes.find((remote) => remote.name === 'origin')
  return origin?.name ?? version.remotes[0]?.name ?? ''
})

const activity = ref<{ date: string; count: number }[]>([])
const ignoreMounted = ref(false)

const MIN_INSPECTOR_WIDTH = 300
const MAX_INSPECTOR_WIDTH = 760
const INSPECTOR_STORAGE_KEY = 'monthdev:git-inspector-width'

function clampInspectorWidth(value: number) {
  const limit = Math.max(
    MIN_INSPECTOR_WIDTH,
    Math.min(MAX_INSPECTOR_WIDTH, window.innerWidth - 360),
  )
  return Math.min(limit, Math.max(MIN_INSPECTOR_WIDTH, value))
}

const inspectorWidth = ref(
  clampInspectorWidth(Number(localStorage.getItem(INSPECTOR_STORAGE_KEY)) || 380),
)

watch(inspectorWidth, (value) => {
  localStorage.setItem(INSPECTOR_STORAGE_KEY, String(value))
})

function startResize(event: PointerEvent) {
  if (event.button !== 0) return
  event.preventDefault()

  const startX = event.clientX
  const startWidth = inspectorWidth.value
  document.body.classList.add('is-resizing')

  function handleMove(moveEvent: PointerEvent) {
    inspectorWidth.value = clampInspectorWidth(startWidth - (moveEvent.clientX - startX))
  }

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    document.body.classList.remove('is-resizing')
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

function handleResizeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const delta = event.key === 'ArrowLeft' ? 16 : -16
  inspectorWidth.value = clampInspectorWidth(inspectorWidth.value + delta)
}

function handleWindowResize() {
  inspectorWidth.value = clampInspectorWidth(inspectorWidth.value)
}

watch(tab, (value) => {
  if (value === 'ignore') ignoreMounted.value = true
})

function toIso(day: Date) {
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const date = String(day.getDate()).padStart(2, '0')
  return `${day.getFullYear()}-${month}-${date}`
}

const MINI_CELL = 5
const MINI_GAP = 2

/** 右侧卡片宽度变化时，热力图按可用宽度决定展示多少周，保证不溢出。 */
const heatmapWeeks = computed(() => {
  const usable = Math.max(0, inspectorWidth.value - 4)
  const count = Math.floor((usable + MINI_GAP) / (MINI_CELL + MINI_GAP))
  return Math.max(16, Math.min(52, count))
})

/** 近一年的提交活跃度，仅作为顶部区域的轻量装饰。 */
const activityWeeks = computed(() => {
  const counts = new Map(activity.value.map((day) => [day.date, day.count]))
  const today = new Date()
  const current = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const weekday = (current.getDay() + 6) % 7
  const weekStart = new Date(current)
  weekStart.setDate(current.getDate() - weekday)

  const weeks: { date: string; count: number; future: boolean }[][] = []
  for (let index = heatmapWeeks.value - 1; index >= 0; index -= 1) {
    const start = new Date(weekStart)
    start.setDate(weekStart.getDate() - index * 7)
    const week = []
    for (let offset = 0; offset < 7; offset += 1) {
      const day = new Date(start)
      day.setDate(start.getDate() + offset)
      const iso = toIso(day)
      week.push({
        date: iso,
        count: counts.get(iso) ?? 0,
        future: day.getTime() > current.getTime(),
      })
    }
    weeks.push(week)
  }
  return weeks
})

function activityLevel(count: number) {
  if (count >= 7) return 4
  if (count >= 5) return 3
  if (count >= 3) return 2
  if (count >= 1) return 1
  return 0
}

const ACTIVITY_DAYS = 371

async function loadActivity() {
  // 根仓库的 repo 为空字符串，同样需要统计
  if (!props.projectId || !version.summary) {
    activity.value = []
    return
  }
  const id = props.projectId
  const repo = version.repo
  try {
    const data = await fetchHeatmap(id, repo, { days: ACTIVITY_DAYS })
    if (id === props.projectId && repo === version.repo) activity.value = data.days
  } catch {
    if (id === props.projectId) activity.value = []
  }
}

watch(
  () => [props.projectId, version.repo, Boolean(version.summary)],
  () => {
    loadActivity()
  },
  { immediate: true },
)

/** 当前仓库用实时变更数，其余仓库用列表接口返回的角标数。 */
function repoChanged(repo: GitRepo) {
  return repo.path === version.repo ? version.changes.length : repo.changed
}

function repoBranch(repo: GitRepo) {
  if (repo.detached) return '分离 HEAD'
  return repo.branch || '暂无提交'
}

watch(
  () => version.error,
  (message) => {
    if (!message || remoteConfigOpen.value || pushDialog.value || giteaPublishOpen.value) return
    toast.error(message)
    version.clearError()
  },
)

watch(
  () => version.notice,
  (message) => {
    if (!message) return
    toast.success(message)
    version.clearNotice()
  },
)

watch(
  () => version.detailOpen,
  (open) => {
    if (open && version.changeOpen) version.closeChange()
  },
)

watch(
  () => version.changeOpen,
  (open) => {
    if (open && version.detailOpen) version.closeCommit()
  },
)

function commitFromQuery() {
  return typeof route.query.commit === 'string' ? route.query.commit : ''
}

async function load(id: string) {
  if (!id) return
  // 首次进入没有数据时会走完整加载；已有数据时静默刷新，避免清空后重建
  await version.loadAll(id, { silent: true })
  const sha = commitFromQuery()
  if (sha) await version.openCommit(sha)
}

/** 版本管理每 5 秒静默轮询一次，外部提交、切分支等变化能自动反映到页面 */
const POLL_INTERVAL = 5000
/** 热力图统计开销较大，每 12 次轮询（约 1 分钟）才刷新一次 */
const ACTIVITY_POLL_TICKS = 12

let pollTimer: number | undefined
let pollTicks = 0

function pollVersion() {
  if (!props.active || !props.projectId) return
  if (document.visibilityState === 'hidden') return
  // 有操作在进行或有加载尚未结束时跳过这一轮，避免数据互相覆盖
  if (version.busy || version.loading.summary || version.loading.repos) return
  void version.pollRefresh()
  pollTicks = (pollTicks + 1) % ACTIVITY_POLL_TICKS
  if (pollTicks === 0) void loadActivity()
}

onMounted(() => {
  window.addEventListener('resize', handleWindowResize)
  load(props.projectId)
  void loadGiteaInstances()
  pollTimer = window.setInterval(pollVersion, POLL_INTERVAL)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleWindowResize)
  if (pollTimer !== undefined) window.clearInterval(pollTimer)
})

watch(
  () => props.projectId,
  (id) => {
    if (id) load(id)
  },
)

watch(
  () => route.query.commit,
  (value) => {
    if (typeof value === 'string' && value) version.openCommit(value)
  },
)

function openAddRemote() {
  editingRemote.value = null
  version.clearError()
  remoteConfigOpen.value = true
}

function openEditRemote(remote: GitRemote) {
  editingRemote.value = remote
  version.clearError()
  remoteConfigOpen.value = true
}

function closeRemoteConfig() {
  remoteConfigOpen.value = false
  editingRemote.value = null
  version.clearError()
}

const remoteNames = computed(() => version.remotes.map((remote) => remote.name))

async function loadGiteaInstances() {
  try {
    giteaInstances.value = await listGiteaInstances()
  } catch {
    giteaInstances.value = []
  }
}

function openGiteaPublish() {
  const project = workspace.projectById(props.projectId)
  // Gitea 仓库名只允许字母、数字、点、下划线和中划线
  giteaDefaultName.value = (project?.name ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  version.clearError()
  if (!giteaInstances.value.length) void loadGiteaInstances()
  giteaPublishOpen.value = true
}

async function handlePublish(input: {
  instance: string
  name: string
  description: string
  private: boolean
  remote: string
}) {
  const result = await version.publishGitea(input)
  if (result) giteaPublishOpen.value = false
}

function openPushDialog() {
  version.clearError()
  pushDialog.value = true
}

function handleActivate(remote: GitRemote) {
  version.activateRemote(remote.name)
}

async function handleSaveRemote(input: RemoteInput) {
  const saved = await version.saveRemote(input, editingRemote.value?.name ?? null)
  if (saved) closeRemoteConfig()
}

async function handlePush(input: PushInput) {
  const result = await version.push(input)
  if (result) pushDialog.value = false
}

async function handleCommit() {
  const result = await version.commit(commitTitle.value, commitBody.value)
  if (result) {
    commitTitle.value = ''
    commitBody.value = ''
  }
}

function openChange(change: GitChange) {
  version.openChange(change.path, change.staged)
}
</script>

<template>
  <div class="versions" :style="{ '--inspector-width': `${inspectorWidth}px` }">
    <div v-if="!projectId" class="versions__placeholder">
      <GitBranch :size="22" />
      <p>请先选择项目</p>
    </div>

    <template v-else>
      <header class="repo-bar">
        <div class="repo-bar__list" role="tablist" aria-label="仓库列表">
          <button
            v-for="repo in version.repos"
            :key="repo.path || '__root__'"
            type="button"
            role="tab"
            class="repo-tab"
            :class="{ 'is-active': repo.path === version.repo }"
            :aria-selected="repo.path === version.repo"
            :title="repo.path || '项目根目录'"
            @click="version.selectRepo(repo.path)"
          >
            <span class="repo-tab__head">
              <FolderGit2 :size="13" />
              <span class="repo-tab__name">{{ repo.name }}</span>
              <span
                v-if="repoChanged(repo)"
                class="repo-tab__dirty"
                :title="`${repoChanged(repo)} 个未提交变更`"
              >
                {{ repoChanged(repo) }}
              </span>
            </span>
            <span class="repo-tab__meta">
              <GitBranch :size="10" />
              <span class="repo-tab__branch">{{ repoBranch(repo) }}</span>
              <template v-if="repo.path === version.repo && summary">
                <span v-if="summary.ahead" class="repo-tab__track">
                  <ArrowUp :size="9" />{{ summary.ahead }}
                </span>
                <span v-if="summary.behind" class="repo-tab__track">
                  <ArrowDown :size="9" />{{ summary.behind }}
                </span>
              </template>
            </span>
          </button>
          <span v-if="version.loading.repos && !version.repos.length" class="repo-bar__hint">
            加载仓库…
          </span>
        </div>

        <div class="repo-bar__side">
          <span v-if="summary?.shallow" class="chip chip--warn">
            浅克隆
            <button type="button" :disabled="busy === 'unshallow'" @click="version.unshallow()">
              {{ busy === 'unshallow' ? '补全中' : '补全历史' }}
            </button>
          </span>
          <div class="mini" title="近一年提交活跃度" aria-hidden="true">
            <div v-for="(week, index) in activityWeeks" :key="index" class="mini__week">
              <span
                v-for="day in week"
                :key="day.date"
                class="mini__cell"
                :class="[`is-level-${activityLevel(day.count)}`, { 'is-future': day.future }]"
                :title="`${day.date} · ${day.count} 次提交`"
              />
            </div>
          </div>
        </div>
      </header>

      <div v-if="version.repoError" class="versions__placeholder">
        <FolderGit2 :size="22" />
        <p>{{ version.repoError }}</p>
        <UiButton variant="primary" :loading="busy === 'init'" @click="version.initRepo()">
          {{ busy === 'init' ? '初始化中…' : '初始化 Git 仓库' }}
        </UiButton>
      </div>

      <div v-else class="versions__body">
        <div class="versions__changes">
          <CommitDetailPanel
            v-if="version.detailOpen"
            :detail="version.detail"
            :loading="version.detailLoading"
            :diff="version.diff"
            :diff-loading="version.diffLoading"
            :active-path="version.activePath"
            @close="version.closeCommit"
            @select-file="version.loadDiff"
          />
          <ChangeDetailPanel
            v-else-if="version.changeOpen"
            :path="version.changePath"
            :kind="activeChange?.kind ?? 'modified'"
            :staged="version.changeStaged"
            :patch="version.changePatch"
            :binary="version.changeBinary"
            :loading="version.changeLoading"
            @close="version.closeChange()"
          />
          <ChangesPanel
            v-else
            v-model:title="commitTitle"
            v-model:body="commitBody"
            :changes="version.changes"
            :staged="version.stagedChanges"
            :unstaged="version.unstagedChanges"
            :loading="version.loading.changes || initialLoading"
            :busy="busy"
            @stage="version.stage($event)"
            @unstage="version.unstage($event)"
            @discard="version.discard($event)"
            @commit="handleCommit"
            @select="openChange"
          />
        </div>

        <div
          class="versions__splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整右侧卡片宽度"
          :aria-valuemin="MIN_INSPECTOR_WIDTH"
          :aria-valuemax="MAX_INSPECTOR_WIDTH"
          :aria-valuenow="inspectorWidth"
          tabindex="0"
          @pointerdown.prevent="startResize"
          @keydown="handleResizeKey"
        />

        <section class="inspector">
          <header class="inspector__tabs" role="tablist" aria-label="仓库详情">
            <button
              v-for="item in tabs"
              :key="item.key"
              type="button"
              role="tab"
              class="inspector__tab"
              :class="{ 'is-active': tab === item.key }"
              :aria-selected="tab === item.key"
              @click="tab = item.key"
            >
              {{ item.label }}
              <span v-if="item.count" class="inspector__count">{{ item.count }}</span>
            </button>
            <span class="inspector__ops">
              <button
                type="button"
                class="inspector__op"
                title="获取远程更新"
                aria-label="获取远程更新"
                :disabled="!hasRemotes || Boolean(busy) || !summary"
                @click="version.fetchRemote(activeRemote)"
              >
                <RefreshCw :size="13" :class="{ 'is-spinning': busy === 'fetch' }" />
              </button>
              <button
                type="button"
                class="inspector__op"
                title="推送"
                aria-label="推送"
                :disabled="!hasRemotes || !hasBranches || Boolean(busy) || !summary"
                @click="openPushDialog"
              >
                <Upload :size="13" />
              </button>
            </span>
          </header>

          <div class="inspector__body">
            <CommitList
              v-show="tab === 'history'"
              compact
              :project-id="projectId"
              :repo="version.repo"
              :commits="version.commits"
              :total="version.commitTotal"
              :loading="version.loading.commits || initialLoading"
              :has-more="version.hasMore"
              :branch-options="version.branchOptions"
              :branch="version.filters.branch"
              :query="version.filters.query"
              :author="version.filters.author"
              :date="version.filters.date"
              @branch="version.setBranchFilter"
              @search="version.setQuery"
              @author="version.setAuthorFilter"
              @date="version.setDateFilter"
              @clear-date="version.setDateFilter('')"
              @select="version.openCommit"
              @load-more="version.loadCommits(false)"
            />

            <div v-show="tab === 'branches'" class="inspector__panel">
              <BranchPanel
                :branches="version.branches"
                :remotes="version.remotes"
                :active-remote="activeRemote"
                :loading="version.loading.branches || initialLoading"
                :busy="busy === 'checkout' || busy === 'branch' || busy === 'push'"
                @checkout="version.checkoutBranch"
                @create="version.createBranch($event.name, true, $event.remote)"
                @delete="version.deleteBranch"
                @delete-remote="version.deleteRemoteBranch($event.remote, $event.branch)"
              />
            </div>

            <div v-show="tab === 'remotes'" class="inspector__panel">
              <RemotePanel
                :remotes="version.remotes"
                :active-remote="activeRemote"
                :loading="version.loading.remotes || initialLoading"
                :busy="Boolean(busy)"
                :gitea-available="giteaInstances.length > 0"
                @add="openAddRemote"
                @edit="openEditRemote"
                @fetch="version.fetchRemote($event.name)"
                @remove="version.deleteRemote($event.name)"
                @activate="handleActivate"
                @test="version.testRemote($event.name)"
                @publish="openGiteaPublish"
              />
            </div>

            <IgnorePanel
              v-if="ignoreMounted"
              v-show="tab === 'ignore'"
              :project-id="projectId"
              :repo="version.repo"
              :saving="busy === 'gitignore'"
            />
          </div>
        </section>

        <RemoteConfigPanel
          v-if="remoteConfigOpen"
          :remote="editingRemote"
          :saving="busy === 'remote'"
          :error="version.error"
          @close="closeRemoteConfig"
          @save="handleSaveRemote"
        />
      </div>
    </template>

    <PushDialog
      v-model:visible="pushDialog"
      :remotes="version.remotes"
      :branches="version.branches?.local.filter((branch) => branch.has_commit) ?? []"
      :summary="summary"
      :pushing="busy === 'push'"
      :error="version.error"
      @submit="handlePush"
    />

    <GiteaPublishDialog
      v-model:visible="giteaPublishOpen"
      :instances="giteaInstances"
      :default-name="giteaDefaultName"
      :remotes="remoteNames"
      :saving="busy === 'publish'"
      :error="version.error"
      @submit="handlePublish"
    />
  </div>
</template>

<style scoped>
.versions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  padding: 16px 18px 18px;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

/* ---------------------------------------------------------------- 仓库切换栏 */

.repo-bar {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  flex-shrink: 0;
}

.repo-bar__list {
  display: flex;
  align-items: stretch;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1;
  min-width: 0;
  padding: 2px;
}

.repo-bar__hint {
  display: flex;
  align-items: center;
  padding: 0 8px;
  color: var(--text-subtle);
  font-size: 13px;
}

.repo-tab {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex-shrink: 0;
  min-width: 136px;
  max-width: 220px;
  padding: 6px 10px 7px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    box-shadow 150ms ease;
}

.repo-tab:hover {
  background: var(--surface-hover);
}

.repo-tab.is-active {
  border-color: var(--border-strong);
  background: var(--surface);
  box-shadow: var(--shadow-1);
}

.repo-tab:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.repo-tab__head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--text-muted);
}

.repo-tab.is-active .repo-tab__head {
  color: var(--text);
}

.repo-tab__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-tab__dirty {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  height: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: rgba(183, 110, 0, 0.12);
  color: var(--warning);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.repo-tab__meta {
  display: flex;
  align-items: center;
  gap: 3px;
  min-width: 0;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.4;
}

.repo-tab__branch {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-tab.is-active .repo-tab__branch {
  color: var(--text-muted);
}

.repo-tab__track {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.repo-bar__side {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  padding-top: 4px;
}

.mini {
  display: flex;
  justify-content: space-between;
  gap: 2px;
  width: var(--inspector-width, 380px);
  max-width: 100%;
  box-sizing: border-box;
  padding: 2px;
  border-radius: 4px;
}

.mini__week {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mini__cell {
  width: 5px;
  height: 5px;
  border-radius: 1.5px;
  background: var(--surface-hover);
}

.mini__cell.is-level-1 {
  background: var(--accent);
}

.mini__cell.is-level-2 {
  background: var(--accent);
}

.mini__cell.is-level-3 {
  background: var(--accent);
}

.mini__cell.is-level-4 {
  background: var(--accent);
}

.mini__cell.is-future {
  opacity: 0.35;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
}

.chip--warn {
  background: var(--danger-soft);
  color: var(--danger);
}

.chip--warn button {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--danger);
  font-family: inherit;
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.chip--warn button:disabled {
  opacity: 0.6;
  cursor: default;
}

/* ---------------------------------------------------------------- 主体 */

.versions__body {
  display: flex;
  flex: 1;
  gap: 0;
  min-height: 0;
}

.versions__splitter {
  position: relative;
  flex-shrink: 0;
  width: 12px;
  cursor: col-resize;
  touch-action: none;
}

.versions__splitter::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 5px;
  width: 1px;
  background: transparent;
  transition: background-color 120ms ease;
}

.versions__splitter:hover::after,
.versions__splitter:focus-visible::after,
body.is-resizing .versions__splitter::after {
  background: var(--accent);
}

.versions__splitter:focus-visible {
  outline: none;
}

.versions__changes {
  display: flex;
  flex: 1;
  min-width: 300px;
  min-height: 0;
}

.versions__changes :deep(.changes) {
  border-radius: 6px;
}

.inspector {
  display: flex;
  flex-direction: column;
  flex: 0 0 var(--inspector-width, 380px);
  width: var(--inspector-width, 380px);
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
}

.inspector__tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  padding: 6px 6px 0;
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
  scrollbar-width: none;
}

.inspector__tabs::-webkit-scrollbar {
  display: none;
}

.inspector__tab {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  height: 30px;
  padding: 0 9px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition: color 150ms ease;
}

.inspector__tab:hover {
  color: var(--text);
}

.inspector__tab.is-active {
  border-bottom-color: var(--solid-bg);
  color: var(--text);
  font-weight: 500;
}

.inspector__tab:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.inspector__count {
  display: inline-flex;
  align-items: center;
  height: 15px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--surface-hover);
  color: var(--text-subtle);
  font-size: 10px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.inspector__ops {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  margin-left: auto;
  padding-bottom: 4px;
}

.inspector__op {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.inspector__op:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.inspector__op:disabled {
  opacity: 0.35;
  cursor: default;
}

.inspector__op:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.is-spinning {
  animation: git-spin 800ms linear infinite;
}

@keyframes git-spin {
  to {
    transform: rotate(360deg);
  }
}

.inspector__body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.inspector__body > * {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.inspector__panel {
  display: flex;
  min-height: 0;
  padding: 12px;
  overflow: hidden;
}

.inspector__panel :deep(.panel) {
  padding: 0;
  border: none;
  border-radius: 0;
}

.inspector__body :deep(.ignore) {
  border: none;
  border-radius: 0;
}

/* ---------------------------------------------------------------- 占位 */

.versions__placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 1;
  min-height: 240px;
  color: var(--text-muted);
  font-size: 14px;
}

.versions__placeholder p {
  margin: 0;
}

/* ---------------------------------------------------------------- 响应式 */

@media (max-width: 920px) {
  .versions {
    overflow-y: auto;
  }

  .repo-bar {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .repo-bar__list {
    flex-basis: 100%;
  }

  .repo-bar__side {
    margin-left: auto;
  }

  .versions__body {
    flex-direction: column;
    gap: 12px;
    min-height: 0;
  }

  .versions__splitter {
    display: none;
  }

  .versions__changes {
    flex: none;
    height: 340px;
    min-width: 0;
  }

  .inspector {
    flex: none;
    width: 100%;
    height: 400px;
    min-width: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .repo-tab,
  .inspector__tab {
    transition: none;
  }
}
</style>
