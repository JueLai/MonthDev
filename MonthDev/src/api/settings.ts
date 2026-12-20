import { api } from './client'

export type RuleSource = 'global' | 'project'

export interface RuleDef {
  id: string
  name: string
  description: string
  content: string
  enabled: boolean
  source: RuleSource
  file: string
  updated_at: string
}

export interface RuleInput {
  name?: string
  description?: string
  content: string
  enabled?: boolean
}

export interface RulesResponse {
  global: RuleDef[]
  project: RuleDef[]
  effective_count: number
}

export interface PromptVariable {
  name: string
  description: string
}

export type PromptKey = 'chat' | 'terminal'

export interface PromptDetail {
  key: PromptKey
  name: string
  description: string
  variables: PromptVariable[]
  default_content: string
  content: string
  is_custom: boolean
  updated_at: string
}

export interface PromptVersion {
  id: number
  key: PromptKey
  content: string
  note: string
  created_at: string
}

export interface CommandPolicy {
  whitelist: string[]
  blacklist: string[]
}

export interface CommandPolicyResponse extends CommandPolicy {
  hard_blacklist: string[]
}

export interface CommandPolicyCheck {
  decision: 'allow' | 'deny' | 'default'
  reason: string
  pattern: string
  scope: string
}

function projectQuery(projectId?: string): string {
  const id = (projectId ?? '').trim()
  return id ? `?project_id=${encodeURIComponent(id)}` : ''
}

// ------------------------------------------------------------ 规则

export function listRules(projectId?: string): Promise<RulesResponse> {
  return api.get<RulesResponse>(`/settings/rules${projectQuery(projectId)}`)
}

export function saveRule(
  source: RuleSource,
  ruleId: string,
  input: RuleInput,
  projectId?: string,
): Promise<RuleDef> {
  return api.put<RuleDef>(
    `/settings/rules/${source}/${encodeURIComponent(ruleId)}${projectQuery(projectId)}`,
    input,
  )
}

export function deleteRule(source: RuleSource, ruleId: string, projectId?: string): Promise<void> {
  return api.delete<void>(
    `/settings/rules/${source}/${encodeURIComponent(ruleId)}${projectQuery(projectId)}`,
  )
}

// ------------------------------------------------------------ 系统提示词

export function listPrompts(): Promise<PromptDetail[]> {
  return api.get<PromptDetail[]>('/settings/prompts')
}

export function savePrompt(key: PromptKey, content: string, note = ''): Promise<PromptDetail> {
  return api.put<PromptDetail>(`/settings/prompts/${key}`, { content, note })
}

export function resetPrompt(key: PromptKey): Promise<PromptDetail> {
  return api.delete<PromptDetail>(`/settings/prompts/${key}`)
}

export function listPromptHistory(key: PromptKey): Promise<PromptVersion[]> {
  return api.get<PromptVersion[]>(`/settings/prompts/${key}/history`)
}

export function rollbackPrompt(key: PromptKey, versionId: number): Promise<PromptDetail> {
  return api.post<PromptDetail>(`/settings/prompts/${key}/rollback`, { version_id: versionId })
}

// ------------------------------------------------------------ 终端命令策略

export function getCommandPolicy(): Promise<CommandPolicyResponse> {
  return api.get<CommandPolicyResponse>('/settings/command-policy')
}

export function saveCommandPolicy(policy: CommandPolicy): Promise<CommandPolicy> {
  return api.put<CommandPolicy>('/settings/command-policy', policy)
}

export function checkCommandPolicy(command: string): Promise<CommandPolicyCheck> {
  return api.post<CommandPolicyCheck>('/settings/command-policy/check', { command })
}
