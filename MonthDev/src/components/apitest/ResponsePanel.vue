<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, Copy, FoldVertical, UnfoldVertical } from 'lucide-vue-next'
import type { HttpResponse } from '../../api/apiTests'
import MonacoEditor from '../editor/MonacoEditor.vue'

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
  {
    key: 'headers',
    label: headerCount.value ? `响应头 ${headerCount.value}` : '响应头',
  },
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

/** 超过这个字符数就不用编辑器，避免超大响应把两侧都拖卡 */
const MAX_EDITOR_CHARS = 400_000

const editorRef = ref<InstanceType<typeof MonacoEditor> | null>(null)

/** 响应体是不是 JSON：是的话用只读 Monaco 看，可以折叠 */
const isJson = computed(() => {
  const data = props.response
  return data?.json !== null && data?.json !== undefined
})

const useEditor = computed(
  () => isJson.value && pretty.value.length > 0 && pretty.value.length <= MAX_EDITOR_CHARS,
)

const bodyLanguage = computed(() => (isJson.value ? 'json' : 'plaintext'))

const viewerPath = computed(() => {
  const id = props.response?.request_id || 'idle'
  return `__apitest__/response-${id}.${isJson.value ? 'json' : 'txt'}`
})

/** 没有响应体时也把只读编辑器摆出来，先占住版面（空归空） */
const showViewer = computed(() => useEditor.value || !pretty.value)

function foldAll() {
  editorRef.value?.foldAll()
}

function unfoldAll() {
  editorRef.value?.unfoldAll()
}

const headerCount = computed(() => headers.value.length)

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
    <header class="resp__bar">
      <span class="resp__method" :class="{ 'is-idle': !response }">
        {{ response ? response.method : '—' }}
      </span>
      <span class="resp__status" :class="response ? statusClass : 'is-idle'">
        {{ response ? response.status || 'ERR' : '—' }}
      </span>
      <span class="resp__meta">{{ response ? `${response.elapsed_ms} ms` : '— ms' }}</span>
      <span class="resp__meta">{{ response ? sizeText(response.size) : '— B' }}</span>
      <span v-if="response?.truncated" class="resp__tag">已截断</span>
      <span v-if="loading" class="resp__tag is-running">发送中</span>
      <span class="resp__url" :title="response?.url ?? ''">
        {{ response ? response.url : loading ? '请求发送中…' : '尚未发送请求' }}
      </span>
    </header>

    <div v-if="response?.error" class="resp__error">{{ response.error }}</div>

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
      <template v-if="tab === 'body'">
        <span class="resp__tools">
          <button
            v-if="useEditor"
            type="button"
            class="resp__tool"
            title="折叠全部"
            aria-label="折叠全部"
            @click="foldAll"
          >
            <FoldVertical :size="12" />
          </button>
          <button
            v-if="useEditor"
            type="button"
            class="resp__tool"
            title="展开全部"
            aria-label="展开全部"
            @click="unfoldAll"
          >
            <UnfoldVertical :size="12" />
          </button>
          <button type="button" class="resp__copy" :disabled="!pretty" @click="copyBody">
            <Check v-if="copied" :size="12" />
            <Copy v-else :size="12" />
            {{ copied ? '已复制' : '复制' }}
          </button>
        </span>
      </template>
    </nav>

    <div class="resp__body" :class="{ 'is-editor': tab === 'body' && showViewer }">
      <template v-if="tab === 'body'">
        <div v-if="showViewer" class="resp__viewer">
          <MonacoEditor
            ref="editorRef"
            :path="viewerPath"
            :language="bodyLanguage"
            :model-value="pretty"
            scope="apitest"
            :read-only="true"
            :minimap="false"
            folding-always
          />
          <p v-if="!pretty" class="resp__hint">
            {{ loading ? '请求发送中…' : '发送请求后在这里查看结果' }}
          </p>
        </div>
        <pre v-else class="resp__code">{{ pretty }}</pre>
      </template>

      <template v-else-if="tab === 'headers'">
        <table v-if="headers.length" class="resp__table">
          <tbody>
            <tr v-for="[key, value] in headers" :key="key">
              <td class="resp__key">{{ key }}</td>
              <td class="resp__value" :title="value">{{ value }}</td>
            </tr>
          </tbody>
        </table>
        <div v-else-if="!response" class="resp__skeleton">
          <span v-for="n in 4" :key="n" class="resp__skeleton-row" />
        </div>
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
            <span class="resp__assert-label" :title="item.label">{{ item.label }}</span>
            <span
              class="resp__assert-detail"
              :title="item.ok ? item.actual : `期望 ${item.expected}，实际 ${item.actual}`"
            >
              {{ item.ok ? item.actual : `期望 ${item.expected}，实际 ${item.actual}` }}
            </span>
          </div>
        </div>
        <div v-else-if="!response" class="resp__skeleton">
          <span v-for="n in 3" :key="n" class="resp__skeleton-row" />
        </div>
        <div v-else class="resp__empty">没有断言</div>
      </template>
    </div>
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
  height: 36px;
  padding: 0 14px;
}

.resp__method {
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

/* 还没有响应：只占位，不用强调色 */
.resp__method.is-idle {
  color: var(--text-subtle);
  font-weight: 500;
}

.resp__status {
  padding: 1px 8px;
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

.resp__status.is-idle {
  background: var(--surface-muted);
  color: var(--text-subtle);
}

.resp__meta {
  color: var(--text-subtle);
  font-size: 12px;
}

.resp__tag {
  padding: 1px 7px;
  border-radius: 3px;
  background: var(--warning-soft);
  color: var(--warning);
  font-size: 11px;
}

.resp__tag.is-running {
  background: var(--accent-soft);
  color: var(--info);
}

.resp__url {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 11.5px;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resp__error {
  flex-shrink: 0;
  margin: 0 14px 8px;
  padding: 8px 10px;
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12.5px;
  word-break: break-all;
}

/* 标签页：下划线指示，不用胶囊底色 */
.resp__tabs {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 14px;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.resp__tab {
  position: relative;
  height: 34px;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: color 120ms ease;
}

.resp__tab:hover {
  color: var(--text);
}

.resp__tab.is-active {
  color: var(--text);
  font-weight: 500;
}

.resp__tab.is-active::after {
  content: '';
  position: absolute;
  right: 6px;
  bottom: -1px;
  left: 6px;
  height: 2px;
  background: var(--text);
}

.resp__tab.is-ok {
  color: var(--success);
}

.resp__tab.is-fail {
  color: var(--danger);
}

/* 右对齐的阅读工具组（折叠全部 / 展开全部 / 复制） */
.resp__tools {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

.resp__tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.resp__tool:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.resp__copy {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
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

/* 用编辑器看响应体时，滚动交给 Monaco 自己管 */
.resp__body.is-editor {
  overflow: hidden;
}

.resp__viewer {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

/* 空响应时压在编辑器上方的提示，不挡操作 */
.resp__hint {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  color: var(--text-subtle);
  font-size: 13px;
  pointer-events: none;
}

/* 未发送时的骨架行：先把响应头 / 断言的形状摆出来 */
.resp__skeleton {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
}

.resp__skeleton-row {
  height: 10px;
  border-radius: 2px;
  background: var(--surface-muted);
}

.resp__skeleton-row:nth-child(1) {
  width: 52%;
}

.resp__skeleton-row:nth-child(2) {
  width: 74%;
}

.resp__skeleton-row:nth-child(3) {
  width: 40%;
}

.resp__skeleton-row:nth-child(4) {
  width: 64%;
}

.resp__code {
  margin: 0;
  padding: 12px 14px;
  color: var(--text);
  font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.resp__table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 12px;
}

.resp__table td {
  padding: 4px 14px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
  line-height: 1.5;
}

.resp__table tr:last-child td {
  border-bottom: none;
}

.resp__key {
  width: 200px;
  overflow: hidden;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resp__table tr:hover td {
  background: var(--surface-muted);
}

.resp__value {
  overflow: hidden;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resp__asserts {
  display: flex;
  flex-direction: column;
  padding: 2px 0;
}

.resp__assert {
  display: grid;
  grid-template-columns: 6px minmax(96px, max-content) minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  padding: 4px 14px;
  font-size: 12px;
  line-height: 1.5;
}

.resp__assert + .resp__assert {
  border-top: 1px solid var(--border);
}

.resp__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--success);
}

.resp__assert.is-fail .resp__dot {
  background: var(--danger);
}

.resp__assert-label {
  overflow: hidden;
  color: var(--text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resp__assert-detail {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.resp__assert.is-fail .resp__assert-detail {
  color: var(--danger);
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
