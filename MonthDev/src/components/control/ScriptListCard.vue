<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Pencil, Play, Plus, RefreshCw, ScrollText, Trash2 } from 'lucide-vue-next'
import ControlCard from './ControlCard.vue'
import ScriptFilePickerDialog from './ScriptFilePickerDialog.vue'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiDialog from '../ui/UiDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import { getErrorMessage } from '../../api/client'
import {
  createProjectScript,
  deleteProjectScript,
  fetchProjectScripts,
  updateProjectScript,
  type ProjectScript,
} from '../../api/projectPanel'
import { useEditorStore } from '../../stores/editor'
import { useTerminalStore } from '../../stores/terminal'
import { useToastStore } from '../../stores/toast'

const props = defineProps<{
  projectId: string
}>()

const emit = defineEmits<{
  (e: 'open-file', path: string): void
}>()

const editor = useEditorStore()
const terminal = useTerminalStore()
const toast = useToastStore()

const scripts = ref<ProjectScript[]>([])
const loading = ref(false)
const editorOpen = ref(false)
const filePickerOpen = ref(false)
const editingId = ref('')
const formName = ref('')
const formKind = ref<'file' | 'custom'>('custom')
const formPath = ref('')
const formCommand = ref('')
const saving = ref(false)
const pendingDelete = ref<ProjectScript | null>(null)
const deleteVisible = ref(false)
const deleting = ref(false)

const KIND_OPTIONS = [
  { label: '本地脚本文件', value: 'file' },
  { label: '自定义命令', value: 'custom' },
]

const kindValue = computed({
  get: () => formKind.value,
  set: (value: string) => {
    formKind.value = value === 'file' ? 'file' : 'custom'
  },
})

/** 选择「本地脚本文件」时直接弹出目录树，让用户从项目里挑文件 */
watch(formKind, (kind) => {
  if (kind === 'file' && editorOpen.value) filePickerOpen.value = true
})

const KIND_LABELS: Record<ProjectScript['kind'], string> = {
  file: '文件',
  custom: '命令',
}

const canSave = computed(() => {
  if (!formName.value.trim()) return false
  return formKind.value === 'file' ? Boolean(formPath.value.trim()) : Boolean(formCommand.value.trim())
})

async function load() {
  if (!props.projectId) return
  loading.value = true
  try {
    const result = await fetchProjectScripts(props.projectId)
    scripts.value = result.scripts
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    loading.value = false
  }
}

async function run(script: ProjectScript) {
  try {
    await terminal.create(props.projectId, {
      script: script.command,
      title: `脚本 · ${script.name}`,
    })
    toast.success('脚本已在终端启动')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

function resetForm() {
  formName.value = ''
  formKind.value = 'custom'
  formPath.value = ''
  formCommand.value = ''
  filePickerOpen.value = false
}

function openFilePicker() {
  filePickerOpen.value = true
}

function pickScriptFile(path: string) {
  formPath.value = path
}

function openCreate() {
  editingId.value = ''
  resetForm()
  editorOpen.value = true
}

function openEdit(script: ProjectScript) {
  if (script.kind === 'file') {
    if (script.file) emit('open-file', script.file)
    return
  }
  editingId.value = script.id
  formName.value = script.name
  formKind.value = 'custom'
  formPath.value = ''
  filePickerOpen.value = false
  formCommand.value = script.command
  editorOpen.value = true
}

async function saveScript() {
  if (!canSave.value || saving.value) return

  const input = {
    name: formName.value.trim(),
    kind: formKind.value,
    path: formKind.value === 'file' ? formPath.value.trim() : '',
    command: formKind.value === 'custom' ? formCommand.value.trim() : '',
  }

  saving.value = true
  try {
    const result = editingId.value
      ? await updateProjectScript(props.projectId, editingId.value, input)
      : await createProjectScript(props.projectId, input)
    scripts.value = result.scripts
    editorOpen.value = false
    toast.success(editingId.value ? '脚本已更新' : '脚本已添加')
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    saving.value = false
  }
}

function askDelete(script: ProjectScript) {
  pendingDelete.value = script
  deleteVisible.value = true
}

async function confirmDelete() {
  const target = pendingDelete.value
  if (!target) return
  deleting.value = true
  try {
    const result = await deleteProjectScript(props.projectId, target.id)
    scripts.value = result.scripts
    deleteVisible.value = false
    pendingDelete.value = null
    toast.success('已移除脚本引用')
  } catch (error) {
    toast.error(getErrorMessage(error))
  } finally {
    deleting.value = false
  }
}

onMounted(() => void load())
watch(
  () => props.projectId,
  () => void load(),
)

// AI 对话、终端等外部来源改写项目文件（如 .monthdev/scripts.json）后自动重拉脚本列表
let reloadTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => editor.treeRevision,
  () => {
    if (reloadTimer) clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      reloadTimer = null
      void load()
    }, 300)
  },
)

onBeforeUnmount(() => {
  if (reloadTimer) clearTimeout(reloadTimer)
})
</script>

<template>
  <ControlCard title="脚本" :icon="ScrollText" :count="scripts.length" body-height="240px">
    <template #actions>
      <UiButton variant="ghost" size="sm" title="添加脚本" @click="openCreate">
        <Plus :size="13" />
      </UiButton>
      <UiButton variant="ghost" size="sm" :loading="loading" @click="load">
        <RefreshCw v-if="!loading" :size="13" />
      </UiButton>
    </template>

    <div v-if="loading && !scripts.length" class="script-list__state">加载中…</div>
    <div v-else-if="!scripts.length" class="script-list__state">暂无脚本</div>
    <div v-else class="script-list">
      <div
        v-for="script in scripts"
        :key="script.id"
        class="script-list__item"
        role="button"
        tabindex="0"
        @click="run(script)"
        @keydown.enter.prevent="run(script)"
      >
        <span class="script-list__play">
          <Play :size="12" />
        </span>
        <span class="script-list__text">
          <span class="script-list__name">{{ script.name }}</span>
          <span class="script-list__detail">{{ script.detail }}</span>
        </span>
        <button
          type="button"
          class="script-list__edit"
          :title="script.kind === 'file' ? '打开脚本文件' : '编辑命令'"
          @click.stop="openEdit(script)"
        >
          <Pencil :size="12" />
        </button>
        <button
          type="button"
          class="script-list__delete"
          title="移除脚本"
          @click.stop="askDelete(script)"
        >
          <Trash2 :size="12" />
        </button>
        <span class="script-list__kind" :class="`is-${script.kind}`">
          {{ KIND_LABELS[script.kind] }}
        </span>
      </div>
    </div>
  </ControlCard>

  <UiDialog
    v-model:visible="editorOpen"
    :title="editingId ? '编辑脚本' : '添加脚本'"
    :icon="ScrollText"
    :width="480"
    :close-on-mask="!saving"
  >
    <div class="script-form">
      <label class="script-form__field">
        <span class="script-form__label">名称</span>
        <UiInput v-model="formName" placeholder="例如 启动前端" />
      </label>
      <label class="script-form__field">
        <span class="script-form__label">类型</span>
        <UiSelect v-model="kindValue" :options="KIND_OPTIONS" :disabled="Boolean(editingId)" />
      </label>
      <div v-if="formKind === 'file'" class="script-form__field">
        <span class="script-form__label">脚本文件</span>
        <div class="script-form__picker">
          <UiInput v-model="formPath" placeholder="项目内路径，例如 scripts/start.ps1" />
          <UiButton variant="ghost" size="sm" title="从目录树选择" @click="openFilePicker">
            选择文件
          </UiButton>
        </div>
      </div>
      <label v-else class="script-form__field">
        <span class="script-form__label">命令</span>
        <UiInput v-model="formCommand" placeholder="例如 npm run dev" />
      </label>
    </div>
    <template #actions>
      <UiButton variant="ghost" :disabled="saving" @click="editorOpen = false">取消</UiButton>
      <UiButton variant="primary" :loading="saving" :disabled="!canSave" @click="saveScript">
        保存
      </UiButton>
    </template>
  </UiDialog>

  <ScriptFilePickerDialog
    v-model:visible="filePickerOpen"
    :project-id="projectId"
    :selected="formPath"
    @select="pickScriptFile"
  />

  <UiConfirmDialog
    v-model:visible="deleteVisible"
    title="移除脚本"
    confirm-text="移除"
    danger
    :loading="deleting"
    @confirm="confirmDelete"
  >
    仅移除「{{ pendingDelete?.name }}」这条引用，脚本文件本身不会删除。
  </UiConfirmDialog>
</template>

<style scoped>
.script-list {
  display: flex;
  flex-direction: column;
}

.script-list__item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 42px;
  padding: 0 8px 0 10px;
  border-bottom: 1px solid var(--border);
  color: var(--text);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.script-list__item:last-child {
  border-bottom: none;
}

.script-list__item:hover {
  background: var(--surface-hover);
}

.script-list__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.script-list__play {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent-text);
}

.script-list__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.script-list__name {
  overflow: hidden;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.script-list__detail {
  overflow: hidden;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.script-list__kind {
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 17px;
}

.script-list__kind.is-file {
  background: var(--info-soft);
  color: var(--info);
}

.script-list__kind.is-custom {
  background: var(--warning-soft);
  color: var(--warning);
}

.script-list__state {
  padding: 20px 12px;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

.script-list__edit,
.script-list__delete {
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

.script-list__item:hover .script-list__edit,
.script-list__item:hover .script-list__delete,
.script-list__edit:focus-visible,
.script-list__delete:focus-visible {
  opacity: 1;
}

.script-list__edit:hover {
  background: var(--surface-active);
  color: var(--text);
}

.script-list__delete:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.script-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.script-form__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.script-form__label {
  color: var(--text-subtle);
  font-size: 11px;
}

.script-form__picker {
  display: flex;
  align-items: center;
  gap: 8px;
}

@media (prefers-reduced-motion: reduce) {
  .script-list__item {
    transition: none;
  }
}
</style>
