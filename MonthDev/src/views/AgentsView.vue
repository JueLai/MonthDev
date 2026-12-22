<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Plus, RotateCcw } from 'lucide-vue-next'
import AgentDebugPanel from '../components/agents/AgentDebugPanel.vue'
import AgentEditor from '../components/agents/AgentEditor.vue'
import UiButton from '../components/ui/UiButton.vue'
import UiConfirmDialog from '../components/ui/UiConfirmDialog.vue'
import { getErrorMessage } from '../api/client'
import type { AgentConfig, AgentDraft } from '../api/agents'
import { useAgentStore } from '../stores/agents'
import { useAiChatStore } from '../stores/aiChat'
import { useToastStore } from '../stores/toast'

const store = useAgentStore()
const aiChat = useAiChatStore()
const toast = useToastStore()

const SELECTED_KEY = 'monthdev.agents.selected'

function readSelected(): string {
  try {
    return localStorage.getItem(SELECTED_KEY) ?? ''
  } catch {
    return ''
  }
}

const selectedId = ref(readSelected())
const debugVersion = ref(0)
const deleteVisible = ref(false)
const pendingDelete = ref<AgentConfig | null>(null)

const selected = computed(() => store.agentById(selectedId.value) ?? null)
const builtinAgents = computed(() => store.agents.filter((agent) => agent.builtin))
const customAgents = computed(() => store.agents.filter((agent) => !agent.builtin))

function initial(name: string) {
  return (name || 'A').slice(0, 1).toUpperCase()
}

function ensureSelection() {
  if (store.agentById(selectedId.value)) return
  selectedId.value = store.agents[0]?.id ?? ''
}

function uniqueName(): string {
  const names = new Set(store.agents.map((agent) => agent.name))
  let index = 1
  let name = 'custom-agent'
  while (names.has(name)) {
    index += 1
    name = `custom-agent-${index}`
  }
  return name
}

async function createAgent() {
  try {
    const agent = await store.create({
      name: uniqueName(),
      role: '自定义',
      color: 'teal',
      description: '',
      system_prompt: '',
      tools: ['list_files', 'read_file', 'search_code', 'finish'],
      model_id: '',
      max_steps: 0,
    })
    selectedId.value = agent.id
    toast.success('已创建 Agent')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function saveAgent(input: AgentDraft) {
  if (!selected.value) return
  try {
    await store.update(selected.value.id, input)
    debugVersion.value += 1
    toast.success('已保存')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

function askDelete() {
  if (!selected.value || selected.value.builtin) return
  pendingDelete.value = selected.value
  deleteVisible.value = true
}

async function confirmDelete() {
  if (!pendingDelete.value) return
  try {
    await store.remove(pendingDelete.value.id)
    pendingDelete.value = null
    deleteVisible.value = false
    ensureSelection()
    toast.success('已删除 Agent')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

async function resetDefaults() {
  try {
    await store.reset()
    debugVersion.value += 1
    ensureSelection()
    toast.success('已恢复默认 Agent')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

watch(selectedId, (value) => {
  try {
    if (value) localStorage.setItem(SELECTED_KEY, value)
    else localStorage.removeItem(SELECTED_KEY)
  } catch {
    // 本地存储不可用时忽略
  }
})

watch(
  () => store.agents.length,
  () => ensureSelection(),
)

onMounted(async () => {
  await store.load()
  ensureSelection()
  try {
    await aiChat.loadModels()
  } catch {
    // 模型列表加载失败不影响配置编辑
  }
})
</script>

<template>
  <div class="agents">
    <header class="agents__head">
      <div class="agents__intro">
        <h1 class="agents__title">Agent</h1>
        <p class="agents__desc">统一管理系统提示词、工具注入与模型。</p>
      </div>
      <div class="agents__actions">
        <UiButton size="sm" @click="createAgent">
          <Plus :size="13" />
          新建 Agent
        </UiButton>
        <UiButton variant="secondary" size="sm" :loading="store.saving" @click="resetDefaults">
          <RotateCcw :size="13" />
          恢复默认
        </UiButton>
      </div>
    </header>

    <p v-if="store.error" class="agents__error">{{ store.error }}</p>

    <div class="agents__body">
      <aside class="agents__list">
        <div class="agents__group">
          <span class="agents__group-title">内置</span>
          <button
            v-for="agent in builtinAgents"
            :key="agent.id"
            type="button"
            class="agent-item"
            :class="{ 'is-active': agent.id === selectedId }"
            @click="selectedId = agent.id"
          >
            <span class="agent-item__avatar" :class="`is-${agent.color}`">
              {{ initial(agent.name) }}
            </span>
            <span class="agent-item__text">
              <span class="agent-item__name">{{ agent.name }}</span>
              <span class="agent-item__role">{{ agent.role || '未填写职责' }}</span>
            </span>
          </button>
        </div>

        <div class="agents__group">
          <span class="agents__group-title">自定义</span>
          <button
            v-for="agent in customAgents"
            :key="agent.id"
            type="button"
            class="agent-item"
            :class="{ 'is-active': agent.id === selectedId }"
            @click="selectedId = agent.id"
          >
            <span class="agent-item__avatar" :class="`is-${agent.color}`">
              {{ initial(agent.name) }}
            </span>
            <span class="agent-item__text">
              <span class="agent-item__name">{{ agent.name }}</span>
              <span class="agent-item__role">{{ agent.role || '未填写职责' }}</span>
            </span>
          </button>
          <p v-if="customAgents.length === 0" class="agents__empty">还没有自定义 Agent</p>
        </div>
      </aside>

      <main class="agents__main">
        <div v-if="store.loading && store.agents.length === 0" class="agents__state">
          加载中…
        </div>
        <template v-else-if="selected">
          <AgentDebugPanel :agent-id="selected.id" :version="debugVersion" />
          <AgentEditor
            :agent="selected"
            :catalog="store.catalog"
            :models="aiChat.models"
            :saving="store.saving"
            :deleting="store.saving"
            @save="saveAgent"
            @delete="askDelete"
          />
        </template>
        <div v-else class="agents__state">还没有可管理的 Agent</div>
      </main>
    </div>

    <UiConfirmDialog
      v-model:visible="deleteVisible"
      title="删除 Agent"
      confirm-text="删除"
      danger
      :loading="store.saving"
      @confirm="confirmDelete"
    >
      删除后无法恢复，确定删除 {{ pendingDelete?.name }} 吗？
    </UiConfirmDialog>
  </div>
</template>

<style scoped>
.agents {
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
  min-height: 0;
  color: var(--text);
}

.agents__head {
  display: flex;
  flex-shrink: 0;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.agents__intro {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.agents__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
}

.agents__desc {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1.6;
}

.agents__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
}

.agents__error {
  flex-shrink: 0;
  margin: 0;
  padding: 6px 10px;
  border: 1px solid var(--danger-line);
  border-radius: 4px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
}

.agents__body {
  display: grid;
  flex: 1;
  grid-template-columns: 220px minmax(0, 1fr);
  gap: 16px;
  min-height: 0;
}

.agents__list {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  padding-right: 4px;
  overflow-y: auto;
}

.agents__group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agents__group-title {
  padding: 0 8px 2px;
  color: var(--text-subtle);
  font-size: 11px;
}

.agent-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease;
}

.agent-item:hover {
  background: var(--surface-hover);
}

.agent-item.is-active {
  border-color: var(--border);
  background: var(--surface);
}

.agent-item__avatar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--agent-color) 16%, transparent);
  color: var(--agent-color);
  font-size: 11px;
  font-weight: 700;
}

.agent-item__avatar.is-blue {
  --agent-color: var(--cat-blue);
}

.agent-item__avatar.is-green {
  --agent-color: var(--cat-green);
}

.agent-item__avatar.is-amber {
  --agent-color: var(--cat-amber);
}

.agent-item__avatar.is-purple {
  --agent-color: var(--cat-purple);
}

.agent-item__avatar.is-rose {
  --agent-color: var(--danger);
}

.agent-item__avatar.is-teal {
  --agent-color: var(--info);
}

.agent-item__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.agent-item__name {
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agent-item__role {
  overflow: hidden;
  color: var(--text-subtle);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.agents__empty {
  margin: 0;
  padding: 4px 8px;
  color: var(--text-subtle);
  font-size: 11px;
}

.agents__main {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  padding-right: 4px;
  overflow-y: auto;
}

.agents__state {
  padding: 24px 0;
  color: var(--text-subtle);
  font-size: 12px;
  text-align: center;
}

@media (max-width: 900px) {
  .agents__body {
    grid-template-columns: minmax(0, 1fr);
  }

  .agents__list {
    flex-direction: row;
    gap: 8px;
    padding: 0 0 6px;
    overflow-x: auto;
    overflow-y: hidden;
  }

  .agents__group {
    flex-direction: row;
    align-items: center;
  }

  .agents__group-title {
    display: none;
  }

  .agent-item {
    width: auto;
    white-space: nowrap;
  }

  .agent-item__text {
    flex-direction: row;
    align-items: baseline;
    gap: 6px;
  }
}

@media (max-width: 720px) {
  .agents__head {
    flex-direction: column;
  }

  .agents__actions {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-item {
    transition: none;
  }
}
</style>
