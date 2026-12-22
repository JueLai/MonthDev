import { api } from './client'

/** main = 内置主 Agent（一月到十二月）；subagent = 子代理；custom = 用户自定义 */
export type AgentKind = 'main' | 'subagent' | 'custom'
export type AgentCommandPolicy = 'inherit' | 'allow' | 'deny'
/** Agent 头像配色 */
export type AgentColor = 'blue' | 'green' | 'amber' | 'purple' | 'rose' | 'teal'

export interface AgentPermissions {
  readonly: boolean
  write_paths: string[]
  commands: AgentCommandPolicy
  network: boolean
}

export interface AgentConfig {
  id: string
  slug: string
  kind: AgentKind
  /** 主 Agent 的月份槽位（1-12），其他类型为 0 */
  month: number
  name: string
  role: string
  color: string
  description: string
  system_prompt: string
  tools: string[]
  model_id: string
  enabled: boolean
  /** 上下文长度上限，0 表示继承连接配置 */
  context_window: number
  /** 单轮最大执行步数，0 表示继承全局默认 */
  max_steps: number
  thinking: string
  reasoning_effort: string
  permissions: AgentPermissions
  sort_order: number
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
  enabled: boolean
  context_window: number
  max_steps: number
  thinking: string
  reasoning_effort: string
  permissions: AgentPermissions
}

/** 任务 Agent 编辑表单能改的字段（提示词、工具、模型与基本信息） */
export type AgentDraft = Pick<
  AgentInput,
  | 'name'
  | 'role'
  | 'color'
  | 'description'
  | 'system_prompt'
  | 'tools'
  | 'model_id'
  | 'max_steps'
>

/** 项目层字段覆盖（缺键 = 继承全局） */
export type AgentOverride = Partial<
  Pick<
    AgentInput,
    | 'system_prompt'
    | 'tools'
    | 'permissions'
    | 'context_window'
    | 'thinking'
    | 'reasoning_effort'
    | 'enabled'
  >
>

export interface ProjectAgentView extends AgentConfig {
  /** 项目覆盖过的字段名列表 */
  overridden: string[]
  effective_system_prompt: string
  effective_tools: string[]
  effective_permissions: AgentPermissions
  effective_context_window: number
  effective_thinking: string
  effective_reasoning_effort: string
  effective_enabled: boolean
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
  /** 任务入参；不传时按空任务预览 */
  task?: Record<string, unknown>
}

const BASE = '/agents'

export const listAgents = () => api.get<AgentConfig[]>(BASE)

export const listAgentTools = () => api.get<ToolDescriptor[]>(`${BASE}/tools`)

export const createAgent = (input: Partial<AgentInput> & { name: string; kind?: AgentKind }) =>
  api.post<AgentConfig>(BASE, input)

export const updateAgent = (id: string, input: Partial<AgentInput>) =>
  api.patch<AgentConfig>(`${BASE}/${encodeURIComponent(id)}`, input)

export const deleteAgent = (id: string) =>
  api.delete<void>(`${BASE}/${encodeURIComponent(id)}`)

/** 重置单个内置 Agent（主 Agent 与内置子代理） */
export const resetAgent = (id: string) =>
  api.post<AgentConfig>(`${BASE}/${encodeURIComponent(id)}/reset`)

export const resetAgents = () => api.post<AgentConfig[]>(`${BASE}/reset`)

export const fetchAgentDebug = (id: string, input: AgentDebugInput) =>
  api.post<AgentDebug>(`${BASE}/${encodeURIComponent(id)}/debug`, input)

// ------------------------------------------------------------ 项目层覆盖

export const listProjectAgents = (projectId: string) =>
  api.get<ProjectAgentView[]>(`/projects/${encodeURIComponent(projectId)}/agents`)

export const saveProjectAgent = (projectId: string, slug: string, input: AgentOverride) =>
  api.put<ProjectAgentView>(
    `/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(slug)}`,
    input,
  )

/** 删除项目覆盖 = 该 Agent 回到继承全局 */
export const resetProjectAgent = (projectId: string, slug: string) =>
  api.delete<ProjectAgentView>(
    `/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(slug)}`,
  )
