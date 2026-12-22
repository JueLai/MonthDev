<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Cloud, FileText } from 'lucide-vue-next'
import DocsWorkspace from '../components/docs/DocsWorkspace.vue'
import DocsRemoteDialog from '../components/docs/DocsRemoteDialog.vue'
import { fetchDocsWorkspace } from '../api/docsWorkspace'
import { getErrorMessage } from '../api/client'
import { useEditorStore } from '../stores/editor'
import { useToastStore } from '../stores/toast'

const store = useEditorStore()
const toast = useToastStore()

/** 本地文档库对应的隐藏项目 id：文件、文档与 Git 接口都复用它 */
const projectId = ref('')
const localPath = ref('')
const loading = ref(true)
const remoteOpen = ref(false)

onMounted(async () => {
  try {
    const info = await fetchDocsWorkspace()
    projectId.value = info.project_id
    localPath.value = info.path
    // 文档页复用代码页的文档逻辑：把 editor store 切到本地文档库
    await store.loadDocsWorkspace(info.project_id)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div class="docs-page">
    <header class="docs-page__bar">
      <span class="docs-page__brand">
        <FileText :size="14" />
        文档
      </span>
      <code v-if="localPath" class="docs-page__path" :title="localPath">{{ localPath }}</code>
      <button
        type="button"
        class="docs-page__remote"
        :disabled="!projectId"
        title="设置远程仓库并同步"
        @click="remoteOpen = true"
      >
        <Cloud :size="14" />
        远程仓库
      </button>
    </header>

    <div v-if="loading" class="docs-page__hint">加载中…</div>
    <DocsWorkspace v-else-if="projectId" :project-id="projectId" />
    <div v-else class="docs-page__hint">文档库不可用，请检查后端服务</div>

    <DocsRemoteDialog
      v-if="projectId"
      v-model:visible="remoteOpen"
      :project-id="projectId"
      :local-path="localPath"
    />
  </div>
</template>

<style scoped>
.docs-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--bg);
  color: var(--text);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.docs-page__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  height: 36px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}

.docs-page__brand {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.docs-page__path {
  min-width: 0;
  overflow: hidden;
  color: var(--text-subtle);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.docs-page__remote {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 24px;
  margin-left: auto;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.docs-page__remote:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.docs-page__remote:disabled {
  opacity: 0.5;
  cursor: default;
}

.docs-page__remote:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.docs-page__hint {
  padding: 16px;
  color: var(--text-muted);
  font-size: 13px;
}
</style>
