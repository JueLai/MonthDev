<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { Activity, RefreshCw, RotateCcw } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import { getErrorMessage } from '../../api/client'
import {
  fetchGiteaActionLogs,
  listGiteaActionJobs,
  listGiteaActionRuns,
  rerunGiteaAction,
  type GiteaActionJob,
  type GiteaActionRun,
} from '../../api/gitea'
import { useToastStore } from '../../stores/toast'
import { formatRelativeTime } from '../../utils/time'

const props = withDefaults(
  defineProps<{
    instance: string
    owner: string
    repo: string
    /** 父组件点击刷新时递增，用于触发重新加载 */
    refreshToken?: number
  }>(),
  { refreshToken: 0 },
)

const emit = defineEmits<{
  (e: 'error', message: string): void
}>()

const toast = useToastStore()

const actionRuns = ref<GiteaActionRun[]>([])
const actionRunOpen = ref(false)
const actionRun = ref<GiteaActionRun | null>(null)
const actionJobs = ref<GiteaActionJob[]>([])
const actionJobsLoading = ref(false)
const actionLogOpen = ref(false)
const actionLog = ref('')
const actionLogLoading = ref(false)
const actionLogTitle = ref('')
const actionRerunId = ref(0)
const actionRerunOpen = ref(false)
const actionRerunBusy = ref(false)

async function loadActions() {
  try {
    actionRuns.value = await listGiteaActionRuns(props.instance, props.owner, props.repo)
  } catch (err) {
    actionRuns.value = []
    emit('error', getErrorMessage(err))
  }
}

async function openActionRun(run: GiteaActionRun) {
  actionRun.value = run
  actionRunOpen.value = true
  actionJobs.value = []
  actionJobsLoading.value = true
  try {
    actionJobs.value = await listGiteaActionJobs(
      props.instance,
      props.owner,
      props.repo,
      run.id,
    )
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    actionJobsLoading.value = false
  }
}

async function openActionLog(job: GiteaActionJob) {
  actionLogTitle.value = job.name || `作业 #${job.id}`
  actionLog.value = ''
  actionLogOpen.value = true
  actionLogLoading.value = true
  try {
    const result = await fetchGiteaActionLogs(props.instance, props.owner, props.repo, job.id)
    actionLog.value = result.logs?.trim() || '（日志为空）'
  } catch (err) {
    actionLog.value = getErrorMessage(err)
  } finally {
    actionLogLoading.value = false
  }
}

function askRerun(run: GiteaActionRun) {
  actionRerunId.value = run.id
  actionRerunOpen.value = true
}

async function confirmRerun() {
  if (!actionRerunId.value || actionRerunBusy.value) return

  actionRerunBusy.value = true
  try {
    await rerunGiteaAction(props.instance, props.owner, props.repo, actionRerunId.value)
    toast.success('已触发重新运行')
    actionRerunOpen.value = false
    actionRunOpen.value = false
    await loadActions()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    actionRerunBusy.value = false
  }
}

onMounted(() => {
  void loadActions()
})

watch(
  () => props.refreshToken,
  () => {
    void loadActions()
  },
)
</script>

<template>
  <div class="repo-detail__filter">
    <UiButton variant="secondary" size="sm" @click="loadActions">
      <RefreshCw :size="13" />
      刷新
    </UiButton>
  </div>
  <div class="repo-detail__list">
    <p v-if="!actionRuns.length" class="repo-detail__state">
      没有运行记录，或该实例未启用 Actions
    </p>
    <template v-else>
      <div
        v-for="run in actionRuns"
        :key="run.id"
        class="repo-detail__row"
        @click="openActionRun(run)"
      >
        <Activity :size="12" class="repo-detail__icon" />
        <span class="repo-detail__number">#{{ run.id }}</span>
        <span class="repo-detail__row-main">{{ run.title || run.workflow }}</span>
        <span class="repo-detail__label">
          {{ run.status }}{{ run.conclusion ? ` / ${run.conclusion}` : '' }}
        </span>
        <span class="repo-detail__row-meta">{{ run.head_branch }}</span>
        <span class="repo-detail__row-side">{{ formatRelativeTime(run.started_at) }}</span>
        <button
          type="button"
          class="repo-detail__row-action"
          title="重新运行"
          @click.stop="askRerun(run)"
        >
          <RotateCcw :size="12" />
        </button>
      </div>
    </template>
  </div>

  <UiDialog
    v-model:visible="actionRunOpen"
    :title="actionRun ? `运行 #${actionRun.id}` : '运行详情'"
    :icon="Activity"
    :width="600"
  >
    <div class="repo-detail__form">
      <p v-if="actionJobsLoading" class="repo-detail__hint">加载中…</p>
      <p v-else-if="!actionJobs.length" class="repo-detail__hint">没有可展示的作业</p>
      <div v-for="job in actionJobs" :key="job.id" class="repo-detail__row">
        <span class="repo-detail__row-main">{{ job.name || `作业 #${job.id}` }}</span>
        <span class="repo-detail__label">{{ job.status }}{{ job.conclusion ? ` / ${job.conclusion}` : '' }}</span>
        <UiButton variant="secondary" size="sm" @click="openActionLog(job)">日志</UiButton>
      </div>
    </div>
    <template #actions>
      <UiButton variant="secondary" @click="actionRunOpen = false">关闭</UiButton>
      <UiButton
        v-if="actionRun"
        variant="primary"
        :disabled="actionRerunBusy"
        @click="askRerun(actionRun)"
      >
        <RotateCcw :size="13" />
        重新运行
      </UiButton>
    </template>
  </UiDialog>

  <UiDialog v-model:visible="actionLogOpen" :title="`日志 · ${actionLogTitle}`" :width="760">
    <p v-if="actionLogLoading" class="repo-detail__hint">加载中…</p>
    <pre v-else class="repo-detail__log">{{ actionLog }}</pre>
    <template #actions>
      <UiButton variant="secondary" @click="actionLogOpen = false">关闭</UiButton>
    </template>
  </UiDialog>

  <UiDialog v-model:visible="actionRerunOpen" title="重新运行" :icon="RotateCcw" :width="420">
    <p class="repo-detail__hint">确认重新运行这次工作流？已有运行记录不会被删除。</p>
    <template #actions>
      <UiButton variant="secondary" @click="actionRerunOpen = false">取消</UiButton>
      <UiButton variant="primary" :loading="actionRerunBusy" @click="confirmRerun">
        确认
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.repo-detail__filter {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 4px 4px 8px;
}

/* 列表自己滚动，分页固定在右下角 */
.repo-detail__list {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
}

.repo-detail__state {
  margin: 0;
  padding: 28px 0;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

.repo-detail__row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.repo-detail__row:hover {
  background: var(--surface-hover);
}

.repo-detail__icon {
  flex-shrink: 0;
  color: var(--text-muted);
}

.repo-detail__number {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 11.5px;
}

.repo-detail__row-main {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__label {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--text-muted);
  font-size: 10.5px;
}

.repo-detail__row-meta {
  flex-shrink: 0;
  max-width: 40%;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.repo-detail__row-side {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  color: var(--text-subtle);
  font-size: 11px;
}

.repo-detail__row-action {
  display: flex;
  flex-shrink: 0;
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

.repo-detail__row-action:hover {
  background: var(--bg);
  color: var(--danger);
}

.repo-detail__form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.repo-detail__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.7;
}

.repo-detail__log {
  margin: 0;
  max-height: 62vh;
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.6;
}
</style>
