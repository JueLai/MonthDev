<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { FileDiff, LoaderCircle, X } from 'lucide-vue-next'
import type { ChangeKind } from '../../api/git'
import PatchView from './PatchView.vue'

const props = withDefaults(
  defineProps<{
    path: string
    kind: ChangeKind
    staged: boolean
    patch: string
    binary?: boolean
    loading?: boolean
  }>(),
  {
    binary: false,
    loading: false,
  },
)

const emit = defineEmits<{
  (e: 'close'): void
}>()

const KIND_LABELS: Record<ChangeKind, string> = {
  modified: '修改',
  added: '新增',
  deleted: '删除',
  renamed: '重命名',
  copied: '复制',
  untracked: '未跟踪',
  conflict: '冲突',
}

const name = computed(() => props.path.slice(props.path.lastIndexOf('/') + 1))
const directory = computed(() => {
  const cut = props.path.lastIndexOf('/')
  if (cut === -1) return ''
  return props.path.slice(0, cut + 1)
})

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <section class="detail" aria-label="文件变更">
    <header class="detail__head">
      <span class="detail__icon">
        <FileDiff :size="14" />
      </span>
      <span class="detail__name">{{ name }}</span>
      <span class="detail__path" :title="path">{{ directory }}{{ kind === 'renamed' ? '（重命名）' : '' }}</span>
      <span class="detail__badge" :class="staged ? 'is-staged' : 'is-unstaged'">
        {{ staged ? '已暂存' : '未暂存' }}
      </span>
      <span class="detail__badge">{{ KIND_LABELS[kind] }}</span>
      <button type="button" class="detail__close" aria-label="关闭文件变更" @click="emit('close')">
        <X :size="15" />
      </button>
    </header>

    <div class="detail__body">
      <div v-if="loading" class="detail__loading">
        <LoaderCircle :size="18" />
      </div>
      <PatchView v-else :patch="patch" :binary="binary" />
    </div>
  </section>
</template>

<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
}

.detail__head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  min-height: 40px;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid var(--border);
}

.detail__icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
}

.detail__name {
  flex-shrink: 0;
  max-width: 220px;
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail__path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-subtle);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail__badge {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 17px;
}

.detail__badge.is-staged {
  background: rgba(26, 127, 55, 0.1);
  color: var(--success);
}

.detail__badge.is-unstaged {
  background: rgba(183, 110, 0, 0.1);
  color: var(--warning);
}

.detail__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  margin-left: 2px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.detail__close:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.detail__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.detail__body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--surface);
}

.detail__loading {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 120px;
  color: var(--text-subtle);
  animation: detail-spin 800ms linear infinite;
}

@keyframes detail-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .detail__loading {
    animation: none;
  }
}
</style>
