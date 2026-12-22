<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Cloud, Download, Plus, Settings2, Trash2, Upload, Wifi } from 'lucide-vue-next'
import UiDialog from '../ui/UiDialog.vue'
import UiButton from '../ui/UiButton.vue'
import RemoteConfigPanel from '../versions/RemoteConfigPanel.vue'
import { getErrorMessage } from '../../api/client'
import {
  addRemote,
  commitChanges,
  fetchRemotes,
  fetchStatus,
  fetchSummary,
  pullBranch,
  pushBranch,
  removeRemote,
  stagePaths,
  testRemote,
  updateRemote,
  type GitRemote,
  type RemoteInput,
} from '../../api/git'
import { useEditorStore } from '../../stores/editor'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  visible: boolean
  projectId: string
  /** 本地文档目录，展示给用户确认文件落在哪里 */
  localPath: string
}>()

const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()

const store = useEditorStore()
const toast = useToastStore()

const remotes = ref<GitRemote[]>([])
const branch = ref('')
/** 未提交的本地改动数量：推送前需要先提交，否则改动不会进远端 */
const pending = ref(0)
const loading = ref(false)
const busy = ref<'save' | 'remove' | 'test' | 'pull' | 'push' | ''>('')
const editing = ref<GitRemote | null>(null)
const configOpen = ref(false)
const error = ref('')

/** 文档库只用「一个远程仓库」，优先 origin，其次第一个 */
const remote = computed(() => remotes.value.find((item) => item.name === 'origin') ?? remotes.value[0] ?? null)

async function refresh(): Promise<void> {
  if (!props.projectId) return
  loading.value = true
  try {
    const [list, summary, status] = await Promise.all([
      fetchRemotes(props.projectId),
      fetchSummary(props.projectId).catch(() => null),
      fetchStatus(props.projectId).catch(() => null),
    ])
    remotes.value = list
    branch.value = summary?.branch ?? ''
    pending.value = status?.items.length ?? 0
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    loading.value = false
  }
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    error.value = ''
    configOpen.value = false
    editing.value = null
    void refresh()
  },
  { immediate: true },
)

function openConfig(): void {
  error.value = ''
  editing.value = remote.value
  configOpen.value = true
}

async function saveRemote(input: RemoteInput): Promise<void> {
  busy.value = 'save'
  error.value = ''
  try {
    if (editing.value) {
      await updateRemote(props.projectId, editing.value.name, { ...input, name: editing.value.name })
      toast.success('已更新远程仓库')
    } else {
      await addRemote(props.projectId, { ...input, name: input.name.trim() || 'origin' })
      toast.success('已设置远程仓库')
    }
    configOpen.value = false
    await refresh()
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = ''
  }
}

async function dropRemote(): Promise<void> {
  const target = remote.value
  if (!target) return
  busy.value = 'remove'
  error.value = ''
  try {
    await removeRemote(props.projectId, target.name)
    toast.success('已移除远程仓库')
    await refresh()
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = ''
  }
}

async function test(): Promise<void> {
  const target = remote.value
  if (!target) return
  busy.value = 'test'
  error.value = ''
  try {
    const result = await testRemote(props.projectId, target.name)
    toast.success(`连接成功，远端有 ${result.refs} 个引用`)
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = ''
  }
}

async function pull(): Promise<void> {
  const target = remote.value
  if (!target) return
  busy.value = 'pull'
  error.value = ''
  try {
    await pullBranch(props.projectId, { remote: target.name })
    await store.resyncDocs()
    toast.success('已从远程仓库拉取')
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = ''
  }
}

async function push(): Promise<void> {
  const target = remote.value
  if (!target) return
  if (!branch.value) {
    error.value = '当前文档库还没有可推送的分支'
    return
  }
  busy.value = 'push'
  error.value = ''
  try {
    // 先把未提交的本地改动提交掉，push 只推已提交的内容
    if (pending.value > 0) {
      const status = await fetchStatus(props.projectId)
      const paths = status.items.map((item) => item.path)
      if (paths.length) {
        await stagePaths(props.projectId, paths)
        await commitChanges(
          props.projectId,
          `更新文档（${new Date().toLocaleString('zh-CN', { hour12: false })}）`,
        )
      }
    }
    await pushBranch(props.projectId, {
      remote: target.name,
      local_branch: branch.value,
      remote_branch: branch.value,
      set_upstream: true,
      force_with_lease: false,
    })
    pending.value = 0
    toast.success('已推送到远程仓库')
  } catch (err) {
    error.value = getErrorMessage(err)
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="远程仓库"
    :icon="Cloud"
    :width="480"
    :close-on-mask="Boolean(!busy)"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="remote">
      <p class="remote__hint">
        文档保存在本地目录，配置远程仓库后可以与远端同步；拉取只做快进合并，推送会先提交本地改动。
      </p>

      <div class="remote__local">
        <span class="remote__label">本地目录</span>
        <code class="remote__path">{{ localPath }}</code>
      </div>

      <div v-if="loading" class="remote__empty">加载中…</div>

      <template v-else>
        <div v-if="remote" class="remote__card">
          <div class="remote__line">
            <span class="remote__name">{{ remote.name }}</span>
            <span v-if="remote.auth_type !== 'none'" class="remote__tag">{{ remote.auth_type }}</span>
          </div>
          <code class="remote__url">{{ remote.fetch_url }}</code>
          <div class="remote__actions">
            <UiButton variant="ghost" size="sm" :disabled="Boolean(busy)" @click="test">
              <Wifi :size="13" /> 测试连接
            </UiButton>
            <UiButton variant="ghost" size="sm" :disabled="Boolean(busy)" @click="openConfig">
              <Settings2 :size="13" /> 编辑
            </UiButton>
            <UiButton variant="ghost" size="sm" :disabled="Boolean(busy)" @click="dropRemote">
              <Trash2 :size="13" /> 移除
            </UiButton>
          </div>
        </div>

        <div v-else class="remote__empty">
          <p>还没有配置远程仓库。</p>
          <UiButton variant="primary" size="sm" @click="openConfig">
            <Plus :size="13" /> 设置远程仓库
          </UiButton>
        </div>

        <div v-if="remote" class="remote__sync">
          <UiButton
            variant="secondary"
            size="sm"
            :loading="busy === 'pull'"
            :disabled="Boolean(busy)"
            @click="pull"
          >
            <Download :size="13" /> 拉取
          </UiButton>
          <UiButton
            variant="secondary"
            size="sm"
            :loading="busy === 'push'"
            :disabled="Boolean(busy)"
            @click="push"
          >
            <Upload :size="13" /> {{ pending > 0 ? '提交并推送' : '推送' }}
          </UiButton>
          <span v-if="branch" class="remote__branch">
            {{ branch }}<template v-if="pending > 0"> · {{ pending }} 个未提交改动</template>
          </span>
        </div>
      </template>

      <p v-if="error" class="remote__error">{{ error }}</p>
    </div>

    <RemoteConfigPanel
      v-if="configOpen"
      :remote="editing"
      default-name="origin"
      :saving="busy === 'save'"
      :error="error"
      @close="configOpen = false"
      @save="saveRemote"
    />
  </UiDialog>
</template>

<style scoped>
.remote {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: 13px;
  color: var(--text);
}

.remote__hint {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.remote__local {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.remote__label {
  color: var(--text-muted);
  font-size: 12px;
}

.remote__path,
.remote__url {
  display: block;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  word-break: break-all;
}

.remote__card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.remote__line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.remote__name {
  font-weight: 600;
}

.remote__tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 11px;
}

.remote__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.remote__empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  color: var(--text-muted);
}

.remote__empty p {
  margin: 0;
}

.remote__sync {
  display: flex;
  align-items: center;
  gap: 8px;
}

.remote__branch {
  margin-left: auto;
  color: var(--text-muted);
  font-size: 12px;
}

.remote__error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
}
</style>
