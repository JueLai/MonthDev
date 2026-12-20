<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Pencil, Plus, Trash2, X } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  deleteRule,
  listRules,
  saveRule,
  type RuleDef,
  type RuleSource,
} from '../../api/settings'
import { useToastStore } from '../../stores/toast'
import { useWorkspaceStore } from '../../stores/workspace'

const props = withDefaults(
  defineProps<{
    projectId?: string
    /** 完整设置页中允许选择项目来管理项目规则 */
    showProjectSelect?: boolean
  }>(),
  { projectId: '', showProjectSelect: false },
)

const toast = useToastStore()
const workspace = useWorkspaceStore()

const SOURCE_OPTIONS: Array<{ label: string; value: RuleSource }> = [
  { label: '全局规则', value: 'global' },
  { label: '项目规则', value: 'project' },
]

const source = ref<RuleSource>('global')
const selectedProjectId = ref(props.projectId)
const rules = ref<RuleDef[]>([])
const loading = ref(false)
const error = ref('')
const editing = ref(false)
const editingId = ref('')
const saving = ref(false)
const form = ref({ id: '', name: '', description: '', content: '', enabled: true })
const deleteTarget = ref<RuleDef | null>(null)
const deleting = ref(false)

const projectOptions = computed(() =>
  workspace.projects.map((project) => ({ label: project.name, value: project.id })),
)

const deleteVisible = computed({
  get: () => Boolean(deleteTarget.value),
  set: (value: boolean) => {
    if (!value) deleteTarget.value = null
  },
})

const canManage = computed(
  () => source.value === 'global' || Boolean(selectedProjectId.value),
)

const locationHint = computed(() => {
  if (source.value === 'global') {
    return '全局规则保存在数据目录 rules/<id>.md，对所有项目生效。'
  }
  return '项目规则保存在 <项目根>/.monthdev/rules/<id>.md，随仓库提交，并在当前项目覆盖同名全局规则。'
})

function preview(content: string): string {
  const text = content.replace(/\s+/g, ' ').trim()
  return text.length > 160 ? `${text.slice(0, 160)}…` : text
}

async function loadRules() {
  if (source.value === 'project' && !selectedProjectId.value) {
    rules.value = []
    return
  }
  loading.value = true
  error.value = ''
  try {
    const projectId = source.value === 'project' ? selectedProjectId.value : undefined
    const data = await listRules(projectId)
    rules.value = source.value === 'global' ? data.global : data.project
  } catch (err) {
    error.value = getErrorMessage(err)
    rules.value = []
  } finally {
    loading.value = false
  }
}

function startCreate() {
  if (!canManage.value) return
  editingId.value = ''
  form.value = { id: '', name: '', description: '', content: '', enabled: true }
  editing.value = true
}

function startEdit(rule: RuleDef) {
  editingId.value = rule.id
  form.value = {
    id: rule.id,
    name: rule.name,
    description: rule.description,
    content: rule.content,
    enabled: rule.enabled,
  }
  editing.value = true
}

function cancelEdit() {
  editing.value = false
}

async function submit() {
  if (saving.value) return
  const id = form.value.id.trim()
  if (!id) {
    toast.error('请填写规则 ID')
    return
  }
  if (!form.value.content.trim()) {
    toast.error('请填写规则内容')
    return
  }
  saving.value = true
  try {
    await saveRule(
      source.value,
      id,
      {
        name: form.value.name.trim() || id,
        description: form.value.description.trim(),
        content: form.value.content,
        enabled: form.value.enabled,
      },
      source.value === 'project' ? selectedProjectId.value : undefined,
    )
    toast.success('规则已保存')
    editing.value = false
    await loadRules()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

async function confirmDelete() {
  const target = deleteTarget.value
  if (!target || deleting.value) return
  deleting.value = true
  try {
    await deleteRule(
      source.value,
      target.id,
      source.value === 'project' ? selectedProjectId.value : undefined,
    )
    deleteTarget.value = null
    toast.success('规则已删除')
    await loadRules()
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    deleting.value = false
  }
}

watch([source, selectedProjectId], () => {
  editing.value = false
  void loadRules()
})

watch(
  () => props.projectId,
  (value) => {
    if (value) selectedProjectId.value = value
  },
)

onMounted(async () => {
  if (props.showProjectSelect) {
    if (!workspace.projects.length) {
      await workspace.loadProjects()
    }
    if (!selectedProjectId.value) {
      selectedProjectId.value = workspace.projects[0]?.id ?? ''
    }
  }
  await loadRules()
})
</script>

<template>
  <div class="rules">
    <div class="rules__head">
      <div class="rules__tabs" role="tablist" aria-label="规则来源">
        <button
          v-for="option in SOURCE_OPTIONS"
          :key="option.value"
          type="button"
          role="tab"
          class="rules__tab"
          :class="{ 'is-active': source === option.value }"
          :aria-selected="source === option.value"
          @click="source = option.value"
        >
          {{ option.label }}
        </button>
      </div>
      <div class="rules__tools">
        <UiSelect
          v-if="showProjectSelect && source === 'project'"
          v-model="selectedProjectId"
          class="rules__project"
          :options="projectOptions"
          placeholder="选择项目"
        />
        <UiButton size="sm" :disabled="!canManage || loading" @click="startCreate">
          <Plus :size="13" />
          新建规则
        </UiButton>
      </div>
    </div>

    <p class="rules__hint">{{ locationHint }}</p>
    <p v-if="error" class="rules__error">{{ error }}</p>

    <div v-if="editing" class="rule-editor">
      <div class="rule-editor__head">
        <span class="rule-editor__title">{{ editingId ? '编辑规则' : '新建规则' }}</span>
        <button type="button" class="rule-icon-btn" title="取消编辑" @click="cancelEdit">
          <X :size="13" />
        </button>
      </div>
      <div class="rule-editor__grid">
        <label class="field">
          <span class="field__label">规则 ID（文件名）</span>
          <UiInput
            v-model="form.id"
            placeholder="例如 code-style"
            :disabled="Boolean(editingId)"
          />
        </label>
        <label class="field">
          <span class="field__label">规则名称</span>
          <UiInput v-model="form.name" placeholder="留空则使用规则 ID" />
        </label>
      </div>
      <label class="field">
        <span class="field__label">规则说明</span>
        <UiInput v-model="form.description" placeholder="一句话说明规则用途（可选）" />
      </label>
      <label class="rule-editor__toggle">
        <input v-model="form.enabled" type="checkbox" />
        <span>启用规则（停用后不会注入提示词）</span>
      </label>
      <label class="field">
        <span class="field__label">规则内容（Markdown）</span>
        <UiTextarea
          v-model="form.content"
          :rows="9"
          placeholder="例如：回答与代码注释统一使用中文；改动前先说明方案。"
        />
      </label>
      <div class="rule-editor__actions">
        <UiButton variant="secondary" size="sm" :disabled="saving" @click="cancelEdit">
          取消
        </UiButton>
        <UiButton variant="primary" size="sm" :loading="saving" @click="submit">
          保存规则
        </UiButton>
      </div>
    </div>

    <div v-if="source === 'project' && !selectedProjectId" class="rules__state">
      请选择项目后管理项目规则。
    </div>
    <div v-else-if="loading" class="rules__state">加载中…</div>
    <div v-else-if="rules.length === 0" class="rules__state">
      {{ source === 'global' ? '还没有全局规则。' : '当前项目还没有项目规则。' }}点击“新建规则”创建第一条。
    </div>
    <ul v-else class="rule-list">
      <li v-for="rule in rules" :key="rule.id" class="rule-item">
        <div class="rule-item__main">
          <div class="rule-item__title">
            <span class="rule-item__name">{{ rule.name }}</span>
            <code class="rule-item__id">{{ rule.id }}</code>
            <span v-if="!rule.enabled" class="rule-item__badge">已停用</span>
          </div>
          <p v-if="rule.description" class="rule-item__desc">{{ rule.description }}</p>
          <p class="rule-item__preview">{{ preview(rule.content) }}</p>
        </div>
        <div class="rule-item__actions">
          <button type="button" class="rule-icon-btn" title="编辑规则" @click="startEdit(rule)">
            <Pencil :size="13" />
          </button>
          <button
            type="button"
            class="rule-icon-btn is-danger"
            title="删除规则"
            @click="deleteTarget = rule"
          >
            <Trash2 :size="13" />
          </button>
        </div>
      </li>
    </ul>

    <UiConfirmDialog
      v-model:visible="deleteVisible"
      title="删除规则"
      confirm-text="删除"
      danger
      :loading="deleting"
      @confirm="confirmDelete"
    >
      确定删除规则「{{ deleteTarget?.name }}」吗？删除后对应规则文件会被移除，且不可恢复。
    </UiConfirmDialog>
  </div>
</template>

<style scoped>
.rules {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
  color: var(--text);
}

.rules__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rules__tabs {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: var(--surface-muted);
}

.rules__tab {
  height: 28px;
  padding: 0 12px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.rules__tab:hover {
  color: var(--text);
}

.rules__tab.is-active {
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-1);
}

.rules__tools {
  display: flex;
  align-items: center;
  gap: 8px;
}

.rules__project {
  min-width: 160px;
}

.rules__hint {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.6;
}

.rules__error {
  margin: 0;
  padding: 6px 10px;
  border: 1px solid var(--danger-line);
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
}

.rules__state {
  padding: 28px 12px;
  border: 1px dashed var(--border);
  border-radius: 6px;
  color: var(--text-subtle);
  font-size: 13px;
  text-align: center;
}

.rule-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.rule-item {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  transition: border-color 150ms ease;
}

.rule-item:hover {
  border-color: var(--border-strong);
}

.rule-item__main {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.rule-item__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.rule-item__name {
  font-size: 13px;
  font-weight: 500;
}

.rule-item__id {
  padding: 1px 5px;
  border-radius: 3px;
  background: var(--code-bg);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
}

.rule-item__badge {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 11px;
}

.rule-item__desc {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.5;
}

.rule-item__preview {
  margin: 0;
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 12px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rule-item__actions {
  display: flex;
  flex-shrink: 0;
  gap: 4px;
}

.rule-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.rule-icon-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.rule-icon-btn.is-danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.rule-editor {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--accent-line);
  border-radius: 6px;
  background: var(--accent-soft);
}

.rule-editor__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.rule-editor__title {
  font-size: 13px;
  font-weight: 600;
}

.rule-editor__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.rule-editor__toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}

.rule-editor__toggle input {
  accent-color: var(--accent);
}

.rule-editor__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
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

@media (max-width: 640px) {
  .rule-editor__grid {
    grid-template-columns: 1fr;
  }
}
</style>
