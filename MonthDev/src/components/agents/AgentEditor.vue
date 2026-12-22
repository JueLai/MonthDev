<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import UiButton from '../ui/UiButton.vue'
import UiInput from '../ui/UiInput.vue'
import UiSelect from '../ui/UiSelect.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import type { AgentConfig, AgentDraft, ToolDescriptor } from '../../api/agents'
import type { AiModelConfig } from '../../api/aiChat'
import { AGENT_COLORS } from '../../stores/agents'

const props = defineProps<{
  agent: AgentConfig
  catalog: ToolDescriptor[]
  models: AiModelConfig[]
  saving: boolean
  deleting: boolean
}>()

const emit = defineEmits<{
  (e: 'save', input: AgentDraft): void
  (e: 'delete'): void
}>()

const CATEGORY_LABELS: Record<string, string> = {
  read: '读取',
  search: '搜索',
  write: '写入',
  delete: '删除',
  command: '命令',
  test: '验收',
  plan: '计划',
  apitest: '接口测试',
}

const COLOR_LABELS: Record<string, string> = {
  blue: '蓝色',
  green: '绿色',
  amber: '琥珀色',
  purple: '紫色',
  rose: '玫红',
  teal: '青色',
}

const draft = reactive<AgentDraft>({
  name: '',
  role: '',
  color: 'blue',
  description: '',
  system_prompt: '',
  tools: [],
  model_id: '',
  max_steps: 0,
})

/** 最大步数输入框：空串表示继承全局默认（落盘为 0） */
const maxStepsText = ref('')

function parsedMaxSteps(): number {
  const value = Number(maxStepsText.value)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(500, Math.round(value))
}

const colorOptions = AGENT_COLORS.map((color) => ({
  label: COLOR_LABELS[color] ?? color,
  value: color,
}))

const modelOptions = computed(() => [
  { label: '默认模型', value: '' },
  ...props.models.map((model) => ({ label: model.name, value: model.id })),
])

const dirty = computed(
  () =>
    draft.name !== props.agent.name ||
    draft.role !== props.agent.role ||
    draft.color !== props.agent.color ||
    draft.description !== props.agent.description ||
    draft.system_prompt !== props.agent.system_prompt ||
    draft.model_id !== props.agent.model_id ||
    parsedMaxSteps() !== props.agent.max_steps ||
    draft.tools.length !== props.agent.tools.length ||
    draft.tools.some((name) => !props.agent.tools.includes(name)),
)

function reset() {
  draft.name = props.agent.name
  draft.role = props.agent.role
  draft.color = props.agent.color
  draft.description = props.agent.description
  draft.system_prompt = props.agent.system_prompt
  draft.tools = [...props.agent.tools]
  draft.model_id = props.agent.model_id
  draft.max_steps = props.agent.max_steps
  maxStepsText.value = props.agent.max_steps > 0 ? String(props.agent.max_steps) : ''
}

function categoryLabel(category: string) {
  return CATEGORY_LABELS[category] ?? category
}

function save() {
  if (!draft.name.trim()) return
  emit('save', {
    name: draft.name,
    role: draft.role,
    color: draft.color,
    description: draft.description,
    system_prompt: draft.system_prompt,
    tools: [...draft.tools],
    model_id: draft.model_id,
    max_steps: parsedMaxSteps(),
  })
}

watch(
  () => [props.agent.id, props.agent.updated_at] as const,
  () => reset(),
  { immediate: true },
)
</script>

<template>
  <section class="editor">
    <header class="editor__head">
      <div class="editor__title">
        <h2>Agent 配置</h2>
        <span v-if="agent.builtin" class="editor__badge">内置</span>
        <span v-else class="editor__badge is-custom">自定义</span>
      </div>
      <div class="editor__actions">
        <UiButton
          v-if="!agent.builtin"
          variant="danger"
          size="sm"
          :loading="deleting"
          @click="emit('delete')"
        >
          删除
        </UiButton>
        <UiButton
          variant="primary"
          size="sm"
          :loading="saving"
          :disabled="!dirty || !draft.name.trim()"
          @click="save"
        >
          保存
        </UiButton>
      </div>
    </header>

    <div class="editor__grid">
      <label class="field">
        <span class="field__label">名称</span>
        <UiInput v-model="draft.name" placeholder="例如 dev-agent" />
      </label>
      <label class="field">
        <span class="field__label">职责</span>
        <UiInput v-model="draft.role" placeholder="例如 开发实现" />
      </label>
      <label class="field">
        <span class="field__label">颜色</span>
        <UiSelect v-model="draft.color" :options="colorOptions" />
      </label>
      <label class="field">
        <span class="field__label">模型</span>
        <UiSelect v-model="draft.model_id" :options="modelOptions" />
      </label>
      <label class="field">
        <span class="field__label">最大步数</span>
        <UiInput
          v-model="maxStepsText"
          type="number"
          placeholder="0 = 继承全局默认"
        />
      </label>
    </div>

    <label class="field">
      <span class="field__label">描述</span>
      <UiInput v-model="draft.description" placeholder="一句话说明这个 Agent" />
    </label>

    <label class="field">
      <span class="field__label">系统提示词</span>
      <UiTextarea v-model="draft.system_prompt" :rows="12" placeholder="职责、边界与工作方式" />
    </label>

    <div class="tools">
      <header class="tools__head">
        <span class="tools__title">工具注入</span>
        <span class="tools__meta">{{ draft.tools.length }} / {{ catalog.length }}</span>
      </header>
      <div class="tools__grid">
        <label
          v-for="tool in catalog"
          :key="tool.name"
          class="tool-toggle"
          :class="{ 'is-on': draft.tools.includes(tool.name) }"
        >
          <input v-model="draft.tools" type="checkbox" :value="tool.name" />
          <span class="tool-toggle__cat" :class="`is-${tool.category}`">
            {{ categoryLabel(tool.category) }}
          </span>
          <span class="tool-toggle__name">{{ tool.name }}</span>
          <span class="tool-toggle__title">{{ tool.title }}</span>
        </label>
      </div>
    </div>
  </section>
</template>

<style scoped>
.editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.editor__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.editor__title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.editor__title h2 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.editor__badge {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 10px;
  line-height: 18px;
}

.editor__badge.is-custom {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.editor__actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.editor__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field__label {
  color: var(--text-subtle);
  font-size: 11px;
}

.tools {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}

.tools__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.tools__title {
  color: var(--text-subtle);
  font-size: 11px;
}

.tools__meta {
  color: var(--text-subtle);
  font-size: 11px;
}

.tools__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 6px;
}

.tool-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  cursor: pointer;
  transition:
    border-color 150ms ease,
    background-color 150ms ease;
}

.tool-toggle:hover {
  border-color: var(--border-strong);
}

.tool-toggle.is-on {
  border-color: var(--accent-line);
  background: var(--accent-soft);
}

.tool-toggle input {
  flex-shrink: 0;
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: var(--accent);
}

.tool-toggle__cat {
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 16px;
}

.tool-toggle__cat.is-read {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.tool-toggle__cat.is-search {
  background: var(--info-soft);
  color: var(--info);
}

.tool-toggle__cat.is-write {
  background: var(--warning-soft);
  color: var(--warning);
}

.tool-toggle__cat.is-delete {
  background: var(--danger-soft);
  color: var(--danger);
}

.tool-toggle__cat.is-test {
  background: var(--success-soft);
  color: var(--success);
}

.tool-toggle__cat.is-plan {
  background: var(--accent-soft);
  color: var(--accent-text);
}

.tool-toggle__cat.is-apitest {
  background: var(--info-soft);
  color: var(--info);
}

.tool-toggle__name {
  flex-shrink: 0;
  font-family: var(--font-mono);
  font-size: 12px;
}

.tool-toggle__title {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 1100px) {
  .editor__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .editor__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .tool-toggle {
    transition: none;
  }
}
</style>
