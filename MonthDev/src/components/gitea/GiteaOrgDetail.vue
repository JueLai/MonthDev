<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ExternalLink,
  FolderGit2,
  Globe,
  MapPin,
  RefreshCw,
  Users,
  UsersRound,
} from 'lucide-vue-next'
import UiPagination from '../ui/UiPagination.vue'
import { getErrorMessage } from '../../api/client'
import {
  fetchGiteaOrg,
  listGiteaOrgMembers,
  listGiteaOrgRepos,
  listGiteaOrgTeams,
  type GiteaOrg,
  type GiteaOrgMember,
  type GiteaOrgTeam,
  type GiteaRepo,
} from '../../api/gitea'
import { formatRelativeTime } from '../../utils/time'

const props = defineProps<{
  instance: string
  org: string
}>()

const emit = defineEmits<{
  (event: 'open-repo', repo: GiteaRepo): void
}>()

type TabKey = 'overview' | 'repos' | 'members' | 'teams'

const tabs: Array<{ key: TabKey; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'repos', label: '仓库' },
  { key: 'members', label: '成员' },
  { key: 'teams', label: '团队' },
]

const pageSize = 10

const detail = ref<GiteaOrg | null>(null)
const repos = ref<GiteaRepo[]>([])
const members = ref<GiteaOrgMember[]>([])
const teams = ref<GiteaOrgTeam[]>([])
const totals = ref<Record<string, number>>({})
const page = ref<Record<string, number>>({ repos: 1, members: 1 })
const tab = ref<TabKey>('overview')
const loading = ref(false)
const error = ref('')

function pageCountOf(key: string) {
  return Math.max(1, Math.ceil((totals.value[key] ?? 0) / pageSize))
}

async function loadDetail() {
  loading.value = true
  error.value = ''
  try {
    detail.value = await fetchGiteaOrg(props.instance, props.org)
  } catch (err) {
    detail.value = null
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function loadRepos() {
  try {
    const result = await listGiteaOrgRepos(props.instance, props.org, {
      page: page.value.repos,
      pageSize,
    })
    repos.value = result.items
    totals.value = { ...totals.value, repos: result.total }
  } catch (err) {
    error.value = getErrorMessage(err)
  }
}

async function loadMembers() {
  try {
    const result = await listGiteaOrgMembers(props.instance, props.org, {
      page: page.value.members,
      pageSize,
    })
    members.value = result.items
    totals.value = { ...totals.value, members: result.total }
  } catch (err) {
    error.value = getErrorMessage(err)
  }
}

async function loadTeams() {
  teams.value = await listGiteaOrgTeams(props.instance, props.org).catch(() => [])
}

function selectTab(key: TabKey) {
  tab.value = key
  if (key === 'repos' && !repos.value.length) void loadRepos()
  if (key === 'members' && !members.value.length) void loadMembers()
  if (key === 'teams' && !teams.value.length) void loadTeams()
}

function reset() {
  detail.value = null
  repos.value = []
  members.value = []
  teams.value = []
  totals.value = {}
  page.value = { repos: 1, members: 1 }
  tab.value = 'overview'
  error.value = ''
  void loadDetail()
}

watch(() => [props.instance, props.org] as const, () => reset(), { immediate: true })

const displayName = computed(() => detail.value?.display_name || props.org)
</script>

<template>
  <section class="org">
    <header class="org__head">
      <img v-if="detail?.avatar_url" :src="detail.avatar_url" class="org__avatar" alt="" />
      <div class="org__title">
        <span class="org__name">{{ displayName }}</span>
        <span class="org__slug">@{{ org }}</span>
      </div>
      <a
        v-if="detail?.html_url"
        class="org__link"
        :href="detail.html_url"
        target="_blank"
        rel="noopener noreferrer"
      >
        <ExternalLink :size="12" />
      </a>
      <button type="button" class="org__refresh" title="刷新" @click="reset">
        <RefreshCw :size="13" />
      </button>
    </header>

    <nav class="org__tabs">
      <button
        v-for="item in tabs"
        :key="item.key"
        type="button"
        class="org__tab"
        :class="{ 'is-active': tab === item.key }"
        @click="selectTab(item.key)"
      >
        {{ item.label }}
      </button>
    </nav>

    <p v-if="error" class="org__error">{{ error }}</p>

    <div class="org__body">
      <p v-if="loading && !detail" class="org__state">加载中…</p>

      <template v-else-if="tab === 'overview'">
        <div class="org__list">
          <p class="org__desc">{{ detail?.description || '暂无描述' }}</p>
          <div class="org__rows">
            <p v-if="detail?.website" class="org__row">
              <Globe :size="12" />
              <a :href="detail.website" target="_blank" rel="noopener noreferrer">
                {{ detail.website }}
              </a>
            </p>
            <p v-if="detail?.location" class="org__row">
              <MapPin :size="12" />
              {{ detail.location }}
            </p>
            <p v-if="detail?.visibility" class="org__row">
              <UsersRound :size="12" />
              可见性：{{ detail.visibility }}
            </p>
          </div>
        </div>
      </template>

      <template v-else-if="tab === 'repos'">
        <div class="org__list">
          <p v-if="!repos.length" class="org__state">该团队下没有仓库</p>
          <button
            v-for="repo in repos"
            v-else
            :key="repo.id"
            type="button"
            class="org__row org__row--btn"
            @click="emit('open-repo', repo)"
          >
            <FolderGit2 :size="12" />
            <span class="org__row-main">{{ repo.name }}</span>
            <span class="org__row-side">{{ formatRelativeTime(repo.updated_at) }}</span>
          </button>
        </div>
        <div class="org__pager">
          <UiPagination
            v-model="page.repos"
            :total="pageCountOf('repos')"
            @update:model-value="loadRepos"
          />
        </div>
      </template>

      <template v-else-if="tab === 'members'">
        <div class="org__list">
          <p v-if="!members.length" class="org__state">暂无成员</p>
          <div v-for="member in members" v-else :key="member.login" class="org__row">
            <Users :size="12" />
            <img v-if="member.avatar_url" :src="member.avatar_url" class="org__member-avatar" alt="" />
            <span class="org__row-main">{{ member.full_name || member.login }}</span>
            <span class="org__row-side">@{{ member.login }}</span>
          </div>
        </div>
        <div class="org__pager">
          <UiPagination
            v-model="page.members"
            :total="pageCountOf('members')"
            @update:model-value="loadMembers"
          />
        </div>
      </template>

      <template v-else>
        <div class="org__list">
          <p v-if="!teams.length" class="org__state">暂无子团队（或当前 Token 无权限查看）</p>
          <div v-for="team in teams" v-else :key="team.id" class="org__row">
            <UsersRound :size="12" />
            <span class="org__row-main">{{ team.name }}</span>
            <span v-if="team.description" class="org__row-desc">{{ team.description }}</span>
            <span class="org__row-side">{{ team.permission }}</span>
          </div>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.org {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}

.org__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  padding: 12px 44px 12px 16px;
  border-bottom: 1px solid var(--border);
  position: relative;
}

.org__avatar {
  width: 32px;
  height: 32px;
  border-radius: 4px;
  object-fit: cover;
}

.org__title {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.org__name {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.org__slug {
  color: var(--text-muted);
  font-size: 11.5px;
}

.org__link {
  margin-left: auto;
  display: flex;
  color: var(--text-muted);
}

.org__link:hover {
  color: var(--accent);
}

.org__refresh {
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

.org__refresh:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.org__tabs {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}

.org__tab {
  height: 26px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.org__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.org__tab.is-active {
  background: var(--surface-active);
  color: var(--text);
  font-weight: 500;
}

.org__error {
  margin: 0;
  padding: 8px 16px;
  color: var(--danger);
  font-size: 12px;
}

.org__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  padding: 8px 12px 12px;
}

.org__list {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}

.org__pager {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
  margin-top: auto;
  padding-top: 8px;
}

.org__state {
  margin: 0;
  padding: 28px 0;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

.org__desc {
  margin: 4px 0 10px;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.7;
}

.org__rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.org__row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  margin: 0;
  padding: 6px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
}

.org__row--btn {
  cursor: pointer;
}

.org__row--btn:hover {
  background: var(--surface-hover);
}

.org__row a {
  color: var(--accent);
  text-decoration: none;
}

.org__row-main {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.org__row-desc {
  flex-shrink: 0;
  max-width: 40%;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.org__row-side {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.org__member-avatar {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  object-fit: cover;
}
</style>
