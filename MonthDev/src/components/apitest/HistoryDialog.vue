<script setup lang="ts">
import type { RunRecord } from '../../api/apiTests'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'

defineProps<{
  visible: boolean
  runs: RunRecord[]
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'select', record: RunRecord): void
}>()

function timeText(value: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="运行记录"
    :width="620"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="apitest-dialog history">
      <button
        v-for="record in runs"
        :key="record.id"
        type="button"
        class="history__item"
        @click="emit('select', record)"
      >
        <span class="history__time">{{ timeText(record.created_at) }}</span>
        <span class="history__name">{{ record.collection }}</span>
        <span class="history__stat is-ok">{{ record.summary.passed }} 通过</span>
        <span class="history__stat is-fail">{{ record.summary.failed }} 失败</span>
        <span v-if="record.summary.skipped" class="history__stat is-skip">
          {{ record.summary.skipped }} 跳过
        </span>
        <span class="history__duration">{{ record.summary.duration_ms }} ms</span>
      </button>
      <p v-if="!runs.length" class="history__empty">还没有运行记录</p>
    </div>

    <template #actions>
      <UiButton @click="emit('update:visible', false)">关闭</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.history {
  display: flex;
  flex-direction: column;
  height: 360px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 0;
}

.history__item {
  display: grid;
  grid-template-columns: 150px minmax(120px, 1fr) 70px 70px auto 80px;
  gap: 8px;
  align-items: center;
  padding: 9px 12px;
  border: none;
  border-bottom: 1px solid var(--border);
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
}

.history__item:hover {
  background: var(--bg);
}

.history__time {
  color: var(--text-muted);
  font-size: 11.5px;
}

.history__name {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history__stat {
  font-size: 11.5px;
  white-space: nowrap;
}

.history__stat.is-ok {
  color: var(--success);
}

.history__stat.is-fail {
  color: var(--danger);
}

.history__stat.is-skip {
  color: var(--text-subtle);
}

.history__duration {
  color: var(--text-muted);
  font-size: 11.5px;
  text-align: right;
}

.history__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  margin: 0;
  color: var(--text-subtle);
  font-size: 13px;
}
</style>
