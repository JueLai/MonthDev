import { api } from './client'

export interface AgentConfig {
  id: string
  name: string
  role: string
  color: string
  description: string
  system_prompt: string
  tools: string[]
  model_id: string
  builtin: boolean
  created_at: string
  updated_at: string
}

export interface AgentInput {
  name: string
  role: string
  color: string
  description: string
  system_prompt: string
  tools: string[]
  model_id: string
}

export interface ToolDescriptor {
  name: string
  category: string
  title: string
  description: string
  parameters: Record<string, unknown>
}

export interface AgentDebugModel {
  id: string
  name: string
  model: string
  base_url: string
  configured: boolean
}

export interface AgentDebugLimits {
  max_steps: number
  timeout: number
  command_timeout: number
  max_file_bytes: number
  max_runs: number
}

export interface AgentDebug {
  agent: AgentConfig
  project: { id: string; name: string } | null
  model: AgentDebugModel
  environment: Record<string, string>
  workspace: string
  git_summary: string
  system_prompt: string
  messages: { role: string; content: string }[]
  tools: ToolDescriptor[]
  catalog: ToolDescriptor[]
  limits: AgentDebugLimits
}

export interface AgentDebugInput {
  project_id: string
  task: Record<string, unknown>
}

const BASE = '/agents'

export const listAgents = () => api.get<AgentConfig[]>(BASE)

export const listAgentTools = () => api.get<ToolDescriptor[]>(`${BASE}/tools`)

export const createAgent = (input: AgentInput) => api.post<AgentConfig>(BASE, input)

export const updateAgent = (id: string, input: Partial<AgentInput>) =>
  api.patch<AgentConfig>(`${BASE}/${encodeURIComponent(id)}`, input)

export const deleteAgent = (id: string) =>
  api.delete<void>(`${BASE}/${encodeURIComponent(id)}`)

export const resetAgents = () => api.post<AgentConfig[]>(`${BASE}/reset`)

export const fetchAgentDebug = (id: string, input: AgentDebugInput) =>
  api.post<AgentDebug>(`${BASE}/${encodeURIComponent(id)}/debug`, input)
