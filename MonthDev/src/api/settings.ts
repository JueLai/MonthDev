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

export type ConfigSource = 'project' | 'global' | 'default'

export interface PromptDetail {
  key: PromptKey
  name: string
  description: string
  variables: PromptVariable[]
  default_content: string
  content: string
  /** 当前作用域是否有自定义覆盖 */
  is_custom: boolean
  /** 生效内容的来源：项目覆盖 / 全局覆盖 / 内置默认 */
  source?: ConfigSource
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
  /** 项目层是否叠加全局默认层 */
  inherit_blacklist?: boolean
  /** 全局默认层 */
  global?: CommandPolicy
  /** 项目层（项目作用域下有意义） */
  project?: {
    whitelist: string[]
    blacklist: string[]
    inherit_blacklist: boolean
    is_custom: boolean
  }
}

export interface CommandPolicyCheck {
  decision: 'allow' | 'deny' | 'default'
  reason: string
  pattern: string
  scope: string
}

export interface FileGuardPolicy {
  /** 命中即拒绝写入的 glob 列表 */
  deny: string[]
  /** deny 内部的例外 glob 列表 */
  allow: string[]
}

export interface FileGuardResponse extends FileGuardPolicy {
  global?: FileGuardPolicy
  project?: FileGuardPolicy & { is_custom: boolean }
}

/** 工具卡片的默认折叠策略：仅写入/删除类展开（默认）/ 全部展开 / 全部收起 */
export type ToolBlockExpandMode = 'writes' | 'all' | 'none'

/** 顶栏导航条上的入口标识（顺序即顶栏的固定顺序），与后端 BANNER_ITEM_KEYS 保持一致 */
export const BANNER_ITEM_KEYS = [
  'nav',
  'code',
  'docs',
  'tests',
  'agents',
  'terminal',
  'database',
  'gitea',
] as const
export type BannerItemKey = (typeof BANNER_ITEM_KEYS)[number]

/** 界面偏好（IDE 配置）：白名单字段，新增偏好必须同步后端 UiPrefsSchema */
export interface UiPrefs {
  /** 控制台「终端」卡片是否列出 Agent 自动打开的终端 */
  showAgentTerminals: boolean
  /** 对话区正文字号（px）：11–18，默认 13 */
  chatFontSize: number
  /** 对话里工具卡片（命令 / 读文件 / 写入…）的默认展开策略 */
  toolBlockExpand: ToolBlockExpandMode
  /** 是否允许文档助手（四月）读写用户文档库（user-docs/… 前缀） */
  allowDocsAgentUserDocs: boolean
  /** 顶栏导航条要隐藏的入口（存隐藏项：新增入口默认显示） */
  bannerHidden: BannerItemKey[]
}

export interface UiPrefsState {
  prefs: UiPrefs
  /** 库里最后一次写入的时间；空串表示还没写过 */
  updated_at: string
}

export interface UiPrefsSaveResult extends UiPrefsState {
  /** false = 库里有更新的写入，本次覆盖被放弃，prefs 是库里的最新值 */
  applied: boolean
}

/** 项目级连接字段覆盖：缺键 = 继承全局；null = 显式清空 */
export interface ProjectConnectionOverride {
  model?: string | null
  base_url?: string | null
  temperature?: number | null
  top_p?: number | null
  max_tokens?: number | null
  context_window?: number | null
  compact_ratio?: number | null
  compact_tokens?: number | null
  thinking?: string | null
  reasoning_effort?: string | null
}

export interface ProjectAgentConfig {
  /** 合并后的生效配置（不含明文 api_key） */
  effective: Record<string, unknown> & {
    has_api_key?: boolean
    effective_context_window?: number
    context_window_source?: 'model' | 'inferred' | 'default'
    context_window_label?: string
  }
  /** `.monthdev/agent.json` 里的原始覆盖 */
  overrides: {
    connection_id: string
    connection_alias: string
    connection: ProjectConnectionOverride
  }
  /** 每个连接字段的来源 */
  sources: Record<string, ConfigSource>
  /** connection_id → 是否配置了项目级 api_key（永不回明文） */
  secrets: Record<string, { has_api_key: boolean }>
  connection_id: string
  connection_name: string
  has_file: boolean
  updated_at: string
  warnings: string[]
}

export interface ProjectAgentConfigInput {
  connection_id?: string
  connection_alias?: string
  connection?: ProjectConnectionOverride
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

export function checkCommandPolicy(
  command: string,
  projectId?: string,
): Promise<CommandPolicyCheck> {
  return api.post<CommandPolicyCheck>('/settings/command-policy/check', {
    command,
    project_id: projectId ?? '',
  })
}

// ------------------------------------------------------------ 文件写入保护

export function getFileGuard(): Promise<FileGuardPolicy> {
  return api.get<FileGuardPolicy>('/settings/file-guard')
}

export function saveFileGuard(policy: FileGuardPolicy): Promise<FileGuardPolicy> {
  return api.put<FileGuardPolicy>('/settings/file-guard', policy)
}

// ------------------------------------------------------------ 项目级治理配置（.monthdev/）

export function getProjectAgentConfig(projectId: string): Promise<ProjectAgentConfig> {
  return api.get<ProjectAgentConfig>(`/projects/${encodeURIComponent(projectId)}/agent-config`)
}

/** 保存项目覆盖：body 即全部覆盖（缺键 = 删除该覆盖） */
export function saveProjectAgentConfig(
  projectId: string,
  input: ProjectAgentConfigInput,
): Promise<ProjectAgentConfig> {
  return api.put<ProjectAgentConfig>(
    `/projects/${encodeURIComponent(projectId)}/agent-config`,
    input,
  )
}

/** 清空本项目全部覆盖（回到纯继承） */
export function clearProjectAgentConfig(projectId: string): Promise<ProjectAgentConfig> {
  return api.delete<ProjectAgentConfig>(`/projects/${encodeURIComponent(projectId)}/agent-config`)
}

/** 设置 / 清除项目级 api_key（api_key 传空串表示清除） */
export function saveProjectAgentSecret(
  projectId: string,
  input: { connection_id: string; api_key: string },
): Promise<ProjectAgentConfig> {
  return api.put<ProjectAgentConfig>(
    `/projects/${encodeURIComponent(projectId)}/agent-config/secret`,
    input,
  )
}

// ------------------------------------------------------------ 项目级治理：提示词 / 命令策略 / 文件保护

/** 项目级提示词（含来源：项目覆盖 / 继承全局 / 内置默认） */
export function listProjectPrompts(projectId: string): Promise<PromptDetail[]> {
  return api.get<PromptDetail[]>(`/projects/${encodeURIComponent(projectId)}/prompts`)
}

export function saveProjectPrompt(
  projectId: string,
  key: PromptKey,
  content: string,
  note = '',
): Promise<PromptDetail> {
  return api.put<PromptDetail>(`/projects/${encodeURIComponent(projectId)}/prompts/${key}`, {
    content,
    note,
  })
}

/** 删除项目覆盖 = 恢复为继承全局 / 内置默认 */
export function resetProjectPrompt(projectId: string, key: PromptKey): Promise<PromptDetail> {
  return api.delete<PromptDetail>(`/projects/${encodeURIComponent(projectId)}/prompts/${key}`)
}

export function getProjectCommandPolicy(projectId: string): Promise<CommandPolicyResponse> {
  return api.get<CommandPolicyResponse>(
    `/projects/${encodeURIComponent(projectId)}/command-policy`,
  )
}

export function saveProjectCommandPolicy(
  projectId: string,
  policy: CommandPolicy & { inherit_blacklist: boolean },
): Promise<CommandPolicyResponse> {
  return api.put<CommandPolicyResponse>(
    `/projects/${encodeURIComponent(projectId)}/command-policy`,
    policy,
  )
}

export function resetProjectCommandPolicy(projectId: string): Promise<CommandPolicyResponse> {
  return api.delete<CommandPolicyResponse>(
    `/projects/${encodeURIComponent(projectId)}/command-policy`,
  )
}

export function getProjectFileGuard(projectId: string): Promise<FileGuardResponse> {
  return api.get<FileGuardResponse>(`/projects/${encodeURIComponent(projectId)}/file-guard`)
}

export function saveProjectFileGuard(
  projectId: string,
  policy: FileGuardPolicy,
): Promise<FileGuardResponse> {
  return api.put<FileGuardResponse>(
    `/projects/${encodeURIComponent(projectId)}/file-guard`,
    policy,
  )
}

export function resetProjectFileGuard(projectId: string): Promise<FileGuardResponse> {
  return api.delete<FileGuardResponse>(`/projects/${encodeURIComponent(projectId)}/file-guard`)
}

// ------------------------------------------------------------ 界面偏好（IDE 配置）

export function getUiPrefs(): Promise<UiPrefsState> {
  return api.get<UiPrefsState>('/settings/ui-prefs')
}

/** updatedAt 是改动前的基线时间戳（空串 = 本地还没写过） */
export function saveUiPrefs(
  patch: Partial<UiPrefs>,
  updatedAt: string,
): Promise<UiPrefsSaveResult> {
  return api.put<UiPrefsSaveResult>('/settings/ui-prefs', { patch, updated_at: updatedAt })
}

// ------------------------------------------------------------ 技能可见性偏好

/**
 * 技能多了以后斜杠菜单不该平铺全部：这份偏好决定每个技能的位置。
 * 字段白名单在后端 SkillPrefsSchema，改这里时两边一起改。
 */
export interface SkillPrefs {
  /** 完全隐藏：不进菜单、不进提示词里的技能目录，手敲 /slash 也不执行 */
  hidden: string[]
  /** 仅手敲：不进菜单列表，输入完整 /slash 才可选中 */
  typedOnly: string[]
  /** 置顶：排在菜单最前，数组顺序即显示顺序 */
  pinned: string[]
}

export interface SkillPrefsState {
  prefs: SkillPrefs
  /** 库里最后一次写入的时间；空串表示还没写过 */
  updated_at: string
}

export interface SkillPrefsSaveResult extends SkillPrefsState {
  /** false = 库里有更新的写入，本次覆盖被放弃，prefs 是库里的最新值 */
  applied: boolean
}

export function getSkillPrefs(): Promise<SkillPrefsState> {
  return api.get<SkillPrefsState>('/settings/skill-prefs')
}

/** updatedAt 是改动前的基线时间戳（空串 = 本地还没写过） */
export function saveSkillPrefs(
  patch: Partial<SkillPrefs>,
  updatedAt: string,
): Promise<SkillPrefsSaveResult> {
  return api.put<SkillPrefsSaveResult>('/settings/skill-prefs', {
    patch,
    updated_at: updatedAt,
  })
}
