<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Folder, FolderMinus, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import UiAvatar from '../ui/UiAvatar.vue'
import { directFaviconUrl, faviconApiUrl, hostOf } from '../../api/nav'
import { useWorkspaceStore } from '../../stores/workspace'
import type { NavFolder, NavShortcut } from '../../stores/nav'

interface Tile {
  shortcut: NavShortcut
  title: string
  /** 外链主机名（用于取 favicon），项目快捷方式为空 */
  host: string
  /** 已失效的项目 id（项目被删除） */
  projectId: string
  logoUrl: string
  missing: boolean
}

const props = withDefaults(
  defineProps<{
    shortcuts: NavShortcut[]
    /** 要被展示的文件夹（内含多少个快捷方式由 countOf 提供） */
    folders?: NavFolder[]
    /** 文件夹内的快捷方式数量 */
    folderCount?: (folderId: string) => number
    /** 是否显示末尾的「添加快捷」卡片 */
    showAdd?: boolean
    /** 是否显示「移出文件夹」按钮（在文件夹弹窗里用） */
    showMoveOut?: boolean
    /** 是否允许拖拽排序（文件夹弹窗里也允许） */
    sortable?: boolean
  }>(),
  { folders: () => [], folderCount: undefined, showAdd: true, showMoveOut: false, sortable: true },
)

const emit = defineEmits<{
  (e: 'add'): void
  (e: 'edit', shortcut: NavShortcut): void
  (e: 'remove', shortcut: NavShortcut): void
  (e: 'open-folder', folder: NavFolder): void
  (e: 'edit-folder', folder: NavFolder): void
  (e: 'remove-folder', folder: NavFolder): void
  /** 把快捷方式拖进了某个文件夹 */
  (e: 'move', shortcutId: string, folderId: string): void
  /** 把快捷方式从当前文件夹移出（回到未分组） */
  (e: 'move-out', shortcut: NavShortcut): void
  /** 拖拽排序：把 draggedId 放到 targetId 前/后 */
  (e: 'reorder', draggedId: string, targetId: string, after: boolean): void
}>()

/** 正在被拖拽的条目 id（文件夹与快捷方式共用一套拖拽状态） */
const draggingId = ref('')
/** 正在被拖拽的是否为文件夹 */
const draggingFolder = ref(false)
const dropTarget = ref('')
/** 指向插入位置的视觉提示：哪张卡片、插在哪侧 */
const insertHint = ref<{ id: string; after: boolean } | null>(null)

const gridEl = ref<HTMLElement | null>(null)

function startDrag(event: DragEvent, id: string, isFolder: boolean): void {
  if (!props.sortable) {
    event.preventDefault()
    return
  }
  draggingId.value = id
  draggingFolder.value = isFolder
  insertHint.value = null
  if (!event.dataTransfer) return
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', id)
}

function endDrag(): void {
  draggingId.value = ''
  draggingFolder.value = false
  dropTarget.value = ''
  insertHint.value = null
}

/** 捕获当前所有卡片的屏幕位置，供 FLIP 动画对比 */
function captureRects(): Map<string, DOMRect> {
  const rects = new Map<string, DOMRect>()
  const grid = gridEl.value
  if (!grid) return rects
  grid.querySelectorAll<HTMLElement>('[data-tile-id]').forEach((el) => {
    const id = el.dataset.tileId
    if (id) rects.set(id, el.getBoundingClientRect())
  })
  return rects
}

/** FLIP：位置发生变化的卡片从旧位置平滑滑到新位置 */
function playFlip(before: Map<string, DOMRect>): void {
  const grid = gridEl.value
  if (!grid) return
  grid.querySelectorAll<HTMLElement>('[data-tile-id]').forEach((el) => {
    const id = el.dataset.tileId
    const from = id ? before.get(id) : undefined
    if (!from || typeof el.animate !== 'function') return
    const to = el.getBoundingClientRect()
    const dx = from.left - to.left
    const dy = from.top - to.top
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
    el.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
      { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
  })
}

/** 请求把当前拖拽项移到目标卡片前/后，并接上 FLIP 动画 */
function requestReorder(targetId: string, after: boolean): void {
  if (!draggingId.value || targetId === draggingId.value) return
  if (insertHint.value?.id === targetId && insertHint.value.after === after) return
  insertHint.value = { id: targetId, after }
  const before = captureRects()
  emit('reorder', draggingId.value, targetId, after)
  // 等父级把新顺序写回 props、DOM 更新之后再播动画
  void nextTick(() => playFlip(before))
}

/** 根据指针位置判断应该插在目标卡片的左侧还是右侧 */
function isAfter(event: DragEvent, el: HTMLElement | null): boolean {
  if (!el) return false
  const rect = el.getBoundingClientRect()
  return event.clientX > rect.left + rect.width / 2
}

function onDragOverFolder(event: DragEvent, folder: NavFolder): void {
  if (!draggingId.value) return
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'

  // 拖的是快捷方式：放到文件夹上 = 移进文件夹
  if (!draggingFolder.value) {
    event.preventDefault()
    dropTarget.value = folder.id
    insertHint.value = null
    return
  }

  // 拖的是文件夹：在文件夹之间排序
  if (folder.id === draggingId.value) return
  event.preventDefault()
  requestReorder(folder.id, isAfter(event, event.currentTarget as HTMLElement))
}

function onDragOverShortcut(event: DragEvent, shortcutId: string): void {
  if (!draggingId.value || draggingFolder.value) return
  if (shortcutId === draggingId.value) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  requestReorder(shortcutId, isAfter(event, event.currentTarget as HTMLElement))
}

function onDragLeaveFolder(folder: NavFolder): void {
  if (dropTarget.value === folder.id) dropTarget.value = ''
  if (insertHint.value?.id === folder.id) insertHint.value = null
}

function onDragLeaveShortcut(shortcutId: string): void {
  if (insertHint.value?.id === shortcutId) insertHint.value = null
}

function onDropOnFolder(event: DragEvent, folder: NavFolder): void {
  if (!draggingId.value) return
  event.preventDefault()
  // 只有把快捷方式拖到文件夹上才是「移入文件夹」，文件夹之间的拖放已实时排好序
  if (!draggingFolder.value) emit('move', draggingId.value, folder.id)
  endDrag()
}

function insertClass(id: string): string {
  const hint = insertHint.value
  if (!hint || hint.id !== id) return ''
  return hint.after ? 'is-insert-after' : 'is-insert-before'
}

function countOf(folder: NavFolder): number {
  return props.folderCount ? props.folderCount(folder.id) : 0
}

const workspace = useWorkspaceStore()
/**
 * 图标加载阶段：0 = 后端代理抓取，1 = 直连站点 /favicon.ico，2 = 失败，回退到首字母。
 * 用独立映射而不是布尔值，才能在两个地址之间依次重试。
 */
const iconStage = ref<Record<string, number>>({})

const tiles = computed<Tile[]>(() =>
  props.shortcuts.map((shortcut) => {
    if (shortcut.projectId) {
      const project = workspace.projectById(shortcut.projectId)
      return {
        shortcut,
        title: shortcut.title || project?.name || '项目已删除',
        host: '',
        projectId: shortcut.projectId,
        logoUrl: project?.logo_url ?? '',
        missing: !project && !workspace.loading ? true : false,
      }
    }

    const host = hostOf(shortcut.url)

    return {
      shortcut,
      title: shortcut.title || host || shortcut.url,
      host,
      projectId: '',
      logoUrl: '',
      missing: false,
    }
  }),
)

function initial(title: string): string {
  return title.trim().slice(0, 1).toUpperCase() || '?'
}

function stageOf(id: string): number {
  return iconStage.value[id] ?? 0
}

function iconSrc(tile: Tile): string {
  return stageOf(tile.shortcut.id) === 0
    ? faviconApiUrl(tile.shortcut.url)
    : directFaviconUrl(tile.host)
}

function hasIcon(tile: Tile): boolean {
  return !!tile.host && stageOf(tile.shortcut.id) < 2
}

function handleIconError(id: string): void {
  iconStage.value = { ...iconStage.value, [id]: stageOf(id) + 1 }
}
</script>

<template>
  <div ref="gridEl" class="nav-grid">
    <!-- 文件夹：点击打开弹窗查看其中的快捷方式；可接收拖入的快捷方式 -->
    <div
      v-for="folder in props.folders"
      :key="folder.id"
      :data-tile-id="folder.id"
      class="nav-tile nav-tile--folder"
      :class="[
        insertClass(folder.id),
        {
          'is-drop-target': dropTarget === folder.id,
          'is-drop-ready': !!draggingId && !draggingFolder && dropTarget !== folder.id,
          'is-dragging': draggingId === folder.id,
        },
      ]"
      :draggable="sortable"
      @dragstart="startDrag($event, folder.id, true)"
      @dragend="endDrag"
      @dragover="onDragOverFolder($event, folder)"
      @dragleave="onDragLeaveFolder(folder)"
      @drop="onDropOnFolder($event, folder)"
    >
      <button
        type="button"
        class="nav-tile__body"
        :title="`${folder.name}（${countOf(folder)} 个快捷方式）`"
        @click="emit('open-folder', folder)"
      >
        <span class="nav-tile__icon nav-tile__icon--folder">
          <Folder :size="16" />
          <span v-if="countOf(folder)" class="nav-tile__count">{{ countOf(folder) }}</span>
        </span>
        <span class="nav-tile__label">{{ folder.name }}</span>
      </button>

      <div class="nav-tile__actions">
        <button
          type="button"
          class="nav-tile__action"
          :aria-label="`重命名文件夹 ${folder.name}`"
          title="重命名"
          @click.stop.prevent="emit('edit-folder', folder)"
        >
          <Pencil :size="12" />
        </button>
        <button
          type="button"
          class="nav-tile__action is-danger"
          :aria-label="`删除文件夹 ${folder.name}`"
          title="删除文件夹"
          @click.stop.prevent="emit('remove-folder', folder)"
        >
          <Trash2 :size="12" />
        </button>
      </div>
    </div>

    <div
      v-for="tile in tiles"
      :key="tile.shortcut.id"
      :data-tile-id="tile.shortcut.id"
      class="nav-tile"
      :class="[
        insertClass(tile.shortcut.id),
        { 'is-missing': tile.missing, 'is-dragging': draggingId === tile.shortcut.id },
      ]"
      :draggable="sortable"
      @dragstart="startDrag($event, tile.shortcut.id, false)"
      @dragend="endDrag"
      @dragover="onDragOverShortcut($event, tile.shortcut.id)"
      @dragleave="onDragLeaveShortcut(tile.shortcut.id)"
      @drop.prevent="endDrag"
    >
      <RouterLink
        v-if="tile.projectId"
        class="nav-tile__body"
        :to="{ name: 'workbench', params: { projectId: tile.projectId } }"
        :title="tile.missing ? '项目已不存在' : tile.title"
      >
        <span class="nav-tile__icon">
          <UiAvatar :src="tile.logoUrl" :name="tile.title" :size="26" />
        </span>
        <span class="nav-tile__label">{{ tile.title }}</span>
      </RouterLink>

      <a
        v-else
        class="nav-tile__body"
        :href="tile.shortcut.url"
        target="_blank"
        rel="noopener noreferrer"
        :title="tile.shortcut.url"
      >
        <span class="nav-tile__icon">
          <img
            v-if="hasIcon(tile)"
            :key="`${tile.shortcut.id}-${stageOf(tile.shortcut.id)}`"
            class="nav-tile__favicon"
            :src="iconSrc(tile)"
            alt=""
            loading="lazy"
            @error="handleIconError(tile.shortcut.id)"
          />
          <span v-else class="nav-tile__letter">{{ initial(tile.title) }}</span>
        </span>
        <span class="nav-tile__label">{{ tile.title }}</span>
      </a>

      <div class="nav-tile__actions">
        <button
          v-if="showMoveOut"
          type="button"
          class="nav-tile__action"
          :aria-label="`将 ${tile.title} 移出文件夹`"
          title="移出文件夹"
          @click.stop.prevent="emit('move-out', tile.shortcut)"
        >
          <FolderMinus :size="12" />
        </button>
        <button
          type="button"
          class="nav-tile__action"
          :aria-label="`编辑快捷方式 ${tile.title}`"
          title="编辑"
          @click.stop.prevent="emit('edit', tile.shortcut)"
        >
          <Pencil :size="12" />
        </button>
        <button
          type="button"
          class="nav-tile__action is-danger"
          :aria-label="`删除快捷方式 ${tile.title}`"
          title="删除"
          @click.stop.prevent="emit('remove', tile.shortcut)"
        >
          <Trash2 :size="12" />
        </button>
      </div>
    </div>

    <button v-if="showAdd" type="button" class="nav-tile nav-tile--add" @click="emit('add')">
      <span class="nav-tile__icon nav-tile__icon--add">
        <Plus :size="16" />
      </span>
      <span class="nav-tile__label">添加快捷</span>
    </button>
  </div>
</template>

<style scoped>
.nav-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 8px;
}

.nav-tile {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 64px;
  border: 1px solid var(--glass-border);
  border-radius: 11px;
  background: var(--glass-bg);
  box-shadow: var(--glass-shadow);
  -webkit-backdrop-filter: blur(14px) saturate(1.4);
  backdrop-filter: blur(14px) saturate(1.4);
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 180ms ease,
    border-color 180ms ease,
    box-shadow 180ms ease,
    opacity 180ms ease;
}

.nav-tile:hover {
  transform: translateY(-2px);
  border-color: var(--accent-line);
  background: var(--glass-bg-hover);
  box-shadow: 0 12px 26px -16px rgba(15, 17, 21, 0.5);
}

.nav-tile:active {
  transform: translateY(-1px) scale(0.985);
}

.nav-tile.is-missing {
  opacity: 0.6;
}

/* 被拖起的那张卡片：变淡 + 虚线边，表示“正在移动” */
.nav-tile.is-dragging {
  border-color: var(--accent);
  border-style: dashed;
  opacity: 0.4;
  transform: none;
}

/* 插入位置提示：在目标卡片左/右侧画一条主题色竖线 */
.nav-tile.is-insert-before::before,
.nav-tile.is-insert-after::after {
  content: '';
  position: absolute;
  top: 6px;
  bottom: 6px;
  width: 2px;
  border-radius: 2px;
  background: var(--accent);
  box-shadow: 0 0 8px 1px var(--accent-line);
  animation: nav-insert-in 140ms ease-out;
}

.nav-tile.is-insert-before::before {
  left: -5px;
}

.nav-tile.is-insert-after::after {
  right: -5px;
}

@keyframes nav-insert-in {
  from {
    opacity: 0;
    transform: scaleY(0.4);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.nav-tile__body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 100%;
  min-height: 64px;
  justify-content: center;
  padding: 8px 5px;
  color: var(--text);
  font-size: 11px;
  text-align: center;
  text-decoration: none;
}

.nav-tile__icon {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
}

.nav-tile__favicon {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  object-fit: contain;
}

.nav-tile__icon--add {
  border: 1px dashed var(--border-strong);
  background: transparent;
  color: var(--text-subtle);
}

/* 文件夹卡片：body 是 <button>，要清掉浏览器默认的按钮边框与底色 */
.nav-tile--folder .nav-tile__body {
  border: none;
  border-radius: inherit;
  background: transparent;
  cursor: pointer;
  font-family: inherit;
}

.nav-tile--folder .nav-tile__body:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.nav-tile__icon--folder {
  position: relative;
  background: var(--accent-soft);
  color: var(--accent-text);
}

.nav-tile__count {
  position: absolute;
  right: -3px;
  bottom: -3px;
  min-width: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: var(--solid-bg);
  color: var(--solid-text);
  font-size: 9px;
  font-weight: 600;
  line-height: 14px;
  text-align: center;
}

/* 拖拽高亮：正在拖拽时所有文件夹给一圈淡提示，命中的那个变实 */
.nav-tile--folder.is-drop-ready {
  border-color: var(--accent-line);
  border-style: dashed;
}

.nav-tile--folder.is-drop-target {
  border-color: var(--accent);
  background: var(--accent-soft);
  transform: translateY(-2px) scale(1.04);
}

/* 文件夹里的小图标在接收拖入时轻微呼吸，提示可以放进去 */
.nav-tile--folder.is-drop-target .nav-tile__icon--folder {
  animation: nav-folder-pulse 700ms ease-in-out infinite alternate;
}

@keyframes nav-folder-pulse {
  from {
    transform: scale(1);
  }
  to {
    transform: scale(1.12);
  }
}

.nav-tile__label {
  max-width: 100%;
  overflow: hidden;
  color: var(--text);
  font-size: 11px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-tile--add {
  /* 与普通卡片（icon 在上、文字在下）保持同样的纵向布局 */
  flex-direction: column;
  gap: 6px;
  padding: 8px 5px;
  cursor: pointer;
  font-family: inherit;
}

.nav-tile--add .nav-tile__label {
  color: var(--text-muted);
}

.nav-tile__actions {
  position: absolute;
  top: 3px;
  right: 3px;
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity 120ms ease;
}

.nav-tile:hover .nav-tile__actions,
.nav-tile:focus-within .nav-tile__actions {
  opacity: 1;
}

.nav-tile__action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.nav-tile__action:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.nav-tile__action.is-danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.nav-tile__action:focus-visible,
.nav-tile--add:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .nav-tile,
  .nav-tile__actions,
  .nav-tile__action {
    transition: none;
  }

  .nav-tile:hover,
  .nav-tile:active {
    transform: none;
  }

  .nav-tile--folder.is-drop-target .nav-tile__icon--folder {
    animation: none;
  }
}
</style>
