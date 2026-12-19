<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, CloudDownload, CloudUpload, Pencil, PlugZap, Plus, Trash2, Zap } from 'lucide-vue-next'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import type { GitRemote } from '../../api/git'

withDefaults(
  defineProps<{
    remotes: GitRemote[]
    activeRemote?: string
    loading?: boolean
    busy?: boolean
    giteaAvailable?: boolean
  }>(),
  {
    activeRemote: '',
    loading: false,
    busy: false,
    giteaAvailable: false,
  },
)

const emit = defineEmits<{
  (e: 'add'): void
  (e: 'edit', remote: GitRemote): void
  (e: 'fetch', remote: GitRemote): void
  (e: 'remove', remote: GitRemote): void
  (e: 'activate', remote: GitRemote): void
  (e: 'test', remote: GitRemote): void
  (e: 'publish'): void
}>()

const pendingRemove = ref<GitRemote | null>(null)
const confirmOpen = computed({
  get: () => pendingRemove.value !== null,
  set: (value: boolean) => {
    if (!value) pendingRemove.value = null
  },
})
const confirmMessage = computed(() =>
  pendingRemove.value
    ? `确定删除远程仓库「${pendingRemove.value.name}」吗？本地分支不会受影响。`
    : '',
)

function confirmRemove(remote: GitRemote) {
  pendingRemove.value = remote
}

function runRemove() {
  const remote = pendingRemove.value
  pendingRemove.value = null
  if (remote) emit('remove', remote)
}
</script>

<template>
  <section class="panel panel--remote">
    <header class="panel__head">
      <span class="panel__title">远程</span>
      <span class="panel__count">{{ remotes.length }}</span>
      <button
        type="button"
        class="panel__action"
        title="添加远程仓库"
        aria-label="添加远程仓库"
        @click="emit('add')"
      >
        <Plus :size="14" />
      </button>
    </header>

    <div v-if="loading && !remotes.length" class="panel__hint">加载中</div>
    <div v-else-if="!remotes.length" class="panel__hint">暂无远程仓库</div>
    <div v-else class="panel__list">
      <div v-for="remote in remotes" :key="remote.name" class="remote">
        <div class="remote__main">
          <span class="remote__name-row">
            <span class="remote__name">{{ remote.name }}</span>
            <span v-if="remote.name === activeRemote" class="remote__active">
              <Check :size="9" />
              已激活
            </span>
          </span>
          <span class="remote__url" :title="remote.fetch_url">{{ remote.fetch_url }}</span>
        </div>
        <div class="remote__actions">
          <button
            v-if="remote.name !== activeRemote"
            type="button"
            title="激活"
            aria-label="激活"
            :disabled="busy"
            @click="emit('activate', remote)"
          >
            <Zap :size="13" />
          </button>
          <button
            type="button"
            title="测试连接"
            aria-label="测试连接"
            :disabled="busy"
            @click="emit('test', remote)"
          >
            <PlugZap :size="13" />
          </button>
          <button
            type="button"
            title="获取"
            aria-label="获取"
            :disabled="busy"
            @click="emit('fetch', remote)"
          >
            <CloudDownload :size="13" />
          </button>
          <button
            type="button"
            title="编辑"
            aria-label="编辑"
            :disabled="busy"
            @click="emit('edit', remote)"
          >
            <Pencil :size="13" />
          </button>
          <button
            type="button"
            class="is-danger"
            title="删除"
            aria-label="删除"
            :disabled="busy"
            @click="confirmRemove(remote)"
          >
            <Trash2 :size="13" />
          </button>
        </div>
      </div>
    </div>

    <button
      v-if="giteaAvailable"
      type="button"
      class="panel__publish"
      :disabled="busy"
      @click="emit('publish')"
    >
      <CloudUpload :size="13" />
      在 Gitea 创建仓库并推送
    </button>

    <UiConfirmDialog
      v-model:visible="confirmOpen"
      title="删除远程仓库"
      confirm-text="删除"
      danger
      @confirm="runRemove"
    >
      {{ confirmMessage }}
    </UiConfirmDialog>
  </section>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.panel--remote {
  flex: 1;
  min-width: 0;
}

.panel__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  margin-bottom: 8px;
}

.panel__title {
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
}

.panel__count {
  color: var(--text-subtle);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.panel__action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-left: auto;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.panel__action:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.panel__action:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.panel__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  max-height: 148px;
  overflow-y: auto;
}

.panel--remote .panel__list {
  flex: 1;
  max-height: none;
}

.panel__hint {
  padding: 2px 6px 4px;
  color: var(--text-subtle);
  font-size: 12px;
}

.panel__publish {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  margin-top: 8px;
  padding: 6px 8px;
  border: 1px dashed var(--border-strong);
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.panel__publish:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--surface-hover);
  color: var(--text);
}

.panel__publish:disabled {
  opacity: 0.5;
  cursor: default;
}

.panel__publish:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.remote {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border-radius: 4px;
}

.remote:hover {
  background: var(--surface-muted);
}

.remote__main {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}

.remote__name-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.remote__name {
  overflow: hidden;
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.remote__active {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--accent-soft);
  color: var(--info);
  font-size: 10px;
  line-height: 15px;
}

.remote__url {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.remote__actions {
  display: flex;
  gap: 1px;
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 120ms ease;
}

.remote:hover .remote__actions,
.remote:focus-within .remote__actions {
  opacity: 1;
}

.remote__actions button {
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
}

.remote__actions button:hover:not(:disabled) {
  background: var(--border);
  color: var(--text);
}

.remote__actions button.is-danger:hover:not(:disabled) {
  background: var(--danger-soft);
  color: var(--danger);
}

.remote__actions button:disabled {
  opacity: 0.4;
  cursor: default;
}

.remote__actions button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .remote__actions {
    transition: none;
  }
}
</style>
