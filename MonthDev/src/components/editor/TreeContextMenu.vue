<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useEditorStore } from '../../stores/editor'
import { useToastStore } from '../../stores/toast'
import { getErrorMessage } from '../../api/client'
import { previewUrl, revealInExplorer } from '../../api/files'
import { isHtmlFile } from '../../utils/language'
import { revealLabel } from '../../utils/platform'

const props = defineProps<{
  mode?: 'code' | 'docs'
}>()

const emit = defineEmits<{
  (e: 'add-reference', path: string): void
  (e: 'add-references', paths: string[]): void
}>()

const store = useEditorStore()
const toast = useToastStore()
const docsMode = computed(() => props.mode === 'docs')
const explorerLabel = revealLabel()

/** 右键点在多选范围内时，菜单换成批量操作（按文件树顺序） */
const selectedList = computed(() => store.orderedSelection(store.selectedPaths))
const multiSelect = computed(() => {
  const path = store.treeMenu?.path
  if (!path || docsMode.value) return false
  return store.selectedPaths.size > 1 && store.selectedPaths.has(path)
})

const node = computed(() => {
  const path = store.treeMenu?.path
  if (!path) return undefined
  return docsMode.value ? store.resolveDocNode(path) : store.resolveNode(path)
})
const isDirectory = computed(() => node.value?.type === 'directory')
const isRepoNode = computed(() => node.value?.kind === 'repo')
const isHtml = computed(() => Boolean(node.value && isHtmlFile(node.value.name)))
const isAssets = computed(() => {
  const path = store.treeMenu?.path
  return Boolean(docsMode.value && path && store.isDocAssetsPath(path))
})
const targetDir = computed(() => {
  if (!store.treeMenu?.path) return docsMode.value ? store.defaultDocsRoot : null
  if (isDirectory.value) return store.treeMenu.path

  const path = store.treeMenu.path
  const index = path.lastIndexOf('/')
  return index === -1 ? null : path.slice(0, index)
})

function createNode(type: 'file' | 'directory') {
  const dir = targetDir.value
  store.closeTreeMenu()
  store.openCreateDialog(dir, type, docsMode.value ? 'docs' : 'code')
}

function rename() {
  const path = store.treeMenu?.path
  if (!path) return
  store.closeTreeMenu()
  store.openRenameDialog(path, docsMode.value ? 'docs' : 'code')
}

function remove() {
  const path = store.treeMenu?.path
  if (!path) return
  store.closeTreeMenu()
  store.requestDelete(path)
}

function copy(mode: 'copy' | 'cut') {
  const path = store.treeMenu?.path
  if (!path) return

  store.copyNode(path, mode)
  store.closeTreeMenu()
}

async function paste() {
  const target = targetDir.value
  store.closeTreeMenu()

  await store.pasteNode(target, docsMode.value)
}

function copyRelativePath() {
  const path = store.treeMenu?.path
  if (!path) return

  store.closeTreeMenu()
  navigator.clipboard.writeText(path)
}

function openInBrowser() {
  const path = store.treeMenu?.path
  const projectId = store.projectId
  store.closeTreeMenu()
  if (!path || !projectId) return
  window.open(previewUrl(projectId, path), '_blank', 'noopener')
}

function openDiff() {
  const path = store.treeMenu?.path
  if (!path) return

  store.openDiff(path)
  store.closeTreeMenu()
}

function addReference() {
  const path = store.treeMenu?.path
  if (!path) return
  store.closeTreeMenu()
  emit('add-reference', path)
}

function copySelectedPaths() {
  const paths = selectedList.value
  store.closeTreeMenu()
  if (!paths.length) return
  void navigator.clipboard.writeText(paths.join('\n'))
  toast.success(`已复制 ${paths.length} 条相对路径`)
}

function addSelectedReferences() {
  const paths = selectedList.value
  store.closeTreeMenu()
  if (!paths.length) return
  emit('add-references', paths)
}

function removeSelected() {
  const paths = selectedList.value
  store.closeTreeMenu()
  if (!paths.length) return
  store.requestDeletePaths(paths)
}

async function reveal() {
  const path = store.treeMenu?.path ?? ''
  const projectId = store.projectId
  store.closeTreeMenu()
  if (!projectId) return
  try {
    await revealInExplorer(projectId, path)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

function handleGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') store.closeTreeMenu()
}

onMounted(() => {
  window.addEventListener('click', store.closeTreeMenu)
  window.addEventListener('resize', store.closeTreeMenu)
  window.addEventListener('scroll', store.closeTreeMenu, true)
  window.addEventListener('keydown', handleGlobalKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('click', store.closeTreeMenu)
  window.removeEventListener('resize', store.closeTreeMenu)
  window.removeEventListener('scroll', store.closeTreeMenu, true)
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="store.treeMenu && !isAssets"
      class="tree-menu"
      role="menu"
      :style="{ left: `${store.treeMenu.x}px`, top: `${store.treeMenu.y}px` }"
      @contextmenu.prevent
    >
      <template v-if="multiSelect">
        <div class="tree-menu__hint">已选择 {{ selectedList.length }} 项</div>
        <button
          type="button"
          class="tree-menu__item"
          role="menuitem"
          @click="copySelectedPaths"
        >
          复制相对路径
        </button>
        <button
          type="button"
          class="tree-menu__item"
          role="menuitem"
          @click="addSelectedReferences"
        >
          添加到引用
        </button>
        <div class="tree-menu__separator" />
        <button type="button" class="tree-menu__item" role="menuitem" @click="removeSelected">
          删除所选
        </button>
      </template>

      <template v-else-if="!node">
        <button type="button" class="tree-menu__item" role="menuitem" @click="createNode('file')">
          创建文件
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="createNode('directory')">
          创建文件夹
        </button>
        <div class="tree-menu__separator" />
        <button
          type="button"
          class="tree-menu__item"
          role="menuitem"
          :disabled="!store.clipboard"
          @click="paste"
        >
          粘贴
        </button>
      </template>

      <template v-else-if="isRepoNode">
        <button type="button" class="tree-menu__item" role="menuitem" @click="createNode('file')">
          创建文件
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="createNode('directory')">
          创建文件夹
        </button>
        <div class="tree-menu__separator" />
        <button
          type="button"
          class="tree-menu__item"
          role="menuitem"
          :disabled="!store.clipboard"
          @click="paste"
        >
          粘贴
        </button>
      </template>

      <template v-else-if="isDirectory">
        <button type="button" class="tree-menu__item" role="menuitem" @click="createNode('file')">
          创建文件
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="createNode('directory')">
          创建文件夹
        </button>
        <div class="tree-menu__separator" />
        <button
          type="button"
          class="tree-menu__item"
          role="menuitem"
          :disabled="!store.clipboard"
          @click="paste"
        >
          粘贴
        </button>
        <div class="tree-menu__separator" />
        <button type="button" class="tree-menu__item" role="menuitem" @click="copy('copy')">
          复制
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="copy('cut')">
          剪切
        </button>
        <div class="tree-menu__separator" />
        <button type="button" class="tree-menu__item" role="menuitem" @click="copyRelativePath">
          复制相对路径
        </button>
        <button
          v-if="!docsMode"
          type="button"
          class="tree-menu__item"
          role="menuitem"
          @click="reveal"
        >
          {{ explorerLabel }}
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="rename">
          重命名
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="remove">
          删除
        </button>
      </template>

      <template v-else>
        <button type="button" class="tree-menu__item" role="menuitem" @click="copy('copy')">
          复制
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="copy('cut')">
          剪切
        </button>
        <button
          type="button"
          class="tree-menu__item"
          role="menuitem"
          :disabled="!store.clipboard"
          @click="paste"
        >
          粘贴
        </button>
        <div class="tree-menu__separator" />
        <button type="button" class="tree-menu__item" role="menuitem" @click="copyRelativePath">
          复制相对路径
        </button>
        <button
          v-if="!docsMode"
          type="button"
          class="tree-menu__item"
          role="menuitem"
          @click="addReference"
        >
          添加到引用
        </button>
        <button
          v-if="!docsMode"
          type="button"
          class="tree-menu__item"
          role="menuitem"
          @click="openDiff"
        >
          查看差异
        </button>
        <button
          v-if="!docsMode"
          type="button"
          class="tree-menu__item"
          role="menuitem"
          @click="reveal"
        >
          {{ explorerLabel }}
        </button>
        <button
          v-if="isHtml"
          type="button"
          class="tree-menu__item"
          role="menuitem"
          @click="openInBrowser"
        >
          在浏览器中打开
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="rename">
          重命名
        </button>
        <button type="button" class="tree-menu__item" role="menuitem" @click="remove">
          删除
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.tree-menu {
  position: fixed;
  z-index: 100;
  min-width: 176px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.tree-menu__hint {
  padding: 3px 8px 4px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
}

.tree-menu__item {
  display: block;
  width: 100%;
  padding: 4px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.6;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.tree-menu__item:hover:not(:disabled) {
  background: var(--surface-hover);
}

.tree-menu__item:active:not(:disabled) {
  background: var(--surface-active);
}

.tree-menu__item:disabled {
  color: var(--text-disabled);
  cursor: default;
}

.tree-menu__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.tree-menu__separator {
  height: 1px;
  margin: 4px 0;
  background: var(--border);
}
</style>
