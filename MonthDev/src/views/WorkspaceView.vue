<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { CircleAlert, Plus, Settings, Trash2, Upload } from 'lucide-vue-next'
import CreateProjectDialog from '../components/workspace/CreateProjectDialog.vue'
import ImportProjectDialog from '../components/workspace/ImportProjectDialog.vue'
import ProjectSettingsDialog from '../components/workspace/ProjectSettingsDialog.vue'
import UiAvatar from '../components/ui/UiAvatar.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiDialog from '../components/ui/UiDialog.vue'
import UiPagination from '../components/ui/UiPagination.vue'
import UiSearch from '../components/ui/UiSearch.vue'
import { useWorkspaceStore } from '../stores/workspace'
import type { Project } from '../api/types'
import { formatRelativeTime } from '../utils/time'

const store = useWorkspaceStore()

const searchInput = ref('')
const keyword = ref('')
const createVisible = ref(false)
const importVisible = ref(false)
const deleteVisible = ref(false)
const deleteTarget = ref<Project | null>(null)
/** 删除项目时是否一并删掉工作区里的项目目录（false = 只移除记录，保留文件） */
const deleteFiles = ref(true)
const settingsVisible = ref(false)
const settingsProjectId = ref('')
const page = ref(1)
const pageSize = ref(10)

const settingsProject = computed(
  () => store.projectById(settingsProjectId.value) ?? null,
)

const filteredProjects = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  if (!query) return store.projects

  return store.projects.filter(
    (project) =>
      project.name.toLowerCase().includes(query) ||
      project.description.toLowerCase().includes(query) ||
      project.source.value.toLowerCase().includes(query),
  )
})

const pageCount = computed(() =>
  Math.max(1, Math.ceil(filteredProjects.value.length / pageSize.value)),
)
const visibleProjects = computed(() =>
  filteredProjects.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value),
)

watch([() => store.projects.length, pageSize], () => {
  if (page.value > pageCount.value) page.value = pageCount.value
})

watch(keyword, () => {
  page.value = 1
})

watch(searchInput, (value) => {
  if (!value) applySearch()
})

function applySearch() {
  keyword.value = searchInput.value
}

function askDelete(project: Project) {
  store.clearError()
  deleteTarget.value = project
  deleteFiles.value = true
  deleteVisible.value = true
}

function openSettings(project: Project) {
  store.clearError()
  settingsProjectId.value = project.id
  settingsVisible.value = true
}

function handleSettingsVisible(value: boolean) {
  settingsVisible.value = value
  if (!value) settingsProjectId.value = ''
}

function handleDeleteVisible(value: boolean) {
  deleteVisible.value = value
  if (value) return
  deleteTarget.value = null
  // 关掉弹窗时清掉删除失败的报错，避免项目列表被顶部的错误态整块替换掉
  store.clearError()
}

async function confirmDelete() {
  if (!deleteTarget.value) return

  const deleted = await store.deleteProject(deleteTarget.value.id, deleteFiles.value)
  if (!deleted) return

  handleDeleteVisible(false)
}

onMounted(() => {
  store.loadProjects()
})
</script>

<template>
  <div class="workspace-view">
    <div class="workspace-header">
      <div class="workspace-header__search">
        <UiSearch v-model="searchInput" placeholder="搜索项目" @keydown.enter="applySearch" />
        <UiButton variant="primary" @click="applySearch">搜索</UiButton>
      </div>
      <div class="workspace-header__actions">
        <UiButton variant="ghost" @click="createVisible = true">
          <Plus :size="15" />
          新建项目
        </UiButton>
        <UiButton variant="secondary" @click="importVisible = true">
          <Upload :size="15" />
          导入项目
        </UiButton>
      </div>
    </div>

    <div v-if="store.loading" class="workspace-state">加载中…</div>

    <div v-else-if="store.error" class="workspace-state">
      <span>{{ store.error }}</span>
      <button type="button" class="workspace-state__retry" @click="store.loadProjects()">重试</button>
    </div>

    <div v-else-if="!store.projects.length" class="workspace-state">暂无项目</div>

    <div v-else-if="!filteredProjects.length" class="workspace-state">没有匹配的项目</div>

    <template v-else>
      <div class="workspace__grid">
        <div v-for="project in visibleProjects" :key="project.id" class="project-card-wrap">
          <RouterLink
            :to="{ name: 'workbench', params: { projectId: project.id } }"
            class="project-card"
          >
            <div class="project-card__head">
              <UiAvatar :src="project.logo_url" :name="project.name" :size="36" />
              <h2 class="project-card__name">{{ project.name }}</h2>
            </div>
            <p class="project-card__desc">
              {{ project.description || project.source.value || '空白项目' }}
            </p>
            <div class="project-card__meta">
              <span
                v-if="project.source.type === 'self'"
                class="project-card__tag project-card__tag--self"
                title="内置自举项目：可直接在 MonthDev 里开发 MonthDev 自身"
              >自举</span>
              <span class="project-card__tag">{{ project.language }}</span>
              <span>{{ formatRelativeTime(project.updated_at) }}</span>
            </div>
          </RouterLink>

          <div class="project-card__actions">
            <button
              type="button"
              class="project-card__action"
              :aria-label="`设置项目 ${project.name}`"
              title="项目设置"
              @click.stop.prevent="openSettings(project)"
            >
              <Settings :size="14" />
            </button>
            <button
              v-if="project.source.type !== 'self'"
              type="button"
              class="project-card__action is-danger"
              :aria-label="`删除项目 ${project.name}`"
              title="删除项目"
              @click.stop.prevent="askDelete(project)"
            >
              <Trash2 :size="14" />
            </button>
          </div>
        </div>
      </div>

      <div class="workspace-pagination">
        <UiPagination v-model="page" v-model:page-size="pageSize" :total="pageCount" />
      </div>
    </template>

    <ImportProjectDialog v-model:visible="importVisible" />
    <CreateProjectDialog v-model:visible="createVisible" />
    <ProjectSettingsDialog
      :visible="settingsVisible"
      :project="settingsProject"
      @update:visible="handleSettingsVisible"
    />

    <UiDialog
      :visible="deleteVisible"
      title="删除项目"
      :icon="Trash2"
      :close-on-mask="!store.deleting"
      @update:visible="handleDeleteVisible"
    >
      <p class="delete-project__text">
        确定移除项目「{{ deleteTarget?.name }}」吗？
      </p>

      <label class="delete-project__files">
        <input v-model="deleteFiles" type="checkbox" :disabled="store.deleting" />
        <span class="delete-project__files-text">
          <span class="delete-project__files-title">同时删除项目目录及文件</span>
          <span class="delete-project__files-hint">
            {{
              deleteFiles
                ? '项目目录及其文件将一并删除，该操作不可撤销。'
                : '只从列表里移除，文件留在工作区里，之后可以再用「导入项目」加回来。'
            }}
          </span>
        </span>
      </label>

      <p v-if="store.error" class="delete-project__error">
        <CircleAlert :size="13" />
        <span>{{ store.error }}</span>
      </p>

      <template #actions>
        <UiButton variant="ghost" :disabled="store.deleting" @click="handleDeleteVisible(false)">
          取消
        </UiButton>
        <UiButton
          :variant="deleteFiles ? 'danger' : 'primary'"
          :loading="store.deleting"
          @click="confirmDelete"
        >
          {{ store.deleting ? '处理中…' : deleteFiles ? '删除' : '移除' }}
        </UiButton>
      </template>
    </UiDialog>
  </div>
</template>

<style scoped>
.workspace-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 100%;
  width: 100%;
}

.workspace-pagination {
  display: flex;
  flex-shrink: 0;
  justify-content: flex-end;
}

.workspace-header {
  display: flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.workspace-header__search {
  display: flex;
  align-items: center;
  gap: 8px;
}

.workspace-header__actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.workspace-state {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 96px 0;
  color: var(--text-muted);
  font-size: 13px;
}

.workspace-state__retry {
  padding: 4px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--accent);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.workspace-state__retry:hover {
  background: var(--surface-hover);
}

.workspace__grid {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 16px;
  align-content: start;
}

.project-card-wrap {
  position: relative;
  display: flex;
  min-width: 0;
}

.project-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-height: 148px;
  box-sizing: border-box;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: inherit;
  text-decoration: none;
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease,
    transform 150ms ease;
}

.project-card__actions {
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 150ms ease;
}

.project-card-wrap:hover .project-card__actions,
.project-card-wrap:focus-within .project-card__actions {
  opacity: 1;
}

.project-card__action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.project-card__action:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.project-card__action.is-danger:hover {
  background: var(--surface-hover);
  color: var(--danger);
}

.project-card__action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.delete-project__text {
  margin: 0;
  color: var(--text);
  font-size: 13px;
  line-height: 1.7;
  word-break: break-word;
}

/* 与导入弹窗里的勾选项保持一致：surface 底 + 淡边框的卡片，复选框用强调色 */
.delete-project__files {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 14px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  cursor: pointer;
}

.delete-project__files input {
  flex-shrink: 0;
  margin-top: 2px;
  accent-color: var(--accent);
}

.delete-project__files-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.delete-project__files-title {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.delete-project__files-hint {
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.delete-project__error {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.6;
}

.delete-project__error svg {
  flex-shrink: 0;
  margin-top: 2px;
}

.project-card:hover {
  border-color: var(--border-strong);
  box-shadow:
    var(--shadow-1),
    0 8px 20px -10px rgba(15, 15, 15, 0.22);
  transform: translateY(-1px);
}

.project-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.project-card__head {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.project-card__name {
  min-width: 0;
  margin: 0;
  padding-right: 52px;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  color: var(--text);
  word-break: break-word;
}

.project-card__desc {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.6;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.project-card__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin-top: auto;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

.project-card__meta > * {
  flex-shrink: 0;
  white-space: nowrap;
}

.project-card__tag {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text);
  font-weight: 500;
}

.project-card__tag--self {
  background: var(--accent-soft);
  color: var(--accent-text);
}

@media (prefers-reduced-motion: reduce) {
  .project-card {
    transition: none;
  }

  .project-card:hover {
    transform: none;
  }
}
</style>
