<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { GitPullRequest } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  commentGiteaPull,
  fetchGiteaPull,
  mergeGiteaPull,
  reviewGiteaPull,
  type GiteaPull,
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

const mergeOptions = [
  { label: '创建合并提交（merge）', value: 'merge' },
  { label: '变基后合并（rebase）', value: 'rebase' },
  { label: '压缩为单个提交（squash）', value: 'squash' },
  { label: '仅快进合并（fast-forward）', value: 'fast-forward-only' },
]

type MergeMethod = 'merge' | 'rebase' | 'rebase-merge' | 'squash' | 'fast-forward-only'

const pull = ref<GiteaPull | null>(null)
const draft = ref('')
const method = ref('merge')
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const mergeConfirm = ref(false)

const merged = computed(() => Boolean(pull.value?.merged))
const isClosed = computed(() => pull.value?.state === 'closed')
const canSubmit = computed(() => Boolean(draft.value.trim()) && !busy.value)
const canMerge = computed(() => !merged.value && !isClosed.value)

async function load() {
  if (!props.index) return
  loading.value = true
  error.value = ''
  try {
    pull.value = await fetchGiteaPull(props.instance, props.owner, props.repo, props.index)
  } catch (err) {
    pull.value = null
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

async function submitComment() {
  if (!canSubmit.value) return
  busy.value = true
  try {
    await commentGiteaPull(props.instance, props.owner, props.repo, props.index, draft.value)
    draft.value = ''
    toast.success('评论已发送')
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = false
  }
}

async function review(event: 'APPROVED' | 'REQUEST_CHANGES') {
  busy.value = true
  try {
    await reviewGiteaPull(
      props.instance,
      props.owner,
      props.repo,
      props.index,
      event,
      draft.value,
    )
    draft.value = ''
    toast.success(event === 'APPROVED' ? '已通过评审' : '已请求修改')
    emit('changed')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = false
  }
}

async function merge() {
  busy.value = true
  try {
    await mergeGiteaPull(
      props.instance,
      props.owner,
      props.repo,
      props.index,
      method.value as MergeMethod,
    )
    mergeConfirm.value = false
    toast.success('已合并该 Pull Request')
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
    :title="pull ? `#${pull.number} ${pull.title}` : 'Pull Request'"
    :icon="GitPullRequest"
    :width="720"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="pull">
      <p v-if="loading" class="pull__state">加载中…</p>
      <p v-else-if="error" class="pull__state is-error">{{ error }}</p>

      <template v-else-if="pull">
        <div class="pull__meta">
          <span class="pull__author">{{ pull.user }}</span>
          <span class="pull__badge" :class="merged ? 'is-merged' : isClosed ? 'is-closed' : 'is-open'">
            {{ merged ? '已合并' : isClosed ? '已关闭' : '进行中' }}
          </span>
          <span class="pull__branch">{{ pull.head }} → {{ pull.base }}</span>
          <span>{{ formatRelativeTime(pull.updated_at) }}</span>
          <a
            v-if="pull.html_url"
            class="pull__link"
            :href="pull.html_url"
            target="_blank"
            rel="noopener noreferrer"
          >
            在 Gitea 打开
          </a>
        </div>

        <pre class="pull__body">{{ pull.body || '（无描述）' }}</pre>

        <div class="pull__composer">
          <UiTextarea v-model="draft" :rows="3" placeholder="写下评论或评审意见…" />
          <div class="pull__actions">
            <UiButton
              variant="secondary"
              :disabled="busy || !draft.trim()"
              @click="review('REQUEST_CHANGES')"
            >
              请求修改
            </UiButton>
            <UiButton
              variant="secondary"
              :disabled="busy || !draft.trim()"
              @click="review('APPROVED')"
            >
              通过评审
            </UiButton>
            <UiButton variant="primary" :disabled="busy || !canSubmit" @click="submitComment">
              评论
            </UiButton>
          </div>
        </div>

        <div v-if="canMerge" class="pull__merge">
          <span class="pull__merge-label">合并方式</span>
          <UiSelect v-model="method" :options="mergeOptions" />
          <UiButton variant="primary" @click="mergeConfirm = true">合并</UiButton>
        </div>
      </template>
    </div>
  </UiDialog>

  <UiDialog v-model:visible="mergeConfirm" title="确认合并" :width="420">
    <p class="pull__confirm">
      将把 {{ pull?.head }} 合并到 {{ pull?.base }}，合并后不可撤销。确认继续？
    </p>
    <template #actions>
      <UiButton variant="secondary" @click="mergeConfirm = false">取消</UiButton>
      <UiButton variant="primary" :loading="busy" @click="merge">确认合并</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.pull {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 66vh;
  overflow-y: auto;
}

.pull__state {
  margin: 0;
  padding: 12px 0;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

.pull__state.is-error {
  color: var(--danger);
}

.pull__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--text-muted);
  font-size: 12px;
}

.pull__author {
  color: var(--text);
  font-weight: 500;
}

.pull__badge {
  padding: 1px 7px;
  border-radius: 10px;
  font-size: 11px;
}

.pull__badge.is-open {
  background: var(--success-soft);
  color: var(--success);
}

.pull__badge.is-closed {
  background: var(--surface-hover);
  color: var(--text-muted);
}

.pull__badge.is-merged {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.pull__branch {
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 10px;
  font-family: var(--font-mono);
  font-size: 10.5px;
}

.pull__link {
  margin-left: auto;
  color: var(--accent);
  font-size: 11.5px;
  text-decoration: none;
}

.pull__body {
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

.pull__composer {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pull__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.pull__merge {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.pull__merge-label {
  color: var(--text-muted);
  font-size: 12px;
}

.pull__merge :deep(.ui-select) {
  flex: 1;
  min-width: 0;
}

.pull__confirm {
  margin: 0;
  color: var(--text);
  font-size: 13px;
  line-height: 1.7;
}
</style>
