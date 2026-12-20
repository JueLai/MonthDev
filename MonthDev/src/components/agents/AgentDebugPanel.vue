<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Copy, LoaderCircle, RefreshCw } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import type { AgentDebug } from '../../api/agents'
import { useAgentStore } from '../../stores/agents'
import { useToastStore } from '../../stores/toast'
import { useWorkspaceStore } from '../../stores/workspace'

const props = defineProps<{
  agentId: string
  /** 配置保存后递增，触发重新预览 */
  version: number
}>()

const store = useAgentStore()
const workspace = useWorkspaceStore()
const toast = useToastStore()

const PROJECT_KEY = 'monthdev.agents.project'

const SAMPLE_TASK = {
  kind: 'plan',
  title: '示例任务：展示 Agent 调试信息',
  goal: '在 Agent 页面看清系统提示词与工具注入',
  status: 'todo',
  priority: 'medium',
  acceptance: [
    { text: '能看到最终系统提示词', done: false },
    { text: '能看到注入的工具清单', done: false },
  ],
  scope: ['MonthDev/src/views/AgentsView.vue'],
  outOfScope: '任务范围之外的模块',
  constraints: '沿用现有 UI 组件与样式变量',
  verification: 'npm run build',
  notes: '',
}

const CATEGORY_LABELS: Record<string, string> = {
  read: '读取',
  search: '搜索',
  write: '写入',
  delete: '删除',
  command: '命令',
  test: '验收',
  plan: '计划',
}

function readProject(): string {
  try {
    return localStorage.getItem(PROJECT_KEY) ?? ''
  } catch {
    return ''
  }
}

const projectId = ref(readProject())
const taskText = ref(JSON.stringify(SAMPLE_TASK, null, 2))
const debug = ref<AgentDebug | null>(null)
const loading = ref(false)
const error = ref('')

const projectOptions = computed(() =>
  workspace.projects.map((project) => ({ label: project.name, value: project.id })),
)

const promptMeta = computed(() => {
  const text = debug.value?.system_prompt ?? ''
  return `${text.length} 字符 · ${text.split('\n').length} 行`
})

const envText = computed(() => {
  const env = debug.value?.environment ?? {}
  return [env.os, env.shell].filter(Boolean).join(' · ') || '—'
})

const limitText = computed(() => {
  const limits = debug.value?.limits
  if (!limits) return '—'
  return `${limits.max_steps} 步 · ${limits.timeout}s 超时 · 命令 ${limits.command_timeout}s`
})

function categoryLabel(category: string) {
  return CATEGORY_LABELS[category] ?? category
}

function stringify(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2)
}

function parseTask(): Record<string, unknown> | null {
  const raw = taskText.value.trim()
  if (!raw) return {}
  try {
    const value = JSON.parse(raw) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid')
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

async function refresh() {
  if (!props.agentId) return
  const task = parseTask()
  if (!task) {
    error.value = '任务卡 JSON 无效'
    return
  }

  loading.value = true
  error.value = ''
  try {
    debug.value = await store.fetchDebug(props.agentId, {
      project_id: projectId.value,
      task,
    })
  } catch (err) {
    debug.value = null
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function copyPrompt() {
  const text = debug.value?.system_prompt
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast.success('已复制系统提示词')
  } catch {
    toast.error('复制失败，请手动选择文本')
  }
}

watch(projectId, (value) => {
  try {
    if (value) localStorage.setItem(PROJECT_KEY, value)
    else localStorage.removeItem(PROJECT_KEY)
  } catch {
    // 本地存储不可用时忽略
  }
})

watch(
  () => [props.agentId, props.version, projectId.value] as const,
  () => void refresh(),
  { immediate: true },
)

watch(
  () => workspace.projects,
  (projects) => {
    if (projects.length === 0) return
    if (!projectId.value || !projects.some((project) => project.id === projectId.value)) {
      projectId.value = projects[0].id
    }
  },
)

onMounted(() => {
  if (workspace.projects.length === 0) void workspace.loadProjects()
})
</script>

<template>
  <section class="debug">
    <header class="debug__head">
      <div class="debug__title">
        <h2>调试预览</h2>
        <span v-if="debug" class="debug__meta">{{ debug.tools.length }} 个工具</span>
      </div>
      <div class="debug__controls">
        <UiSelect v-model="projectId" :options="projectOptions" placeholder="未选择项目" />
        <UiButton size="sm" :loading="loading" @click="refresh">
          <RefreshCw v-if="!loading" :size="13" />
          刷新
        </UiButton>
      </div>
    </header>

    <p v-if="error" class="debug__alert">{{ error }}</p>
    <p v-else-if="debug && !debug.model.configured" class="debug__alert is-warn">
      未配置模型，运行时无法调用
    </p>

    <div class="debug__grid">
      <article class="panel panel--prompt">
        <header class="panel__head">
          <span class="panel__title">系统提示词</span>
          <span class="panel__meta">
            {{ promptMeta }}
            <button type="button" class="panel__icon" title="复制" @click="copyPrompt">
              <Copy :size="13" />
            </button>
          </span>
        </header>
        <div class="panel__body panel__body--prompt">
          <div v-if="loading && !debug" class="panel__state">
            <LoaderCircle class="spin" :size="14" />
            加载中
          </div>
          <pre v-else-if="debug" class="prompt">{{ debug.system_prompt }}</pre>
          <div v-else class="panel__state">暂无数据</div>
        </div>
      </article>

      <div class="debug__side">
        <article class="panel">
          <header class="panel__head">
            <span class="panel__title">注入工具</span>
            <span class="panel__meta">{{ debug?.tools.length ?? 0 }}</span>
          </header>
          <div class="panel__body panel__body--tools">
            <div v-for="tool in debug?.tools ?? []" :key="tool.name" class="tool">
              <div class="tool__row">
                <span class="tool__cat" :class="`is-${tool.category}`">
                  {{ categoryLabel(tool.category) }}
                </span>
                <span class="tool__name">{{ tool.name }}</span>
                <span class="tool__title">{{ tool.title }}</span>
              </div>
              <details class="tool__more">
                <summary>{{ tool.description }}</summary>
                <pre>{{ stringify(tool.parameters) }}</pre>
              </details>
            </div>
            <div v-if="debug && debug.tools.length === 0" class="panel__state">
              当前 Agent 未注入工具
            </div>
          </div>
        </article>

        <article class="panel">
          <header class="panel__head">
            <span class="panel__title">运行上下文</span>
          </header>
          <div class="panel__body panel__body--context">
            <dl v-if="debug" class="context">
              <div class="context__row">
                <dt>模型</dt>
                <dd>{{ debug.model.configured ? debug.model.name || debug.model.model : '未配置' }}</dd>
              </div>
              <div class="context__row">
                <dt>模型 ID</dt>
                <dd>{{ debug.model.model || '—' }}</dd>
              </div>
              <div class="context__row">
                <dt>项目</dt>
                <dd>{{ debug.project?.name ?? '—' }}</dd>
              </div>
              <div class="context__row">
                <dt>工作区</dt>
                <dd class="context__mono">{{ debug.workspace || '—' }}</dd>
              </div>
              <div class="context__row">
                <dt>环境</dt>
                <dd>{{ envText }}</dd>
              </div>
              <div class="context__row">
                <dt>Git</dt>
                <dd class="context__pre">{{ debug.git_summary || '—' }}</dd>
              </div>
              <div class="context__row">
                <dt>限制</dt>
                <dd>{{ limitText }}</dd>
              </div>
            </dl>
            <div v-else class="panel__state">暂无数据</div>
          </div>
        </article>
      </div>
    </div>

    <details class="debug__task">
      <summary>任务卡输入</summary>
      <div class="debug__task-body">
        <UiTextarea v-model="taskText" :rows="10" placeholder="任务卡 JSON" />
        <div class="debug__task-actions">
          <UiButton size="sm" :loading="loading" @click="refresh">应用到预览</UiButton>
        </div>
      </div>
    </details>
  </section>
</template>

<style scoped>
.debug {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.debug__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.debug__title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.debug__title h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.debug__meta {
  color: var(--text-subtle);
  font-size: 11px;
}

.debug__controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.debug__controls :deep(.ui-select) {
  width: 200px;
  min-width: 0;
}

.debug__alert {
  margin: 0;
  padding: 6px 10px;
  border: 1px solid var(--danger-line);
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
}

.debug__alert.is-warn {
  border-color: var(--warning-line);
  background: var(--warning-soft);
  color: var(--warning);
}

.debug__grid {
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(320px, 1fr);
  gap: 12px;
  align-items: start;
}

.debug__side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  height: 34px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
}

.panel__title {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
}

.panel__meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-subtle);
  font-size: 11px;
}

.panel__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
}

.panel__icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.panel__body {
  min-height: 0;
  padding: 10px;
}

.panel__body--prompt {
  height: 420px;
  overflow: auto;
}

.panel__body--tools {
  max-height: 300px;
  overflow: auto;
}

.panel__body--context {
  max-height: 304px;
  overflow: auto;
}

.panel__state {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-subtle);
  font-size: 12px;
}

.prompt {
  margin: 0;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.tool {
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
}

.tool:last-child {
  border-bottom: none;
}

.tool__row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.tool__cat {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 17px;
}

.tool__cat.is-read {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.tool__cat.is-search {
  background: var(--info-soft);
  color: var(--info);
}

.tool__cat.is-write {
  background: var(--warning-soft);
  color: var(--warning);
}

.tool__cat.is-delete {
  background: var(--danger-soft);
  color: var(--danger);
}

.tool__cat.is-command {
  background: var(--surface-muted);
  color: var(--text-muted);
}

.tool__cat.is-test {
  background: var(--success-soft);
  color: var(--success);
}

.tool__cat.is-plan {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.tool__name {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 500;
}

.tool__title {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool__more {
  margin-top: 4px;
}

.tool__more summary {
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.5;
  cursor: pointer;
  overflow-wrap: anywhere;
}

.tool__more pre {
  margin: 6px 0 2px;
  padding: 8px;
  max-height: 200px;
  overflow: auto;
  border-radius: 4px;
  background: var(--code-bg);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.55;
}

.context {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.context__row {
  display: flex;
  gap: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.context__row dt {
  flex-shrink: 0;
  width: 52px;
  color: var(--text-subtle);
}

.context__row dd {
  min-width: 0;
  margin: 0;
  color: var(--text);
  overflow-wrap: anywhere;
}

.context__mono {
  font-family: var(--font-mono);
  font-size: 11px;
}

.context__pre {
  white-space: pre-wrap;
  font-family: var(--font-mono);
  font-size: 11px;
}

.debug__task {
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.debug__task > summary {
  padding: 8px 10px;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}

.debug__task-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 10px 10px;
}

.debug__task-actions {
  display: flex;
  justify-content: flex-end;
}

.spin {
  animation: debug-spin 800ms linear infinite;
}

@keyframes debug-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1100px) {
  .debug__grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .panel__body--prompt {
    height: 320px;
  }
}

@media (max-width: 720px) {
  .debug__head {
    flex-direction: column;
    align-items: stretch;
  }

  .debug__controls :deep(.ui-select) {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
