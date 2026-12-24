<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { CircleAlert, Download, FolderOpen, GitBranch } from 'lucide-vue-next'
import type { LocalImportProbe } from '../../api/projects'
import { useWorkspaceStore } from '../../stores/workspace'
import UiButton from '../ui/UiButton.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'imported'): void
}>()

const store = useWorkspaceStore()

const mode = ref<'local' | 'git'>('local')
const localPath = ref('')
const gitUrl = ref('')
const localInput = ref<InstanceType<typeof UiInput> | null>(null)
const gitInput = ref<InstanceType<typeof UiInput> | null>(null)
const busy = computed(() => store.importing)
const errorMessage = computed(() => store.error)

/** 本地目录探测结果：是否存在、是否带自己的 .git、能不能导入 */
const probe = ref<LocalImportProbe | null>(null)
/** 是否把源目录的 .git 一起拷过来（源目录带 .git 时才可选） */
const keepGit = ref(true)
let probeTimer: number | undefined
let probeToken = 0

const hasGit = computed(() => probe.value?.exists === true && probe.value.has_git)
const blockedReason = computed(() => (mode.value === 'local' ? (probe.value?.blocked ?? '') : ''))

/** 停止输入后探测目录，把「要不要保留 .git」的选择交给用户。 */
function scheduleProbe() {
  window.clearTimeout(probeTimer)
  const token = ++probeToken
  if (!localPath.value.trim()) {
    probe.value = null
    return
  }

  probeTimer = window.setTimeout(async () => {
    const result = await store.probeLocal(localPath.value.trim())
    if (token !== probeToken) return
    probe.value = result
    // 源目录带 .git 时默认保留（历史、分支、远端一并带过去）
    keepGit.value = true
  }, 350)
}

const canSubmit = computed(() => {
  if (busy.value || blockedReason.value) return false
  return mode.value === 'local' ? Boolean(localPath.value.trim()) : Boolean(gitUrl.value.trim())
})

async function submit() {
  if (!canSubmit.value) return

  const project =
    mode.value === 'local'
      ? await store.importLocal(localPath.value.trim(), keepGit.value)
      : await store.importGit(gitUrl.value.trim())

  if (!project) return

  localPath.value = ''
  gitUrl.value = ''
  probe.value = null
  emit('imported')
  emit('update:visible', false)
}

function focusInput() {
  const target = mode.value === 'local' ? localInput.value : gitInput.value
  const element = target?.$el as HTMLInputElement | undefined
  element?.focus()
}

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    store.clearError()
    mode.value = 'local'
    probe.value = null
    keepGit.value = true
    nextTick(focusInput)
  },
)

watch(localPath, scheduleProbe)

watch(mode, () => {
  nextTick(focusInput)
})
</script>

<template>
  <UiDialog
    :visible="visible"
    title="导入项目"
    :icon="Download"
    :close-on-mask="!busy"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="dialog__sources" role="radiogroup" aria-label="导入方式">
      <button
        type="button"
        class="dialog__source"
        :class="{ 'is-active': mode === 'local' }"
        role="radio"
        :aria-checked="mode === 'local'"
        @click="mode = 'local'"
      >
        <span class="dialog__source-icon">
          <FolderOpen :size="16" />
        </span>
        <span class="dialog__source-label">本地路径</span>
      </button>
      <button
        type="button"
        class="dialog__source"
        :class="{ 'is-active': mode === 'git' }"
        role="radio"
        :aria-checked="mode === 'git'"
        @click="mode = 'git'"
      >
        <span class="dialog__source-icon">
          <GitBranch :size="16" />
        </span>
        <span class="dialog__source-label">Git 仓库</span>
      </button>
    </div>

    <div class="dialog__field">
      <span class="dialog__label">{{ mode === 'local' ? '项目目录' : '仓库地址' }}</span>
      <UiInput
        v-if="mode === 'local'"
        ref="localInput"
        v-model="localPath"
        placeholder="d:/path/to/project"
        :disabled="busy"
        @keydown.enter="submit"
      />
      <UiInput
        v-else
        ref="gitInput"
        v-model="gitUrl"
        placeholder="https://github.com/owner/repo.git"
        :disabled="busy"
        @keydown.enter="submit"
      />
    </div>

    <p v-if="blockedReason" class="dialog__error">
      <CircleAlert :size="13" />
      <span>{{ blockedReason }}</span>
    </p>

    <template v-if="mode === 'local' && probe?.exists && !blockedReason">
      <label v-if="hasGit" class="dialog__git">
        <input v-model="keepGit" type="checkbox" :disabled="busy" />
        <span class="dialog__git-text">
          <span class="dialog__git-title">保留 Git 仓库（.git）</span>
          <span class="dialog__git-hint">
            源目录带有 Git 仓库{{ probe?.branch ? `（当前分支 ${probe.branch}）` : '' }}，
            拷贝后可继续使用原有提交历史与分支；不勾选则只拷工作区文件，导入后可在 Git
            面板重新初始化。
          </span>
        </span>
      </label>
      <p v-else class="dialog__note">
        该目录没有自己的 .git，导入后可在 Git 面板里初始化仓库。
      </p>
    </template>

    <p v-if="errorMessage" class="dialog__error">
      <CircleAlert :size="13" />
      <span>{{ errorMessage }}</span>
    </p>

    <template #actions>
      <UiButton
        variant="ghost"
        :disabled="busy"
        @click="emit('update:visible', false)"
      >
        取消
      </UiButton>
      <UiButton variant="primary" :loading="busy" :disabled="!canSubmit" @click="submit">
        {{ busy ? '导入中…' : '导入' }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.dialog__sources {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 16px;
}

.dialog__source {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.dialog__source:hover {
  border-color: var(--border-strong);
  background: var(--surface-hover);
}

.dialog__source.is-active {
  border-color: var(--border-strong);
  background: var(--bg);
  color: var(--text);
}

.dialog__source-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 4px;
  background: var(--surface-hover);
  color: var(--text);
  transition: background-color 150ms ease;
}

.dialog__source.is-active .dialog__source-icon {
  background: var(--surface-active);
  color: var(--text);
}

.dialog__source:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.dialog__field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dialog__label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
}

.dialog__error {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  margin: 12px 0 0;
  color: var(--danger);
  font-size: 12px;
  line-height: 1.6;
}

.dialog__error svg {
  flex-shrink: 0;
  margin-top: 2px;
}

.dialog__git {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 14px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  cursor: pointer;
}

.dialog__git input {
  flex-shrink: 0;
  margin-top: 2px;
  accent-color: var(--accent);
}

.dialog__git-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dialog__git-title {
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
}

.dialog__git-hint {
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.dialog__note {
  margin: 14px 0 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

@media (prefers-reduced-motion: reduce) {
  .dialog__source,
  .dialog__source-icon {
    transition: none;
  }
}
</style>

