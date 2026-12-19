<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleDot, MessageSquare, Tags, UserCheck } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiCheckboxGroup from '../ui/UiCheckboxGroup.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  commentGiteaIssue,
  fetchGiteaAssignees,
  fetchGiteaIssue,
  fetchGiteaLabels,
  fetchGiteaTimeline,
  updateGiteaIssueMeta,
  updateGiteaIssueState,
  type GiteaAssignee,
  type GiteaIssue,
  type GiteaLabelOption,
  type GiteaTimelineItem,
} from '../../api/gitea'
import { formatRelativeTime } from '../../utils/time'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  visible: boolean
  instance: string
  owner: string
  repo: string
  index: number
}>()

const emit = defineEmits<{
  (event: 'update:visible', value: boolean): void
  (event: 'changed'): void
}>()

const toast = useToastStore()

const issue = ref<GiteaIssue | null>(null)
const timeline = ref<GiteaTimelineItem[]>([])
const draft = ref('')
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const confirmOpen = ref(false)

const labelOptions = ref<GiteaLabelOption[]>([])
const assigneeOptions = ref<GiteaAssignee[]>([])
const selectedLabels = ref<string[]>([])
const selectedAssignees = ref<string[]>([])
const metaSaving = ref(false)

const labelOptionList = computed(() =>
  labelOptions.value.map((item) => ({ label: item.name, value: String(item.id) })),
)
const assigneeOptionList = computed(() =>
  assigneeOptions.value.map((item) => ({ label: item.login, value: item.login })),
)

const currentLabels = computed(() =>
  (issue.value?.labels ?? [])
    .map((label) => labelOptions.value.find((option) => option.name === label.name))
    .filter((option): option is GiteaLabelOption => Boolean(option))
    .map((option) => String(option.id)),
)

function sameSet(left: string[], right: string[]) {
  if (left.length !== right.length) return false
  const set = new Set(left)
  return right.every((item) => set.has(item))
}

const metaDirty = computed(
  () =>
    !sameSet(selectedLabels.value, currentLabels.value) ||
    !sameSet(selectedAssignees.value, issue.value?.assignees ?? []),
)

const isClosed = computed(() => issue.value?.state === 'closed')
const canSubmit = computed(() => Boolean(draft.value.trim()) && !busy.value)

/** 标签与成员：Token 无权读取时保持空数组，不影响评论。 */
async function loadOptions() {
  const [labels, assignees] = await Promise.all([
    fetchGiteaLabels(props.instance, props.owner, props.repo).catch(() => []),
    fetchGiteaAssignees(props.instance, props.owner, props.repo).catch(() => []),
  ])
  labelOptions.value = labels
  assigneeOptions.value = assignees
}

function syncMeta(target: GiteaIssue) {
  selectedLabels.value = (target.labels ?? [])
    .map((label) => labelOptions.value.find((option) => option.name === label.name))
    .filter((option): option is GiteaLabelOption => Boolean(option))
    .map((option) => String(option.id))
  selectedAssignees.value = [...(target.assignees ?? [])]
}

async function load() {
  if (!props.index) return
  loading.value = true
  error.value = ''
  try {
    const [detail, items] = await Promise.all([
      fetchGiteaIssue(props.instance, props.owner, props.repo, props.index),
      fetchGiteaTimeline(props.instance, props.owner, props.repo, props.index),
      loadOptions(),
    ])
    issue.value = detail
    timeline.value = items
    syncMeta(detail)
  } catch (err) {
    issue.value = null
    timeline.value = []
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function saveMeta() {
  if (!issue.value || metaSaving.value) return

  metaSaving.value = true
  try {
    await updateGiteaIssueMeta(props.instance, props.owner, props.repo, props.index, {
      labels: selectedLabels.value.map(Number),
      assignees: selectedAssignees.value,
    })
    toast.success('标签与指派已更新')
    emit('changed')
    await load()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    metaSaving.value = false
  }
}

async function submitComment() {
  if (!canSubmit.value) return
  busy.value = true
  try {
    await commentGiteaIssue(props.instance, props.owner, props.repo, props.index, draft.value)
    draft.value = ''
    toast.success('评论已发送')
    await load()
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = false
  }
}

async function toggleState() {
  const next = isClosed.value ? 'open' : 'closed'
  busy.value = true
  try {
    await updateGiteaIssueState(props.instance, props.owner, props.repo, props.index, next)
    confirmOpen.value = false
    toast.success(next === 'closed' ? '已关闭 Issue' : '已重新打开 Issue')
    await load()
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = false
  }
}

watch(
  () => [props.visible, props.index] as const,
  ([visible]) => {
    if (!visible) return
    draft.value = ''
    void load()
  },
  { immediate: true },
)
</script>

<template>
  <UiDialog
    :visible="visible"
    :title="issue ? `#${issue.number} ${issue.title}` : 'Issue'"
    :icon="CircleDot"
    :width="720"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="issue">
      <p v-if="loading" class="issue__state">加载中…</p>
      <p v-else-if="error" class="issue__state is-error">{{ error }}</p>

      <template v-else-if="issue">
        <div class="issue__meta">
          <span class="issue__author">{{ issue.user }}</span>
          <span class="issue__badge" :class="isClosed ? 'is-closed' : 'is-open'">
            {{ isClosed ? '已关闭' : '进行中' }}
          </span>
          <span>{{ formatRelativeTime(issue.created_at) }}</span>
          <span v-for="label in issue.labels" :key="label.name" class="issue__label">
            {{ label.name }}
          </span>
          <span v-if="issue.assignees?.length" class="issue__meta-text">
            指派给 {{ issue.assignees.join('、') }}
          </span>
          <span v-if="issue.milestone" class="issue__meta-text">里程碑 {{ issue.milestone }}</span>
          <a
            v-if="issue.html_url"
            class="issue__link"
            :href="issue.html_url"
            target="_blank"
            rel="noopener noreferrer"
          >
            在 Gitea 打开
          </a>
        </div>

        <div v-if="labelOptions.length || assigneeOptions.length" class="issue__meta-edit">
          <div v-if="labelOptions.length" class="issue__meta-row">
            <span class="issue__meta-key">
              <Tags :size="11" />
              标签
            </span>
            <UiCheckboxGroup v-model="selectedLabels" :options="labelOptionList" />
          </div>
          <div v-if="assigneeOptions.length" class="issue__meta-row">
            <span class="issue__meta-key">
              <UserCheck :size="11" />
              指派
            </span>
            <UiCheckboxGroup v-model="selectedAssignees" :options="assigneeOptionList" />
          </div>
          <div v-if="metaDirty" class="issue__meta-actions">
            <UiButton variant="secondary" size="sm" :loading="metaSaving" @click="saveMeta">
              保存标签与指派
            </UiButton>
          </div>
        </div>

        <pre class="issue__body">{{ issue.body || '（无描述）' }}</pre>

        <div v-if="timeline.length" class="issue__timeline">
          <p class="issue__section">动态 {{ timeline.length }}</p>
          <div v-for="item in timeline" :key="item.id" class="issue__item">
            <template v-if="item.kind === 'comment'">
              <p class="issue__item-head">
                <MessageSquare :size="11" />
                {{ item.user }} · {{ formatRelativeTime(item.created_at) }}
              </p>
              <pre class="issue__body">{{ item.body }}</pre>
            </template>
            <p v-else class="issue__event">
              {{ item.user }} {{ item.label }} {{ item.detail }} ·
              {{ formatRelativeTime(item.created_at) }}
            </p>
          </div>
        </div>

        <div class="issue__composer">
          <UiTextarea v-model="draft" :rows="3" placeholder="写下评论…" />
          <div class="issue__actions">
            <UiButton variant="secondary" :loading="busy" @click="confirmOpen = true">
              {{ isClosed ? '重新打开' : '关闭 Issue' }}
            </UiButton>
            <UiButton variant="primary" :loading="busy" :disabled="!canSubmit" @click="submitComment">
              评论
            </UiButton>
          </div>
        </div>
      </template>
    </div>
  </UiDialog>

  <UiDialog v-model:visible="confirmOpen" title="确认操作" :width="380">
    <p class="issue__confirm">
      {{ isClosed ? '确认重新打开这个 Issue？' : '确认关闭这个 Issue？' }}
    </p>
    <template #actions>
      <UiButton variant="secondary" @click="confirmOpen = false">取消</UiButton>
      <UiButton variant="primary" :loading="busy" @click="toggleState">确认</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.issue {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 66vh;
  overflow-y: auto;
}

.issue__state {
  margin: 0;
  padding: 12px 0;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

.issue__state.is-error {
  color: var(--danger);
}

.issue__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--text-muted);
  font-size: 12px;
}

.issue__author {
  color: var(--text);
  font-weight: 500;
}

.issue__badge {
  padding: 1px 7px;
  border-radius: 10px;
  font-size: 11px;
}

.issue__badge.is-open {
  background: var(--success-soft);
  color: var(--success);
}

.issue__badge.is-closed {
  background: var(--surface-hover);
  color: var(--text-muted);
}

.issue__label {
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 10px;
  font-size: 10.5px;
}

.issue__link {
  margin-left: auto;
  color: var(--accent);
  font-size: 11.5px;
  text-decoration: none;
}

.issue__body {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--code-bg);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.issue__timeline {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.issue__section {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}

.issue__item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.issue__item-head {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  color: var(--text-muted);
  font-size: 11.5px;
}

.issue__event {
  margin: 0;
  color: var(--text-subtle);
  font-size: 11.5px;
}

.issue__composer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 4px;
}

.issue__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.issue__confirm {
  margin: 0;
  color: var(--text);
  font-size: 13px;
  line-height: 1.7;
}

.issue__meta-text {
  color: var(--text-muted);
  font-size: 11.5px;
}

.issue__meta-edit {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}

.issue__meta-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.issue__meta-key {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  width: 44px;
  padding-top: 2px;
  color: var(--text-muted);
  font-size: 11.5px;
}

.issue__meta-row :deep(.ui-checkbox-group) {
  gap: 10px;
}

.issue__meta-row :deep(.ui-checkbox) {
  font-size: 12px;
}

.issue__meta-actions {
  display: flex;
  justify-content: flex-end;
}
</style>
