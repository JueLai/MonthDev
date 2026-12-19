<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, Copy } from 'lucide-vue-next'
import type { HttpResponse } from '../../api/apiTests'

const props = defineProps<{
  response: HttpResponse | null
  loading?: boolean
}>()

type Tab = 'body' | 'headers' | 'assertions'
const tab = ref<Tab>('body')
const copied = ref(false)
let copyTimer: number | undefined

const assertionItems = computed(() => props.response?.assertions?.items ?? [])
const assertionPassed = computed(
  () => assertionItems.value.filter((item) => item.ok).length,
)
const assertionFailed = computed(() => assertionItems.value.some((item) => !item.ok))

const tabs = computed(() => [
  { key: 'body', label: '响应体' },
  { key: 'headers', label: '响应头' },
  {
    key: 'assertions',
    label: assertionItems.value.length
      ? `断言 ${assertionPassed.value}/${assertionItems.value.length}`
      : '断言',
  },
])

watch(
  () => props.response,
  (value) => {
    if (value) tab.value = 'body'
  },
)

async function copyBody() {
  const text = pretty.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {
    copied.value = false
  }
}

onBeforeUnmount(() => window.clearTimeout(copyTimer))

function selectTab(key: string) {
  tab.value = key as Tab
}

const pretty = computed(() => {
  const data = props.response
  if (!data) return ''
  if (data.json !== null && data.json !== undefined) {
    return JSON.stringify(data.json, null, 2)
  }
  return data.body
})

const headers = computed(() =>
  Object.entries(props.response?.headers ?? {}).sort(([left], [right]) =>
    left.toLowerCase().localeCompare(right.toLowerCase()),
  ),
)

const statusClass = computed(() => {
  const status = props.response?.status ?? 0
  if (!status) return 'is-error'
  if (status >= 200 && status < 300) return 'is-ok'
  if (status >= 300 && status < 400) return 'is-moved'
  return 'is-fail'
})

function sizeText(value: number) {
  if (value < 1024) return `${value} B`
  return `${(value / 1024).toFixed(1)} KB`
}
</script>

<template>
  <div class="resp">
    <template v-if="loading">
      <div class="resp__empty">发送中…</div>
    </template>

    <template v-else-if="!response">
      <div class="resp__empty">发送请求后在这里查看结果</div>
    </template>

    <template v-else>
      <header class="resp__bar">
        <span class="resp__method">{{ response.method }}</span>
        <span class="resp__status" :class="statusClass">{{ response.status || 'ERR' }}</span>
        <span class="resp__meta">{{ response.elapsed_ms }} ms</span>
        <span class="resp__meta">{{ sizeText(response.size) }}</span>
        <span v-if="response.truncated" class="resp__tag">已截断</span>
        <span class="resp__url" :title="response.url">{{ response.url }}</span>
      </header>

      <div v-if="response.error" class="resp__error">{{ response.error }}</div>

      <nav class="resp__tabs">
        <button
          v-for="item in tabs"
          :key="item.key"
          type="button"
          class="resp__tab"
          :class="{
            'is-active': tab === item.key,
            'is-ok': item.key === 'assertions' && assertionItems.length && !assertionFailed,
            'is-fail': item.key === 'assertions' && assertionFailed,
          }"
          @click="selectTab(item.key)"
        >
          {{ item.label }}
        </button>
        <button
          v-if="tab === 'body'"
          type="button"
          class="resp__copy"
          :disabled="!pretty"
          @click="copyBody"
        >
          <Check v-if="copied" :size="12" />
          <Copy v-else :size="12" />
          {{ copied ? '已复制' : '复制' }}
        </button>
      </nav>

      <div class="resp__body">
        <template v-if="tab === 'body'">
          <pre v-if="pretty" class="resp__code">{{ pretty }}</pre>
          <div v-else class="resp__empty">空响应</div>
        </template>

        <template v-else-if="tab === 'headers'">
          <table v-if="headers.length" class="resp__table">
            <tbody>
              <tr v-for="[key, value] in headers" :key="key">
                <td class="resp__key">{{ key }}</td>
                <td class="resp__value">{{ value }}</td>
              </tr>
            </tbody>
          </table>
          <div v-else class="resp__empty">没有响应头</div>
        </template>

        <template v-else>
          <div v-if="assertionItems.length" class="resp__asserts">
            <div
              v-for="(item, index) in assertionItems"
              :key="index"
              class="resp__assert"
              :class="{ 'is-fail': !item.ok }"
            >
              <span class="resp__dot" />
              <span class="resp__assert-label">{{ item.label }}</span>
              <span class="resp__assert-detail">
                {{ item.ok ? item.actual : `期望 ${item.expected}，实际 ${item.actual}` }}
              </span>
            </div>
          </div>
          <div v-else class="resp__empty">没有断言</div>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.resp {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.resp__bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.resp__method {
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.resp__status {
  padding: 1px 7px;
  border-radius: 3px;
  font-size: 11.5px;
  font-weight: 600;
}

.resp__status.is-ok {
  background: var(--success-soft);
  color: var(--success);
}

.resp__status.is-moved {
  background: var(--accent-soft);
  color: var(--info);
}

.resp__status.is-fail,
.resp__status.is-error {
  background: var(--danger-soft);
  color: var(--danger);
}

.resp__meta {
  color: var(--text-muted);
  font-size: 12px;
}

.resp__tag {
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 11px;
}

.resp__url {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resp__error {
  flex-shrink: 0;
  padding: 8px 10px;
  background: var(--danger-soft);
  border-bottom: 1px solid var(--danger-line);
  color: var(--danger);
  font-size: 12.5px;
  word-break: break-all;
}

.resp__tabs {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 0 8px;
  border-bottom: 1px solid var(--border);
}

.resp__tab {
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.resp__tab:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.resp__tab.is-active {
  background: var(--surface-hover);
  color: var(--text);
  font-weight: 500;
}

.resp__tab.is-ok {
  color: var(--success);
}

.resp__tab.is-fail {
  color: var(--danger);
}

.resp__copy {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  margin-left: auto;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.resp__copy:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.resp__copy:disabled {
  opacity: 0.45;
  cursor: default;
}

.resp__body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.resp__code {
  margin: 0;
  padding: 10px 12px;
  color: var(--text);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.resp__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.resp__table td {
  padding: 5px 10px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
}

.resp__key {
  width: 220px;
  color: var(--text-muted);
  white-space: nowrap;
}

.resp__value {
  color: var(--text);
  word-break: break-all;
}

.resp__asserts {
  display: flex;
  flex-direction: column;
}

.resp__assert {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 12.5px;
}

.resp__dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--success);
}

.resp__assert.is-fail .resp__dot {
  background: var(--danger);
}

.resp__assert-label {
  flex-shrink: 0;
  color: var(--text);
}

.resp__assert-detail {
  color: var(--text-muted);
  word-break: break-all;
}

.resp__empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 80px;
  color: var(--text-subtle);
  font-size: 13px;
}
</style>
