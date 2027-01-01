<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Clock, FolderPlus, Image as ImageIcon, Link2, Pin, PinOff } from 'lucide-vue-next'
import AiBrandWordmark from '../components/aichat/AiBrandWordmark.vue'
import NavFolderDialog from '../components/nav/NavFolderDialog.vue'
import NavFolderNameDialog from '../components/nav/NavFolderNameDialog.vue'
import NavSearchBar from '../components/nav/NavSearchBar.vue'
import NavShortcutDialog from '../components/nav/NavShortcutDialog.vue'
import NavShortcutGrid from '../components/nav/NavShortcutGrid.vue'
import NavWallpaper from '../components/nav/NavWallpaper.vue'
import NavWallpaperDialog from '../components/nav/NavWallpaperDialog.vue'
import UiAvatar from '../components/ui/UiAvatar.vue'
import UiConfirmDialog from '../components/ui/UiConfirmDialog.vue'
import { useNavStore } from '../stores/nav'
import { useWorkspaceStore } from '../stores/workspace'
import { useToastStore } from '../stores/toast'
import { formatRelativeTime } from '../utils/time'
import type { NavFolder, NavShortcut } from '../stores/nav'

const RECENT_LIMIT = 8

const nav = useNavStore()
const workspace = useWorkspaceStore()
const toast = useToastStore()

const searchBar = ref<InstanceType<typeof NavSearchBar> | null>(null)
const dialogVisible = ref(false)
const editingShortcut = ref<NavShortcut | null>(null)
/** 新建快捷方式时预选的文件夹（从文件夹弹窗里点「添加」进入） */
const presetFolderId = ref('')

/** 文件夹弹窗 / 新建重命名弹窗 / 删除确认 */
const folderDialogVisible = ref(false)
const openFolderId = ref('')
const folderNameVisible = ref(false)
const editingFolder = ref<NavFolder | null>(null)
const deleteFolderVisible = ref(false)
const deleteFolderTarget = ref<NavFolder | null>(null)

/** 壁纸设置弹窗 */
const wallpaperVisible = ref(false)

/** 顶层直接展示的快捷方式（未分组的） */
const rootShortcuts = computed(() => nav.rootShortcuts())
/** 顶层展示的文件夹（按拖拽后的顺序） */
const rootFolders = computed(() => nav.rootFolders())
const openFolder = computed(() => nav.folderById(openFolderId.value) ?? null)

function countInFolder(folderId: string): number {
  return nav.shortcutsIn(folderId).length
}

const recentProjects = computed(() =>
  [...workspace.projects]
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
    .slice(0, RECENT_LIMIT),
)

function openCreate(folderId = ''): void {
  editingShortcut.value = null
  presetFolderId.value = folderId
  dialogVisible.value = true
}

function openEdit(shortcut: NavShortcut): void {
  editingShortcut.value = shortcut
  presetFolderId.value = shortcut.folderId
  dialogVisible.value = true
}

function openFolderDialog(folder: NavFolder): void {
  openFolderId.value = folder.id
  folderDialogVisible.value = true
}

function openCreateFolder(): void {
  editingFolder.value = null
  folderNameVisible.value = true
}

function openRenameFolder(folder: NavFolder): void {
  editingFolder.value = folder
  folderNameVisible.value = true
}

/** 文件夹命名弹窗提交：重命名或新建 */
function submitFolderName(name: string): void {
  if (editingFolder.value) {
    nav.renameFolder(editingFolder.value.id, name)
    toast.success('文件夹已重命名')
    return
  }
  const existed = nav.folders.some((item) => item.name === name)
  nav.addFolder(name)
  toast.success(existed ? `文件夹「${name}」已存在` : `已新建文件夹「${name}」`)
}

function askRemoveFolder(folder: NavFolder): void {
  deleteFolderTarget.value = folder
  deleteFolderVisible.value = true
}

/** 删除文件夹：其中的快捷方式退回未分组，不会跟着被删 */
function confirmRemoveFolder(): void {
  const target = deleteFolderTarget.value
  if (!target) return
  const count = nav.shortcutsIn(target.id).length
  nav.removeFolder(target.id, 'keep')
  if (openFolderId.value === target.id) folderDialogVisible.value = false
  toast.info(count ? `已删除文件夹，${count} 个快捷方式已回到顶层` : `已删除文件夹「${target.name}」`)
  deleteFolderVisible.value = false
  deleteFolderTarget.value = null
}

/** 拖拽把快捷方式放进文件夹 */
function moveToFolder(shortcutId: string, folderId: string): void {
  const folder = nav.folderById(folderId)
  if (!folder) return
  if (nav.moveShortcut(shortcutId, folderId)) toast.success(`已移入「${folder.name}」`)
}

/** 拖拽排序（文件夹区域与快捷链接区域共用） */
function reorderItem(draggedId: string, targetId: string, after: boolean): void {
  nav.relocate(draggedId, targetId, after)
}

function removeShortcut(shortcut: NavShortcut): void {
  const label = shortcut.title || shortcut.url || '快捷方式'
  nav.removeShortcut(shortcut.id)
  toast.info(`已删除 ${label}`)
}

function togglePin(project: { id: string; name: string }): void {
  const pinned = nav.toggleProjectShortcut(project)
  toast.success(pinned ? `已钉住 ${project.name}` : `已取消钉住 ${project.name}`)
}

function isPinned(projectId: string): boolean {
  return !!nav.findProjectShortcut(projectId)
}

onMounted(() => {
  if (!workspace.projects.length) workspace.loadProjects()
  searchBar.value?.focus()
})
</script>

<template>
  <div class="nav-page">
    <NavWallpaper />

    <button
      type="button"
      class="nav-page__wallpaper-btn"
      title="设置壁纸（仅导航页）"
      aria-label="设置壁纸"
      @click="wallpaperVisible = true"
    >
      <ImageIcon :size="14" />
      <span>壁纸</span>
    </button>

    <div class="nav-page__inner">
      <section class="nav-hero">
        <AiBrandWordmark class="nav-hero__wordmark" :max-font-size="62" :speed="1.4" />
        <p class="nav-hero__slogan">相信自己，剩下交给时间</p>
        <NavSearchBar ref="searchBar" />
      </section>

      <section class="nav-section">
        <header class="nav-section__head">
          <h2 class="nav-section__title">
            <Link2 :size="14" />
            快捷链接
          </h2>
          <div class="nav-section__tools">
            <button type="button" class="nav-section__action" @click="openCreateFolder">
              <FolderPlus :size="13" />
              新建文件夹
            </button>
          </div>
        </header>
        <NavShortcutGrid
          :shortcuts="rootShortcuts"
          :folders="rootFolders"
          :folder-count="countInFolder"
          @add="openCreate()"
          @edit="openEdit"
          @remove="removeShortcut"
          @open-folder="openFolderDialog"
          @edit-folder="openRenameFolder"
          @remove-folder="askRemoveFolder"
          @move="moveToFolder"
          @reorder="reorderItem"
        />
      </section>

      <section class="nav-section">
        <header class="nav-section__head">
          <h2 class="nav-section__title">
            <Clock :size="14" />
            最近项目
          </h2>
          <button type="button" class="nav-section__link" @click="workspace.openProjectManager()">
            查看全部
          </button>
        </header>

        <div v-if="workspace.loading && !workspace.projects.length" class="nav-empty">加载中…</div>
        <div v-else-if="workspace.error" class="nav-empty">
          {{ workspace.error }}
          <button type="button" class="nav-empty__retry" @click="workspace.loadProjects()">重试</button>
        </div>
        <div v-else-if="!recentProjects.length" class="nav-empty">
          还没有项目，点顶部的项目名可以新建一个
        </div>
        <div v-else class="nav-recent">
          <div v-for="project in recentProjects" :key="project.id" class="nav-recent__card">
            <RouterLink
              class="nav-recent__body"
              :to="{ name: 'workbench', params: { projectId: project.id } }"
            >
              <UiAvatar :src="project.logo_url" :name="project.name" :size="32" />
              <span class="nav-recent__text">
                <span class="nav-recent__name">{{ project.name }}</span>
                <span class="nav-recent__meta">{{ formatRelativeTime(project.updated_at) }}</span>
              </span>
            </RouterLink>
            <button
              type="button"
              class="nav-recent__pin"
              :class="{ 'is-active': isPinned(project.id) }"
              :title="isPinned(project.id) ? '取消钉住' : '钉到快捷链接'"
              :aria-label="isPinned(project.id) ? `取消钉住 ${project.name}` : `钉住 ${project.name}`"
              @click="togglePin(project)"
            >
              <component :is="isPinned(project.id) ? PinOff : Pin" :size="13" />
            </button>
          </div>
        </div>
      </section>
    </div>

    <NavShortcutDialog
      v-model:visible="dialogVisible"
      :shortcut="editingShortcut"
      :preset-folder-id="presetFolderId"
    />

    <NavFolderDialog
      v-model:visible="folderDialogVisible"
      :folder="openFolder"
      @add="openCreate"
      @edit="openEdit"
      @remove="removeShortcut"
    />

    <NavFolderNameDialog
      v-model:visible="folderNameVisible"
      :folder="editingFolder"
      @submit="submitFolderName"
    />

    <NavWallpaperDialog v-model:visible="wallpaperVisible" />

    <UiConfirmDialog
      v-model:visible="deleteFolderVisible"
      :title="`删除文件夹「${deleteFolderTarget?.name ?? ''}」`"
      confirm-text="删除"
      danger
      @confirm="confirmRemoveFolder"
    >
      {deleteFolderTarget ? countInFolder(deleteFolderTarget.id) : 0} 个快捷方式会回到导航页顶层，不会被删除。
    </UiConfirmDialog>
  </div>
</template>

<style scoped>
.nav-page {
  position: relative;
  height: 100%;
  overflow-y: auto;
  background: var(--bg);
}

/*
 * 黑暗主题：导航页的文字统一提亮成白色。
 * 导航页常配壁纸，灰字落在偏亮的壁纸上几乎看不清；这里覆盖文字类 token
 * （自定义属性会继承到搜索框、卡片等子组件），而 --solid-* 这类实心按钮配色不动。
 */
:global(:root[data-theme='dark']) .nav-page {
  --text: #ffffff;
  --text-muted: rgba(255, 255, 255, 0.9);
  --text-subtle: rgba(255, 255, 255, 0.72);
}

/* 「查看全部」链接用的是强调色，也一起提白 */
:global(:root[data-theme='dark']) .nav-page .nav-section__link {
  color: #ffffff;
}

/* 壁纸入口：固定在右上角，不占内容流 */
.nav-page__wallpaper-btn {
  position: absolute;
  top: 14px;
  right: 18px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: var(--glass-bg);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease;
}

.nav-page__wallpaper-btn:hover {
  border-color: var(--accent-line);
  background: var(--glass-bg-hover);
  color: var(--text);
}

.nav-page__wallpaper-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.nav-page__inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 26px;
  max-width: 880px;
  margin: 0 auto;
  padding: 44px 24px 56px;
}

.nav-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

/*
 * 字标与标语直接浮在壁纸上，不加任何光晕/底色（那样会让标题区显脏）。
 * 区块标题与「查看全部」则做成跟卡片一致的磨砂小胶囊，对比度靠底色而不是描边。
 */
.nav-hero__wordmark {
  width: 100%;
  max-width: 380px;
  user-select: none;
}

.nav-hero__slogan {
  margin: 0 0 16px;
  color: var(--text-muted);
  font-size: 13px;
  letter-spacing: 0.14em;
}

.nav-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.nav-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

/* 标题做成和卡片同款磨砂小胶囊，对比度来自底色，不靠描边 */
.nav-section__title {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  margin: 0;
  padding: 0 10px 0 8px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: var(--glass-bg);
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  -webkit-backdrop-filter: blur(10px) saturate(1.3);
  backdrop-filter: blur(10px) saturate(1.3);
}

.nav-section__tools {
  display: flex;
  align-items: center;
  gap: 10px;
}

.nav-section__action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: var(--glass-bg);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease;
}

.nav-section__action:hover {
  border-color: var(--accent-line);
  background: var(--glass-bg-hover);
  color: var(--text);
}

.nav-section__action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* 「查看全部」同样做成磨砂胶囊，不用链接蓝（壁纸上蓝字难认） */
.nav-section__link {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--glass-border);
  border-radius: 8px;
  background: var(--glass-bg);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  text-decoration: none;
  cursor: pointer;
  -webkit-backdrop-filter: blur(10px) saturate(1.3);
  backdrop-filter: blur(10px) saturate(1.3);
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease;
}

.nav-section__link:hover {
  border-color: var(--accent-line);
  background: var(--glass-bg-hover);
  color: var(--text);
}

.nav-section__link:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.nav-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 22px;
  border: 1px dashed var(--glass-line);
  border-radius: 14px;
  background: var(--glass-bg);
  color: var(--text-subtle);
  font-size: 13px;
  justify-content: center;
}

.nav-empty__retry {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent-text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  text-decoration: underline;
}

.nav-recent {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}

.nav-recent__card {
  position: relative;
  display: flex;
  align-items: center;
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  background: var(--glass-bg);
  box-shadow: var(--glass-shadow);
  -webkit-backdrop-filter: blur(14px) saturate(1.4);
  backdrop-filter: blur(14px) saturate(1.4);
  transition:
    transform 150ms ease,
    border-color 150ms ease,
    background-color 150ms ease;
}

.nav-recent__card:hover {
  transform: translateY(-2px);
  border-color: var(--accent-line);
  background: var(--glass-bg-hover);
}

.nav-recent__body {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 12px 6px 12px 12px;
  color: var(--text);
  text-decoration: none;
}

.nav-recent__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.nav-recent__name {
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-recent__meta {
  color: var(--text-subtle);
  font-size: 11px;
}

.nav-recent__pin {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  margin-right: 8px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.nav-recent__pin:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.nav-recent__pin.is-active {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.nav-recent__pin:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (max-width: 720px) {
  .nav-page__inner {
    padding: 32px 16px 48px;
  }

  .nav-hero__wordmark {
    max-width: 260px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nav-recent__card,
  .nav-recent__pin,
  .nav-section__action {
    transition: none;
  }

  .nav-recent__card:hover {
    transform: none;
  }
}
</style>
