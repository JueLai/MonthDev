import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  createAgent as createAgentApi,
  deleteAgent as deleteAgentApi,
  fetchAgentDebug,
  listAgentTools,
  listAgents as listAgentsApi,
  resetAgents as resetAgentsApi,
  updateAgent as updateAgentApi,
  type AgentConfig,
  type AgentDebug,
  type AgentDebugInput,
  type AgentDraft,
  type AgentInput,
  type ToolDescriptor,
} from '../api/agents'
import { getErrorMessage } from '../api/client'
import type { AgentColor } from '../types/workbench'

export const AGENT_COLORS: AgentColor[] = [
  'blue',
  'green',
  'amber',
  'purple',
  'rose',
  'teal',
]

/** 统一 Agent 注册表：列表、编辑、删除与调试预览。 */
export const useAgentStore = defineStore('agents', () => {
  const agents = ref<AgentConfig[]>([])
  const catalog = ref<ToolDescriptor[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')

  function agentById(id: string) {
    return agents.value.find((agent) => agent.id === id)
  }

  function replaceAgent(agent: AgentConfig) {
    agents.value = agents.value.map((item) => (item.id === agent.id ? agent : item))
  }

  async function load() {
    loading.value = true
    error.value = ''
    try {
      const [list, tools] = await Promise.all([listAgentsApi(), listAgentTools()])
      agents.value = list
      catalog.value = tools
    } catch (err) {
      error.value = getErrorMessage(err)
    } finally {
      loading.value = false
    }
  }

  async function create(input: AgentDraft) {
    saving.value = true
    try {
      const agent = await createAgentApi(input)
      agents.value = [...agents.value, agent]
      return agent
    } finally {
      saving.value = false
    }
  }

  async function update(id: string, input: Partial<AgentInput>) {
    saving.value = true
    try {
      const agent = await updateAgentApi(id, input)
      replaceAgent(agent)
      return agent
    } finally {
      saving.value = false
    }
  }

  async function remove(id: string) {
    saving.value = true
    try {
      await deleteAgentApi(id)
      agents.value = agents.value.filter((item) => item.id !== id)
    } finally {
      saving.value = false
    }
  }

  async function reset() {
    saving.value = true
    try {
      agents.value = await resetAgentsApi()
    } finally {
      saving.value = false
    }
  }

  function fetchDebug(id: string, input: AgentDebugInput): Promise<AgentDebug> {
    return fetchAgentDebug(id, input)
  }

  return {
    agents,
    catalog,
    loading,
    saving,
    error,
    agentById,
    load,
    create,
    update,
    remove,
    reset,
    fetchDebug,
  }
})
