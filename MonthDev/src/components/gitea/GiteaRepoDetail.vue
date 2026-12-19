<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Activity,
  ChevronLeft,
  Copy,
  Download,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  MoreVertical,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Settings,
  Tag,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-vue-next'
import GiteaCodeView from './GiteaCodeView.vue'
import GiteaCommitDialog from './GiteaCommitDialog.vue'
import GiteaIssueDialog from './GiteaIssueDialog.vue'
import GiteaMemberDialog from './GiteaMemberDialog.vue'
import GiteaPullDialog from './GiteaPullDialog.vue'
import UiButton from '../ui/UiButton.vue'
import UiAvatar from '../ui/UiAvatar.vue'
import UiCheckboxGroup from '../ui/UiCheckboxGroup.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiPagination from '../ui/UiPagination.vue'
import UiRichText from '../ui/UiRichText.vue'
import UiSearch from '../ui/UiSearch.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  cloneGiteaRepo,
  createGiteaBranch,
  createGiteaIssue,
  createGiteaPull,
  createGiteaRelease,
  deleteGiteaBranch,
  deleteGiteaRepo,
  fetchGiteaActionLogs,
  fetchGiteaAssignees,
  fetchGiteaRepo,
  giteaArchiveUrl,
  listGiteaActionJobs,
  listGiteaActionRuns,
  listGiteaBranches,
  listGiteaCommits,
  listGiteaCollaborators,
  listGiteaIssues,
  listGiteaPulls,
  listGiteaReleases,
  listGiteaTags,
  removeGiteaCollaborator,
  rerunGiteaAction,
  updateGiteaRepo,
  uploadGiteaRepoAvatar,
  type GiteaActionJob,
  type GiteaActionRun,
  type GiteaAssignee,
  type GiteaBranch,
  type GiteaCollaborator,
  type GiteaCommit,
  type GiteaIssue,
  type GiteaPull,
  type GiteaRelease,
  type GiteaRepo,
  type GiteaTag,
} from '../../api/gitea'
import { buildCommitGraph, laneX, orderCommitsByDate, segmentPath } from '../../utils/gitGraph'
import { formatRelativeTime } from '../../utils/time'
import { useToastStore } from '../../stores/toast'
import { useWorkspaceStore } from '../../stores/workspace'

const props = defineProps<{
  instance: string
  owner: string
  repo: string
}>()

const emit = defineEmits<{
  (event: 'deleted'): void
  (event: 'updated'): void
}>()

type TabKey =
  | 'code'
  | 'branches'
  | 'commits'
  | 'issues'
  | 'pulls'
  | 'releases'
  | 'members'
  | 'actions'

const tabs: Array<{ key: TabKey; label: string }> = [
  { key: 'code', label: '代码' },
  { key: 'branches', label: '分支' },
  { key: 'commits', label: '提交' },
  { key: 'issues', label: '议题' },
  { key: 'pulls', label: '合并请求' },
  { key: 'releases', label: '发布' },
  { key: 'members', label: '成员' },
  { key: 'actions', label: '流水线' },
]

const stateOptions = [
  { label: '进行中', value: 'open' },
  { label: '全部', value: 'all' },
  { label: '已关闭', value: 'closed' },
]

const toast = useToastStore()
const workspace = useWorkspaceStore()

const detail = ref<GiteaRepo | null>(null)
const tab = ref<TabKey>('code')
const loading = ref(false)
const error = ref('')

const branches = ref<GiteaBranch[]>([])
const commits = ref<GiteaCommit[]>([])
const issues = ref<GiteaIssue[]>([])
const pulls = ref<GiteaPull[]>([])
const releases = ref<GiteaRelease[]>([])

const members = ref<GiteaCollaborator[]>([])
const membersLoading = ref(false)
const memberDialogOpen = ref(false)
const memberRemoveOpen = ref(false)
const memberRemoveTarget = ref<GiteaCollaborator | null>(null)
const memberRemoving = ref(false)
/** 提交作者（小写）→ 提交数 + 最近提交时间，用于成员贡献量 */
const memberCommits = ref(new Map<string, { count: number; date: string }>())

const totals = ref<Record<string, number>>({})
/** 待处理数量（未关闭的议题/合并请求），用于标签页右上角徽标 */
const openCounts = ref<Record<string, number>>({})
const page = ref<Record<string, number>>({
  branches: 1,
  issues: 1,
  pulls: 1,
  releases: 1,
})
const pageSize = 10
/** 统计贡献量时最多翻的提交页数（每页 100 条） */
const MEMBER_COMMIT_PAGES = 3
const issueState = ref('open')
const pullState = ref('open')

// ------------------------------------------------------------ 提交泳道图

/** 泳道宽度与行高，行高需与 .repo-detail__row--commit 高度一致 */
const GRAPH_LANE_WIDTH = 14
const GRAPH_ROW_HEIGHT = 28
/** 单行最多展示的引用数量，超出折叠为 +n */
const MAX_ROW_REFS = 2
/** 单个分支最多抓取的提交数（Gitea 接口上限 100） */
const COMMIT_FETCH_LIMIT = 100
/** 逐分支拉取提交时的并发数 */
const COMMIT_BRANCH_BATCH = 8
/** 滚动到底部时每次追加渲染的行数 */
const COMMIT_RENDER_CHUNK = 60

const commitsLoading = ref(false)
/** 已渲染的行数，滚动到底部递增 */
const renderedCommits = ref(COMMIT_RENDER_CHUNK)

/** 全量提交（所有分支合并去重后按父子顺序排列） */
const commitGraph = computed(() => buildCommitGraph(commits.value))
const hasMoreCommits = computed(() => renderedCommits.value < commits.value.length)
const graphWidth = computed(() => commitGraph.value.columns * GRAPH_LANE_WIDTH)

const refBranches = ref<GiteaBranch[]>([])
const refTags = ref<GiteaTag[]>([])

/** head/tip：该分支顶端就在这条提交；branch：该提交在这条分支的历史上 */
interface CommitRefBadge {
  label: string
  kind: 'head' | 'tip' | 'branch' | 'tag'
}

/** 提交 sha → 归属分支（唯一）+ 指向该提交的 tag */
const refMap = computed(() => {
  const map = new Map<string, CommitRefBadge[]>()
  const push = (sha: string, badge: CommitRefBadge) => {
    if (!sha) return
    const list = map.get(sha) ?? []
    list.push(badge)
    map.set(sha, list)
  }
  const bySha = new Map(commits.value.map((commit) => [commit.sha, commit]))
  const defaultBranch = detail.value?.default_branch ?? ''
  const tipOf = new Map(refBranches.value.map((branch) => [branch.name, branch.sha]))
  const owner = new Map<string, string>()

  // 分支按「默认分支优先」依次认领提交，先到的占住，所以共同历史归默认分支
  const ordered = [...refBranches.value].sort((a, b) => {
    if (a.name === defaultBranch) return -1
    if (b.name === defaultBranch) return 1
    return a.name.localeCompare(b.name)
  })
  ordered.forEach((branch) => {
    const visited = new Set<string>()
    const queue = [branch.sha]
    while (queue.length) {
      const sha = queue.pop() ?? ''
      if (!sha || visited.has(sha)) continue
      visited.add(sha)
      const commit = bySha.get(sha)
      if (!commit) continue
      if (!owner.has(sha)) owner.set(sha, branch.name)
      ;(commit.parents ?? []).forEach((parent) => queue.push(parent))
    }
  })

  owner.forEach((name, sha) => {
    const kind: CommitRefBadge['kind'] =
      tipOf.get(name) === sha ? (name === defaultBranch ? 'head' : 'tip') : 'branch'
    push(sha, { label: name, kind })
  })
  refTags.value.forEach((tag) => push(tag.sha, { label: tag.name, kind: 'tag' }))

  const rank = { head: 0, tip: 1, branch: 2, tag: 3 }
  map.forEach((list) => list.sort((a, b) => rank[a.kind] - rank[b.kind]))
  return map
})

/** 行渲染数据：泳道 + 该提交的分支/tag 标记 */
const visibleRows = computed(() =>
  commitGraph.value.rows.slice(0, renderedCommits.value).map((row) => {
    const refs = refMap.value.get(row.commit.sha) ?? []
    return {
      ...row,
      badges: refs.slice(0, MAX_ROW_REFS),
      extraRefs: Math.max(0, refs.length - MAX_ROW_REFS),
      refsTitle: refs.map((item) => item.label).join('、'),
    }
  })
)

/** 滚动接近底部时追加渲染，不再分页请求 */
function onCommitScroll(event: Event) {
  if (!hasMoreCommits.value) return
  const target = event.target as HTMLElement
  if (target.scrollTop + target.clientHeight < target.scrollHeight - 200) return
  renderedCommits.value += COMMIT_RENDER_CHUNK
}

/** 头像取不到时直接隐藏，避免出现碎图标 */
function hideAvatar(event: Event) {
  ;(event.target as HTMLImageElement).style.display = 'none'
}

const commitOpen = ref(false)
const commitSha = ref('')
const issueOpen = ref(false)
const issueIndex = ref(0)
const pullOpen = ref(false)
const pullIndex = ref(0)

const issueEditorOpen = ref(false)
const createTitle = ref('')
const createBody = ref('')
const creating = ref(false)
const createAssignees = ref<string[]>([])
const assigneeOptions = ref<GiteaAssignee[]>([])
const assigneeOptionList = computed(() =>
  assigneeOptions.value.map((item) => ({ label: item.full_name || item.login, value: item.login })),
)

/** 打开新建 Issue 编辑页：重置表单并拉取可指派成员。 */
async function openIssueEditor() {
  createTitle.value = ''
  createBody.value = ''
  createAssignees.value = []
  issueEditorOpen.value = true
  assigneeOptions.value = await fetchGiteaAssignees(
    props.instance,
    props.owner,
    props.repo,
  ).catch(() => [])
}

function closeIssueEditor() {
  issueEditorOpen.value = false
}

const repoPath = computed(() => `${props.owner}/${props.repo}`)

// ------------------------------------------------------------ 拉取到本地项目

const cloneOpen = ref(false)
const cloneName = ref('')
const cloneBranch = ref('')
const cloneBranches = ref<GiteaBranch[]>([])
const cloneSaving = ref(false)
const cloneBranchOptions = computed(() =>
  cloneBranches.value.map((branch) => ({ label: branch.name, value: branch.name })),
)
const cloneReady = computed(() => Boolean(cloneName.value.trim()) && !cloneSaving.value)

/** 打开弹窗：项目名默认取仓库名，分支默认取当前浏览的分支。 */
async function openCloneDialog() {
  cloneName.value = props.repo
  cloneOpen.value = true
  cloneBranches.value = await listGiteaBranches(props.instance, props.owner, props.repo, {
    page: 1,
    pageSize: 100,
  })
    .then((result) => result.items)
    .catch(() => [])

  const names = cloneBranches.value.map((branch) => branch.name)
  const candidates = [filesRef.value?.currentRef ?? '', detail.value?.default_branch ?? '']
  cloneBranch.value = candidates.find((name) => name && names.includes(name)) ?? names[0] ?? ''
}

async function submitClone() {
  if (!cloneReady.value) return

  cloneSaving.value = true
  try {
    const project = await cloneGiteaRepo(props.instance, props.owner, props.repo, {
      name: cloneName.value.trim(),
      branch: cloneBranch.value,
    })
    toast.success(`已拉取到本地项目「${project.name}」`)
    cloneOpen.value = false
    void workspace.loadProjects()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    cloneSaving.value = false
  }
}

// ------------------------------------------------------------ 分支

const branchOpen = ref(false)
const branchName = ref('')
const branchFrom = ref('')
const branchSaving = ref(false)
const branchOptions = ref<Array<{ label: string; value: string }>>([])

const branchDeleteOpen = ref(false)
const branchDeleteTarget = ref('')
const branchDeleting = ref(false)

/** 分支页视图：概览按活跃/非活跃分组，其余按单一列表展示。 */
const branchView = ref<'overview' | 'active' | 'stale' | 'all'>('overview')
const branchViewOptions: Array<{ label: string; value: typeof branchView.value }> = [
  { label: '概览', value: 'overview' },
  { label: '活跃', value: 'active' },
  { label: '非活跃', value: 'stale' },
  { label: '全部', value: 'all' },
]
const branchQuery = ref('')
const branchMenu = ref('')
/** 概览模式下每组最多展示的条数。 */
const BRANCH_PREVIEW_LIMIT = 5
/** 最近提交超过该天数视为非活跃分支。 */
const BRANCH_ACTIVE_DAYS = 30

const filteredBranches = computed(() => {
  const keyword = branchQuery.value.trim().toLowerCase()
  if (!keyword) return branches.value
  return branches.value.filter((branch) => branch.name.toLowerCase().includes(keyword))
})

function isActiveBranch(branch: GiteaBranch): boolean {
  const updated = branch.date ? new Date(branch.date).getTime() : 0
  return Date.now() - updated < BRANCH_ACTIVE_DAYS * 24 * 60 * 60 * 1000
}

const activeBranches = computed(() => filteredBranches.value.filter(isActiveBranch))
const staleBranches = computed(() => filteredBranches.value.filter((item) => !isActiveBranch(item)))

/** 概览模式按活跃/非活跃拆两段，其余视图合成一段。 */
interface BranchSection {
  key: string
  title: string
  items: GiteaBranch[]
  moreLabel: string
  moreView: '' | 'active' | 'stale'
}

const branchSections = computed<BranchSection[]>(() => {
  if (branchView.value === 'overview') {
    const sections: BranchSection[] = [
      {
        key: 'active',
        title: '活跃分支',
        items: activeBranches.value.slice(0, BRANCH_PREVIEW_LIMIT),
        moreLabel: '查看更多活跃分支',
        moreView: activeBranches.value.length > BRANCH_PREVIEW_LIMIT ? 'active' : '',
      },
      {
        key: 'stale',
        title: '非活跃分支',
        items: staleBranches.value.slice(0, BRANCH_PREVIEW_LIMIT),
        moreLabel: '查看更多非活跃分支',
        moreView: staleBranches.value.length > BRANCH_PREVIEW_LIMIT ? 'stale' : '',
      },
    ]
    return sections.filter((section) => section.items.length)
  }

  const items =
    branchView.value === 'active'
      ? activeBranches.value
      : branchView.value === 'stale'
        ? staleBranches.value
        : filteredBranches.value
  return [{ key: 'flat', title: '', items, moreLabel: '', moreView: '' }]
})

// ------------------------------------------------------------ 新建 PR

const pullCreateOpen = ref(false)
const prTitle = ref('')
const prBody = ref('')
const prHead = ref('')
const prBase = ref('')
const prSaving = ref(false)

// ------------------------------------------------------------ 发布 Release

const releaseOpen = ref(false)
const releaseTag = ref('')
const releaseTarget = ref('')
const releaseName = ref('')
const releaseBody = ref('')
const releaseFlags = ref<string[]>([])
const releaseSaving = ref(false)
const tagOptions = ref<Array<{ label: string; value: string }>>([])

// ------------------------------------------------------------ 仓库设置

const settingsOpen = ref(false)
const settingsDesc = ref('')
const settingsWebsite = ref('')
const settingsDefaultBranch = ref('')
const settingsFlags = ref<string[]>([])
const settingsSaving = ref(false)

/** 分支下拉复用：一次取 100 条，够常规仓库使用。 */
async function loadBranchOptions() {
  const result = await listGiteaBranches(props.instance, props.owner, props.repo, { pageSize: 100 })
  branchOptions.value = result.items.map((item) => ({ label: item.name, value: item.name }))
  return branchOptions.value
}

async function openBranchDialog(source = '') {
  branchName.value = ''
  branchFrom.value = source || detail.value?.default_branch || ''
  branchOpen.value = true
  await loadBranchOptions().catch(() => [])
}

function toggleBranchMenu(name: string) {
  branchMenu.value = branchMenu.value === name ? '' : name
}

function closeBranchMenu() {
  branchMenu.value = ''
}

onMounted(() => document.addEventListener('click', closeBranchMenu))
onBeforeUnmount(() => document.removeEventListener('click', closeBranchMenu))

async function copyBranchName(name: string) {
  branchMenu.value = ''
  try {
    await navigator.clipboard.writeText(name)
    toast.success('已复制分支名')
  } catch {
    toast.error('复制失败，请手动选择复制')
  }
}

function branchArchiveUrl(name: string) {
  return giteaArchiveUrl(props.instance, props.owner, props.repo, name)
}

async function submitBranch() {
  const name = branchName.value.trim()
  if (!name || branchSaving.value) return

  branchSaving.value = true
  try {
    await createGiteaBranch(props.instance, props.owner, props.repo, name, branchFrom.value)
    toast.success('分支已创建')
    branchOpen.value = false
    page.value.branches = 1
    await loadBranches()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    branchSaving.value = false
  }
}

function askDeleteBranch(name: string) {
  branchMenu.value = ''
  branchDeleteTarget.value = name
  branchDeleteOpen.value = true
}

async function confirmDeleteBranch() {
  const name = branchDeleteTarget.value
  if (!name || branchDeleting.value) return

  branchDeleting.value = true
  try {
    await deleteGiteaBranch(props.instance, props.owner, props.repo, name)
    toast.success('分支已删除')
    branchDeleteOpen.value = false
    branchDeleteTarget.value = ''
    await loadBranches()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    branchDeleting.value = false
  }
}

// ------------------------------------------------------------ 新建 PR

async function openPullCreate() {
  prTitle.value = ''
  prBody.value = ''
  prBase.value = detail.value?.default_branch ?? ''
  prHead.value = ''
  pullCreateOpen.value = true
  const options = await loadBranchOptions().catch(() => [])
  prHead.value = options.find((item) => item.value !== prBase.value)?.value ?? ''
}

async function submitPull() {
  if (!prTitle.value.trim() || prSaving.value) return

  prSaving.value = true
  try {
    await createGiteaPull(props.instance, props.owner, props.repo, {
      title: prTitle.value,
      body: prBody.value,
      head: prHead.value,
      base: prBase.value,
    })
    toast.success('Pull Request 已创建')
    pullCreateOpen.value = false
    page.value.pulls = 1
    await loadPulls()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    prSaving.value = false
  }
}

// ------------------------------------------------------------ 发布 Release

async function openReleaseDialog() {
  releaseTag.value = ''
  releaseName.value = ''
  releaseBody.value = ''
  releaseFlags.value = []
  releaseTarget.value = detail.value?.default_branch ?? ''
  releaseOpen.value = true
  await loadBranchOptions().catch(() => [])
  const tags = await listGiteaTags(props.instance, props.owner, props.repo).catch(() => [])
  tagOptions.value = tags.map((item) => ({ label: item.name, value: item.name }))
}

async function submitRelease() {
  const tag = releaseTag.value.trim()
  if (!tag || releaseSaving.value) return

  releaseSaving.value = true
  try {
    await createGiteaRelease(props.instance, props.owner, props.repo, {
      tag,
      target: releaseTarget.value,
      name: releaseName.value,
      body: releaseBody.value,
      draft: releaseFlags.value.includes('draft'),
      prerelease: releaseFlags.value.includes('prerelease'),
    })
    toast.success('版本已发布')
    releaseOpen.value = false
    page.value.releases = 1
    await loadReleases()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    releaseSaving.value = false
  }
}

// ------------------------------------------------------------ 仓库 Logo

const avatarInput = ref<HTMLInputElement | null>(null)
const avatarSaving = ref(false)

function pickAvatar() {
  if (avatarSaving.value) return
  avatarInput.value?.click()
}

async function handleAvatarPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  avatarSaving.value = true
  try {
    await uploadGiteaRepoAvatar(props.instance, props.owner, props.repo, file)
    toast.success('仓库 Logo 已更新')
    await loadDetail()
    emit('updated')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    avatarSaving.value = false
  }
}

// ------------------------------------------------------------ 仓库设置

function openSettings() {
  if (!detail.value) return
  settingsDesc.value = detail.value.description ?? ''
  settingsWebsite.value = detail.value.website ?? ''
  settingsDefaultBranch.value = detail.value.default_branch ?? ''
  const flags: string[] = []
  if (detail.value.private) flags.push('private')
  if (detail.value.archived) flags.push('archived')
  settingsFlags.value = flags
  settingsOpen.value = true
  void loadBranchOptions().catch(() => [])
}

async function submitSettings() {
  if (settingsSaving.value) return

  settingsSaving.value = true
  try {
    await updateGiteaRepo(props.instance, props.owner, props.repo, {
      description: settingsDesc.value,
      website: settingsWebsite.value,
      default_branch: settingsDefaultBranch.value,
      private: settingsFlags.value.includes('private'),
      archived: settingsFlags.value.includes('archived'),
    })
    toast.success('仓库设置已保存')
    settingsOpen.value = false
    await loadDetail()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    settingsSaving.value = false
  }
}

/** 文件页提交后刷新仓库信息（提交数、更新时间）。 */
function onFilesChanged() {
  void loadDetail()
}

// ------------------------------------------------------------ Actions

const actionRuns = ref<GiteaActionRun[]>([])
const actionRunOpen = ref(false)
const actionRun = ref<GiteaActionRun | null>(null)
const actionJobs = ref<GiteaActionJob[]>([])
const actionJobsLoading = ref(false)
const actionLogOpen = ref(false)
const actionLog = ref('')
const actionLogLoading = ref(false)
const actionLogTitle = ref('')
const actionRerunId = ref(0)
const actionRerunOpen = ref(false)
const actionRerunBusy = ref(false)

async function loadActions() {
  try {
    actionRuns.value = await listGiteaActionRuns(props.instance, props.owner, props.repo)
  } catch (err) {
    actionRuns.value = []
    error.value = getErrorMessage(err)
  }
}

async function openActionRun(run: GiteaActionRun) {
  actionRun.value = run
  actionRunOpen.value = true
  actionJobs.value = []
  actionJobsLoading.value = true
  try {
    actionJobs.value = await listGiteaActionJobs(
      props.instance,
      props.owner,
      props.repo,
      run.id,
    )
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    actionJobsLoading.value = false
  }
}

async function openActionLog(job: GiteaActionJob) {
  actionLogTitle.value = job.name || `作业 #${job.id}`
  actionLog.value = ''
  actionLogOpen.value = true
  actionLogLoading.value = true
  try {
    const result = await fetchGiteaActionLogs(props.instance, props.owner, props.repo, job.id)
    actionLog.value = result.logs?.trim() || '（日志为空）'
  } catch (err) {
    actionLog.value = getErrorMessage(err)
  } finally {
    actionLogLoading.value = false
  }
}

function askRerun(run: GiteaActionRun) {
  actionRerunId.value = run.id
  actionRerunOpen.value = true
}

async function confirmRerun() {
  if (!actionRerunId.value || actionRerunBusy.value) return

  actionRerunBusy.value = true
  try {
    await rerunGiteaAction(props.instance, props.owner, props.repo, actionRerunId.value)
    toast.success('已触发重新运行')
    actionRerunOpen.value = false
    actionRunOpen.value = false
    await loadActions()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    actionRerunBusy.value = false
  }
}

// ------------------------------------------------------------ 删除仓库

const deleteRepoOpen = ref(false)
const deleteConfirmName = ref('')
const deletingRepo = ref(false)

function openDeleteRepo() {
  deleteConfirmName.value = ''
  deleteRepoOpen.value = true
}

async function confirmDeleteRepo() {
  if (deletingRepo.value || deleteConfirmName.value !== props.repo) return

  deletingRepo.value = true
  try {
    await deleteGiteaRepo(props.instance, props.owner, props.repo)
    toast.success('仓库已删除')
    deleteRepoOpen.value = false
    settingsOpen.value = false
    emit('deleted')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    deletingRepo.value = false
  }
}

function pageCountOf(key: string) {
  return Math.max(1, Math.ceil((totals.value[key] ?? 0) / pageSize))
}

async function loadDetail() {
  loading.value = true
  error.value = ''
  try {
    detail.value = await fetchGiteaRepo(props.instance, props.owner, props.repo)
  } catch (err) {
    detail.value = null
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function loadBranches() {
  const result = await listGiteaBranches(props.instance, props.owner, props.repo, {
    page: page.value.branches,
    pageSize,
  })
  branches.value = result.items
  totals.value = { ...totals.value, branches: result.total }
}

/**
 * 提交页：先取默认分支的提交，再补齐分支顶端还没出现的分支，
 * 合并去重后按父子顺序排列，前端滚动增量渲染。
 */
async function loadCommits() {
  commitsLoading.value = true
  try {
    const [branchPage, tags] = await Promise.all([
      listGiteaBranches(props.instance, props.owner, props.repo, { page: 1, pageSize: 100 }),
      listGiteaTags(props.instance, props.owner, props.repo),
    ])
    refBranches.value = branchPage.items
    refTags.value = tags

    const merged = new Map<string, GiteaCommit>()
    const collect = (items: GiteaCommit[]) => {
      items.forEach((commit) => {
        if (!merged.has(commit.sha)) merged.set(commit.sha, commit)
      })
    }

    const head = await listGiteaCommits(props.instance, props.owner, props.repo, {
      page: 1,
      pageSize: COMMIT_FETCH_LIMIT,
    })
    collect(head.items)

    // 分支顶端不在已取提交里的分支才需要单独拉，分批并发避免一次打太多请求
    const pending = branchPage.items.filter((branch) => branch.sha && !merged.has(branch.sha))
    for (let index = 0; index < pending.length; index += COMMIT_BRANCH_BATCH) {
      const batch = pending.slice(index, index + COMMIT_BRANCH_BATCH)
      const pages = await Promise.all(
        batch.map((branch) =>
          listGiteaCommits(props.instance, props.owner, props.repo, {
            page: 1,
            pageSize: COMMIT_FETCH_LIMIT,
            ref: branch.name,
          })
        )
      )
      pages.forEach((page) => collect(page.items))
    }

    commits.value = orderCommitsByDate([...merged.values()])
    renderedCommits.value = COMMIT_RENDER_CHUNK
  } finally {
    commitsLoading.value = false
  }
}

async function loadIssues() {
  const result = await listGiteaIssues(props.instance, props.owner, props.repo, {
    page: page.value.issues,
    pageSize,
    state: issueState.value,
  })
  issues.value = result.items
  totals.value = { ...totals.value, issues: result.total }
}

async function loadPulls() {
  const result = await listGiteaPulls(props.instance, props.owner, props.repo, {
    page: page.value.pulls,
    pageSize,
    state: pullState.value,
  })
  pulls.value = result.items
  totals.value = { ...totals.value, pulls: result.total }
}

/** 标签页徽标：只取未关闭的议题与合并请求总数，与列表分页、状态筛选互不影响。 */
async function loadOpenCounts() {
  const [issuePage, pullPage] = await Promise.all([
    listGiteaIssues(props.instance, props.owner, props.repo, {
      page: 1,
      pageSize: 1,
      state: 'open',
    }).catch(() => null),
    listGiteaPulls(props.instance, props.owner, props.repo, {
      page: 1,
      pageSize: 1,
      state: 'open',
    }).catch(() => null),
  ])
  openCounts.value = { issues: issuePage?.total ?? 0, pulls: pullPage?.total ?? 0 }
}

/** 标签页需要展示的徽标数字，非徽标页返回 0。 */
function badgeCount(key: TabKey) {
  if (key === 'issues') return openCounts.value.issues ?? 0
  if (key === 'pulls') return openCounts.value.pulls ?? 0
  return 0
}

function onIssueChanged() {
  void loadIssues()
  void loadOpenCounts()
}

function onPullChanged() {
  void loadPulls()
  void loadOpenCounts()
}

async function loadReleases() {
  const result = await listGiteaReleases(props.instance, props.owner, props.repo, {
    page: page.value.releases,
    pageSize,
  })
  releases.value = result.items
  totals.value = { ...totals.value, releases: result.total }
}

/** 成员页：取仓库协作者（含权限），再按最近若干页提交汇总各自的贡献量。 */
async function loadMembers() {
  membersLoading.value = true
  try {
    const list = await listGiteaCollaborators(props.instance, props.owner, props.repo)
    const owner = detail.value?.owner ?? ''
    const ownerListed = list.some((item) => item.login.toLowerCase() === owner.toLowerCase())
    members.value =
      !owner || ownerListed
        ? list
        : [
            {
              login: owner,
              full_name: '',
              avatar_url: detail.value?.avatar_url ?? '',
              permission: 'owner',
            },
            ...list,
          ]

    const stats = new Map<string, { count: number; date: string }>()
    for (let index = 1; index <= MEMBER_COMMIT_PAGES; index += 1) {
      const result = await listGiteaCommits(props.instance, props.owner, props.repo, {
        page: index,
        pageSize: 100,
      })
      result.items.forEach((commit) => {
        const key = commit.author.trim().toLowerCase()
        if (!key) return
        const entry = stats.get(key) ?? { count: 0, date: '' }
        entry.count += 1
        if (commit.date > entry.date) entry.date = commit.date
        stats.set(key, entry)
      })
      if (result.items.length < 100) break
    }
    memberCommits.value = stats
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    membersLoading.value = false
  }
}

/** 统计区间内的总提交次数与贡献人数（按提交作者去重） */
const memberTotal = computed(() => {
  let commits = 0
  memberCommits.value.forEach((entry) => {
    commits += entry.count
  })
  return { commits, contributors: memberCommits.value.size }
})

/** 成员行：按登录名或姓名匹配提交作者，占比为该作者提交数占统计总量的比例。 */
const memberRows = computed(() => {
  const stats = memberCommits.value
  const total = memberTotal.value.commits
  return members.value
    .map((member) => {
      const name = member.full_name.trim().toLowerCase()
      const entry = stats.get(member.login.toLowerCase()) ?? (name ? stats.get(name) : undefined)
      const count = entry?.count ?? 0
      return {
        ...member,
        count,
        date: entry?.date ?? '',
        percent: total ? Math.round((count / total) * 100) : 0,
      }
    })
    .sort((a, b) => b.count - a.count || a.login.localeCompare(b.login))
})

const permissionLabels: Record<string, string> = {
  owner: '所有者',
  admin: '管理员',
  write: '写入',
  read: '只读',
}

function permissionLabel(value: string): string {
  return permissionLabels[value] ?? '—'
}

/** 仓库所有者不算协作者，不能移除。 */
function canRemoveMember(member: GiteaCollaborator): boolean {
  const owner = (detail.value?.owner ?? '').toLowerCase()
  return member.permission !== 'owner' && member.login.toLowerCase() !== owner
}

function askRemoveMember(member: GiteaCollaborator): void {
  memberRemoveTarget.value = member
  memberRemoveOpen.value = true
}

async function confirmRemoveMember(): Promise<void> {
  const target = memberRemoveTarget.value
  if (!target || memberRemoving.value) return
  memberRemoving.value = true
  try {
    await removeGiteaCollaborator(props.instance, props.owner, props.repo, target.login)
    toast.success(`已移除成员 ${target.login}`)
    memberRemoveOpen.value = false
    memberRemoveTarget.value = null
    await loadMembers()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    memberRemoving.value = false
  }
}

async function loadTab(key: TabKey) {
  try {
    if (key === 'branches') await loadBranches()
    else if (key === 'commits') await loadCommits()
    else if (key === 'issues') await loadIssues()
    else if (key === 'pulls') await loadPulls()
    else if (key === 'releases') await loadReleases()
    else if (key === 'members') await loadMembers()
    else if (key === 'actions') await loadActions()
  } catch (err) {
    error.value = getErrorMessage(err)
  }
}

function selectTab(key: TabKey) {
  tab.value = key
  void loadTab(key)
}

function openCommit(sha: string) {
  commitSha.value = sha
  commitOpen.value = true
}

function openIssue(issue: GiteaIssue) {
  issueIndex.value = issue.number
  issueOpen.value = true
}

function openPull(pull: GiteaPull) {
  pullIndex.value = pull.number
  pullOpen.value = true
}

function showFileFromCommit(path: string) {
  commitOpen.value = false
  tab.value = 'code'
  filesRef.value?.openPath?.(path)
}

const filesRef = ref<InstanceType<typeof GiteaCodeView> | null>(null)

async function submitCreate() {
  if (!createTitle.value.trim() || creating.value) return
  creating.value = true
  try {
    await createGiteaIssue(
      props.instance,
      props.owner,
      props.repo,
      createTitle.value,
      createBody.value,
      createAssignees.value,
    )
    toast.success('Issue 已创建')
    issueEditorOpen.value = false
    createTitle.value = ''
    createBody.value = ''
    createAssignees.value = []
    page.value.issues = 1
    await loadIssues()
    void loadOpenCounts()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    creating.value = false
  }
}

async function refreshCurrent() {
  await loadDetail()
  void loadOpenCounts()
  if (tab.value !== 'code') await loadTab(tab.value)
  else filesRef.value?.reload?.()
}

function reset() {
  detail.value = null
  error.value = ''
  tab.value = 'code'
  branches.value = []
  commits.value = []
  refBranches.value = []
  refTags.value = []
  renderedCommits.value = COMMIT_RENDER_CHUNK
  issues.value = []
  pulls.value = []
  releases.value = []
  members.value = []
  memberCommits.value = new Map()
  actionRuns.value = []
  openCounts.value = {}
  page.value = { branches: 1, issues: 1, pulls: 1, releases: 1 }
  branchView.value = 'overview'
  branchQuery.value = ''
  branchMenu.value = ''
  issueEditorOpen.value = false
  void loadDetail()
  void loadOpenCounts()
}

watch(
  () => [props.instance, props.owner, props.repo] as const,
  () => reset(),
  { immediate: true },
)

watch(issueState, () => {
  page.value.issues = 1
  void loadIssues()
})

watch(pullState, () => {
  page.value.pulls = 1
  void loadPulls()
})
</script>

<template>
  <section class="repo-detail">
    <header class="repo-detail__head">
      <div class="repo-detail__title">
        <button
          type="button"
          class="repo-detail__repo-logo"
          title="更换仓库 Logo"
          :disabled="avatarSaving"
          @click="pickAvatar"
        >
          <UiAvatar :src="detail?.avatar_url" :name="props.repo" :size="26" />
        </button>
        <input
          ref="avatarInput"
          class="repo-detail__avatar-file"
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          tabindex="-1"
          @change="handleAvatarPicked"
        />
        <span class="repo-detail__name">{{ repoPath }}</span>
        <a
          v-if="detail?.html_url"
          class="repo-detail__link"
          :href="detail.html_url"
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLink :size="12" />
        </a>
      </div>
      <button
        type="button"
        class="repo-detail__download"
        title="拉取到本地并创建项目"
        @click="openCloneDialog"
      >
        <Download :size="13" />
      </button>
      <button
        type="button"
        class="repo-detail__settings"
        title="仓库设置"
        @click="openSettings"
      >
        <Settings :size="13" />
      </button>
      <button type="button" class="repo-detail__refresh" title="刷新" @click="refreshCurrent">
        <RefreshCw :size="13" />
      </button>
    </header>

    <nav class="repo-detail__tabs">
      <button
        v-for="item in tabs"
        :key="item.key"
        type="button"
        class="repo-detail__tab"
        :class="{ 'is-active': tab === item.key, 'has-badge': badgeCount(item.key) > 0 }"
        @click="selectTab(item.key)"
      >
        {{ item.label }}
        <span v-if="badgeCount(item.key)" class="repo-detail__tab-badge">
          {{ badgeCount(item.key) }}
        </span>
      </button>
    </nav>

    <p v-if="error" class="repo-detail__error">{{ error }}</p>

    <div class="repo-detail__body" :class="{ 'is-files': tab === 'code' }">
      <p v-if="loading && !detail" class="repo-detail__state">加载中…</p>

      <GiteaCodeView
        v-else-if="tab === 'code'"
        ref="filesRef"
        :instance="instance"
        :owner="owner"
        :repo="repo"
        @changed="onFilesChanged"
        @open-history="selectTab('commits')"
      />

      <template v-else-if="tab === 'branches'">
        <div class="repo-detail__filter">
          <div class="repo-detail__switch" role="group" aria-label="分支视图">
            <button
              v-for="option in branchViewOptions"
              :key="option.value"
              type="button"
              class="repo-detail__switch-item"
              :class="{ 'is-active': branchView === option.value }"
              @click="branchView = option.value"
            >
              {{ option.label }}
            </button>
          </div>
          <span class="repo-detail__filter-spacer" />
          <UiButton variant="secondary" size="sm" @click="openBranchDialog()">
            <Plus :size="13" />
            新建分支
          </UiButton>
        </div>

        <UiSearch v-model="branchQuery" placeholder="按分支名称筛选" class="repo-detail__search" />

        <div class="repo-detail__list">
          <p v-if="!filteredBranches.length" class="repo-detail__state">没有分支</p>

          <section
            v-for="section in branchSections"
            :key="section.key"
            class="repo-detail__group"
            :class="{ 'is-flat': !section.title }"
          >
            <header v-if="section.title" class="repo-detail__group-head">
              {{ section.title }}
              <span class="repo-detail__group-count">{{ section.items.length }}</span>
            </header>
            <div class="repo-detail__branch-list">
              <div v-for="branch in section.items" :key="branch.name" class="repo-detail__branch">
                <div class="repo-detail__branch-main">
                  <span class="repo-detail__branch-label">
                    <span class="repo-detail__branch-name">{{ branch.name }}</span>
                    <button
                      type="button"
                      class="repo-detail__branch-copy"
                      title="复制分支名"
                      @click="copyBranchName(branch.name)"
                    >
                      <Copy :size="11" />
                    </button>
                    <span v-if="branch.name === detail?.default_branch" class="repo-detail__badge">
                      默认
                    </span>
                    <span v-if="branch.protected" class="repo-detail__badge">受保护</span>
                  </span>
                  <span class="repo-detail__branch-commit">
                    <span class="repo-detail__sha">{{ branch.sha.slice(0, 7) }}</span>
                    <span class="repo-detail__branch-msg">{{ branch.message }}</span>
                  </span>
                  <span class="repo-detail__branch-time">{{ formatRelativeTime(branch.date) }}</span>
                </div>
                <div class="repo-detail__branch-actions">
                  <UiButton variant="secondary" size="sm" @click="openBranchDialog(branch.name)">
                    <GitBranch :size="12" />
                    新增
                  </UiButton>
                  <a
                    class="repo-detail__icon-btn"
                    title="下载分支源码"
                    :href="branchArchiveUrl(branch.name)"
                  >
                    <Download :size="13" />
                  </a>
                  <div class="repo-detail__menu">
                    <button
                      type="button"
                      class="repo-detail__icon-btn"
                      title="更多操作"
                      @click.stop="toggleBranchMenu(branch.name)"
                    >
                      <MoreVertical :size="13" />
                    </button>
                    <div v-if="branchMenu === branch.name" class="repo-detail__pop">
                      <button
                        type="button"
                        class="repo-detail__pop-item"
                        @click="copyBranchName(branch.name)"
                      >
                        <Copy :size="12" />
                        复制分支名
                      </button>
                      <button
                        v-if="branch.name !== detail?.default_branch"
                        type="button"
                        class="repo-detail__pop-item is-danger"
                        @click="askDeleteBranch(branch.name)"
                      >
                        <Trash2 :size="12" />
                        删除分支
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <button
              v-if="section.moreView"
              type="button"
              class="repo-detail__group-more"
              @click="branchView = section.moreView"
            >
              {{ section.moreLabel }}
            </button>
          </section>
        </div>

        <div v-if="branchView !== 'overview'" class="repo-detail__pager">
          <UiPagination
            v-model="page.branches"
            :total="pageCountOf('branches')"
            @update:model-value="loadBranches"
          />
        </div>
      </template>

      <template v-else-if="tab === 'commits'">
        <p v-if="commitsLoading" class="repo-detail__state">加载中…</p>
        <p v-else-if="!commits.length" class="repo-detail__state">没有提交</p>
        <div v-else class="repo-detail__list" @scroll.passive="onCommitScroll">
          <button
            v-for="row in visibleRows"
            :key="row.commit.sha"
            type="button"
            class="repo-detail__row repo-detail__row--commit"
            @click="openCommit(row.commit.sha)"
          >
            <svg
              class="repo-detail__graph"
              :width="graphWidth"
              :height="GRAPH_ROW_HEIGHT"
              :viewBox="`0 0 ${graphWidth} ${GRAPH_ROW_HEIGHT}`"
              aria-hidden="true"
            >
              <path
                v-for="(segment, index) in row.segments"
                :key="index"
                :d="segmentPath(segment, GRAPH_ROW_HEIGHT, GRAPH_LANE_WIDTH)"
                :stroke="segment.color"
                fill="none"
              />
              <circle
                class="repo-detail__graph-node"
                :cx="laneX(row.node.column, GRAPH_LANE_WIDTH)"
                :cy="GRAPH_ROW_HEIGHT / 2"
                :r="3.5"
                :fill="row.node.color"
              />
            </svg>
            <span class="repo-detail__sha">{{ row.commit.sha.slice(0, 7) }}</span>
            <span class="repo-detail__row-main">{{ row.commit.message }}</span>
            <span class="repo-detail__row-side">
              <img
                v-if="row.commit.avatar_url"
                class="repo-detail__avatar"
                :src="row.commit.avatar_url"
                alt=""
                @error="hideAvatar"
              />
              {{ row.commit.author }} · {{ formatRelativeTime(row.commit.date) }}
            </span>
            <span class="repo-detail__refs" :title="row.refsTitle">
              <span
                v-for="badge in row.badges"
                :key="badge.label"
                class="repo-detail__ref"
                :class="`is-${badge.kind}`"
              >
                <Tag v-if="badge.kind === 'tag'" :size="10" />
                <GitBranch v-else :size="10" />
                <span class="repo-detail__ref-text">{{ badge.label }}</span>
              </span>
              <span v-if="row.extraRefs > 0" class="repo-detail__ref is-more">
                +{{ row.extraRefs }}
              </span>
            </span>
          </button>
        </div>
      </template>

      <template v-else-if="tab === 'issues'">
        <div v-if="issueEditorOpen" class="repo-detail__editor">
          <div class="repo-detail__editor-head">
            <button type="button" class="repo-detail__back" @click="closeIssueEditor">
              <ChevronLeft :size="14" />
              返回
            </button>
            <span class="repo-detail__editor-title">新建 Issue</span>
            <span class="repo-detail__filter-spacer" />
            <UiButton
              variant="primary"
              size="sm"
              :loading="creating"
              :disabled="!createTitle.trim()"
              @click="submitCreate"
            >
              创建
            </UiButton>
          </div>
          <div class="repo-detail__editor-main">
            <UiInput v-model="createTitle" placeholder="简要描述问题" />
            <div v-if="assigneeOptionList.length" class="repo-detail__field">
              <span>指派</span>
              <UiCheckboxGroup v-model="createAssignees" :options="assigneeOptionList" />
            </div>
            <UiRichText
              v-model="createBody"
              class="repo-detail__editor-input"
              placeholder="补充复现步骤、期望结果等"
            />
          </div>
        </div>

        <template v-else>
          <div class="repo-detail__filter">
            <div class="repo-detail__switch" role="group" aria-label="议题状态">
              <button
                v-for="option in stateOptions"
                :key="option.value"
                type="button"
                class="repo-detail__switch-item"
                :class="{ 'is-active': issueState === option.value }"
                @click="issueState = option.value"
              >
                {{ option.label }}
              </button>
            </div>
            <span class="repo-detail__filter-spacer" />
            <UiButton variant="secondary" size="sm" @click="openIssueEditor">
              <Plus :size="13" />
              新建 Issue
            </UiButton>
          </div>
          <div class="repo-detail__list">
            <p v-if="!issues.length" class="repo-detail__state">没有 Issue</p>
            <template v-else>
              <button
                v-for="issue in issues"
                :key="issue.number"
                type="button"
                class="repo-detail__row"
                @click="openIssue(issue)"
              >
                <span class="repo-detail__number">#{{ issue.number }}</span>
                <span class="repo-detail__row-main">{{ issue.title }}</span>
                <span v-for="label in issue.labels" :key="label.name" class="repo-detail__label">
                  {{ label.name }}
                </span>
                <span class="repo-detail__row-side">{{ formatRelativeTime(issue.updated_at) }}</span>
              </button>
            </template>
          </div>
          <div class="repo-detail__pager">
            <UiPagination
              v-model="page.issues"
              :total="pageCountOf('issues')"
              @update:model-value="loadIssues"
            />
          </div>
        </template>
      </template>

      <template v-else-if="tab === 'pulls'">
        <div class="repo-detail__filter">
          <div class="repo-detail__switch" role="group" aria-label="合并请求状态">
            <button
              v-for="option in stateOptions"
              :key="option.value"
              type="button"
              class="repo-detail__switch-item"
              :class="{ 'is-active': pullState === option.value }"
              @click="pullState = option.value"
            >
              {{ option.label }}
            </button>
          </div>
          <span class="repo-detail__filter-spacer" />
          <UiButton variant="secondary" size="sm" @click="openPullCreate">
            <Plus :size="13" />
            新建 PR
          </UiButton>
        </div>
        <div class="repo-detail__list">
          <p v-if="!pulls.length" class="repo-detail__state">没有 Pull Request</p>
          <template v-else>
            <button
              v-for="pull in pulls"
              :key="pull.number"
              type="button"
              class="repo-detail__row"
              @click="openPull(pull)"
            >
              <GitPullRequest :size="12" class="repo-detail__icon" />
              <span class="repo-detail__number">#{{ pull.number }}</span>
              <span class="repo-detail__row-main">{{ pull.title }}</span>
              <span class="repo-detail__row-side">{{ formatRelativeTime(pull.updated_at) }}</span>
            </button>
          </template>
        </div>
        <div class="repo-detail__pager">
          <UiPagination
            v-model="page.pulls"
            :total="pageCountOf('pulls')"
            @update:model-value="loadPulls"
          />
        </div>
      </template>

      <template v-else-if="tab === 'members'">
        <div class="repo-detail__filter repo-detail__filter--members">
          <div class="repo-detail__stats">
            <div class="repo-detail__stat">
              <span class="repo-detail__stat-value">{{ memberTotal.contributors }}</span>
              <span class="repo-detail__stat-label">贡献成员</span>
            </div>
            <span class="repo-detail__stat-divider" />
            <div class="repo-detail__stat">
              <span class="repo-detail__stat-value">{{ memberTotal.commits }}</span>
              <span class="repo-detail__stat-label">总提交次数</span>
            </div>
          </div>
          <span class="repo-detail__filter-spacer" />
          <UiButton variant="primary" size="sm" @click="memberDialogOpen = true">
            <UserPlus :size="13" />
            添加成员
          </UiButton>
          <UiButton variant="secondary" size="sm" :loading="membersLoading" @click="loadMembers">
            <RefreshCw :size="13" />
            刷新
          </UiButton>
        </div>
        <div class="repo-detail__list">
          <p v-if="membersLoading && !memberRows.length" class="repo-detail__state">加载中…</p>
          <p v-else-if="!memberRows.length" class="repo-detail__state">没有成员</p>
          <div v-else class="repo-detail__member-table">
            <div class="repo-detail__member-head">
              <span class="repo-detail__member-rank">#</span>
              <span class="repo-detail__member-person">成员</span>
              <span class="repo-detail__member-permission">权限</span>
              <span class="repo-detail__member-share">贡献占比</span>
              <span class="repo-detail__member-count">提交</span>
              <span class="repo-detail__member-date">最近提交</span>
              <span class="repo-detail__member-action"></span>
            </div>
            <div
              v-for="(member, index) in memberRows"
              :key="member.login"
              class="repo-detail__member-row"
            >
              <span
                class="repo-detail__member-rank"
                :class="{ 'is-top': index < 3 && member.count > 0 }"
              >
                {{ index + 1 }}
              </span>
              <span class="repo-detail__member-person">
                <img
                  v-if="member.avatar_url"
                  class="repo-detail__member-avatar"
                  :src="member.avatar_url"
                  alt=""
                  @error="hideAvatar"
                />
                <span v-else class="repo-detail__member-avatar is-empty">
                  <Users :size="11" />
                </span>
                <span class="repo-detail__member-name">
                  {{ member.full_name || member.login }}
                </span>
                <span class="repo-detail__member-login">@{{ member.login }}</span>
              </span>
              <span class="repo-detail__member-permission" :class="`is-${member.permission}`">
                {{ permissionLabel(member.permission) }}
              </span>
              <span class="repo-detail__member-share">
                <span class="repo-detail__member-track">
                  <span
                    class="repo-detail__member-fill"
                    :style="{ width: `${member.count ? Math.max(member.percent, 2) : 0}%` }"
                  />
                </span>
                <span class="repo-detail__member-percent">{{ member.percent }}%</span>
              </span>
              <span class="repo-detail__member-count">{{ member.count }}</span>
              <span class="repo-detail__member-date">
                {{ member.date ? formatRelativeTime(member.date) : '—' }}
              </span>
              <span class="repo-detail__member-action">
                <button
                  v-if="canRemoveMember(member)"
                  type="button"
                  class="repo-detail__member-remove"
                  title="移除成员"
                  @click="askRemoveMember(member)"
                >
                  <Trash2 :size="12" />
                </button>
              </span>
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="tab === 'actions'">
        <div class="repo-detail__filter">
          <UiButton variant="secondary" size="sm" @click="loadActions">
            <RefreshCw :size="13" />
            刷新
          </UiButton>
        </div>
        <div class="repo-detail__list">
          <p v-if="!actionRuns.length" class="repo-detail__state">
            没有运行记录，或该实例未启用 Actions
          </p>
          <template v-else>
            <div
              v-for="run in actionRuns"
              :key="run.id"
              class="repo-detail__row"
              @click="openActionRun(run)"
            >
              <Activity :size="12" class="repo-detail__icon" />
              <span class="repo-detail__number">#{{ run.id }}</span>
              <span class="repo-detail__row-main">{{ run.title || run.workflow }}</span>
              <span class="repo-detail__label">
                {{ run.status }}{{ run.conclusion ? ` / ${run.conclusion}` : '' }}
              </span>
              <span class="repo-detail__row-meta">{{ run.head_branch }}</span>
              <span class="repo-detail__row-side">{{ formatRelativeTime(run.started_at) }}</span>
              <button
                type="button"
                class="repo-detail__row-action"
                title="重新运行"
                @click.stop="askRerun(run)"
              >
                <RotateCcw :size="12" />
              </button>
            </div>
          </template>
        </div>
      </template>

      <template v-else-if="tab === 'releases'">
        <div class="repo-detail__filter">
          <span class="repo-detail__summary">
            共 {{ totals.releases ?? 0 }} 个版本
          </span>
          <span class="repo-detail__filter-spacer" />
          <UiButton variant="secondary" size="sm" @click="openReleaseDialog">
            <Rocket :size="13" />
            发布版本
          </UiButton>
        </div>
        <div class="repo-detail__list">
          <p v-if="!releases.length" class="repo-detail__state">没有发布版本</p>
          <template v-else>
            <a
              v-for="release in releases"
              :key="release.id"
              class="repo-detail__release"
              :href="release.html_url"
              target="_blank"
              rel="noopener noreferrer"
            >
              <div class="repo-detail__release-head">
                <Tag :size="13" class="repo-detail__icon" />
                <span class="repo-detail__release-name">{{ release.name || release.tag }}</span>
                <span v-if="release.draft" class="repo-detail__label">草稿</span>
                <span v-if="release.prerelease" class="repo-detail__label">预发布</span>
                <span class="repo-detail__release-tag">{{ release.tag }}</span>
              </div>
              <p v-if="release.body" class="repo-detail__release-body">{{ release.body }}</p>
              <div class="repo-detail__release-meta">
                <span v-if="release.author">{{ release.author }}</span>
                <span>{{ formatRelativeTime(release.created_at) }}</span>
                <ExternalLink :size="11" />
              </div>
            </a>
          </template>
        </div>
        <div class="repo-detail__pager">
          <UiPagination
            v-model="page.releases"
            :total="pageCountOf('releases')"
            @update:model-value="loadReleases"
          />
        </div>
      </template>
    </div>

    <GiteaCommitDialog
      v-model:visible="commitOpen"
      :instance="instance"
      :owner="owner"
      :repo="repo"
      :sha="commitSha"
      @select-file="showFileFromCommit"
    />

    <GiteaMemberDialog
      v-model:visible="memberDialogOpen"
      :instance="instance"
      :owner="owner"
      :repo="repo"
      @changed="loadMembers"
    />

    <UiDialog v-model:visible="memberRemoveOpen" title="移除成员" :icon="Trash2" :width="420">
      <p class="repo-detail__hint">
        确认将
        <strong>{{ memberRemoveTarget?.login }}</strong>
        从仓库成员中移除？该用户将失去对这个仓库的访问权限。
      </p>
      <template #actions>
        <UiButton variant="secondary" @click="memberRemoveOpen = false">取消</UiButton>
        <UiButton variant="danger" :loading="memberRemoving" @click="confirmRemoveMember">
          确认移除
        </UiButton>
      </template>
    </UiDialog>

    <GiteaIssueDialog
      v-model:visible="issueOpen"
      :instance="instance"
      :owner="owner"
      :repo="repo"
      :index="issueIndex"
      @changed="onIssueChanged"
    />

    <GiteaPullDialog
      v-model:visible="pullOpen"
      :instance="instance"
      :owner="owner"
      :repo="repo"
      :index="pullIndex"
      @changed="onPullChanged"
    />

    <UiDialog v-model:visible="branchOpen" title="新建分支" :icon="GitBranch" :width="480">
      <div class="repo-detail__form">
        <label class="repo-detail__field">
          <span>分支名</span>
          <UiInput v-model="branchName" placeholder="例如 feature/login" />
        </label>
        <label class="repo-detail__field">
          <span>基于分支</span>
          <UiSelect v-model="branchFrom" :options="branchOptions" placeholder="使用默认分支" />
        </label>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="branchOpen = false">取消</UiButton>
        <UiButton
          variant="primary"
          :loading="branchSaving"
          :disabled="!branchName.trim()"
          @click="submitBranch"
        >
          创建
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="cloneOpen" title="拉取到本地项目" :icon="Download" :width="420">
      <div class="repo-detail__form">
        <label class="repo-detail__field">
          <span>项目名称</span>
          <UiInput v-model="cloneName" placeholder="本地项目名称" :disabled="cloneSaving" />
        </label>
        <label class="repo-detail__field">
          <span>分支</span>
          <UiSelect
            v-model="cloneBranch"
            :options="cloneBranchOptions"
            placeholder="选择分支"
            :disabled="cloneSaving"
          />
        </label>
      </div>
      <template #actions>
        <UiButton variant="secondary" :disabled="cloneSaving" @click="cloneOpen = false">
          取消
        </UiButton>
        <UiButton
          variant="primary"
          :loading="cloneSaving"
          :disabled="!cloneReady"
          @click="submitClone"
        >
          拉取
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="branchDeleteOpen" title="删除分支" :icon="Trash2" :width="460">
      <p class="repo-detail__hint">
        确认删除分支 <strong>{{ branchDeleteTarget }}</strong>？删除后无法恢复。
      </p>
      <template #actions>
        <UiButton variant="secondary" @click="branchDeleteOpen = false">取消</UiButton>
        <UiButton variant="danger" :loading="branchDeleting" @click="confirmDeleteBranch">
          确认删除
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="pullCreateOpen" title="新建 Pull Request" :icon="GitPullRequest" :width="620">
      <div class="repo-detail__form">
        <label class="repo-detail__field">
          <span>标题</span>
          <UiInput v-model="prTitle" placeholder="简要描述这次改动" />
        </label>
        <div class="repo-detail__pair">
          <label class="repo-detail__field">
            <span>源分支</span>
            <UiSelect v-model="prHead" :options="branchOptions" placeholder="选择源分支" />
          </label>
          <label class="repo-detail__field">
            <span>目标分支</span>
            <UiSelect v-model="prBase" :options="branchOptions" placeholder="选择目标分支" />
          </label>
        </div>
        <label class="repo-detail__field">
          <span>描述</span>
          <UiTextarea v-model="prBody" :rows="6" placeholder="补充改动说明" />
        </label>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="pullCreateOpen = false">取消</UiButton>
        <UiButton
          variant="primary"
          :loading="prSaving"
          :disabled="!prTitle.trim() || !prHead || !prBase"
          @click="submitPull"
        >
          创建
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="releaseOpen" title="发布版本" :icon="Rocket" :width="620">
      <div class="repo-detail__form">
        <div class="repo-detail__pair">
          <label class="repo-detail__field">
            <span>标签名</span>
            <UiInput v-model="releaseTag" placeholder="例如 v1.0.0" />
          </label>
          <label class="repo-detail__field">
            <span>目标分支</span>
            <UiSelect v-model="releaseTarget" :options="branchOptions" placeholder="默认分支" />
          </label>
        </div>
        <div v-if="tagOptions.length" class="repo-detail__chips">
          <span>已有标签</span>
          <button
            v-for="item in tagOptions.slice(0, 8)"
            :key="item.value"
            type="button"
            class="repo-detail__chip"
            @click="releaseTag = item.value"
          >
            {{ item.label }}
          </button>
        </div>
        <label class="repo-detail__field">
          <span>标题</span>
          <UiInput v-model="releaseName" placeholder="留空使用标签名" />
        </label>
        <label class="repo-detail__field">
          <span>说明</span>
          <UiTextarea v-model="releaseBody" :rows="6" placeholder="版本更新内容" />
        </label>
        <UiCheckboxGroup
          v-model="releaseFlags"
          :options="[
            { label: '预发布', value: 'prerelease' },
            { label: '存为草稿', value: 'draft' },
          ]"
        />
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="releaseOpen = false">取消</UiButton>
        <UiButton
          variant="primary"
          :loading="releaseSaving"
          :disabled="!releaseTag.trim()"
          @click="submitRelease"
        >
          发布
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="settingsOpen" title="仓库设置" :icon="Settings" :width="560">
      <div class="repo-detail__form">
        <label class="repo-detail__field">
          <span>描述</span>
          <UiTextarea v-model="settingsDesc" :rows="3" placeholder="仓库简介" />
        </label>
        <label class="repo-detail__field">
          <span>网站</span>
          <UiInput v-model="settingsWebsite" placeholder="https://" />
        </label>
        <label class="repo-detail__field">
          <span>默认分支</span>
          <UiSelect
            v-model="settingsDefaultBranch"
            :options="branchOptions"
            placeholder="选择默认分支"
          />
        </label>
        <UiCheckboxGroup
          v-model="settingsFlags"
          :options="[
            { label: '私有仓库', value: 'private' },
            { label: '归档（只读）', value: 'archived' },
          ]"
        />
        <div class="repo-detail__danger">
          <div>
            <p class="repo-detail__danger-title">删除仓库</p>
            <p class="repo-detail__danger-desc">仓库、代码与 Issue 会一并删除，无法恢复。</p>
          </div>
          <UiButton variant="danger" size="sm" @click="openDeleteRepo">删除仓库</UiButton>
        </div>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="settingsOpen = false">取消</UiButton>
        <UiButton variant="primary" :loading="settingsSaving" @click="submitSettings">
          保存
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog
      v-model:visible="actionRunOpen"
      :title="actionRun ? `运行 #${actionRun.id}` : '运行详情'"
      :icon="Activity"
      :width="600"
    >
      <div class="repo-detail__form">
        <p v-if="actionJobsLoading" class="repo-detail__hint">加载中…</p>
        <p v-else-if="!actionJobs.length" class="repo-detail__hint">没有可展示的作业</p>
        <div v-for="job in actionJobs" :key="job.id" class="repo-detail__row">
          <span class="repo-detail__row-main">{{ job.name || `作业 #${job.id}` }}</span>
          <span class="repo-detail__label">{{ job.status }}{{ job.conclusion ? ` / ${job.conclusion}` : '' }}</span>
          <UiButton variant="secondary" size="sm" @click="openActionLog(job)">日志</UiButton>
        </div>
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="actionRunOpen = false">关闭</UiButton>
        <UiButton
          v-if="actionRun"
          variant="primary"
          :disabled="actionRerunBusy"
          @click="askRerun(actionRun)"
        >
          <RotateCcw :size="13" />
          重新运行
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="actionLogOpen" :title="`日志 · ${actionLogTitle}`" :width="760">
      <p v-if="actionLogLoading" class="repo-detail__hint">加载中…</p>
      <pre v-else class="repo-detail__log">{{ actionLog }}</pre>
      <template #actions>
        <UiButton variant="secondary" @click="actionLogOpen = false">关闭</UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="actionRerunOpen" title="重新运行" :icon="RotateCcw" :width="420">
      <p class="repo-detail__hint">确认重新运行这次工作流？已有运行记录不会被删除。</p>
      <template #actions>
        <UiButton variant="secondary" @click="actionRerunOpen = false">取消</UiButton>
        <UiButton variant="primary" :loading="actionRerunBusy" @click="confirmRerun">
          确认
        </UiButton>
      </template>
    </UiDialog>

    <UiDialog v-model:visible="deleteRepoOpen" title="删除仓库" :icon="Trash2" :width="460">
      <div class="repo-detail__form">
        <p class="repo-detail__hint">
          此操作不可恢复。请输入仓库名
          <strong>{{ repo }}</strong>
          以确认。
        </p>
        <UiInput v-model="deleteConfirmName" :placeholder="repo" />
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="deleteRepoOpen = false">取消</UiButton>
        <UiButton
          variant="danger"
          :loading="deletingRepo"
          :disabled="deleteConfirmName !== repo"
          @click="confirmDeleteRepo"
        >
          永久删除
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.repo-detail {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}

.repo-detail__head {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 72px 12px 16px;
  border-bottom: 1px solid var(--border);
}

.repo-detail__title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.repo-detail__repo-logo {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
  transition: box-shadow 150ms ease;
}

.repo-detail__repo-logo:hover:not(:disabled) {
  box-shadow: 0 0 0 1px var(--border-strong);
}

.repo-detail__repo-logo:disabled {
  cursor: default;
  opacity: 0.6;
}

.repo-detail__repo-logo:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}

.repo-detail__avatar-file {
  display: none;
}

.repo-detail__name {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__link {
  display: flex;
  color: var(--text-muted);
}

.repo-detail__link:hover {
  color: var(--accent);
}

.repo-detail__refresh {
  position: absolute;
  top: 12px;
  right: 12px;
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

.repo-detail__refresh:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.repo-detail__tabs {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
  padding: 6px 12px;
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
  scrollbar-width: none;
}

.repo-detail__tabs::-webkit-scrollbar {
  display: none;
}

.repo-detail__tab {
  position: relative;
  flex-shrink: 0;
  height: 26px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  white-space: nowrap;
  cursor: pointer;
}

/* 有徽标的标签页右侧留出位置，避免数字压住文字 */
.repo-detail__tab.has-badge {
  padding-right: 20px;
}

.repo-detail__tab-badge {
  position: absolute;
  top: 1px;
  right: 3px;
  min-width: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--accent);
  color: #fff;
  font-size: 10px;
  font-weight: 500;
  line-height: 14px;
  text-align: center;
  pointer-events: none;
}

.repo-detail__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.repo-detail__tab.is-active {
  background: var(--surface-active);
  color: var(--text);
  font-weight: 500;
}

.repo-detail__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  padding: 8px 12px 12px;
}

/* 列表自己滚动，分页固定在右下角 */
.repo-detail__list {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}

/* ---------- 分支页 ---------- */
.repo-detail__filter-spacer {
  flex: 1;
}

.repo-detail__switch {
  display: flex;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.repo-detail__switch-item {
  height: 22px;
  padding: 0 10px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.repo-detail__switch-item:hover {
  color: var(--text);
}

.repo-detail__switch-item.is-active {
  background: var(--surface-active);
  color: var(--text);
  font-weight: 500;
}

.repo-detail__search {
  flex-shrink: 0;
  width: 100%;
  margin-bottom: 8px;
}

.repo-detail__group {
  margin-bottom: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.repo-detail__group.is-flat {
  border: none;
}

.repo-detail__group-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--border);
  border-radius: 3px 3px 0 0;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
}

.repo-detail__group-count {
  color: var(--text-subtle);
  font-size: 11.5px;
  font-weight: 400;
}

.repo-detail__branch {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
}

.repo-detail__branch + .repo-detail__branch {
  border-top: 1px solid var(--border);
}

.repo-detail__branch-main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.repo-detail__branch-label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 240px;
  min-width: 0;
}

.repo-detail__branch-name {
  overflow: hidden;
  flex: 0 1 auto;
  min-width: 0;
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__branch-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.repo-detail__branch-copy:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.repo-detail__badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--text-muted);
  font-size: 10.5px;
}

.repo-detail__branch-commit {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.repo-detail__branch-msg {
  overflow: hidden;
  min-width: 0;
  color: var(--text-muted);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__branch-time {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11.5px;
  white-space: nowrap;
}

.repo-detail__branch-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.repo-detail__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text-muted);
  text-decoration: none;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

.repo-detail__icon-btn:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover);
  color: var(--text);
}

.repo-detail__menu {
  position: relative;
}

.repo-detail__pop {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  z-index: 20;
  min-width: 140px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}

.repo-detail__pop-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.repo-detail__pop-item:hover {
  background: var(--surface-hover);
}

.repo-detail__pop-item.is-danger {
  color: var(--danger);
}

.repo-detail__group-more {
  display: block;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-top: 1px solid var(--border);
  border-radius: 0 0 3px 3px;
  background: transparent;
  color: var(--accent-text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.repo-detail__group-more:hover {
  background: var(--surface-hover);
}

.repo-detail__pager {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  margin-top: auto;
  padding-top: 8px;
}

.repo-detail__body.is-files {
  padding: 0;
  overflow: hidden;
}

.repo-detail__error {
  margin: 0;
  padding: 8px 16px;
  color: var(--danger);
  font-size: 12px;
}

.repo-detail__state {
  margin: 0;
  padding: 28px 0;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

.repo-detail__filter {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 4px 4px 8px;
}

/* ---------- Issue 编辑页 ---------- */

.repo-detail__editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

.repo-detail__editor-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}

.repo-detail__back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px 0 5px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.repo-detail__back:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.repo-detail__editor-title {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.repo-detail__editor-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  overflow: hidden;
}

.repo-detail__editor-input {
  flex: 1;
  min-height: 0;
}

.repo-detail__row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.repo-detail__row:hover {
  background: var(--surface-hover);
}

.repo-detail__icon {
  flex-shrink: 0;
  color: var(--text-muted);
}

.repo-detail__sha {
  flex-shrink: 0;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}

.repo-detail__number {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 11.5px;
}

.repo-detail__row-main {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__row-meta {
  flex-shrink: 0;
  max-width: 40%;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__row-side {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  color: var(--text-subtle);
  font-size: 11px;
}

.repo-detail__avatar {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--surface-muted);
  object-fit: cover;
}

/* ---------- 成员页 ---------- */

.repo-detail__stats {
  display: flex;
  align-items: center;
  gap: 14px;
}

.repo-detail__stat {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.repo-detail__stat-value {
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.repo-detail__stat-label {
  color: var(--text-subtle);
  font-size: 11.5px;
}

.repo-detail__stat-divider {
  width: 1px;
  height: 14px;
  background: var(--border);
}

.repo-detail__member-table {
  padding: 0 4px 4px;
}

.repo-detail__member-head,
.repo-detail__member-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 56px 148px 44px 72px 20px;
  align-items: center;
  gap: 10px;
}

.repo-detail__member-head {
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  color: var(--text-subtle);
  font-size: 11px;
}

.repo-detail__member-row {
  padding: 7px 8px;
  border-radius: 4px;
}

.repo-detail__member-row:hover {
  background: var(--surface-hover);
}

.repo-detail__member-rank {
  color: var(--text-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.repo-detail__member-rank.is-top {
  color: var(--text);
  font-weight: 600;
}

.repo-detail__member-person {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 11px;
}

.repo-detail__member-avatar {
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--surface-muted);
  object-fit: cover;
}

.repo-detail__member-avatar.is-empty {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-subtle);
}

.repo-detail__member-name {
  overflow: hidden;
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__member-login {
  flex-shrink: 0;
  overflow: hidden;
  color: var(--text-subtle);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__member-share {
  display: flex;
  align-items: center;
  gap: 8px;
}

.repo-detail__member-track {
  flex: 1;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--surface-muted);
}

.repo-detail__member-fill {
  display: block;
  height: 100%;
  border-radius: 3px;
  background: var(--accent);
}

.repo-detail__member-percent {
  flex-shrink: 0;
  width: 30px;
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.repo-detail__member-count {
  color: var(--text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.repo-detail__member-date {
  color: var(--text-subtle);
  font-size: 11px;
  text-align: right;
  white-space: nowrap;
}

.repo-detail__member-permission {
  color: var(--text-muted);
  font-size: 11px;
  white-space: nowrap;
}

.repo-detail__member-permission.is-owner,
.repo-detail__member-permission.is-admin {
  color: var(--text);
  font-weight: 500;
}

.repo-detail__member-action {
  display: flex;
  justify-content: flex-end;
}

.repo-detail__member-remove {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  opacity: 0;
  transition:
    opacity 150ms ease,
    background-color 150ms ease,
    color 150ms ease;
}

.repo-detail__member-row:hover .repo-detail__member-remove,
.repo-detail__member-remove:focus-visible {
  opacity: 1;
}

.repo-detail__member-remove:hover {
  background: var(--surface-muted);
  color: var(--danger);
}

.repo-detail__label {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--text-muted);
  font-size: 10.5px;
}

/* ---------- 提交页：泳道图 ---------- */

.repo-detail__row--commit {
  height: 28px;
  padding: 0 8px;
}

.repo-detail__graph {
  flex-shrink: 0;
}

.repo-detail__graph path {
  stroke-width: 1.6;
  stroke-linecap: round;
}

.repo-detail__graph-node {
  stroke: var(--surface);
  stroke-width: 1.5;
}

/* 分支/tag 标签：固定在行尾，避免作者时间列左右跳动 */
.repo-detail__refs {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  width: 176px;
  overflow: hidden;
}

.repo-detail__ref {
  display: inline-flex;
  flex-shrink: 1;
  align-items: center;
  gap: 3px;
  min-width: 0;
  max-width: 84px;
  overflow: hidden;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--text-muted);
  font-size: 10.5px;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__ref svg {
  flex-shrink: 0;
}

.repo-detail__ref-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 仅"历史里包含该提交"的分支，弱化显示，与分支顶端区分 */
.repo-detail__ref.is-branch {
  border-color: transparent;
  background: var(--surface-muted);
  color: var(--text-subtle);
}

.repo-detail__ref.is-head {
  border-color: var(--accent-line);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.repo-detail__ref.is-tag {
  border-color: var(--warning-line);
  background: var(--warning-soft);
  color: var(--warning);
}

/* ---------- 发布页 ---------- */

.repo-detail__summary {
  color: var(--text-muted);
  font-size: 12px;
}

.repo-detail__release {
  display: block;
  margin-bottom: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  text-decoration: none;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.repo-detail__release:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover);
}

.repo-detail__release-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.repo-detail__release-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__release-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--bg);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}

.repo-detail__release-body {
  display: -webkit-box;
  overflow: hidden;
  margin: 6px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.repo-detail__release-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  color: var(--text-subtle);
  font-size: 11px;
}

.repo-detail__release-meta svg {
  margin-left: auto;
}

.repo-detail__create {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.repo-detail__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
}

.repo-detail__settings,
.repo-detail__download {
  position: absolute;
  top: 12px;
  right: 40px;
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

/* 与设置、刷新图标并排，靠左一格 */
.repo-detail__download {
  right: 68px;
}

.repo-detail__settings:hover,
.repo-detail__download:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.repo-detail__row-action {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.repo-detail__row-action:hover {
  background: var(--bg);
  color: var(--danger);
}

.repo-detail__form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.repo-detail__pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.repo-detail__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.7;
}

.repo-detail__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--text-subtle);
  font-size: 11.5px;
}

.repo-detail__chip {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: transparent;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  cursor: pointer;
}

.repo-detail__chip:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.repo-detail__danger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 4px;
  padding: 10px 12px;
  border: 1px solid var(--danger);
  border-radius: 4px;
}

.repo-detail__danger-title {
  margin: 0;
  color: var(--danger);
  font-size: 12.5px;
  font-weight: 600;
}

.repo-detail__danger-desc {
  margin: 2px 0 0;
  color: var(--text-muted);
  font-size: 11.5px;
}

.repo-detail__log {
  margin: 0;
  max-height: 62vh;
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
