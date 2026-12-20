<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  FileDiff,
  GitMerge,
  ListTodo,
  Play,
  Square,
  Trash2,
} from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiSelect from '../ui/UiSelect.vue'
import { getErrorMessage } from '../../api/client'
import { collapseHeight } from '../../utils/collapse'
import {
  discardAgentRun,
  fetchAgentRunDiff,
  getAgentRun,
  listAgentRuns,
  mergeAgentRun,
  startAgentRun,
  stopAgentRun,
  streamAgentRun,
  type AgentRun,
  type AgentRunEvent,
  type RunDiff,
} from '../../api/agentRuns'
import type { ProjectTask } from '../../api/projectPanel'
import { useAgentStore } from '../../stores/agents'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  visible: boolean
  projectId: string
  task: ProjectTask | null
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'changed'): void
}>()

const STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  done: '已完成',
  error: '失败',
  stopped: '已停止',
}

const VISIBLE_EVENT_TYPES = new Set([
  'assistant.think',
  'assistant.message',
  'user.message',
  'tool.finished',
  'verify.finished',
  'run.finished',
  'run.error',
  'run.stopped',
])

interface ToolDetail {
  path?: string
  command?: string
  output?: string[]
  diff?: Array<{ type: string; text: string }>
  additions?: number
  deletions?: number
}

interface VerifyItemView {
  dir: string
  script: string
  command: string
  exit_code: number | null
  timed_out: boolean
  ok: boolean
  output: string
}

const agentStore = useAgentStore()
const toast = useToastStore()

const visibleModel = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value),
})

const writableAgents = computed(() => {
  const list = agentStore.agents.filter(
    (agent) => agent.tools.includes('write_file') || agent.tools.includes('apply_patch'),
  )
  return list.length ? list : agentStore.agents
})

const agentOptions = computed(() =>
  writableAgents.value.map((agent) => ({
    label: agent.role ? `${agent.name} · ${agent.role}` : agent.name,
    value: agent.id,
  })),
)

const selectedAgent = ref('builtin-dev-agent')
const run = ref<AgentRun | null>(null)
const events = ref<AgentRunEvent[]>([])
const worktreeExists = ref(false)
const starting = ref(false)
const stopping = ref(false)
const streaming = ref(false)
const loadingHistory = ref(false)
const diffLoading = ref(false)
const diff = ref<RunDiff | null>(null)
const showDiff = ref(false)
const merging = ref(false)
const discarding = ref(false)
const confirmVisible = ref(false)
const confirmAction = ref<'merge' | 'discard'>('merge')
const eventsEl = ref<HTMLElement | null>(null)
const seenSeqs = new Set<number>()
let controller: AbortController | null = null

const isActive = computed(() => run.value?.status === 'queued' || run.value?.status === 'running')
const canReview = computed(() => run.value?.status === 'done' && worktreeExists.value)
const visibleEvents = computed(() => events.value.filter((event) => VISIBLE_EVENT_TYPES.has(event.type)))

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function detailOf(event: AgentRunEvent): ToolDetail {
  const detail = event.data.detail
  return detail && typeof detail === 'object' ? (detail as ToolDetail) : {}
}

function verifyItemsOf(event: AgentRunEvent): VerifyItemView[] {
  const items = event.data.items
  return Array.isArray(items) ? (items as VerifyItemView[]) : []
}

function filesOf(event: AgentRunEvent): string[] {
  const files = event.data.files_changed
  return Array.isArray(files) ? files.map((file) => String(file)) : []
}

function abortStream(): void {
  controller?.abort()
  controller = null
  streaming.value = false
}

function resetState(): void {
  abortStream()
  run.value = null
  events.value = []
  seenSeqs.clear()
  worktreeExists.value = false
  diff.value = null
  showDiff.value = false
  starting.value = false
  stopping.value = false
  loadingHistory.value = false
  diffLoading.value = false
  merging.value = false
  discarding.value = false
  confirmVisible.value = false
}

async function handleEvent(event: AgentRunEvent): Promise<void> {
  if (seenSeqs.has(event.seq)) return
  seenSeqs.add(event.seq)
  events.value.push(event)
  if (!run.value || run.value.id !== event.run_id) return

  if (event.type === 'run.started') {
    run.value.status = 'running'
  } else if (event.type === 'run.finished') {
    run.value.status = 'done'
    worktreeExists.value = true
    void refreshRunState()
  } else if (event.type === 'run.stopped') {
    run.value.status = 'stopped'
    worktreeExists.value = false
  } else if (event.type === 'run.error') {
    run.value.status = 'error'
    run.value.error = textOf(event.data.message)
    worktreeExists.value = false
  }
}

async function refreshRunState(): Promise<void> {
  if (!run.value) return
  try {
    const detail = await getAgentRun(props.projectId, run.value.id)
    run.value = detail.run
    worktreeExists.value = detail.worktree.exists
  } catch {
    // 状态刷新失败时保留事件流中的状态
  }
}

async function startStream(runId: string): Promise<void> {
  abortStream()
  const ctrl = new AbortController()
  controller = ctrl
  streaming.value = true
  try {
    await streamAgentRun(props.projectId, runId, (event) => void handleEvent(event), ctrl.signal)
  } catch (error) {
    if ((error as Error).name !== 'AbortError') toast.error(getErrorMessage(error))
  } finally {
    if (controller === ctrl) {
      streaming.value = false
      controller = null
      await refreshRunState()
    }
  }
}

async function resumeLatest(): Promise<void> {
  const task = props.task
  if (!task) return
  loadingHistory.value = true
  try {
    const runs = await listAgentRuns(props.projectId, task.id)
    const latest = runs[0]
    if (!latest) return
    const detail = await getAgentRun(props.projectId, latest.id)
    run.value = detail.run
    worktreeExists.value = detail.worktree.exists
    events.value = detail.steps.map((step) => ({
      seq: step.seq,
      type: step.type,
      run_id: latest.id,
      ts: step.created_at,
      data: step.payload,
    }))
    for (const step of detail.steps) seenSeqs.add(step.seq)
    if (latest.status === 'queued' || latest.status === 'running') void startStream(latest.id)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    loadingHistory.value = false
  }
}

async function onOpen(): Promise<void> {
  resetState()
  if (agentStore.agents.length === 0) void agentStore.load()
  await resumeLatest()
}

async function startRun(): Promise<void> {
  const task = props.task
  if (!task || starting.value) return
  if (!selectedAgent.value) {
    toast.error('请选择执行 Agent')
    return
  }
  starting.value = true
  try {
    const created = await startAgentRun(props.projectId, {
      task_id: task.id,
      agent_id: selectedAgent.value,
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        priority: task.priority,
        status: task.status,
        acceptance: [{ text: `完成：${task.title}`, done: false }],
      },
    })
    run.value = created
    events.value = []
    seenSeqs.clear()
    diff.value = null
    showDiff.value = false
    worktreeExists.value = true
    emit('changed')
    void startStream(created.id)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    starting.value = false
  }
}

async function stopRun(): Promise<void> {
  if (!run.value || stopping.value) return
  stopping.value = true
  try {
    await stopAgentRun(props.projectId, run.value.id)
    toast.success('已发送停止指令')
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    stopping.value = false
  }
}

async function toggleDiff(): Promise<void> {
  if (!run.value) return
  if (showDiff.value) {
    showDiff.value = false
    return
  }
  diffLoading.value = true
  try {
    diff.value = await fetchAgentRunDiff(props.projectId, run.value.id)
    showDiff.value = true
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    diffLoading.value = false
  }
}

function askAction(action: 'merge' | 'discard'): void {
  confirmAction.value = action
  confirmVisible.value = true
}

async function confirmReview(): Promise<void> {
  if (!run.value) return
  if (confirmAction.value === 'merge') {
    merging.value = true
    try {
      const result = await mergeAgentRun(props.projectId, run.value.id)
      toast.success(result.merged ? '已合并到当前分支' : '没有需要合并的改动')
      worktreeExists.value = false
      diff.value = null
      showDiff.value = false
      confirmVisible.value = false
      emit('changed')
    } catch (error) {
      toast.error(getErrorMessage(error))
    } finally {
      merging.value = false
    }
    return
  }

  discarding.value = true
  try {
    await discardAgentRun(props.projectId, run.value.id)
    toast.success('已丢弃运行结果')
    worktreeExists.value = false
    diff.value = null
    showDiff.value = false
    confirmVisible.value = false
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    discarding.value = false
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) void onOpen()
    else abortStream()
  },
)

watch(
  [agentOptions, () => props.visible],
  () => {
    if (!agentOptions.value.length) return
    if (!agentOptions.value.some((option) => option.value === selectedAgent.value)) {
      const preferred = agentOptions.value.find((option) => option.value === 'builtin-dev-agent')
      selectedAgent.value = preferred?.value ?? agentOptions.value[0].value
    }
  },
  { immediate: true },
)

watch(
  () => events.value.length,
  async () => {
    await nextTick()
    if (eventsEl.value) eventsEl.value.scrollTop = eventsEl.value.scrollHeight
  },
)

onMounted(() => {
  if (agentStore.agents.length === 0) void agentStore.load()
})
</script>

<template>
  <UiDialog
    v-model:visible="visibleModel"
    title="执行决策"
    :icon="ListTodo"
    :width="760"
    :close-on-mask="!isActive"
  >
    <div class="run-dialog">
      <div class="run-dialog__task">
        <span class="run-dialog__task-title">{{ task?.title ?? '—' }}</span>
        <span v-if="task?.description" class="run-dialog__task-desc">{{ task.description }}</span>
      </div>

      <div v-if="!run" class="run-dialog__setup">
        <label class="run-dialog__field">
          <span class="run-dialog__label">执行 Agent</span>
          <UiSelect
            v-model="selectedAgent"
            :options="agentOptions"
            placeholder="选择 Agent"
            :disabled="starting"
          />
        </label>
        <p class="run-dialog__hint">
          Agent 会在独立的 git worktree 分支中修改代码并执行自动验收（typecheck / build），
          不会影响当前工作区；完成后由你确认合并或丢弃。
        </p>
      </div>

      <template v-else>
        <div class="run-dialog__status">
          <span class="run-dialog__badge" :class="`is-${run.status}`">
            {{ statusLabel(run.status) }}
          </span>
          <span v-if="run.agent_name" class="run-dialog__meta">
            {{ run.agent_name }}<template v-if="run.agent_role"> · {{ run.agent_role }}</template>
          </span>
          <span v-if="run.model" class="run-dialog__meta">{{ run.model }}</span>
          <span v-if="run.tokens_in || run.tokens_out" class="run-dialog__meta">
            tokens {{ run.tokens_in }} / {{ run.tokens_out }}
          </span>
        </div>

        <div ref="eventsEl" class="run-dialog__events">
          <div v-if="loadingHistory" class="run-dialog__empty">加载中…</div>
          <div v-else-if="!visibleEvents.length" class="run-dialog__empty">
            {{ isActive ? '等待 Agent 响应…' : '暂无步骤记录' }}
          </div>
          <template v-for="event in visibleEvents" :key="event.seq">
            <div
              v-if="event.type === 'assistant.think'"
              class="run-event run-event--think"
            >
              {{ textOf(event.data.text) }}
            </div>
            <div
              v-else-if="event.type === 'assistant.message'"
              class="run-event run-event--message"
            >
              {{ textOf(event.data.text) }}
            </div>
            <div
              v-else-if="event.type === 'user.message'"
              class="run-event run-event--user"
            >
              你：{{ textOf(event.data.text) }}
            </div>
            <div
              v-else-if="event.type === 'tool.finished'"
              class="run-event run-event--tool"
              :class="{ 'is-error': event.data.state === 'error' }"
            >
              <div class="run-event__head">
                <span class="run-event__title">
                  {{ textOf(event.data.title) || textOf(event.data.tool) }}
                </span>
                <span class="run-event__summary">{{ textOf(event.data.summary) }}</span>
              </div>
              <div v-if="detailOf(event).diff?.length" class="run-event__diff">
                <div
                  v-for="(line, index) in detailOf(event).diff"
                  :key="index"
                  class="run-event__diff-line"
                  :class="`is-${line.type}`"
                >
                  {{ line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ' }}{{ line.text }}
                </div>
              </div>
              <pre
                v-else-if="detailOf(event).output?.length"
                class="run-event__output"
              >{{ detailOf(event).output?.join('\n') }}</pre>
            </div>
            <div
              v-else-if="event.type === 'verify.finished'"
              class="run-event run-event--verify"
              :class="{ 'is-error': !event.data.passed }"
            >
              <div class="run-event__head">
                <span class="run-event__title">
                  自动验收 · {{ event.data.passed ? '通过' : '未通过' }}
                </span>
                <span v-if="event.data.skipped" class="run-event__summary">
                  未配置 typecheck / build，已跳过
                </span>
              </div>
              <div
                v-for="item in verifyItemsOf(event)"
                :key="`${item.dir}-${item.script}`"
                class="verify-item"
              >
                <div class="verify-item__head">
                  <span :class="item.ok ? 'is-ok' : 'is-fail'">
                    {{ item.ok ? '通过' : item.timed_out ? '超时' : '失败' }}
                  </span>
                  <span class="verify-item__cmd">{{ item.dir }} · {{ item.command }}</span>
                </div>
                <pre v-if="item.output" class="run-event__output">{{ item.output }}</pre>
              </div>
            </div>
            <div
              v-else-if="event.type === 'run.finished'"
              class="run-event run-event--result"
            >
              <div class="run-event__head">
                <span class="run-event__title">执行完成</span>
              </div>
              <p class="run-event__text">{{ textOf(event.data.summary) }}</p>
              <div v-if="filesOf(event).length" class="run-event__files">
                <span
                  v-for="file in filesOf(event)"
                  :key="file"
                  class="run-event__file"
                >{{ file }}</span>
              </div>
              <p v-if="textOf(event.data.next_steps)" class="run-event__note">
                下一步：{{ textOf(event.data.next_steps) }}
              </p>
            </div>
            <div v-else-if="event.type === 'run.error'" class="run-event run-event--error">
              {{ textOf(event.data.message) || '运行失败' }}
            </div>
            <div
              v-else-if="event.type === 'run.stopped'"
              class="run-event run-event--stopped"
            >
              {{ textOf(event.data.message) || '运行已停止' }}
            </div>
          </template>
        </div>

        <Transition v-bind="collapseHeight">
          <div v-if="showDiff" class="run-dialog__diff">
            <div class="run-dialog__diff-head">
              <span>{{ diff?.branch || '运行分支' }} · {{ diff?.files.length ?? 0 }} 个文件</span>
              <button type="button" class="run-dialog__link" @click="showDiff = false">
                收起 diff
              </button>
            </div>
            <div v-if="diff?.files.length" class="run-dialog__files">
              <span v-for="file in diff.files" :key="file" class="run-dialog__file">{{ file }}</span>
            </div>
            <pre v-if="diff?.diff" class="run-dialog__diff-body">{{ diff.diff }}</pre>
            <div v-else class="run-dialog__empty">没有代码差异</div>
          </div>
        </Transition>
      </template>
    </div>

    <template #actions>
      <template v-if="!run">
        <UiButton variant="ghost" :disabled="starting" @click="visibleModel = false">取消</UiButton>
        <UiButton
          variant="primary"
          :loading="starting"
          :disabled="!selectedAgent || !task"
          @click="startRun"
        >
          <Play :size="13" />
          开始执行
        </UiButton>
      </template>
      <template v-else>
        <UiButton v-if="isActive" variant="ghost" :loading="stopping" @click="stopRun">
          <Square :size="12" />
          停止
        </UiButton>
        <template v-if="canReview">
          <UiButton variant="ghost" :loading="diffLoading" @click="toggleDiff">
            <FileDiff :size="13" />
            {{ showDiff ? '收起 diff' : '查看 diff' }}
          </UiButton>
          <UiButton variant="ghost" :loading="discarding" @click="askAction('discard')">
            <Trash2 :size="13" />
            丢弃
          </UiButton>
          <UiButton variant="primary" :loading="merging" @click="askAction('merge')">
            <GitMerge :size="13" />
            合并到主分支
          </UiButton>
        </template>
        <UiButton v-else-if="!isActive" variant="secondary" @click="visibleModel = false">
          关闭
        </UiButton>
      </template>
    </template>
  </UiDialog>

  <UiConfirmDialog
    v-model:visible="confirmVisible"
    :title="confirmAction === 'merge' ? '合并到主分支' : '丢弃运行结果'"
    :confirm-text="confirmAction === 'merge' ? '合并' : '丢弃'"
    :danger="confirmAction !== 'merge'"
    :loading="merging || discarding"
    @confirm="confirmReview"
  >
    <template v-if="confirmAction === 'merge'">
      将把运行分支的改动合并到项目当前分支，并清理隔离工作区。请确认当前工作区没有未提交改动。
    </template>
    <template v-else>
      将删除本次运行的隔离工作区与分支，改动不会保留。
    </template>
  </UiConfirmDialog>
</template>

<style scoped>
.run-dialog {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.run-dialog__task {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
}

.run-dialog__task-title {
  overflow: hidden;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.run-dialog__task-desc {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.run-dialog__setup {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.run-dialog__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.run-dialog__label {
  color: var(--text-subtle);
  font-size: 11px;
}

.run-dialog__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.run-dialog__status {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 11px;
}

.run-dialog__badge {
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-size: 11px;
  line-height: 19px;
}

.run-dialog__badge.is-running,
.run-dialog__badge.is-queued {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.run-dialog__badge.is-done {
  background: var(--success-soft);
  color: var(--success);
}

.run-dialog__badge.is-error {
  background: var(--danger-soft);
  color: var(--danger);
}

.run-dialog__meta {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.run-dialog__events {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 360px;
  box-sizing: border-box;
  padding: 10px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
}

.run-dialog__empty {
  padding: 16px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.run-event {
  flex-shrink: 0;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  font-size: 12px;
  line-height: 1.55;
}

.run-event--think {
  border: none;
  background: transparent;
  color: var(--text-subtle);
  font-size: 11px;
  padding: 0 2px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.run-event--message {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.run-event--user {
  border-color: transparent;
  background: var(--accent-soft);
  color: var(--accent-text);
}

.run-event--tool {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.run-event--tool.is-error,
.run-event--verify.is-error,
.run-event--error {
  border-color: var(--danger);
  background: var(--danger-soft);
}

.run-event--error,
.run-event--stopped {
  color: var(--danger);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.run-event--stopped {
  color: var(--text-muted);
}

.run-event__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.run-event__title {
  flex-shrink: 0;
  color: var(--text-muted);
  font-weight: 600;
}

.run-event__summary {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.run-event__diff,
.run-event__output {
  margin: 0;
  padding: 6px 8px;
  overflow-x: auto;
  border-radius: 4px;
  background: var(--surface-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre;
}

.run-event__output {
  max-height: 140px;
  overflow-y: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.run-event__diff-line.is-add {
  color: var(--success);
}

.run-event__diff-line.is-remove {
  color: var(--danger);
}

.run-event__diff-line.is-context {
  color: var(--text-subtle);
}

.verify-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.verify-item__head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
}

.verify-item__head .is-ok {
  color: var(--success);
}

.verify-item__head .is-fail {
  color: var(--danger);
}

.verify-item__cmd {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.run-event__text {
  margin: 6px 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.run-event__files,
.run-dialog__files {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.run-event__file,
.run-dialog__file {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 10px;
}

.run-event__note {
  margin: 6px 0 0;
  color: var(--text-subtle);
  font-size: 11px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.run-dialog__diff {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
}

.run-dialog__diff-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}

.run-dialog__link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--accent-text);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.run-dialog__diff-body {
  max-height: 220px;
  margin: 0;
  padding: 8px;
  overflow: auto;
  border-radius: 4px;
  background: var(--surface-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre;
}
</style>
