<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { HttpResponse, RunRecord } from '../../api/apiTests'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import { collapseHeight } from '../../utils/collapse'

const props = defineProps<{
  visible: boolean
  record: RunRecord | null
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
}>()

const expanded = ref<Set<string>>(new Set())

watch(
  () => props.record?.id,
  () => {
    expanded.value = new Set()
  },
)

const summary = computed(() => props.record?.summary)

function toggle(key: string) {
  const next = new Set(expanded.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expanded.value = next
}

function statusText(item: HttpResponse) {
  if (item.skipped) return '跳过'
  if (item.error) return '错误'
  if (!item.status) return '失败'
  return String(item.status)
}

function statusClass(item: HttpResponse) {
  if (item.skipped) return 'is-skipped'
  if (item.error) return 'is-error'
  return item.ok ? 'is-ok' : 'is-fail'
}

function sizeText(value: number) {
  if (!value) return '0 B'
  if (value < 1024) return `${value} B`
  return `${(value / 1024).toFixed(1)} KB`
}

function assertionText(item: HttpResponse) {
  const items = item.assertions?.items ?? []
  if (!items.length) return item.error ? '请求失败' : '无断言'
  const failed = items.filter((assertion) => !assertion.ok).length
  return failed ? `${failed} 条断言失败` : `${items.length} 条断言通过`
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="运行报告"
    :width="780"
    @update:visible="emit('update:visible', $event)"
  >
    <div v-if="!record" class="apitest-dialog report__empty">暂无运行记录</div>

    <div v-else class="apitest-dialog report">
      <div class="report__summary">
        <div class="report__metric">
          <span class="report__metric-value">{{ summary?.total ?? 0 }}</span>
          <span class="report__metric-label">请求</span>
        </div>
        <div class="report__metric">
          <span class="report__metric-value is-ok">{{ summary?.passed ?? 0 }}</span>
          <span class="report__metric-label">通过</span>
        </div>
        <div class="report__metric">
          <span class="report__metric-value is-fail">{{ summary?.failed ?? 0 }}</span>
          <span class="report__metric-label">失败</span>
        </div>
        <div class="report__metric">
          <span class="report__metric-value is-skipped">{{ summary?.skipped ?? 0 }}</span>
          <span class="report__metric-label">跳过</span>
        </div>
        <div class="report__metric">
          <span class="report__metric-value">{{ summary?.duration_ms ?? 0 }}</span>
          <span class="report__metric-label">毫秒</span>
        </div>
      </div>

      <div class="report__list">
        <div v-if="record.setup" class="report__item">
          <div class="report__row" @click="toggle('setup')">
            <span class="report__status" :class="statusClass(record.setup)">
              {{ statusText(record.setup) }}
            </span>
            <span class="report__name">登录前置</span>
            <span class="report__path">{{ record.setup.url }}</span>
            <span class="report__meta">{{ record.setup.elapsed_ms }} ms</span>
            <span class="report__meta">{{ assertionText(record.setup) }}</span>
          </div>
          <Transition v-bind="collapseHeight">
            <div v-if="expanded.has('setup')" class="report__detail">
              <div v-if="record.setup.error" class="report__error">{{ record.setup.error }}</div>
              <div
                v-for="(assertion, index) in record.setup.assertions.items"
                :key="index"
                class="report__assert"
                :class="{ 'is-fail': !assertion.ok }"
              >
                <span class="report__dot" />
                {{ assertion.label }}
                <span class="report__assert-detail">
                  {{ assertion.ok ? assertion.actual : `期望 ${assertion.expected}，实际 ${assertion.actual}` }}
                </span>
              </div>
            </div>
          </Transition>
        </div>

        <div
          v-for="(item, index) in record.results"
          :key="item.request_id || index"
          class="report__item"
        >
          <div class="report__row" @click="toggle(item.request_id || String(index))">
            <span class="report__status" :class="statusClass(item)">{{ statusText(item) }}</span>
            <span class="report__name">{{ item.name || '未命名请求' }}</span>
            <span class="report__path">{{ item.url }}</span>
            <span class="report__meta">{{ item.elapsed_ms ?? 0 }} ms</span>
            <span class="report__meta">{{ sizeText(item.size ?? 0) }}</span>
            <span class="report__meta">{{ assertionText(item) }}</span>
          </div>
          <Transition v-bind="collapseHeight">
            <div
              v-if="expanded.has(item.request_id || String(index))"
              class="report__detail"
            >
              <div v-if="item.error" class="report__error">{{ item.error }}</div>
              <div
                v-for="(assertion, position) in item.assertions?.items ?? []"
                :key="position"
                class="report__assert"
                :class="{ 'is-fail': !assertion.ok }"
              >
                <span class="report__dot" />
                {{ assertion.label }}
                <span class="report__assert-detail">
                  {{ assertion.ok ? assertion.actual : `期望 ${assertion.expected}，实际 ${assertion.actual}` }}
                </span>
              </div>
            </div>
          </Transition>
        </div>
      </div>
    </div>

    <template #actions>
      <UiButton @click="emit('update:visible', false)">关闭</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.report__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 200px;
  color: var(--text-subtle);
  font-size: 13px;
}

.report__summary {
  display: flex;
  gap: 24px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 0;
  background: var(--bg);
}

.report__metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.report__metric-value {
  color: var(--text);
  font-size: 18px;
  font-weight: 600;
  line-height: 1.2;
}

.report__metric-value.is-ok {
  color: var(--success);
}

.report__metric-value.is-fail {
  color: var(--danger);
}

.report__metric-value.is-skipped {
  color: var(--text-subtle);
}

.report__metric-label {
  color: var(--text-muted);
  font-size: 11.5px;
}

.report__list {
  height: 380px;
  margin-top: 10px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 0;
}

.report__item + .report__item {
  border-top: 1px solid var(--border);
}

.report__row {
  display: grid;
  grid-template-columns: 52px minmax(120px, 1fr) minmax(180px, 1.6fr) 70px 70px 110px;
  gap: 8px;
  align-items: center;
  padding: 8px 12px;
  cursor: pointer;
}

.report__row:hover {
  background: var(--surface-muted);
}

.report__status {
  padding: 1px 6px;
  border-radius: 3px;
  font-size: 11px;
  text-align: center;
}

.report__status.is-ok {
  background: var(--success-soft);
  color: var(--success);
}

.report__status.is-fail,
.report__status.is-error {
  background: var(--danger-soft);
  color: var(--danger);
}

.report__status.is-skipped {
  background: var(--surface-hover);
  color: var(--text-muted);
}

.report__name {
  overflow: hidden;
  color: var(--text);
  font-size: 12.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.report__path {
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.report__meta {
  color: var(--text-muted);
  font-size: 11.5px;
  white-space: nowrap;
}

.report__detail {
  padding: 6px 12px 10px;
  background: var(--surface-muted);
}

.report__error {
  margin-bottom: 6px;
  color: var(--danger);
  font-size: 12px;
  word-break: break-all;
}

.report__assert {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding: 3px 0;
  color: var(--text);
  font-size: 12px;
}

.report__dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--success);
}

.report__assert.is-fail .report__dot {
  background: var(--danger);
}

.report__assert-detail {
  color: var(--text-muted);
  word-break: break-all;
}
</style>
