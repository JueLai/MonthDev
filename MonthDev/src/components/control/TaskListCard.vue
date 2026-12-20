<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ListTodo, Play, Plus, Sparkles, Trash2 } from 'lucide-vue-next'
import AgentRunDialog from './AgentRunDialog.vue'
import ControlCard from './ControlCard.vue'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import { collapseHeight } from '../../utils/collapse'
import {
  createProjectTask,
  deleteProjectTask,
  generateProjectTasks,
  listProjectTasks,
  updateProjectTask,
  type ProjectTask,
  type TaskPriority,
  type TaskStatus,
} from '../../api/projectPanel'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  projectId: string
}>()

const toast = useToastStore()

const tasks = ref<ProjectTask[]>([])
const loading = ref(false)
const title = ref('')
const adding = ref(false)
const aiOpen = ref(false)
const aiGoal = ref('')
const aiBusy = ref(false)
const pendingDelete = ref<ProjectTask | null>(null)
const deleteVisible = ref(false)
const deleting = ref(false)
const runTask = ref<ProjectTask | null>(null)
const runVisible = ref(false)

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '待办',
  doing: '进行中',
  done: '已完成',
}

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  todo: 'doing',
  doing: 'done',
  done: 'todo',
}

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: '高',
  medium: '中',
  low: '低',
}

const STATUS_ORDER: Record<TaskStatus, number> = {
  doing: 0,
  todo: 1,
  done: 2,
}

const orderedTasks = computed(() =>
  [...tasks.value].sort((left, right) => {
    const status = STATUS_ORDER[left.status] - STATUS_ORDER[right.status]
    if (status !== 0) return status
    return left.created_at.localeCompare(right.created_at)
  }),
)

function replaceTask(task: ProjectTask) {
  tasks.value = tasks.value.map((item) => (item.id === task.id ? task : item))
}

async function load() {
  if (!props.projectId) return
  loading.value = true
  try {
    tasks.value = await listProjectTasks(props.projectId)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    loading.value = false
  }
}

async function addTask() {
  const value = title.value.trim()
  if (!value || adding.value) return
  adding.value = true
  try {
    const task = await createProjectTask(props.projectId, { title: value })
    tasks.value = [...tasks.value, task]
    title.value = ''
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    adding.value = false
  }
}

function handleTitleEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  void addTask()
}

async function cycleStatus(task: ProjectTask) {
  try {
    const updated = await updateProjectTask(props.projectId, task.id, {
      status: NEXT_STATUS[task.status],
    })
    replaceTask(updated)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

function openRun(task: ProjectTask) {
  runTask.value = task
  runVisible.value = true
}

function askDelete(task: ProjectTask) {
  pendingDelete.value = task
  deleteVisible.value = true
}

async function confirmDelete() {
  const target = pendingDelete.value
  if (!target) return
  deleting.value = true
  try {
    await deleteProjectTask(props.projectId, target.id)
    tasks.value = tasks.value.filter((item) => item.id !== target.id)
    deleteVisible.value = false
    pendingDelete.value = null
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    deleting.value = false
  }
}

async function generate() {
  const goal = aiGoal.value.trim()
  if (!goal || aiBusy.value) return
  aiBusy.value = true
  try {
    const created = await generateProjectTasks(props.projectId, goal)
    tasks.value = [...tasks.value, ...created]
    aiGoal.value = ''
    aiOpen.value = false
    toast.success(`已生成 ${created.length} 个决策`)
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    aiBusy.value = false
  }
}

onMounted(() => void load())
watch(
  () => props.projectId,
  () => void load(),
)
</script>

<template>
  <ControlCard
    title="决策"
    :icon="ListTodo"
    :count="tasks.length"
    body-height="300px"
    fill
  >
    <template #actions>
      <UiButton
        variant="ghost"
        size="sm"
        :class="{ 'is-active': aiOpen }"
        @click="aiOpen = !aiOpen"
      >
        <Sparkles :size="13" />
        AI 创建
      </UiButton>
    </template>

    <div class="tasks">
      <div class="tasks__add">
        <UiInput v-model="title" placeholder="新建决策" @keydown="handleTitleEnter" />
        <UiButton
          variant="secondary"
          size="sm"
          :loading="adding"
          :disabled="!title.trim()"
          @click="addTask"
        >
          <Plus :size="13" />
        </UiButton>
      </div>

      <Transition v-bind="collapseHeight">
        <div v-if="aiOpen" class="tasks__ai">
          <UiTextarea v-model="aiGoal" :rows="3" placeholder="描述目标，AI 会拆成可执行决策" />
          <div class="tasks__ai-actions">
            <UiButton
              variant="primary"
              size="sm"
              :loading="aiBusy"
              :disabled="!aiGoal.trim()"
              @click="generate"
            >
              生成决策
            </UiButton>
          </div>
        </div>
      </Transition>

      <div v-if="loading && !tasks.length" class="tasks__state">加载中…</div>
      <div v-else-if="!tasks.length" class="tasks__state">暂无决策</div>
      <div v-else class="tasks__list">
        <div
          v-for="task in orderedTasks"
          :key="task.id"
          class="task"
          :class="{ 'is-done': task.status === 'done' }"
        >
          <button
            type="button"
            class="task__status"
            :class="`is-${task.status}`"
            :title="`切换为${STATUS_LABELS[NEXT_STATUS[task.status]]}`"
            @click="cycleStatus(task)"
          >
            {{ STATUS_LABELS[task.status] }}
          </button>
          <span class="task__text">
            <span class="task__title">{{ task.title }}</span>
            <span v-if="task.description" class="task__desc">{{ task.description }}</span>
          </span>
          <span class="task__priority" :class="`is-${task.priority}`">
            {{ PRIORITY_LABELS[task.priority] }}
          </span>
          <span v-if="task.source === 'ai'" class="task__source">AI</span>
          <button type="button" class="task__run" title="执行决策" @click="openRun(task)">
            <Play :size="12" />
          </button>
          <button type="button" class="task__delete" title="删除决策" @click="askDelete(task)">
            <Trash2 :size="12" />
          </button>
        </div>
      </div>
    </div>

    <AgentRunDialog
      v-model:visible="runVisible"
      :project-id="projectId"
      :task="runTask"
      @changed="load"
    />

    <UiConfirmDialog
      v-model:visible="deleteVisible"
      title="删除决策"
      confirm-text="删除"
      danger
      :loading="deleting"
      @confirm="confirmDelete"
    >
      确定删除「{{ pendingDelete?.title }}」吗？
    </UiConfirmDialog>
  </ControlCard>
</template>

<style scoped>
.tasks {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
}

.tasks__add {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.tasks__add :deep(.ui-input) {
  flex: 1;
}

.tasks__ai {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface-muted);
}

.tasks__ai-actions {
  display: flex;
  justify-content: flex-end;
}

.tasks__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tasks__state {
  padding: 16px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.task {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 6px 6px 8px;
  border-radius: 4px;
}

.task:hover {
  background: var(--surface-hover);
}

.task__status {
  flex-shrink: 0;
  width: 48px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 10px;
  cursor: pointer;
}

.task__status.is-doing {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.task__status.is-done {
  background: var(--success-soft);
  color: var(--success);
}

.task__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.task__title {
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task.is-done .task__title {
  color: var(--text-subtle);
  text-decoration: line-through;
}

.task__desc {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
}

.task__priority {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 10px;
}

.task__priority.is-high {
  color: var(--danger);
}

.task__priority.is-medium {
  color: var(--warning);
}

.task__source {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-text);
  font-size: 9px;
  line-height: 15px;
}

.task__run {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  opacity: 0.7;
}

.task:hover .task__run {
  opacity: 1;
}

.task__run:hover {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.task__delete {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  cursor: pointer;
  opacity: 0;
}

.task:hover .task__delete,
.task__delete:focus-visible {
  opacity: 1;
}

.task__delete:hover {
  background: var(--danger-soft);
  color: var(--danger);
}
</style>
