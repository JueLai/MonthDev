<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight, Folder, FolderOpen, Trash2 } from 'lucide-vue-next'
import { useEditorStore } from '../../stores/editor'
import { isTightDoubleClick } from '../../utils/doubleClick'
import FileTypeIcon from './FileTypeIcon.vue'
import TreeInlineInput from './TreeInlineInput.vue'
import type { FileNode } from '../../types/editor'

const props = withDefaults(
  defineProps<{
    nodes: FileNode[]
    depth?: number
    parentPath?: string
    /** 外部文件拖入时命中的目录路径，仅用于高亮 */
    dropTarget?: string | null
  }>(),
  {
    depth: 0,
    parentPath: '',
    dropTarget: null,
  },
)

const emit = defineEmits<{
  (e: 'open-file', path: string): void
}>()

const store = useEditorStore()

function openFile(path: string) {
  void store.openFile(path)
  emit('open-file', path)
}

/** Ctrl 切换选中、Shift 区间选择；两者都不按时沿用原来的打开/展开行为 */
function handleFileClick(event: MouseEvent, path: string) {
  if (event.ctrlKey || event.metaKey) {
    store.selectTreePath(path, { ctrl: true })
    return
  }
  if (event.shiftKey) {
    store.selectTreePath(path, { shift: true })
    return
  }
  // 双击（自定义的严格判定）才进重命名，避免连续点击误触
  if (isTightDoubleClick(event, path)) {
    store.openRenameDialog(path, 'code')
    return
  }
  store.selectTreePath(path)
  openFile(path)
}

function handleDirectoryClick(event: MouseEvent, path: string) {
  if (event.ctrlKey || event.metaKey) {
    store.selectTreePath(path, { ctrl: true })
    return
  }
  if (event.shiftKey) {
    store.selectTreePath(path, { shift: true })
    return
  }
  if (isTightDoubleClick(event, path)) {
    store.openRenameDialog(path, 'code')
    return
  }
  store.resetSelectionAnchor(path)
  store.toggleExpanded(path)
}

/** 行内删除入口：与右键菜单走同一条删除动作（含未保存修改与不可撤销提示） */
function requestDelete(node: FileNode) {
  store.closeTreeMenu()
  store.requestDelete(node.path)
}

const entry = computed(() => store.entryDialog)
const createState = computed(() => {
  const state = entry.value
  if (!state || state.kind !== 'code' || state.mode === 'rename') return null
  return (state.parent ?? '') === props.parentPath ? state : null
})

function renameState(node: FileNode) {
  const state = entry.value
  if (!state || state.kind !== 'code' || state.mode !== 'rename') return null
  return state.path === node.path ? state : null
}

function rowStyle(depth: number) {
  const images: string[] = []
  const positions: string[] = []
  const sizes: string[] = []

  for (let level = 0; level < depth; level += 1) {
    images.push('linear-gradient(var(--border-strong), var(--border-strong))')
    positions.push(`${14 + level * 13}px 0`)
    sizes.push('1px 100%')
  }

  return {
    paddingLeft: `${8 + depth * 13}px`,
    backgroundImage: images.length ? images.join(', ') : undefined,
    backgroundPosition: positions.length ? positions.join(', ') : undefined,
    backgroundSize: sizes.length ? sizes.join(', ') : undefined,
    backgroundRepeat: images.length ? 'no-repeat' : undefined,
  }
}
</script>

<template>
  <ul class="file-tree">
    <li v-if="createState" class="file-tree__inline">
      <TreeInlineInput
        :key="`${createState.mode}:${createState.parent ?? ''}`"
        :depth="depth"
        :mode="createState.mode"
        :initial-name="createState.name"
        :busy="store.entryBusy"
        @submit="store.submitEntryDialog"
        @cancel="store.closeEntryDialog"
      />
    </li>

    <li
      v-for="node in nodes"
      :key="node.path"
      :data-drop-dir="node.type === 'directory' ? node.path : undefined"
    >
      <TreeInlineInput
        v-if="renameState(node)"
        :key="`rename:${node.path}`"
        :depth="depth"
        mode="rename"
        :initial-name="renameState(node)?.name ?? ''"
        :busy="store.entryBusy"
        @submit="store.submitEntryDialog"
        @cancel="store.closeEntryDialog"
      />
      <div v-else-if="node.type === 'directory'" class="file-tree__row">
        <button
          type="button"
          class="file-tree__item"
          :class="{
            'is-drop-target': dropTarget === node.path,
            'is-selected': store.selectedPaths.has(node.path),
          }"
          :style="rowStyle(depth)"
          @click="handleDirectoryClick($event, node.path)"
          @contextmenu.stop.prevent="store.openTreeMenu($event, node.path)"
        >
          <ChevronRight class="file-tree__chevron" :class="{ 'is-open': store.expandedPaths.has(node.path) }" :size="13" />
          <FolderOpen
            v-if="store.expandedPaths.has(node.path)"
            class="file-tree__folder"
            :size="15"
          />
          <Folder v-else class="file-tree__folder" :size="15" />
          <span class="file-tree__name">{{ node.name }}</span>
        </button>
        <button
          type="button"
          class="file-tree__delete"
          :title="`删除 ${node.name}`"
          :aria-label="`删除 ${node.name}`"
          @click.stop="requestDelete(node)"
        >
          <Trash2 :size="12" />
        </button>
      </div>

      <div v-else class="file-tree__row">
        <button
          type="button"
          class="file-tree__item"
          :class="{
            'is-active': store.activePath === node.path,
            'is-selected': store.selectedPaths.has(node.path),
          }"
          :style="rowStyle(depth)"
          @click="handleFileClick($event, node.path)"
          @contextmenu.stop.prevent="store.openTreeMenu($event, node.path)"
        >
          <span class="file-tree__dot-slot" aria-hidden="true" />
          <FileTypeIcon :name="node.name" />
          <span class="file-tree__name">{{ node.name }}</span>
        </button>
        <button
          type="button"
          class="file-tree__delete"
          :title="`删除 ${node.name}`"
          :aria-label="`删除 ${node.name}`"
          @click.stop="requestDelete(node)"
        >
          <Trash2 :size="12" />
        </button>
      </div>

      <div
        v-if="
          node.type === 'directory' &&
          store.expandedPaths.has(node.path) &&
          store.treeDirLoading.has(node.path)
        "
        class="file-tree__loading"
        :style="{ paddingLeft: `${20 + (depth + 1) * 13}px` }"
      >
        加载中…
      </div>
      <FileTree
        v-else-if="node.type === 'directory' && store.expandedPaths.has(node.path) && node.children"
        :nodes="node.children"
        :depth="depth + 1"
        :parent-path="node.path"
        :drop-target="dropTarget"
        @open-file="emit('open-file', $event)"
      />
    </li>
  </ul>
</template>

<style scoped>
.file-tree {
  list-style: none;
  margin: 0;
  padding: 0;
}

.file-tree__row {
  position: relative;
  display: flex;
  align-items: center;
}

/* 懒加载目录展开后、子条目还没回来时占位 */
.file-tree__loading {
  padding-top: 4px;
  padding-bottom: 4px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.file-tree__item {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  padding: 4px 26px 4px 8px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.6;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.file-tree__item .file-tree__chevron {
  flex-shrink: 0;
  color: var(--text-muted);
}

.file-tree__item .file-tree__folder {
  flex-shrink: 0;
  color: var(--text-muted);
}

.file-tree__item:hover {
  background: var(--surface-hover);
}

/* 多选高亮：Ctrl / Shift 选中的节点 */
.file-tree__item.is-selected {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.file-tree__item.is-selected:hover {
  background: var(--accent-soft);
}

.file-tree__item.is-active {
  background: var(--surface-active);
  color: var(--text);
  font-weight: 500;
}

.file-tree__item.is-active:hover {
  background: var(--border-strong);
}

/* 外部文件拖入时高亮命中的目录 */
.file-tree__item.is-drop-target {
  background: var(--accent-soft);
  color: var(--accent-text);
  box-shadow: inset 2px 0 0 var(--accent);
}

.file-tree__item.is-drop-target .file-tree__folder,
.file-tree__item.is-drop-target .file-tree__chevron {
  color: var(--accent-text);
}

/* 行内删除按钮：悬停、选中或键盘聚焦时浮现，点击走与右键菜单相同的删除动作 */
.file-tree__delete {
  position: absolute;
  right: 4px;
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
  opacity: 0;
  transition:
    opacity 120ms ease,
    background-color 120ms ease,
    color 120ms ease;
}

.file-tree__row:hover .file-tree__delete,
.file-tree__row:focus-within .file-tree__delete,
.file-tree__row:has(.is-selected) .file-tree__delete {
  opacity: 1;
}

.file-tree__delete:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.file-tree__delete:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
  opacity: 1;
}

.file-tree__dot-slot {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 13px;
}

.file-tree__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.file-tree__chevron {
  transition: transform 150ms ease;
}

.file-tree__chevron.is-open {
  transform: rotate(90deg);
}

.file-tree__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .file-tree__item,
  .file-tree__chevron,
  .file-tree__delete {
    transition: none;
  }
}
</style>
