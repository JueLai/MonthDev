<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Upload } from 'lucide-vue-next'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiButton from '../ui/UiButton.vue'
import type { GitBranch, GitRemote, GitSummary, PushInput } from '../../api/git'

const props = withDefaults(
  defineProps<{
    visible: boolean
    remotes: GitRemote[]
    branches: GitBranch[]
    summary: GitSummary | null
    pushing?: boolean
    error?: string
  }>(),
  {
    pushing: false,
    error: '',
  },
)

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'submit', input: PushInput): void
}>()

const remote = ref('')
const localBranch = ref('')
const remoteBranch = ref('')
const setUpstream = ref(true)
const forceWithLease = ref(false)

const remoteOptions = computed(() =>
  props.remotes.map((item) => ({ label: item.name, value: item.name })),
)
const branchOptions = computed(() =>
  props.branches.map((branch) => ({ label: branch.name, value: branch.name })),
)

const currentStatus = computed(() => {
  if (!props.summary || localBranch.value !== props.summary.branch) return null
  return props.summary
})

const canSubmit = computed(
  () => Boolean(remote.value && localBranch.value && remoteBranch.value.trim()),
)

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    const summary = props.summary
    const upstream = summary?.upstream ?? ''
    const slash = upstream.indexOf('/')
    const upstreamRemote = slash > 0 ? upstream.slice(0, slash) : ''
    const upstreamBranch = slash > 0 ? upstream.slice(slash + 1) : ''

    const preferred =
      props.remotes.find((item) => item.name === summary?.active_remote) ??
      props.remotes.find((item) => item.name === upstreamRemote) ??
      props.remotes.find((item) => item.name === 'origin') ??
      props.remotes[0]

    remote.value = preferred?.name ?? ''
    localBranch.value = summary?.branch ?? props.branches[0]?.name ?? ''
    remoteBranch.value = upstreamBranch || localBranch.value
    setUpstream.value = true
    forceWithLease.value = false
  },
)

function selectLocal(value: string | undefined) {
  const next = value ?? ''
  localBranch.value = next
  remoteBranch.value = next
}

function close() {
  emit('update:visible', false)
}

function submit() {
  if (!canSubmit.value) return
  emit('submit', {
    remote: remote.value,
    local_branch: localBranch.value,
    remote_branch: remoteBranch.value.trim(),
    set_upstream: setUpstream.value,
    force_with_lease: forceWithLease.value,
  })
}
</script>

<template>
  <UiDialog
    :visible="visible"
    title="推送到远程"
    :icon="Upload"
    :width="440"
    :close-on-mask="!pushing"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="form">
      <label class="field">
        <span>远程仓库</span>
        <UiSelect v-model="remote" :options="remoteOptions" :disabled="pushing" />
      </label>
      <label class="field">
        <span>本地分支</span>
        <UiSelect
          :model-value="localBranch"
          :options="branchOptions"
          :disabled="pushing"
          @update:model-value="selectLocal"
        />
      </label>
      <label class="field">
        <span>远程分支</span>
        <UiInput v-model="remoteBranch" placeholder="分支名称" :disabled="pushing" />
      </label>

      <p v-if="currentStatus" class="track">
        当前分支
        <span v-if="currentStatus.ahead" class="is-ahead">↑{{ currentStatus.ahead }}</span>
        <span v-if="currentStatus.behind" class="is-behind">↓{{ currentStatus.behind }}</span>
        <span v-if="!currentStatus.ahead && !currentStatus.behind" class="is-sync">已同步</span>
      </p>

      <label class="check">
        <input v-model="setUpstream" type="checkbox" :disabled="pushing" />
        <span>设置上游分支</span>
      </label>
      <label class="check">
        <input v-model="forceWithLease" type="checkbox" :disabled="pushing" />
        <span>强制推送（force-with-lease）</span>
      </label>
      <p v-if="forceWithLease" class="warning">将覆盖远端同名分支上的提交，请确认后再继续。</p>

      <p v-if="error" class="form__error">{{ error }}</p>
    </div>

    <template #actions>
      <UiButton variant="ghost" :disabled="pushing" @click="close">取消</UiButton>
      <UiButton variant="primary" :loading="pushing" :disabled="!canSubmit" @click="submit">
        推送
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.field > span {
  color: var(--text-muted);
  font-size: 13px;
}

.field :deep(.ui-select) {
  width: 100%;
}

.track {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.track .is-ahead {
  color: var(--success);
}

.track .is-behind {
  color: var(--danger);
}

.track .is-sync {
  color: var(--text-subtle);
}

.check {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
}

.check input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--text);
}

.warning {
  margin: 0;
  padding: 6px 8px;
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
  line-height: 1.5;
}

.form__error {
  margin: 0;
  color: var(--danger);
  font-size: 13px;
  line-height: 1.5;
}
</style>
