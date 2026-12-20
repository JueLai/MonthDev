<script setup lang="ts">
import { ChevronsDownUp, FilePlus, FolderPlus, PanelLeftClose, RefreshCw } from 'lucide-vue-next'
import { useEditorStore } from '../../stores/editor'

const emit = defineEmits<{
  (e: 'collapse'): void
}>()

const store = useEditorStore()

function create(type: 'file' | 'directory') {
  store.openCreateDialog(null, type)
}

async function refresh() {
  await store.refreshTree()
}
</script>

<template>
  <div class="explorer-header">
    <span class="explorer-header__title">文件</span>
    <div class="explorer-header__actions">
      <button
        type="button"
        class="explorer-header__action"
        title="新建文件"
        aria-label="新建文件"
        @click="create('file')"
      >
        <FilePlus :size="15" />
      </button>
      <button
        type="button"
        class="explorer-header__action"
        title="新建文件夹"
        aria-label="新建文件夹"
        @click="create('directory')"
      >
        <FolderPlus :size="15" />
      </button>
      <button
        type="button"
        class="explorer-header__action"
        title="刷新"
        aria-label="刷新"
        @click="refresh"
      >
        <RefreshCw :size="15" />
      </button>
      <button
        type="button"
        class="explorer-header__action"
        title="全部折叠"
        aria-label="全部折叠"
        @click="store.collapseAll()"
      >
        <ChevronsDownUp :size="15" />
      </button>
      <button
        type="button"
        class="explorer-header__action"
        title="收起文件树"
        aria-label="收起文件树"
        @click="emit('collapse')"
      >
        <PanelLeftClose :size="15" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.explorer-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 34px;
  border-bottom: 1px solid var(--border);
  padding: 0 8px 0 12px;
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.explorer-header__title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--text-muted);
}

.explorer-header__actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.explorer-header__action {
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

.explorer-header__action:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.explorer-header__action:active {
  background: var(--surface-active);
}

.explorer-header__action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .explorer-header__action {
    transition: none;
  }
}
</style>
