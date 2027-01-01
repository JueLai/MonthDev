<script setup lang="ts">
import { computed } from 'vue'
import UiContextMenu from '../ui/UiContextMenu.vue'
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
/** 文档根下四个默认分类目录（设计 / 开发 / 接口 / 测试文档）：不允许重命名与删除 */
const isDefaultCategory = computed(() => {
  const path = store.treeMenu?.path
  return Boolean(path && store.isDefaultDocCategoryPath(path))
})
const targetDir = computed(() => {
  if (!store.treeMenu?.path) {
    return docsMode.value ? store.docsMenuRoot || store.defaultDocsRoot : null
  }
  if (isDirectory.value) return store.treeMenu.path

  const path = store.treeMenu.path
  const index = path.lastIndexOf('/')
  if (index !== -1) return path.slice(0, index)
  // 文档文件直接挂在块的根上（如 user:MonthDev.md）：回到对应块的根目录
  if (docsMode.value) return store.docRootKey(store.docSourceOf(path))
  return null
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
  // 文档路径带了来源前缀，写到剪贴板时只给真实的相对路径
  navigator.clipboard.writeText(docsMode.value ? store.docPathOf(path) : path)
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

function referencePath(path: string): string {
  if (!docsMode.value) return path
  // 文档引用用真实相对路径；用户文档库带保留前缀，与 Agent 侧的 user-docs/ 对齐
  if (store.docSourceOf(path) === 'user') return `user-docs/${store.docPathOf(path)}`
  return store.docPathOf(path)
}

function addReference() {
  const path = store.treeMenu?.path
  if (!path) return
  store.closeTreeMenu()
  emit('add-reference', referencePath(path))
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
</script>

<template>
  <UiContextMenu
    :visible="Boolean(store.treeMenu) && !isAssets"
    :x="store.treeMenu?.x ?? 0"
    :y="store.treeMenu?.y ?? 0"
    @close="store.closeTreeMenu"
  >
    <template v-if="multiSelect">
      <div class="ui-menu__hint">已选择 {{ selectedList.length }} 项</div>
      <button type="button" class="ui-menu__item" role="menuitem" @click="copySelectedPaths">
        复制相对路径
      </button>
      <button type="button" class="ui-menu__item" role="menuitem" @click="addSelectedReferences">
        添加到引用
      </button>
      <div class="ui-menu__separator" />
      <button type="button" class="ui-menu__item" role="menuitem" @click="removeSelected">
        删除所选
      </button>
    </template>

    <template v-else-if="!node">
      <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('file')">
        创建文件
      </button>
      <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('directory')">
        创建文件夹
      </button>
      <div class="ui-menu__separator" />
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="!store.clipboard"
        @click="paste"
      >
        粘贴
      </button>
    </template>

    <template v-else-if="isRepoNode">
      <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('file')">
        创建文件
      </button>
      <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('directory')">
        创建文件夹
      </button>
      <div class="ui-menu__separator" />
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="!store.clipboard"
        @click="paste"
      >
        粘贴
      </button>
    </template>

    <template v-else-if="isDirectory">
      <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('file')">
        创建文件
      </button>
      <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('directory')">
        创建文件夹
      </button>
      <div class="ui-menu__separator" />
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="!store.clipboard"
        @click="paste"
      >
        粘贴
      </button>
      <div class="ui-menu__separator" />
      <button type="button" class="ui-menu__item" role="menuitem" @click="copy('copy')">
        复制
      </button>
      <button type="button" class="ui-menu__item" role="menuitem" @click="copy('cut')">
        剪切
      </button>
      <div class="ui-menu__separator" />
      <button type="button" class="ui-menu__item" role="menuitem" @click="copyRelativePath">
        复制相对路径
      </button>
      <button
        v-if="!docsMode"
        type="button"
        class="ui-menu__item"
        role="menuitem"
        @click="reveal"
      >
        {{ explorerLabel }}
      </button>
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="isDefaultCategory"
        :title="isDefaultCategory ? '默认分类目录不允许重命名' : undefined"
        @click="rename"
      >
        重命名
      </button>
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="isDefaultCategory"
        :title="isDefaultCategory ? '默认分类目录不允许删除' : undefined"
        @click="remove"
      >
        删除
      </button>
    </template>

    <template v-else>
      <!-- 文档树：文件节点也给新建入口，落在该文件所在目录（代码树仍在目录/根节点上新建） -->
      <template v-if="docsMode">
        <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('file')">
          创建文件
        </button>
        <button type="button" class="ui-menu__item" role="menuitem" @click="createNode('directory')">
          创建文件夹
        </button>
        <div class="ui-menu__separator" />
      </template>
      <button type="button" class="ui-menu__item" role="menuitem" @click="copy('copy')">
        复制
      </button>
      <button type="button" class="ui-menu__item" role="menuitem" @click="copy('cut')">
        剪切
      </button>
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="!store.clipboard"
        @click="paste"
      >
        粘贴
      </button>
      <div class="ui-menu__separator" />
      <button type="button" class="ui-menu__item" role="menuitem" @click="copyRelativePath">
        复制相对路径
      </button>
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        @click="addReference"
      >
        添加到引用
      </button>
      <button
        v-if="!docsMode"
        type="button"
        class="ui-menu__item"
        role="menuitem"
        @click="openDiff"
      >
        查看差异
      </button>
      <button
        v-if="!docsMode"
        type="button"
        class="ui-menu__item"
        role="menuitem"
        @click="reveal"
      >
        {{ explorerLabel }}
      </button>
      <button
        v-if="isHtml"
        type="button"
        class="ui-menu__item"
        role="menuitem"
        @click="openInBrowser"
      >
        在浏览器中打开
      </button>
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="isDefaultCategory"
        @click="rename"
      >
        重命名
      </button>
      <button
        type="button"
        class="ui-menu__item"
        role="menuitem"
        :disabled="isDefaultCategory"
        @click="remove"
      >
        删除
      </button>
    </template>
  </UiContextMenu>
</template>
