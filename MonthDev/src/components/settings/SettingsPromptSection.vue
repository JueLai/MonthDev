<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { History, RotateCcw, Save } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  listPromptHistory,
  listPrompts,
  listProjectPrompts,
  resetPrompt,
  resetProjectPrompt,
  rollbackPrompt,
  savePrompt,
  saveProjectPrompt,
  type PromptDetail,
  type PromptKey,
  type PromptVersion,
} from '../../api/settings'
import { useToastStore } from '../../stores/toast'

const props = withDefaults(defineProps<{ initialKey?: PromptKey; projectId?: string }>(), {
  initialKey: 'chat',
  projectId: '',
})

/** 有 projectId = 项目作用域：读写 .monthdev/agent.json 的 prompt 段，历史交给 Git */
const isProject = computed(() => Boolean(props.projectId))

const toast = useToastStore()

const prompts = ref<PromptDetail[]>([])
const activeKey = ref<string>(props.initialKey)
const draft = ref('')
const note = ref('')
const versions = ref<PromptVersion[]>([])
const loading = ref(false)
const historyLoading = ref(false)
const saving = ref(false)
const resetting = ref(false)
const rollingId = ref<number | null>(null)
const resetVisible = ref(false)
const rollbackTarget = ref<PromptVersion | null>(null)

const promptOptions = computed(() =>
  prompts.value.map((item) => ({ label: item.name, value: item.key })),
)
const active = computed(() => prompts.value.find((item) => item.key === activeKey.value) ?? null)

/** 当前作用域下是否存在可清除的自定义覆盖 */
const hasOverride = computed(() =>
  isProject.value ? active.value?.source === 'project' : Boolean(active.value?.is_custom),
)

/** 来源徽标文案：项目作用域看项目覆盖 / 继承全局 / 内置默认，全局作用域看自定义 / 默认模板 */
const sourceLabel = computed(() => {
  const detail = active.value
  if (!detail) return ''
  if (!isProject.value) return detail.is_custom ? '自定义' : '默认模板'
  if (detail.source === 'project') return '项目自定义'
  if (detail.source === 'global') return '继承全局'
  return '内置默认'
})

const rollbackVisible = computed({
  get: () => Boolean(rollbackTarget.value),
  set: (value: boolean) => {
    if (!value) rollbackTarget.value = null
  },
})

function replacePrompt(updated: PromptDetail) {
  prompts.value = prompts.value.map((item) => (item.key === updated.key ? updated : item))
}

function syncDraft() {
  draft.value = active.value?.content ?? ''
}

async function loadHistory() {
  // 项目级提示词不做文件级版本历史（历史由 Git 承担）
  if (isProject.value) {
    versions.value = []
    return
  }
  historyLoading.value = true
  try {
    versions.value = await listPromptHistory(activeKey.value as PromptKey)
  } catch (err) {
    versions.value = []
    toast.error(getErrorMessage(err))
  } finally {
    historyLoading.value = false
  }
}

async function loadPrompts() {
  loading.value = true
  try {
    prompts.value = isProject.value
      ? await listProjectPrompts(props.projectId)
      : await listPrompts()
    syncDraft()
    await loadHistory()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
}

function formatTime(raw: string): string {
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleString('zh-CN', { hour12: false })
}

function preview(content: string): string {
  const text = content.replace(/\s+/g, ' ').trim()
  return text.length > 120 ? `${text.slice(0, 120)}…` : text
}

function variableText(name: string): string {
  return `{{${name}}}`
}

async function submit() {
  const detail = active.value
  if (!detail || saving.value) return
  if (!draft.value.trim()) {
    toast.error('系统提示词不能为空')
    return
  }
  saving.value = true
  try {
    const noteText = note.value.trim()
    const updated = isProject.value
      ? await saveProjectPrompt(props.projectId, detail.key, draft.value, noteText)
      : await savePrompt(detail.key, draft.value, noteText)
    replacePrompt(updated)
    draft.value = updated.content
    note.value = ''
    await loadHistory()
    toast.success(isProject.value ? '已保存项目提示词覆盖（仅当前项目生效）' : '系统提示词已保存')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

async function confirmReset() {
  const detail = active.value
  if (!detail || resetting.value) return
  resetting.value = true
  try {
    const updated = isProject.value
      ? await resetProjectPrompt(props.projectId, detail.key)
      : await resetPrompt(detail.key)
    replacePrompt(updated)
    draft.value = updated.content
    resetVisible.value = false
    toast.success(isProject.value ? '已恢复为继承全局 / 内置默认' : '已恢复默认提示词')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    resetting.value = false
  }
}

async function confirmRollback() {
  const detail = active.value
  const target = rollbackTarget.value
  if (!detail || !target || rollingId.value !== null) return
  rollingId.value = target.id
  try {
    const updated = await rollbackPrompt(detail.key, target.id)
    replacePrompt(updated)
    draft.value = updated.content
    rollbackTarget.value = null
    await loadHistory()
    toast.success(`已回退到版本 #${target.id}`)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    rollingId.value = null
  }
}

watch(activeKey, () => {
  syncDraft()
  rollbackTarget.value = null
  void loadHistory()
})

onMounted(() => {
  void loadPrompts()
})
</script>

<template>
  <div class="prompt">
    <div class="prompt__head">
      <div class="prompt__select">
        <span class="field__label">配置对象</span>
        <UiSelect v-model="activeKey" :options="promptOptions" placeholder="选择提示词" />
        <span class="prompt__badge" :class="{ 'is-custom': hasOverride }">
          {{ sourceLabel }}
        </span>
      </div>
      <UiButton
        v-if="hasOverride"
        variant="secondary"
        size="sm"
        :disabled="saving"
        @click="resetVisible = true"
      >
        <RotateCcw :size="13" />
        {{ isProject ? '恢复为继承' : '恢复默认' }}
      </UiButton>
    </div>

    <p v-if="active" class="prompt__desc">{{ active.description }}</p>

    <div v-if="active" class="prompt__vars">
      <span class="prompt__vars-title">可用变量（运行时自动替换）</span>
      <ul class="prompt__vars-list">
        <li v-for="item in active.variables" :key="item.name" class="prompt__var">
          <code>{{ variableText(item.name) }}</code>
          <span>{{ item.description }}</span>
        </li>
      </ul>
    </div>

    <label class="field">
      <span class="field__label">
        系统提示词（保存后完整替换默认提示词；规则、技能等段落仍会固定追加）
      </span>
      <UiTextarea
        v-model="draft"
        class="prompt__editor"
        :rows="14"
        :disabled="loading || !active"
        placeholder="输入系统提示词…"
      />
    </label>

    <div class="prompt__save">
      <UiInput
        v-if="!isProject"
        v-model="note"
        placeholder="版本备注（可选），例如：强调中文回答"
      />
      <UiButton variant="primary" size="sm" :loading="saving" :disabled="loading || !active" @click="submit">
        <Save :size="13" />
        保存版本
      </UiButton>
    </div>

    <div v-if="!isProject" class="prompt__history">
      <div class="prompt__history-head">
        <History :size="13" />
        <span>历史版本</span>
        <span class="prompt__history-count">{{ versions.length }}</span>
      </div>
      <p v-if="historyLoading" class="prompt__history-empty">加载历史版本…</p>
      <p v-else-if="versions.length === 0" class="prompt__history-empty">
        还没有保存过自定义版本，保存后会自动记录以便随时回退。
      </p>
      <ul v-else class="prompt__versions">
        <li v-for="version in versions" :key="version.id" class="prompt-version">
          <div class="prompt-version__main">
            <div class="prompt-version__meta">
              <span class="prompt-version__id">#{{ version.id }}</span>
              <span class="prompt-version__time">{{ formatTime(version.created_at) }}</span>
              <span v-if="version.note" class="prompt-version__note">{{ version.note }}</span>
            </div>
            <p class="prompt-version__preview">{{ preview(version.content) }}</p>
          </div>
          <UiButton
            variant="secondary"
            size="sm"
            :loading="rollingId === version.id"
            @click="rollbackTarget = version"
          >
            回退
          </UiButton>
        </li>
      </ul>
    </div>

    <p v-else class="prompt__history-empty">
      项目级提示词保存在 <code>.monthdev/agent.json</code>（随仓库提交，可 git diff 评审）；历史版本由 Git
      记录，这里不做单独回退。
    </p>

    <UiConfirmDialog
      v-model:visible="resetVisible"
      :title="isProject ? '恢复为继承' : '恢复默认提示词'"
      :confirm-text="isProject ? '恢复继承' : '恢复默认'"
      danger
      :loading="resetting"
      @confirm="confirmReset"
    >
      <template v-if="isProject">
        将删除「{{ active?.name }}」在本项目的提示词覆盖，回到继承全局 /
        内置默认；改动会写回 <code>.monthdev/agent.json</code>。
      </template>
      <template v-else>
        将删除「{{ active?.name }}」当前的自定义提示词并恢复默认模板，历史版本仍会保留。
      </template>
    </UiConfirmDialog>

    <UiConfirmDialog
      v-model:visible="rollbackVisible"
      title="回退到历史版本"
      confirm-text="回退"
      :loading="rollingId !== null"
      @confirm="confirmRollback"
    >
      将把「{{ active?.name }}」的系统提示词回退为版本 #{{ rollbackTarget?.id }} 的内容，当前内容会先保留在历史版本中。
    </UiConfirmDialog>
  </div>
</template>

<style scoped>
.prompt {
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--text);
}

.prompt__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
}

.prompt__select {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.prompt__badge {
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 11px;
}

.prompt__badge.is-custom {
  border-color: var(--accent-line);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.prompt__desc {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.prompt__vars {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface-muted);
}

.prompt__vars-title {
  color: var(--text-subtle);
  font-size: 11px;
}

.prompt__vars-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.prompt__var {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

.prompt__var code {
  color: var(--accent-text);
  font-family: var(--font-mono);
  font-size: 11px;
}

.prompt :deep(.prompt__editor) {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
}

.prompt__save {
  display: flex;
  align-items: center;
  gap: 8px;
}

.prompt__history {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
}

.prompt__history-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
}

.prompt__history-count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 11px;
  line-height: 1.6;
}

.prompt__history-empty {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.prompt__versions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.prompt-version {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
}

.prompt-version__main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.prompt-version__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  color: var(--text-subtle);
  font-size: 11px;
}

.prompt-version__id {
  color: var(--text-muted);
  font-family: var(--font-mono);
}

.prompt-version__note {
  color: var(--text-muted);
}

.prompt-version__preview {
  margin: 0;
  overflow: hidden;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field__label {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
