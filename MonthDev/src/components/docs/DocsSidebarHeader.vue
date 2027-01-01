<script setup lang="ts">
import { ref } from 'vue'
import { ChevronsDownUp, FilePlus, FolderPlus, Library, RefreshCw } from 'lucide-vue-next'
import DocsLibraryDialog from './DocsLibraryDialog.vue'
import { useEditorStore, type DocSource } from '../../stores/editor'

const props = defineProps<{
  /** 当前块：新建等操作落在该块上（用户文档块没有「新建项目文档库」） */
  block: DocSource
}>()

defineEmits<{ (e: 'update:block', value: DocSource): void }>()

const store = useEditorStore()

const libraryOpen = ref(false)
const creatingLibrary = ref(false)

function create(type: 'file' | 'directory') {
  store.openCreateDialog(store.docRootKey(props.block), type, 'docs')
}

async function submitLibrary(name: string) {
  creatingLibrary.value = true
  const created = await store.createDocLibrary(name)
  creatingLibrary.value = false
  if (created) libraryOpen.value = false
}

async function refresh() {
  await store.refreshDocs(true)
}
</script>

<template>
  <div class="docs-sidebar-header">
    <span class="docs-sidebar-header__title">文档</span>
    <div class="docs-sidebar-header__actions">
      <button
        type="button"
        class="docs-sidebar-header__action"
        title="新建文档"
        aria-label="新建文档"
        @click="create('file')"
      >
        <FilePlus :size="15" />
      </button>
      <button
        type="button"
        class="docs-sidebar-header__action"
        title="新建文件夹"
        aria-label="新建文件夹"
        @click="create('directory')"
      >
        <FolderPlus :size="15" />
      </button>
      <button
        v-if="props.block === 'project'"
        type="button"
        class="docs-sidebar-header__action"
        title="新建项目文档库"
        aria-label="新建项目文档库"
        @click="libraryOpen = true"
      >
        <Library :size="15" />
      </button>
      <button
        type="button"
        class="docs-sidebar-header__action"
        title="刷新"
        aria-label="刷新"
        @click="refresh"
      >
        <RefreshCw :size="15" />
      </button>
      <button
        type="button"
        class="docs-sidebar-header__action"
        title="全部折叠"
        aria-label="全部折叠"
        @click="store.collapseDocsAll()"
      >
        <ChevronsDownUp :size="15" />
      </button>
    </div>

    <DocsLibraryDialog
      :visible="libraryOpen"
      :creating="creatingLibrary"
      @update:visible="libraryOpen = $event"
      @submit="submitLibrary"
    />
  </div>
</template>

<style scoped>
.docs-sidebar-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 34px;
  padding: 0 8px 0 12px;
  border-bottom: 1px solid var(--border);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.docs-sidebar-header__title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--text-muted);
}

.docs-sidebar-header__actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.docs-sidebar-header__action {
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
  transition: background-color 150ms ease;
}

.docs-sidebar-header__action:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.docs-sidebar-header__action:active {
  background: var(--surface-active);
}

.docs-sidebar-header__action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .docs-sidebar-header__action {
    transition: none;
  }
}
</style>
