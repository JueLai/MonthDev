<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Activity,
  Bell,
  CheckCheck,
  FolderGit2,
  History,
  LayoutDashboard,
  Plus,
  RefreshCw,
  Search as SearchIcon,
  Settings,
  Users,
  UsersRound,
} from 'lucide-vue-next'
import GiteaHeatmap from '../components/gitea/GiteaHeatmap.vue'
import GiteaInstanceDialog from '../components/gitea/GiteaInstanceDialog.vue'
import GiteaIssueDialog from '../components/gitea/GiteaIssueDialog.vue'
import GiteaOrgDetail from '../components/gitea/GiteaOrgDetail.vue'
import GiteaPullDialog from '../components/gitea/GiteaPullDialog.vue'
import GiteaRepoDetail from '../components/gitea/GiteaRepoDetail.vue'
import GiteaRepoList from '../components/gitea/GiteaRepoList.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiCheckboxGroup from '../components/ui/UiCheckboxGroup.vue'
import UiDialog from '../components/ui/UiDialog.vue'
import UiInput from '../components/ui/UiInput.vue'
import UiSearch from '../components/ui/UiSearch.vue'
import UiTextarea from '../components/ui/UiTextarea.vue'
import { getErrorMessage } from '../api/client'
import {
  createGiteaRepo,
  fetchGiteaActivities,
  fetchGiteaHeatmap,
  fetchGiteaUser,
  listGiteaInstances,
  listGiteaNotifications,
  listGiteaOrgs,
  listGiteaRepos,
  markGiteaNotificationsRead,
  searchGitea,
  type GiteaActivity,
  type GiteaHeatCell,
  type GiteaInstance,
  type GiteaNotification,
  type GiteaOrg,
  type GiteaRepo,
  type GiteaSearchResult,
  type GiteaUserOverview,
} from '../api/gitea'
import { formatRelativeTime } from '../utils/time'
import { useToastStore } from '../stores/toast'

const toast = useToastStore()

const ACTIVITY_LABELS: Record<string, string> = {
  create_repo: '创建仓库',
  rename_repo: '重命名仓库',
  star_repo: 'Star 仓库',
  watch_repo: '关注仓库',
  transfer_repo: '转移仓库',
  commit_repo: '推送提交',
  create_branch: '创建分支',
  delete_branch: '删除分支',
  create_tag: '创建标签',
  delete_tag: '删除标签',
  push_tag: '推送标签',
  publish_release: '发布版本',
  create_issue: '新建 Issue',
  close_issue: '关闭 Issue',
  reopen_issue: '重新打开 Issue',
  comment_issue: '评论 Issue',
  create_pull_request: '新建 PR',
  merge_pull_request: '合并 PR',
  close_pull_request: '关闭 PR',
  reopen_pull_request: '重新打开 PR',
  comment_pull: '评论 PR',
}

type NavKey = 'overview' | 'repos' | 'orgs' | 'search' | 'notifications'

const SECTIONS: NavKey[] = ['overview', 'repos', 'orgs', 'search', 'notifications']

const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: Component }> = [
  { key: 'overview', label: '概览', icon: LayoutDashboard },
  { key: 'repos', label: '仓库', icon: FolderGit2 },
  { key: 'orgs', label: '团队', icon: UsersRound },
  { key: 'search', label: '搜索', icon: SearchIcon },
  { key: 'notifications', label: '通知', icon: Bell },
]

const route = useRoute()
const router = useRouter()

/** 当前分页由 URL 决定，刷新或直接打开地址都会落到同一页。 */
const nav = computed<NavKey>(() => {
  const section = String(route.params.section ?? '')
  return SECTIONS.includes(section as NavKey) ? (section as NavKey) : 'overview'
})

const instances = ref<GiteaInstance[]>([])
const user = ref<GiteaUserOverview | null>(null)
const heatCells = ref<GiteaHeatCell[]>([])
const activities = ref<GiteaActivity[]>([])

const repos = ref<GiteaRepo[]>([])
const activeRepo = ref<GiteaRepo | null>(null)
const searchInput = ref('')
const keyword = ref('')

const loading = ref(true)
const heatLoading = ref(true)
const reposLoading = ref(false)
const error = ref('')
const reposLoaded = ref(false)

const dialogOpen = ref(false)
const editing = ref<GiteaInstance | null>(null)

const instance = computed(() => instances.value[0] ?? null)
const instanceId = computed(() => instance.value?.id ?? '')

/** 数据未就绪时先铺骨架，避免卡片高度随文字占位塌陷。 */
const overviewPending = computed(() => loading.value && !user.value)
const heatPending = computed(() => heatLoading.value && !heatCells.value.length)

/** 快捷菜单：站内能做的走页面，其余跳 Gitea 网页端。 */
const quickLinks = computed(() => {
  const base = (instance.value?.base_url ?? '').replace(/\/+$/, '')
  if (!base) return []
  const login = user.value?.login ?? ''
  return [
    { label: '代码探索', icon: SearchIcon, href: `${base}/explore/repos` },
    { label: '我的仓库', icon: FolderGit2, href: login ? `${base}/${login}?tab=repositories` : base },
    { label: '全部 Issue', icon: Activity, href: `${base}/issues` },
    { label: '全部 PR', icon: History, href: `${base}/pulls` },
  ]
})

async function loadInstances() {
  try {
    instances.value = await listGiteaInstances()
  } catch (err) {
    error.value = getErrorMessage(err)
    return
  }
  if (!instances.value.length) {
    editing.value = null
    dialogOpen.value = true
  }
}

async function loadOverview() {
  if (!instanceId.value) {
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  try {
    user.value = await fetchGiteaUser(instanceId.value)
    await loadHeatAndActivities(user.value.login)
  } catch (err) {
    user.value = null
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function loadHeatAndActivities(login: string) {
  if (!instanceId.value || !login) {
    heatLoading.value = false
    return
  }
  heatLoading.value = true
  try {
    heatCells.value = await fetchGiteaHeatmap(instanceId.value, login).catch(
      () => [] as GiteaHeatCell[],
    )
  } finally {
    heatLoading.value = false
  }
  await loadActivities(true)
}

// ------------------------------------------------------------ 操作日志：触底加载

const activityPage = ref(1)
const activityHasMore = ref(false)
const activityLoading = ref(false)

async function loadActivities(reset = false) {
  if (!instanceId.value || !user.value?.login || activityLoading.value) return
  if (!reset && !activityHasMore.value) return

  activityLoading.value = true
  const next = reset ? 1 : activityPage.value + 1
  try {
    const result = await fetchGiteaActivities(instanceId.value, user.value.login, next)
    activities.value = reset ? result.items : [...activities.value, ...result.items]
    activityPage.value = next
    activityHasMore.value = result.hasMore
  } catch {
    /* 拉取失败保留已有列表 */
  } finally {
    activityLoading.value = false
  }
}

/** 距底部 80px 内自动加载下一页。 */
function onActivityScroll(event: Event) {
  const element = event.target as HTMLElement
  if (!activityHasMore.value || activityLoading.value) return
  if (element.scrollHeight - element.scrollTop - element.clientHeight < 80) {
    void loadActivities()
  }
}

async function loadRepos() {
  if (!instanceId.value) return
  reposLoading.value = true
  try {
    const result = await listGiteaRepos(instanceId.value, { q: keyword.value, pageSize: 50 })
    repos.value = result.items
    reposLoaded.value = true
    if (!repos.value.some((item) => item.full_name === activeRepo.value?.full_name)) {
      activeRepo.value = repos.value[0] ?? null
    }
  } catch (err) {
    repos.value = []
    activeRepo.value = null
    error.value = getErrorMessage(err)
  } finally {
    reposLoading.value = false
  }
}

function routeParam(key: 'owner' | 'repo'): string {
  const value = route.params[key]
  return Array.isArray(value) ? (value[0] ?? '') : String(value ?? '')
}

/** 列表内选中仓库：同步 URL，但不额外压历史栈。 */
function selectRepo(repo: GiteaRepo) {
  activeRepo.value = repo
  void router.replace({
    name: 'gitea',
    params: { section: 'repos', owner: repo.owner, repo: repo.name },
  })
}

/** 搜索、团队、新建仓库后主动跳转到仓库详情。 */
function goRepo(repo: GiteaRepo) {
  activeRepo.value = repo
  void router.push({
    name: 'gitea',
    params: { section: 'repos', owner: repo.owner, repo: repo.name },
  })
}

function selectOrg(org: GiteaOrg) {
  activeOrg.value = org
  void router.replace({ name: 'gitea', params: { section: 'orgs', owner: org.name } })
}

/** 按 URL 恢复仓库 / 团队选中项。 */
function applyRouteSelection() {
  if (nav.value === 'repos') {
    const owner = routeParam('owner')
    const name = routeParam('repo')
    if (!owner || !name) {
      if (!repos.value.some((item) => item.full_name === activeRepo.value?.full_name)) {
        activeRepo.value = repos.value[0] ?? null
      }
      return
    }
    activeRepo.value = repos.value.find((item) => item.full_name === `${owner}/${name}`) ?? null
    return
  }

  if (nav.value === 'orgs') {
    const name = routeParam('owner')
    if (!name) {
      if (!orgs.value.some((item) => item.name === activeOrg.value?.name)) {
        activeOrg.value = orgs.value[0] ?? null
      }
      return
    }
    activeOrg.value = orgs.value.find((item) => item.name === name) ?? null
  }
}

/** 进入某个分页时按需加载数据。 */
async function syncFromRoute() {
  if (!instanceId.value) return
  const section = nav.value
  if (section === 'overview') {
    /* 每次进入概览都重取，避免看到旧数据。 */
    await loadOverview()
    return
  }
  if (section === 'repos') {
    if (!reposLoaded.value) await loadRepos()
    applyRouteSelection()
    return
  }
  if (section === 'orgs') {
    if (!orgsLoaded.value) await loadOrgs()
    applyRouteSelection()
    return
  }
  if (section === 'search') {
    const text = String(route.query.q ?? '')
    if (text && text !== searchQuery.value) {
      searchQuery.value = text
      await runSearch()
    }
    return
  }
  await loadNotifications()
}

watch(
  () => [nav.value, routeParamsKey()],
  () => {
    void syncFromRoute()
  },
)

function routeParamsKey(): string {
  return `${routeParam('owner')}/${routeParam('repo')}/${String(route.query.q ?? '')}`
}

// ------------------------------------------------------------ 团队（Gitea 组织）

const orgs = ref<GiteaOrg[]>([])
const orgsLoading = ref(false)
const orgsLoaded = ref(false)
const activeOrg = ref<GiteaOrg | null>(null)

async function loadOrgs() {
  if (!instanceId.value) return
  orgsLoading.value = true
  try {
    const result = await listGiteaOrgs(instanceId.value, { pageSize: 50 })
    orgs.value = result.items
    orgsLoaded.value = true
    if (!orgs.value.some((item) => item.name === activeOrg.value?.name)) {
      activeOrg.value = orgs.value[0] ?? null
    }
  } catch (err) {
    orgs.value = []
    activeOrg.value = null
    error.value = getErrorMessage(err)
  } finally {
    orgsLoading.value = false
  }
}

/** 团队里的仓库直接复用仓库详情页。 */
function openOrgRepo(repo: GiteaRepo) {
  goRepo(repo)
}

// ------------------------------------------------------------ 新建仓库

const createRepoOpen = ref(false)
const repoName = ref('')
const repoDesc = ref('')
const repoBranch = ref('main')
const repoFlags = ref<string[]>(['init'])
const repoCreating = ref(false)

function openCreateRepo() {
  repoName.value = ''
  repoDesc.value = ''
  repoBranch.value = 'main'
  repoFlags.value = ['init']
  createRepoOpen.value = true
}

async function submitCreateRepo() {
  const name = repoName.value.trim()
  if (!name || repoCreating.value || !instanceId.value) return

  repoCreating.value = true
  try {
    const repo = await createGiteaRepo(instanceId.value, {
      name,
      description: repoDesc.value,
      private: repoFlags.value.includes('private'),
      auto_init: repoFlags.value.includes('init'),
      default_branch: repoBranch.value.trim() || 'main',
    })
    toast.success(`仓库 ${repo.full_name} 已创建`)
    createRepoOpen.value = false
    reposLoaded.value = false
    await loadRepos()
    activeRepo.value = repos.value.find((item) => item.full_name === repo.full_name) ?? repo
    void router.push({
      name: 'gitea',
      params: { section: 'repos', owner: repo.owner, repo: repo.name },
    })
    void loadOverview()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    repoCreating.value = false
  }
}

// ------------------------------------------------------------ 通知与搜索

const notifications = ref<GiteaNotification[]>([])
const notifyLoading = ref(false)

async function loadNotifications() {
  if (!instanceId.value) return
  notifyLoading.value = true
  try {
    notifications.value = await listGiteaNotifications(instanceId.value)
  } catch (err) {
    notifications.value = []
    error.value = getErrorMessage(err)
  } finally {
    notifyLoading.value = false
  }
}

async function markAllRead() {
  if (!instanceId.value) return
  try {
    await markGiteaNotificationsRead(instanceId.value)
    await loadNotifications()
  } catch (err) {
    error.value = getErrorMessage(err)
  }
}

const unreadCount = computed(() => notifications.value.filter((item) => item.unread).length)

// ------------------------------------------------------------ 通知直达 Issue / PR

const focusIssueOpen = ref(false)
const focusPullOpen = ref(false)
const focusOwner = ref('')
const focusRepo = ref('')
const focusNumber = ref(0)

async function openNotification(item: GiteaNotification) {
  const [owner, repo] = item.repo.split('/')
  if (!item.kind || !item.number || !owner || !repo) {
    if (item.html_url) window.open(item.html_url, '_blank', 'noopener')
    return
  }

  focusOwner.value = owner
  focusRepo.value = repo
  focusNumber.value = item.number
  if (item.kind === 'pulls') focusPullOpen.value = true
  else focusIssueOpen.value = true

  if (!item.unread) return
  try {
    await markGiteaNotificationsRead(instanceId.value, [item.id])
    await loadNotifications()
  } catch {
    /* 标记已读失败不影响查看 */
  }
}

const searchQuery = ref('')
const searching = ref(false)
const searchResult = ref<GiteaSearchResult | null>(null)

async function runSearch() {
  const text = searchQuery.value.trim()
  if (!instanceId.value || !text) return
  if (String(route.query.q ?? '') !== text) {
    void router.replace({ name: 'gitea', params: { section: 'search' }, query: { q: text } })
  }
  searching.value = true
  error.value = ''
  try {
    searchResult.value = await searchGitea(instanceId.value, text)
  } catch (err) {
    searchResult.value = null
    error.value = getErrorMessage(err)
  } finally {
    searching.value = false
  }
}

function openSearchedRepo(repo: GiteaRepo) {
  goRepo(repo)
}

function openRepo(repo: GiteaRepo) {
  goRepo(repo)
}

function applySearch() {
  keyword.value = searchInput.value
  void loadRepos()
}

function openSettings() {
  editing.value = instance.value
  dialogOpen.value = true
}

async function handleChanged() {
  await loadInstances()
  reposLoaded.value = false
  orgsLoaded.value = false
  await loadOverview()
  if (nav.value === 'repos') await loadRepos()
  if (nav.value === 'orgs') await loadOrgs()
}

/** 仓库被删除后重载列表，由 loadRepos 自动选中下一个。 */
async function handleRepoDeleted() {
  reposLoaded.value = false
  await loadRepos()
  const next = activeRepo.value
  void router.replace({
    name: 'gitea',
    params: next ? { section: 'repos', owner: next.owner, repo: next.name } : { section: 'repos' },
  })
  void loadOverview()
}

/** 仓库 Logo 等改动后重载列表与概览，保持侧栏头像同步。 */
async function handleRepoUpdated() {
  await loadRepos()
  await loadOverview()
}

/** 快捷菜单与顶部刷新共用：概览与仓库一起重取。 */
async function reload() {
  await loadOverview()
  if (nav.value === 'repos') await loadRepos()
}

onMounted(async () => {
  await loadInstances()
  await syncFromRoute()
})
</script>

<template>
  <div class="gitea">
    <aside class="gitea__side">
      <div class="gitea__brand">
        <span class="gitea__brand-name">{{ instance?.name ?? 'Gitea' }}</span>
        <span class="gitea__brand-base">{{ instance?.base_url ?? '未接入' }}</span>
      </div>

      <nav class="gitea__nav">
        <RouterLink
          v-for="item in NAV_ITEMS"
          :key="item.key"
          :to="{ name: 'gitea', params: { section: item.key } }"
          class="gitea__nav-item"
          :class="{ 'is-active': nav === item.key }"
        >
          <component :is="item.icon" :size="14" />
          {{ item.label }}
          <span v-if="item.key === 'notifications' && unreadCount" class="gitea__badge">
            {{ unreadCount }}
          </span>
        </RouterLink>
      </nav>

      <span class="gitea__spacer" />

      <button type="button" class="gitea__nav-item" @click="openSettings">
        <Settings :size="14" />
        连接设置
      </button>
    </aside>

    <div class="gitea__content">
      <div v-if="!instance" class="gitea__onboarding">
        <Users :size="22" />
        <p class="gitea__onboarding-title">还没有接入 Gitea</p>
        <p class="gitea__onboarding-desc">填写实例地址与访问 Token 后即可浏览仓库、Issue 和 PR。</p>
        <UiButton variant="primary" @click="openSettings">接入 Gitea</UiButton>
      </div>

      <p v-else-if="error && !user && nav === 'overview'" class="gitea__error">{{ error }}</p>

      <template v-else-if="nav === 'overview'">
        <div class="gitea__grid">
          <section class="gitea-card gitea-card--user">
            <header class="gitea-card__head">
              <span class="gitea-card__title">
                <Users :size="13" class="gitea-card__head-icon" />
                用户信息
              </span>
              <button
                type="button"
                class="gitea-card__icon"
                title="刷新"
                :disabled="loading"
                @click="loadOverview"
              >
                <RefreshCw :size="12" />
              </button>
            </header>
            <div class="gitea-card__body gitea-card__body--user">
              <template v-if="overviewPending">
                <div class="gitea-user" aria-hidden="true">
                  <span class="gitea-skeleton gitea-skeleton--avatar" />
                  <div class="gitea-user__name">
                    <span class="gitea-skeleton gitea-skeleton--name" />
                    <span class="gitea-skeleton gitea-skeleton--login" />
                    <span class="gitea-skeleton gitea-skeleton--email" />
                  </div>
                </div>
                <div class="gitea-user__stats" aria-hidden="true">
                  <div v-for="index in 3" :key="index" class="gitea-user__stat">
                    <span class="gitea-skeleton gitea-skeleton--stat" />
                    <span class="gitea-skeleton gitea-skeleton--stat-label" />
                  </div>
                </div>
              </template>
              <template v-else-if="user">
                <div class="gitea-user">
                  <img
                    v-if="user.avatar_url"
                    :src="user.avatar_url"
                    class="gitea-user__avatar"
                    alt=""
                  />
                  <div class="gitea-user__name">
                    <strong>{{ user.full_name || user.login }}</strong>
                    <span class="gitea-user__login">@{{ user.login }}</span>
                    <span v-if="user.email" class="gitea-user__email">{{ user.email }}</span>
                  </div>
                </div>
                <div class="gitea-user__stats">
                  <div class="gitea-user__stat">
                    <strong>{{ user.recent_repos.length }}</strong>
                    <span>仓库</span>
                  </div>
                  <div class="gitea-user__stat">
                    <strong>{{ user.following_count }}</strong>
                    <span>关注</span>
                  </div>
                  <div class="gitea-user__stat">
                    <strong>{{ user.followers_count }}</strong>
                    <span>粉丝</span>
                  </div>
                </div>
              </template>
            </div>
          </section>

          <section class="gitea-card gitea-card--heat">
            <header class="gitea-card__head">
              <span class="gitea-card__title">
                <Activity :size="13" class="gitea-card__head-icon" />
                热力图
              </span>
              <span class="gitea-card__sub">近一年</span>
            </header>
            <div class="gitea-card__body gitea-card__body--heat">
              <GiteaHeatmap
                v-if="heatPending || heatCells.length"
                :cells="heatCells"
                :loading="heatPending"
              />
              <p v-else class="gitea-card__state">该实例暂无贡献数据</p>
            </div>
          </section>

          <section class="gitea-card gitea-card--quick">
            <header class="gitea-card__head">
              <span class="gitea-card__title">快捷菜单</span>
            </header>
            <div class="gitea-card__body gitea-card__body--quick">
              <button type="button" class="gitea-quick" @click="openCreateRepo">
                <Plus :size="13" />
                新建仓库
              </button>
              <button type="button" class="gitea-quick" :disabled="loading" @click="reload">
                <RefreshCw :size="13" />
                刷新数据
              </button>
              <button type="button" class="gitea-quick" @click="openSettings">
                <Settings :size="13" />
                连接设置
              </button>
              <a
                v-for="link in quickLinks"
                :key="link.label"
                class="gitea-quick"
                :href="link.href"
                target="_blank"
                rel="noopener noreferrer"
              >
                <component :is="link.icon" :size="13" />
                {{ link.label }}
              </a>
            </div>
          </section>

          <section class="gitea-card gitea-card--recent">
            <header class="gitea-card__head">
              <span class="gitea-card__title">
                <FolderGit2 :size="13" class="gitea-card__head-icon" />
                最近项目
              </span>
            </header>
            <div class="gitea-card__body">
              <template v-if="overviewPending">
                <div
                  v-for="index in 3"
                  :key="index"
                  class="gitea-row gitea-row--static"
                  aria-hidden="true"
                >
                  <span class="gitea-row__main">
                    <span
                      class="gitea-skeleton"
                      :class="index % 2 ? 'gitea-skeleton--line' : 'gitea-skeleton--line-short'"
                    />
                  </span>
                  <span class="gitea-skeleton gitea-skeleton--side" />
                </div>
              </template>
              <p v-else-if="!user?.recent_repos.length" class="gitea-card__state">暂无仓库</p>
              <button
                v-for="repo in user?.recent_repos ?? []"
                :key="repo.id"
                type="button"
                class="gitea-row"
                @click="openRepo(repo)"
              >
                <span class="gitea-row__main">{{ repo.full_name }}</span>
                <span class="gitea-row__side">{{ formatRelativeTime(repo.updated_at) }}</span>
              </button>
            </div>
          </section>

          <section class="gitea-card gitea-card--activity">
            <header class="gitea-card__head">
              <span class="gitea-card__title">
                <History :size="13" class="gitea-card__head-icon" />
                操作日志
              </span>
              <button
                type="button"
                class="gitea-card__icon"
                title="刷新"
                :disabled="activityLoading"
                @click="loadActivities(true)"
              >
                <RefreshCw :size="12" />
              </button>
            </header>
            <div class="gitea-card__body" @scroll="onActivityScroll">
              <template v-if="activityLoading && !activities.length">
                <div
                  v-for="index in 8"
                  :key="index"
                  class="gitea-row gitea-row--static"
                  aria-hidden="true"
                >
                  <span class="gitea-skeleton gitea-skeleton--tag" />
                  <span class="gitea-row__main">
                    <span
                      class="gitea-skeleton"
                      :class="index % 2 ? 'gitea-skeleton--line' : 'gitea-skeleton--line-short'"
                    />
                  </span>
                  <span class="gitea-skeleton gitea-skeleton--side" />
                </div>
              </template>
              <p v-else-if="!activities.length" class="gitea-card__state">该实例暂无动态</p>
              <div v-for="item in activities" :key="item.id" class="gitea-row gitea-row--static">
                <span class="gitea-row__tag">{{ ACTIVITY_LABELS[item.type] ?? item.type }}</span>
                <span class="gitea-row__main">{{ item.content || item.repo }}</span>
                <span class="gitea-row__side">{{ formatRelativeTime(item.created) }}</span>
              </div>
              <p v-if="activityLoading && activities.length" class="gitea-card__more">加载中…</p>
              <p
                v-else-if="activities.length && !activityHasMore"
                class="gitea-card__more"
              >
                没有更多了
              </p>
            </div>
          </section>
        </div>
      </template>

      <div v-else-if="nav === 'repos'" class="gitea__repos">
        <aside class="gitea__repos-side">
          <div class="gitea__search">
            <UiSearch v-model="searchInput" placeholder="搜索仓库" @keydown.enter="applySearch" />
          </div>
          <GiteaRepoList
            :repos="repos"
            :active="activeRepo?.full_name ?? ''"
            :loading="reposLoading"
            @select="selectRepo"
          />
          <div class="gitea__repo-create">
            <UiButton variant="primary" size="sm" @click="openCreateRepo">
              <Plus :size="13" />
              新建仓库
            </UiButton>
          </div>
        </aside>
        <main class="gitea__repos-main">
          <p v-if="error" class="gitea__error">{{ error }}</p>
          <GiteaRepoDetail
            v-else-if="activeRepo"
            :key="`${instanceId}:${activeRepo.full_name}`"
            :instance="instanceId"
            :owner="activeRepo.owner"
            :repo="activeRepo.name"
            @deleted="handleRepoDeleted"
            @updated="handleRepoUpdated"
          />
          <div v-else class="gitea__onboarding">
            <FolderGit2 :size="20" />
            <p class="gitea__onboarding-desc">选择一个仓库查看详情</p>
          </div>
        </main>
      </div>

      <div v-else-if="nav === 'orgs'" class="gitea__repos">
        <aside class="gitea__repos-side">
          <div class="gitea__org-list">
            <p v-if="orgsLoading" class="gitea__org-state">加载中…</p>
            <p v-else-if="!orgs.length" class="gitea__org-state">你还没有加入任何团队</p>
            <button
              v-for="org in orgs"
              v-else
              :key="org.id"
              type="button"
              class="gitea__org-item"
              :class="{ 'is-active': org.name === activeOrg?.name }"
              @click="selectOrg(org)"
            >
              <img v-if="org.avatar_url" :src="org.avatar_url" class="gitea__org-avatar" alt="" />
              <span class="gitea__org-text">
                <span class="gitea__org-name">{{ org.display_name || org.name }}</span>
                <span class="gitea__org-meta">@{{ org.name }}</span>
              </span>
            </button>
          </div>
        </aside>
        <main class="gitea__repos-main">
          <p v-if="error" class="gitea__error">{{ error }}</p>
          <GiteaOrgDetail
            v-else-if="activeOrg"
            :key="`${instanceId}:${activeOrg.name}`"
            :instance="instanceId"
            :org="activeOrg.name"
            @open-repo="openOrgRepo"
          />
          <div v-else class="gitea__onboarding">
            <UsersRound :size="20" />
            <p class="gitea__onboarding-desc">选择一个团队查看详情</p>
          </div>
        </main>
      </div>

      <div v-else-if="nav === 'search'" class="gitea-panel">
        <div class="gitea-panel__head">
          <UiSearch v-model="searchQuery" placeholder="搜索仓库、Issue、用户" @keydown.enter="runSearch" />
          <UiButton variant="secondary" :loading="searching" @click="runSearch">搜索</UiButton>
        </div>
        <div class="gitea-panel__body">
          <p v-if="!searchResult" class="gitea-panel__state">输入关键词后回车开始搜索</p>
          <template v-else>
            <section v-if="searchResult.repos.length" class="gitea-panel__section">
              <p class="gitea-panel__title">仓库 {{ searchResult.repos.length }}</p>
              <button
                v-for="repo in searchResult.repos"
                :key="repo.id"
                type="button"
                class="gitea-row"
                @click="openSearchedRepo(repo)"
              >
                <span class="gitea-row__main">{{ repo.full_name }}</span>
                <span class="gitea-row__side">{{ formatRelativeTime(repo.updated_at) }}</span>
              </button>
            </section>
            <section v-if="searchResult.issues.length" class="gitea-panel__section">
              <p class="gitea-panel__title">Issue / PR {{ searchResult.issues.length }}</p>
              <a
                v-for="issue in searchResult.issues"
                :key="issue.number"
                class="gitea-row"
                :href="issue.html_url"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span class="gitea-row__tag">#{{ issue.number }}</span>
                <span class="gitea-row__main">{{ issue.title }}</span>
                <span class="gitea-row__side">{{ formatRelativeTime(issue.updated_at) }}</span>
              </a>
            </section>
            <section v-if="searchResult.users.length" class="gitea-panel__section">
              <p class="gitea-panel__title">用户 {{ searchResult.users.length }}</p>
              <div v-for="item in searchResult.users" :key="item.login" class="gitea-row gitea-row--static">
                <span class="gitea-row__main">{{ item.full_name || item.login }}</span>
                <span class="gitea-row__side">@{{ item.login }}</span>
              </div>
            </section>
            <p
              v-if="
                !searchResult.repos.length &&
                !searchResult.issues.length &&
                !searchResult.users.length
              "
              class="gitea-panel__state"
            >
              没有匹配结果
            </p>
          </template>
        </div>
      </div>

      <div v-else class="gitea-panel">
        <div class="gitea-panel__head">
          <span class="gitea-panel__title">未读 {{ unreadCount }} 条</span>
          <UiButton variant="ghost" :disabled="!notifications.length" @click="markAllRead">
            <CheckCheck :size="13" />
            全部已读
          </UiButton>
        </div>
        <div class="gitea-panel__body">
          <p v-if="notifyLoading" class="gitea-panel__state">加载中…</p>
          <p v-else-if="!notifications.length" class="gitea-panel__state">暂无通知</p>
          <div
            v-for="item in notifications"
            v-else
            :key="item.id"
            class="gitea-row gitea-row--static"
            :class="{ 'is-unread': item.unread }"
          >
            <span class="gitea-row__tag">
              {{ item.kind === 'pulls' ? 'PR' : item.kind === 'issues' ? 'Issue' : item.type }}
            </span>
            <button type="button" class="gitea-row__main gitea-row__link" @click="openNotification(item)">
              {{ item.title }}
            </button>
            <span class="gitea-row__side">{{ item.repo }}</span>
            <span class="gitea-row__side">{{ formatRelativeTime(item.updated_at) }}</span>
          </div>
        </div>
      </div>
    </div>

    <GiteaInstanceDialog v-model:visible="dialogOpen" :instance="editing" @changed="handleChanged" />

    <GiteaIssueDialog
      v-model:visible="focusIssueOpen"
      :instance="instanceId"
      :owner="focusOwner"
      :repo="focusRepo"
      :index="focusNumber"
    />

    <GiteaPullDialog
      v-model:visible="focusPullOpen"
      :instance="instanceId"
      :owner="focusOwner"
      :repo="focusRepo"
      :index="focusNumber"
    />

    <UiDialog v-model:visible="createRepoOpen" title="新建仓库" :icon="FolderGit2" :width="520">
      <div class="gitea-form">
        <label class="gitea-form__field">
          <span>仓库名</span>
          <UiInput v-model="repoName" placeholder="例如 month-dev" />
        </label>
        <label class="gitea-form__field">
          <span>描述</span>
          <UiTextarea v-model="repoDesc" :rows="3" placeholder="一句话说明这个仓库" />
        </label>
        <label class="gitea-form__field">
          <span>默认分支</span>
          <UiInput v-model="repoBranch" placeholder="main" />
        </label>
        <UiCheckboxGroup
          v-model="repoFlags"
          :options="[
            { label: '初始化 README', value: 'init' },
            { label: '私有仓库', value: 'private' },
          ]"
        />
      </div>
      <template #actions>
        <UiButton variant="secondary" @click="createRepoOpen = false">取消</UiButton>
        <UiButton
          variant="primary"
          :loading="repoCreating"
          :disabled="!repoName.trim()"
          @click="submitCreateRepo"
        >
          创建
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.gitea {
  display: flex;
  gap: 12px;
  box-sizing: border-box;
  height: 100%;
  min-height: 0;
  padding: 14px 16px 16px;
}

.gitea__side {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 4px;
  width: 180px;
  padding: 12px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.gitea__brand {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 2px 8px 12px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 6px;
}

.gitea__brand-name {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gitea__brand-base {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gitea__nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.gitea__nav-item {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.gitea__nav-item:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.gitea__nav-item.is-active {
  background: var(--surface-active);
  color: var(--text);
  font-weight: 500;
}

.gitea__nav-item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.gitea__spacer {
  flex: 1;
}

.gitea__badge {
  margin-left: auto;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--accent);
  color: #fff;
  font-size: 10px;
  line-height: 15px;
}

.gitea-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.gitea-panel__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.gitea-panel__head :deep(.ui-search) {
  flex: 1;
  min-width: 0;
}

.gitea-panel__body {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 8px 10px;
}

.gitea-panel__state {
  margin: 0;
  padding: 28px 0;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

.gitea-panel__section + .gitea-panel__section {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.gitea-panel__title {
  margin: 0 0 4px;
  color: var(--text-muted);
  font-size: 11.5px;
}

.gitea-row.is-unread {
  background: var(--accent-soft);
}

.gitea__content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

/* 热力图卡片宽度由内部固定格子决定，高度因此固定；快捷菜单吃掉剩余宽度 */
.gitea__grid {
  display: grid;
  grid-template-columns: minmax(210px, 290px) auto minmax(150px, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  gap: 12px;
  flex: 1;
  min-height: 0;
}

.gitea-card--user {
  grid-column: 1;
  grid-row: 1;
}

.gitea-card--heat {
  grid-column: 2;
  grid-row: 1;
}

.gitea-card--quick {
  grid-column: 3;
  grid-row: 1;
}

.gitea-card--recent {
  grid-column: 1;
  grid-row: 2;
}

.gitea-card--activity {
  grid-column: 2 / 4;
  grid-row: 2;
}

.gitea-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.gitea-card__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 34px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.gitea-card__title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: 12.5px;
  font-weight: 600;
}

.gitea-card__head-icon {
  flex-shrink: 0;
  color: var(--text-muted);
}

.gitea-card__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.gitea-card__icon:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.gitea-card__icon:disabled {
  opacity: 0.5;
  cursor: default;
}

.gitea-card__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px;
}

.gitea-card__body--user {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  padding: 14px;
}

.gitea-card__body--heat {
  display: flex;
  align-items: center;
  padding: 12px;
}

.gitea-card__sub {
  color: var(--text-subtle);
  font-size: 11px;
}

.gitea-card__body--quick {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  align-content: start;
  gap: 2px;
  padding: 8px;
}

.gitea-quick {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  min-width: 0;
  padding: 0 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.gitea-quick:hover:not(:disabled) {
  background: var(--surface-hover);
}

.gitea-quick:disabled {
  opacity: 0.5;
  cursor: default;
}

.gitea-quick:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.gitea-card__state {
  margin: 0;
  padding: 18px 0;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.gitea-card__more {
  margin: 0;
  padding: 10px 0 4px;
  color: var(--text-subtle);
  font-size: 11px;
  text-align: center;
}

.gitea-user {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.gitea-user__avatar {
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--surface-hover);
  object-fit: cover;
}

.gitea-user__name {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.gitea-user__name strong {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gitea-user__login {
  color: var(--text-muted);
  font-size: 12px;
}

.gitea-user__email {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gitea-user__stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.gitea-user__stat {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.gitea-user__stat + .gitea-user__stat {
  border-left: 1px solid var(--border);
}

.gitea-user__stat strong {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.2;
}

.gitea-user__stat span {
  color: var(--text-muted);
  font-size: 11px;
}

/* ---------------------------------------------------------------- 骨架屏 */

.gitea-skeleton {
  display: block;
  border-radius: 3px;
  background: var(--surface-hover);
}

.gitea-skeleton--avatar {
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 50%;
}

.gitea-skeleton--name {
  width: 96px;
  height: 14px;
}

.gitea-skeleton--login {
  width: 58px;
  height: 11px;
}

.gitea-skeleton--email {
  width: 112px;
  height: 10px;
}

.gitea-skeleton--stat {
  width: 24px;
  height: 15px;
}

.gitea-skeleton--stat-label {
  width: 20px;
  height: 10px;
}

.gitea-skeleton--tag {
  flex-shrink: 0;
  width: 52px;
  height: 17px;
  border-radius: 10px;
}

.gitea-skeleton--line {
  width: 62%;
  height: 12px;
}

.gitea-skeleton--line-short {
  width: 38%;
  height: 12px;
}

.gitea-skeleton--side {
  flex-shrink: 0;
  width: 44px;
  height: 11px;
}

.gitea-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.gitea-row:hover {
  background: var(--surface-hover);
}

.gitea-row--static {
  cursor: default;
}

.gitea-row--static:hover {
  background: transparent;
}

.gitea-row__tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--text-muted);
  font-size: 10.5px;
}

.gitea-row__main {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gitea-row__link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: inherit;
  text-align: left;
  cursor: pointer;
}

.gitea-row__link:hover {
  color: var(--accent);
  text-decoration: underline;
}

.gitea-row__side {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.gitea__repos {
  display: flex;
  flex: 1;
  gap: 12px;
  min-height: 0;
}

.gitea__repos-side {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  width: 240px;
  min-height: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.gitea__search {
  display: flex;
  flex-shrink: 0;
  gap: 6px;
  padding: 8px;
  border-bottom: 1px solid var(--border);
}

.gitea__search > :deep(.ui-search) {
  flex: 1;
  width: auto;
  min-width: 0;
}

.gitea__repos-side > .repo-list {
  flex: 1;
  min-height: 0;
}

.gitea__repo-create {
  display: flex;
  flex-shrink: 0;
  padding: 8px;
  border-top: 1px solid var(--border);
}

.gitea__repo-create > :deep(.ui-button) {
  width: 100%;
  height: 30px;
}

.gitea__org-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  padding: 4px;
}

.gitea__org-state {
  margin: 0;
  padding: 20px 8px;
  color: var(--text-muted);
  font-size: 12px;
  text-align: center;
}

.gitea__org-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.gitea__org-item:hover {
  background: var(--surface-hover);
}

.gitea__org-item.is-active {
  background: var(--surface-active);
}

.gitea__org-avatar {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 4px;
  background: var(--surface-hover);
  object-fit: cover;
}

.gitea__org-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.gitea__org-name {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gitea__org-meta {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gitea__repos-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.gitea__error {
  margin: 0;
  padding: 16px;
  color: var(--danger);
  font-size: 12.5px;
}

.gitea__onboarding {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-muted);
  font-size: 12.5px;
}

.gitea__onboarding-title {
  margin: 0;
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
}

.gitea__onboarding-desc {
  margin: 0;
}

@media (max-width: 1360px) {
  .gitea-card--heat :deep(.heatmap) {
    --cell: 9px;
    --gap: 2px;
  }
}

@media (max-width: 1100px) {
  .gitea__grid {
    grid-template-columns: minmax(200px, 260px) minmax(0, 1fr);
    grid-template-rows: auto auto minmax(0, 1fr);
  }

  .gitea-card--user {
    grid-column: 1;
    grid-row: 1;
  }

  .gitea-card--heat {
    grid-column: 2;
    grid-row: 1;
  }

  .gitea-card--quick {
    grid-column: 1 / 3;
    grid-row: 2;
  }

  .gitea-card__body--quick {
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  }

  .gitea-card--recent {
    grid-column: 1;
    grid-row: 3;
  }

  .gitea-card--activity {
    grid-column: 2;
    grid-row: 3;
  }
}

.gitea-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.gitea-form__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
}
</style>
