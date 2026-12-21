<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Plus, RotateCcw, Save, Trash2 } from 'lucide-vue-next'
import UiButton from '../ui/UiButton.vue'
import UiChipRadio from '../ui/UiChipRadio.vue'
import UiConfirmDialog from '../ui/UiConfirmDialog.vue'
import UiInput from '../ui/UiInput.vue'
import UiTextarea from '../ui/UiTextarea.vue'
import { getErrorMessage } from '../../api/client'
import {
  createAgent,
  deleteAgent,
  listAgentTools,
  listAgents,
  listProjectAgents,
  resetAgent,
  resetProjectAgent,
  saveProjectAgent,
  updateAgent,
  type AgentCommandPolicy,
  type AgentConfig,
  type AgentPermissions,
  type ProjectAgentView,
  type ToolDescriptor,
} from '../../api/agents'
import { useToastStore } from '../../stores/toast'

/** 有 projectId = 项目作用域：读写 .monthdev/agent.json 的 agents 段，未覆盖的字段跟随全局 */
const props = withDefaults(defineProps<{ projectId?: string }>(), { projectId: '' })
const isProject = computed(() => Boolean(props.projectId))

const toast = useToastStore()

const agents = ref<Array<AgentConfig | ProjectAgentView>>([])
const tools = ref<ToolDescriptor[]>([])
const activeId = ref('')
const loading = ref(false)
const saving = ref(false)
const busy = ref(false)
const resetVisible = ref(false)

const CONTEXT_PRESETS = [
  { value: 128000, label: '128K' },
  { value: 256000, label: '256K' },
  { value: 600000, label: '600K' },
  { value: 1000000, label: '1M' },
]
const CUSTOM_CONTEXT = '__custom__'
const INHERIT = '__inherit__'

const form = ref({
  name: '',
  role: '',
  description: '',
  systemPrompt: '',
  tools: [] as string[],
  readonly: 'write',
  commands: 'inherit' as AgentCommandPolicy,
  network: 'allow',
  writePaths: '',
  contextChoice: INHERIT,
  customContext: '',
  reasoningEffort: '',
})

const active = computed(
  () => agents.value.find((item) => item.id === activeId.value) ?? null,
)
/** 占位槽位：内置主 Agent 里还没有定义职责的月份 */
const isPlaceholder = computed(
  () => active.value?.kind === 'main' && !active.value.role && !active.value.system_prompt,
)
const canReset = computed(() => {
  const item = active.value
  if (!item) return false
  if (isProject.value) return (item as ProjectAgentView).overridden.length > 0
  return item.builtin
})

const groups = computed(() => [
  { key: 'main', label: '主 Agent', items: agents.value.filter((item) => item.kind === 'main') },
  {
    key: 'subagent',
    label: '子代理',
    items: agents.value.filter((item) => item.kind === 'subagent'),
  },
  { key: 'custom', label: '自定义', items: agents.value.filter((item) => item.kind === 'custom') },
])

const contextOptions = computed(() => [
  { label: '继承', value: INHERIT },
  ...CONTEXT_PRESETS.map((item) => ({ label: item.label, value: String(item.value) })),
  { label: '自定义', value: CUSTOM_CONTEXT },
])

const COMMAND_OPTIONS = [
  { label: '继承', value: 'inherit' },
  { label: '允许', value: 'allow' },
  { label: '禁止', value: 'deny' },
]
const EFFORT_OPTIONS = [
  { label: '继承', value: '' },
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' },
  { label: '最大', value: 'max' },
]
const ACCESS_OPTIONS = [
  { label: '可写', value: 'write' },
  { label: '只读', value: 'read' },
]
const NETWORK_OPTIONS = [
  { label: '允许', value: 'allow' },
  { label: '禁止', value: 'deny' },
]

/** 读取某条 Agent 的生效值（项目作用域取覆盖后的值） */
function readForm(agent: AgentConfig | ProjectAgentView): void {
  const view = agent as ProjectAgentView
  const permissions: AgentPermissions = view.effective_permissions ?? agent.permissions
  const contextWindow = view.effective_context_window ?? agent.context_window
  const preset = CONTEXT_PRESETS.some((item) => item.value === contextWindow)
  form.value = {
    name: agent.name,
    role: agent.role,
    description: agent.description,
    systemPrompt: view.effective_system_prompt ?? agent.system_prompt,
    tools: [...(view.effective_tools ?? agent.tools)],
    readonly: permissions.readonly ? 'read' : 'write',
    commands: permissions.commands,
    network: permissions.network ? 'allow' : 'deny',
    writePaths: permissions.write_paths.join(', '),
    contextChoice:
      contextWindow <= 0 ? INHERIT : preset ? String(contextWindow) : CUSTOM_CONTEXT,
    customContext: contextWindow > 0 && !preset ? String(contextWindow) : '',
    reasoningEffort: view.effective_reasoning_effort ?? agent.reasoning_effort,
  }
}

function contextWindowValue(): number {
  const choice = form.value.contextChoice
  if (choice === INHERIT) return 0
  if (choice === CUSTOM_CONTEXT) {
    const value = Number(form.value.customContext)
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0
  }
  return Number(choice) || 0
}

function permissionsValue(): AgentPermissions {
  return {
    readonly: form.value.readonly === 'read',
    write_paths: form.value.writePaths
      .split(/[,，\n]/)
      .map((item) => item.trim())
      .filter(Boolean),
    commands: form.value.commands,
    network: form.value.network === 'allow',
  }
}

function toggleTool(name: string): void {
  const next = new Set(form.value.tools)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  form.value.tools = [...next]
}

function setAllTools(on: boolean): void {
  form.value.tools = on ? tools.value.map((item) => item.name) : []
}

function replaceAgent(updated: AgentConfig | ProjectAgentView): void {
  agents.value = agents.value.map((item) => (item.id === updated.id ? updated : item))
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const [list, catalog] = await Promise.all([
      isProject.value ? listProjectAgents(props.projectId) : listAgents(),
      tools.value.length ? Promise.resolve(tools.value) : listAgentTools(),
    ])
    agents.value = list
    tools.value = catalog
    if (!list.some((item) => item.id === activeId.value)) {
      activeId.value = list[0]?.id ?? ''
    }
    if (active.value) readForm(active.value)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    loading.value = false
  }
}

async function submit(): Promise<void> {
  const item = active.value
  if (!item || saving.value) return
  if (!form.value.name.trim()) {
    toast.error('请填写 Agent 名称')
    return
  }
  saving.value = true
  try {
    if (isProject.value) {
      const updated = await saveProjectAgent(props.projectId, item.slug, {
        system_prompt: form.value.systemPrompt,
        tools: form.value.tools,
        permissions: permissionsValue(),
        context_window: contextWindowValue(),
        reasoning_effort: form.value.reasoningEffort,
      })
      replaceAgent(updated)
      readForm(updated)
      toast.success(`已保存「${updated.name}」的项目覆盖`)
    } else {
      const updated = await updateAgent(item.id, {
        name: form.value.name,
        role: form.value.role,
        description: form.value.description,
        system_prompt: form.value.systemPrompt,
        tools: form.value.tools,
        permissions: permissionsValue(),
        context_window: contextWindowValue(),
        reasoning_effort: form.value.reasoningEffort,
      })
      replaceAgent(updated)
      readForm(updated)
      toast.success(`已保存「${updated.name}」`)
    }
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    saving.value = false
  }
}

async function confirmReset(): Promise<void> {
  const item = active.value
  if (!item) return
  busy.value = true
  try {
    if (isProject.value) {
      const updated = await resetProjectAgent(props.projectId, item.slug)
      replaceAgent(updated)
      readForm(updated)
      toast.success(`「${updated.name}」已恢复为继承全局`)
    } else {
      const updated = await resetAgent(item.id)
      replaceAgent(updated)
      readForm(updated)
      toast.success(`「${updated.name}」已重置为内置默认`)
    }
    resetVisible.value = false
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = false
  }
}

async function create(kind: 'subagent' | 'custom'): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const created = await createAgent({
      name: kind === 'subagent' ? '新子代理' : '新 Agent',
      kind,
      role: kind === 'subagent' ? '子任务' : '',
      description: '',
      system_prompt: '',
      tools: [],
      permissions: { readonly: false, write_paths: [], commands: 'inherit', network: true },
      context_window: 0,
      reasoning_effort: '',
    })
    agents.value = [...agents.value, created]
    activeId.value = created.id
    toast.success(kind === 'subagent' ? '已新建子代理' : '已新建自定义 Agent')
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = false
  }
}

async function remove(): Promise<void> {
  const item = active.value
  if (!item || item.builtin || busy.value) return
  busy.value = true
  try {
    await deleteAgent(item.id)
    agents.value = agents.value.filter((entry) => entry.id !== item.id)
    activeId.value = agents.value[0]?.id ?? ''
    if (active.value) readForm(active.value)
    toast.success(`已删除「${item.name}」`)
  } catch (err) {
    toast.error(getErrorMessage(err))
  } finally {
    busy.value = false
  }
}

function isOff(agent: AgentConfig | ProjectAgentView): boolean {
  const view = agent as ProjectAgentView
  return view.effective_enabled === false || !agent.enabled
}

function isPlaceholderItem(agent: AgentConfig | ProjectAgentView): boolean {
  return agent.kind === 'main' && !agent.role && !agent.system_prompt
}

/** 项目层覆盖过的字段数，仅项目作用域显示 */
function overrideCount(agent: AgentConfig | ProjectAgentView): number {
  if (!isProject.value) return 0
  return (agent as ProjectAgentView).overridden.length
}

function itemTitle(agent: AgentConfig | ProjectAgentView): string {
  const role = agent.role || '待定义'
  const overridden = overrideCount(agent)
  return overridden ? `${agent.name} · ${role}（${overridden} 项覆盖）` : `${agent.name} · ${role}`
}

watch(activeId, () => {
  if (active.value) readForm(active.value)
})

watch(
  () => props.projectId,
  () => {
    activeId.value = ''
    void load()
  },
)

onMounted(() => void load())
</script>

<template>
  <div class="agents">
    <aside class="agents__side">
      <section v-for="group in groups" :key="group.key" class="agents__group">
        <p class="agents__group-label">{{ group.label }}</p>
        <div class="agents__grid">
          <button
            v-for="item in group.items"
            :key="item.id"
            type="button"
            class="agents__item"
            :class="{
              'is-active': item.id === activeId,
              'is-off': isOff(item),
              'is-empty': isPlaceholderItem(item),
            }"
            :title="itemTitle(item)"
            @click="activeId = item.id"
          >
            <span class="agents__item-name">{{ item.name }}</span>
            <span v-if="overrideCount(item)" class="agents__item-dot" aria-hidden="true" />
          </button>
        </div>
        <p v-if="!group.items.length" class="agents__empty">暂无</p>
      </section>

      <div v-if="!isProject" class="agents__actions">
        <button type="button" class="agents__add" :disabled="busy" @click="create('subagent')">
          <Plus :size="11" /> 子代理
        </button>
        <button type="button" class="agents__add" :disabled="busy" @click="create('custom')">
          <Plus :size="11" /> 自定义
        </button>
      </div>
    </aside>

    <section v-if="active" class="agents__main">
      <header class="agents__head">
        <UiInput
          v-if="!isProject"
          v-model="form.name"
          class="agents__name"
          placeholder="名称"
        />
        <span v-else class="agents__name">{{ active.name }}</span>
        <UiInput v-if="!isProject" v-model="form.role" class="agents__role agents__role--edit" placeholder="职责" />
        <span v-else class="agents__role">{{ active.role || '待定义' }}</span>
        <span v-if="isPlaceholder" class="agents__badge">未定义</span>
        <span class="agents__spacer" />
        <UiButton
          v-if="canReset"
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="resetVisible = true"
        >
          <RotateCcw :size="13" />
          重置
        </UiButton>
        <UiButton
          v-if="!isProject && !active.builtin"
          variant="secondary"
          size="sm"
          :disabled="busy"
          @click="remove"
        >
          <Trash2 :size="13" />
        </UiButton>
        <UiButton variant="primary" size="sm" :loading="saving" @click="submit">
          <Save :size="13" />
          保存
        </UiButton>
      </header>

      <div class="agents__body">
        <div class="agents__col agents__col--prompt">
          <p class="agents__label">系统提示词</p>
          <UiTextarea
            v-model="form.systemPrompt"
            class="agents__prompt"
            placeholder="系统提示词"
            :disabled="loading"
          />
        </div>

        <div class="agents__col">
          <div class="agents__row-head">
            <p class="agents__label">工具注入</p>
            <span class="agents__count">{{ form.tools.length }}/{{ tools.length }}</span>
            <span class="agents__spacer" />
            <button type="button" class="agents__link" @click="setAllTools(true)">全选</button>
            <button type="button" class="agents__link" @click="setAllTools(false)">清空</button>
          </div>
          <div class="agents__chips">
            <button
              v-for="tool in tools"
              :key="tool.name"
              type="button"
              class="agents__chip"
              :class="{ 'is-on': form.tools.includes(tool.name) }"
              :title="tool.description"
              @click="toggleTool(tool.name)"
            >
              {{ tool.title }}
            </button>
          </div>
        </div>

        <div class="agents__col">
          <div class="agents__field">
            <p class="agents__label">权限</p>
            <UiChipRadio v-model="form.readonly" :options="ACCESS_OPTIONS" />
            <UiChipRadio v-model="form.commands" :options="COMMAND_OPTIONS" />
            <UiChipRadio v-model="form.network" :options="NETWORK_OPTIONS" />
            <UiInput v-model="form.writePaths" placeholder="可写路径，如 docs/, src/api" />
          </div>

          <div class="agents__field">
            <p class="agents__label">上下文长度</p>
            <UiChipRadio v-model="form.contextChoice" :options="contextOptions" />
            <UiInput
              v-if="form.contextChoice === CUSTOM_CONTEXT"
              v-model="form.customContext"
              class="agents__ctx-input"
              placeholder="tokens"
            />
          </div>

          <div class="agents__field">
            <p class="agents__label">思考强度</p>
            <UiChipRadio v-model="form.reasoningEffort" :options="EFFORT_OPTIONS" />
          </div>
        </div>
      </div>

      <UiConfirmDialog
        v-model:visible="resetVisible"
        :title="isProject ? '恢复为继承' : '重置为内置默认'"
        :confirm-text="isProject ? '恢复继承' : '重置'"
        danger
        :loading="busy"
        @confirm="confirmReset"
      >
        <template v-if="isProject">删除「{{ active.name }}」在本项目的覆盖，回到继承全局。</template>
        <template v-else>重置「{{ active.name }}」的提示词、工具、权限与参数。</template>
      </UiConfirmDialog>
    </section>

    <p v-else-if="!loading" class="agents__empty">还没有 Agent</p>
  </div>
</template>

<style scoped>
.agents {
  display: flex;
  gap: 10px;
  height: 100%;
  min-height: 0;
  color: var(--text);
}

/* ------------------------------------------------------------ 左侧列表 */

.agents__side {
  display: flex;
  flex: 0 0 152px;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
}

.agents__side::-webkit-scrollbar {
  display: none;
}

.agents__group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.agents__group-label {
  margin: 0;
  color: var(--text-subtle);
  font-size: 11px;
}

.agents__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
}

.agents__item {
  position: relative;
  display: flex;
  align-items: center;
  height: 24px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.agents__item:hover {
  background: var(--surface-muted);
}

.agents__item.is-active {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
  font-weight: 600;
}

.agents__item.is-empty,
.agents__item.is-off {
  color: var(--text-subtle);
}

.agents__item-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agents__item-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--accent);
}

.agents__empty {
  margin: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.agents__actions {
  display: flex;
  gap: 4px;
  margin-top: auto;
  padding-top: 6px;
}

.agents__add {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 24px;
  border: 1px dashed var(--border);
  border-radius: 5px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.agents__add:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent-text);
}

.agents__add:disabled {
  opacity: 0.5;
  cursor: default;
}

/* ------------------------------------------------------------ 右侧表单 */

.agents__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
}

.agents__head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.agents__name {
  flex-shrink: 0;
  width: 148px;
  font-size: 13px;
  font-weight: 600;
}

.agents__role {
  flex-shrink: 0;
  color: var(--text-subtle);
  font-size: 12px;
}

.agents__role--edit {
  width: 96px;
}

.agents__badge {
  padding: 1px 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-muted);
  color: var(--text-subtle);
  font-size: 11px;
}

.agents__spacer {
  flex: 1;
  min-width: 0;
}

.agents__body {
  display: grid;
  flex: 1;
  grid-template-columns: minmax(0, 1fr) 208px 196px;
  gap: 12px;
  min-height: 0;
  overflow: hidden;
}

.agents__col {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
}

.agents__col::-webkit-scrollbar {
  display: none;
}

.agents__col--prompt {
  min-height: 0;
}

.agents :deep(.agents__prompt) {
  flex: 1;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  resize: none;
}

.agents__label {
  flex-shrink: 0;
  margin: 0;
  color: var(--text-muted);
  font-size: 11.5px;
}

.agents__row-head {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.agents__count {
  color: var(--text-subtle);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.agents__link {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.agents__link:hover {
  color: var(--accent-text);
}

.agents__chips {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 3px;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
}

.agents__chips::-webkit-scrollbar {
  display: none;
}

.agents__chip {
  height: 21px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
  color: var(--text-subtle);
  font-family: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.agents__chip:hover {
  border-color: var(--border-strong);
  color: var(--text);
}

.agents__chip.is-on {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-text);
}

.agents__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agents__field + .agents__field {
  padding-top: 6px;
  border-top: 1px solid var(--border);
}

.agents__ctx-input {
  width: 100%;
}

@media (max-width: 1180px) {
  .agents__body {
    grid-template-columns: minmax(0, 1fr) 196px;
  }

  .agents__col:last-child {
    grid-column: 1 / -1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .agents__item,
  .agents__chip {
    transition: none;
  }
}
</style>
