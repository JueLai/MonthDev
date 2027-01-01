/**
 * 统一 Agent 注册表：内置主 Agent（一月到十二月）、子代理与用户自定义 Agent。
 *
 * 三类 Agent 共用一份字段：系统提示词、注入工具、权限、上下文长度与思考强度；
 * 主 Agent 与内置子代理支持重置（回到内置默认），自定义 Agent 可自由增删改。
 */

import { randomUUID } from 'node:crypto'

import { asc, desc, eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { settings } from '../../config.js'
import { agents } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import {
  clearProjectAgentOverride,
  readProjectAgents,
  writeProjectAgentOverride,
} from '../agentConfig.js'
import { normalizeToolNames } from './tools.js'

type AgentRow = typeof agents.$inferSelect

/** main = 内置主 Agent（一月到十二月）；subagent = 子代理；custom = 用户自定义 */
export type AgentKind = 'main' | 'subagent' | 'custom'
export type AgentCommandPolicy = 'inherit' | 'allow' | 'deny'

/** 默认写权限：文档目录（跟着 settings.docRoot 走，现为 md-docs）+ 仓库根 README */
const DOC_WRITE_PATHS = [`${settings.docRoot}/`, 'README.md']

export interface AgentPermissions {
  /** 只读：禁止写文件、删文件与执行命令 */
  readonly: boolean
  /** 可写路径前缀（相对工作区根目录），空数组表示不限 */
  write_paths: string[]
  /** 命令执行策略：inherit 跟随全局 / allow 允许 / deny 禁止 */
  commands: AgentCommandPolicy
  /** 是否允许联网（web_search / web_fetch） */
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

/** 可按字段覆盖的项目配置（写在 .monthdev/agent.json 的 agents 段） */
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

export const AGENT_OVERRIDE_FIELDS = [
  'system_prompt',
  'tools',
  'permissions',
  'context_window',
  'thinking',
  'reasoning_effort',
  'enabled',
] as const

const READ_TOOLS = ['list_files', 'read_file', 'search_code', 'git_status', 'git_diff', 'git_log']
const WRITE_TOOLS = ['write_file', 'apply_patch', 'delete_file']
const GIT_WRITE_TOOLS = ['git_commit', 'git_push']
const TERMINAL_TOOLS = [
  'run_command',
  'create_terminal',
  'run_in_terminal',
  'send_terminal_input',
  'read_terminal',
  'list_terminals',
  'close_terminal',
]
const WEB_TOOLS = ['web_search', 'web_fetch']
/** 接口测试工具（八月 Agent）：读写集合、发送请求、运行集合 */
const APITEST_TOOLS = [
  'apitest_list_collections',
  'apitest_get_collection',
  'apitest_create_collection',
  'apitest_save_collection',
  'apitest_save_request',
  'apitest_delete_request',
  'apitest_send_request',
  'apitest_run_collection',
]

/** 内置主 Agent（代码页 AI 助手）默认系统提示词。 */
export const CHAT_PROMPT_DEFAULT = `你是 July（七月），嵌入在 MonthDev 代码编辑器里的 AI 助手（对话面板就以你的名字命名）。{{modeAbility}}

运行环境：
- 操作系统：{{os}}
- 默认 Shell：{{shell}}
- 项目根目录：{{workspace}}

工作方式：
{{modeRules}}

请遵循用户的指令，必要时先追问不清楚的需求。`

/**
 * 已废弃的内置默认提示词：库里存的还是这些旧文案时，启动后自动换成现行默认（用户改过的值不受影响）。
 * - july 模板带 `- Git 状态：{{gitSummary}}`：Git 状态每轮都在变，放进系统提示词会让前缀缓存每次未命中。
 * - dev-agent 提示词里写着「任务卡」：任务卡概念已移除，任务只注入标题 / 描述 / 验收项。
 */
const LEGACY_SYSTEM_PROMPTS = [
  `你是 July（七月），嵌入在 MonthDev 代码编辑器里的 AI 助手（对话面板就以你的名字命名）。{{modeAbility}}

运行环境：
- 操作系统：{{os}}
- 默认 Shell：{{shell}}
- 项目根目录：{{workspace}}
- Git 状态：{{gitSummary}}

工作方式：
{{modeRules}}

请遵循用户的指令，必要时先追问不清楚的需求。`,
  '你负责功能实现与代码修改。先读懂任务卡与现有实现，再做最小改动；每处改动说明原因，完成后运行可行的验证命令。',
].map((text) => text.trim())

/** 内置主 Agent（接口测试页 AI 助手）默认系统提示词。 */
export const APITEST_PROMPT_DEFAULT = `你是「八月」（接口测试），MonthDev 接口测试页的 AI 助手。{{modeAbility}}

运行环境：
- 操作系统：{{os}}
- 默认 Shell：{{shell}}
- 项目根目录：{{workspace}}
- 可写文档路径：{{docsRoots}}

工作方式：
{{modeRules}}

请遵循用户的指令，必要时先追问不清楚的需求。`

/** 内置主 Agent（终端 AI 助手）默认系统提示词。 */
export const TERMINAL_PROMPT_DEFAULT = `你是嵌入在开发者终端里的 AI 助手。{{modeAbility}}

当前终端：
- 会话名称：{{sessionTitle}}
- 环境：{{environment}}
- 终端状态：{{terminalState}}

工作方式：
{{modeRules}}

终端最近输出（可能不完整）：
\`\`\`
{{recent}}
\`\`\``

/** 月份槽位：内置主 Agent 的命名与顺序固定为一月到十二月。 */
const MONTH_SLOTS: Array<{ month: number; slug: string; name: string }> = [
  { month: 1, slug: 'january', name: '一月' },
  { month: 2, slug: 'february', name: '二月' },
  { month: 3, slug: 'march', name: '三月' },
  { month: 4, slug: 'april', name: '四月' },
  { month: 5, slug: 'may', name: '五月' },
  { month: 6, slug: 'june', name: '六月' },
  { month: 7, slug: 'july', name: '七月' },
  { month: 8, slug: 'august', name: '八月' },
  { month: 9, slug: 'september', name: '九月' },
  { month: 10, slug: 'october', name: '十月' },
  { month: 11, slug: 'november', name: '十一月' },
  { month: 12, slug: 'december', name: '十二月' },
]

/** 已定义职责的内置主 Agent；未列出的月份是待定义的占位槽位。 */
const MAIN_AGENT_DEFS: Record<
  string,
  Pick<AgentInput, 'role' | 'color' | 'description' | 'system_prompt' | 'tools' | 'permissions'>
> = {
  march: {
    role: '终端',
    color: 'green',
    description: '负责开发者终端里的命令执行与会话维护。',
    system_prompt: TERMINAL_PROMPT_DEFAULT,
    tools: [
      ...READ_TOOLS,
      ...TERMINAL_TOOLS,
      'ask_user',
      'search_runs',
      'todo_write',
      ...WEB_TOOLS,
    ],
    permissions: { readonly: false, write_paths: [], commands: 'allow', network: true },
  },
  april: {
    role: '文档',
    color: 'purple',
    description: '围绕文档目录与 README 编写与维护文档，对代码只读。',
    system_prompt:
      `你负责项目文档。只改写 ${settings.docRoot}/ 目录下的文档文件与仓库根的 README（README.md），代码目录保持只读，需要修改代码时说明原因并交给 Coding Agent。\n` +
      '写作前先阅读相关代码与现有文档，确保描述与实现一致；保持原有写作风格与目录结构，改动要克制。\n' +
      '回答用中文：先给结论，再列出改动与依据。',
    tools: [
      ...READ_TOOLS,
      ...WRITE_TOOLS,
      'ask_user',
      'todo_write',
      ...WEB_TOOLS,
    ],
    permissions: { readonly: false, write_paths: [...DOC_WRITE_PATHS], commands: 'deny', network: true },
  },
  may: {
    role: '代码管理',
    color: 'rose',
    description: '负责代码审查、Git 提交管理与 PR 处理。',
    system_prompt:
      '你负责代码管理与审查。阅读改动与上下文，按严重程度指出缺陷、风险与可简化之处；\n' +
      '整理提交信息、拆分提交、处理分支与 PR 描述。审查结论要给出文件路径与依据，不扩大改动范围。\n' +
      '回答用中文：先给结论，再列风险与建议。',
    tools: [
      ...READ_TOOLS,
      'run_command',
      'git_commit',
      'git_push',
      'ask_user',
      'search_runs',
      'todo_write',
      ...WEB_TOOLS,
    ],
    permissions: { readonly: true, write_paths: [], commands: 'allow', network: true },
  },
  june: {
    role: '数据',
    color: 'amber',
    description: '负责数据库管理、SQL 生成与可视化报表。',
    system_prompt:
      '你负责数据库与数据工作。写 SQL 前先确认表结构与字段含义，只读查询优先，\n' +
      '变更类语句必须先说明影响范围并征得确认；生成报表时说明统计口径与数据来源。\n' +
      '回答用中文：先给结论，再给 SQL 或报表说明。',
    tools: [
      ...READ_TOOLS,
      ...WRITE_TOOLS,
      'run_command',
      'ask_user',
      'todo_write',
      ...WEB_TOOLS,
    ],
    permissions: { readonly: false, write_paths: [], commands: 'allow', network: true },
  },
  july: {
    role: 'Coding',
    color: 'blue',
    description: '代码开发主 Agent：读写代码、执行命令与终端操作。',
    system_prompt: CHAT_PROMPT_DEFAULT,
    tools: [
      ...READ_TOOLS,
      ...WRITE_TOOLS,
      'create_project_script',
      ...GIT_WRITE_TOOLS,
      ...TERMINAL_TOOLS,
      'ask_user',
      'search_runs',
      'self_check',
      'restart_backend',
      'todo_write',
      ...WEB_TOOLS,
    ],
    permissions: { readonly: false, write_paths: [], commands: 'inherit', network: true },
  },
  august: {
    role: '测试',
    color: 'teal',
    description: '接口测试主 Agent：建集合与接口、自动测试、写接口文档。',
    system_prompt: APITEST_PROMPT_DEFAULT,
    tools: [
      ...READ_TOOLS,
      ...WRITE_TOOLS,
      ...APITEST_TOOLS,
      'ask_user',
      'todo_write',
      ...WEB_TOOLS,
    ],
    permissions: { readonly: false, write_paths: [...DOC_WRITE_PATHS], commands: 'deny', network: true },
  },
}

/** 子代理默认值：由主 Agent 调用来完成某类子任务。 */
const SUB_AGENT_SEEDS: Array<{ slug: string; def: Omit<AgentInput, 'model_id' | 'enabled' | 'context_window' | 'max_steps' | 'thinking' | 'reasoning_effort' | 'permissions'> & { permissions?: Partial<AgentPermissions> } }> = [
  {
    slug: 'chat-agent',
    def: {
      name: 'chat-agent',
      role: '对话问答',
      color: 'teal',
      description: '阅读代码与历史运行，回答项目问题。',
      system_prompt:
        '你负责回答项目相关问题。只阅读代码与历史记录，不修改文件、不执行命令。回答时引用具体文件路径与关键代码，不确定的地方先查证。',
      tools: [...READ_TOOLS, 'search_runs', 'todo_write', 'finish'],
    },
  },
  {
    slug: 'plan-agent',
    def: {
      name: 'plan-agent',
      role: '计划拆解',
      color: 'purple',
      description: '理解需求并拆解为可验收的任务步骤。',
      system_prompt:
        '你负责把目标拆解为可执行的步骤。先阅读现有代码与历史决策，明确范围、依赖与验收标准，再给出顺序清晰的实施方案。不要修改文件。',
      tools: [...READ_TOOLS, 'search_runs', 'record_decision', 'todo_write', 'finish'],
    },
  },
  {
    slug: 'dev-agent',
    def: {
      name: 'dev-agent',
      role: '开发实现',
      color: 'blue',
      description: '读写代码、执行命令，完成功能实现。',
      system_prompt:
        '你负责功能实现与代码修改。先读懂任务与现有实现，再做最小改动；每处改动说明原因，完成后运行可行的验证命令。',
      tools: [
        ...READ_TOOLS,
        ...WRITE_TOOLS,
        'run_command',
        'search_runs',
        'update_acceptance',
        'record_decision',
        'todo_write',
        'finish',
      ],
    },
  },
  {
    slug: 'test-agent',
    def: {
      name: 'test-agent',
      role: '测试验证',
      color: 'amber',
      description: '运行测试与检查命令，确认验收项。',
      system_prompt:
        '你负责验证任务是否达标。优先运行项目已有测试或构建命令，检查边界与回归风险，逐项更新验收项，不改动业务代码。',
      tools: [
        ...READ_TOOLS,
        'run_command',
        'search_runs',
        'update_acceptance',
        'record_decision',
        'todo_write',
        'finish',
      ],
      permissions: { readonly: true },
    },
  },
  {
    slug: 'review-agent',
    def: {
      name: 'review-agent',
      role: '代码审查',
      color: 'rose',
      description: '审查改动质量、风险与遗漏。',
      system_prompt:
        '你负责代码审查。阅读改动与上下文，指出缺陷、风险与可简化之处，按严重程度排序；只做必要的小修复，不扩大改动范围。',
      tools: [...READ_TOOLS, 'search_runs', 'update_acceptance', 'record_decision', 'todo_write', 'finish'],
      permissions: { readonly: true },
    },
  },
  {
    slug: 'ops-agent',
    def: {
      name: 'ops-agent',
      role: '部署运维',
      color: 'green',
      description: '执行构建、发布与运行状态检查。',
      system_prompt:
        '你负责构建、部署与运行检查。使用一次性命令完成操作，确认输出与退出码；不要启动长期运行的服务，不做与任务无关的系统变更。',
      tools: [
        ...READ_TOOLS,
        'run_command',
        'search_runs',
        'update_acceptance',
        'record_decision',
        'todo_write',
        'finish',
      ],
    },
  },
]

export function defaultPermissions(): AgentPermissions {
  return { readonly: false, write_paths: [], commands: 'inherit', network: true }
}

/** 把任意输入规范化为权限对象：缺键取默认值，非法取值回落默认。 */
export function normalizePermissions(raw: unknown): AgentPermissions {
  const base = defaultPermissions()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base
  const value = raw as Record<string, unknown>
  const paths = Array.isArray(value.write_paths) ? value.write_paths : []
  const writePaths: string[] = []
  for (const item of paths) {
    if (typeof item !== 'string') continue
    const path = item.trim().replace(/\\/g, '/').replace(/^\.\//, '')
    if (!path || path.length > 200 || writePaths.includes(path)) continue
    writePaths.push(path)
    if (writePaths.length >= 20) break
  }
  const commands = value.commands
  return {
    readonly: value.readonly === true,
    write_paths: writePaths,
    commands: commands === 'allow' || commands === 'deny' ? commands : 'inherit',
    network: value.network !== false,
  }
}

export function normalizeThinking(raw: unknown): string {
  return raw === 'enabled' || raw === 'disabled' ? raw : ''
}

export function normalizeReasoningEffort(raw: unknown): string {
  return raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'max' ? raw : ''
}

export function normalizeContextWindow(raw: unknown): number {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(Math.round(value), 2_000_000)
}

/** 最大执行步数：0 = 继承全局默认，上限 500 步。 */
export function normalizeMaxSteps(raw: unknown): number {
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(Math.round(value), 500)
}

interface AgentSeed extends AgentInput {
  id: string
  slug: string
  kind: AgentKind
  month: number
  sort_order: number
}

function buildSeeds(): AgentSeed[] {
  const seeds: AgentSeed[] = []
  for (const slot of MONTH_SLOTS) {
    const def = MAIN_AGENT_DEFS[slot.slug]
    seeds.push({
      id: `builtin-${slot.slug}`,
      slug: slot.slug,
      kind: 'main',
      month: slot.month,
      sort_order: slot.month,
      name: slot.name,
      role: def?.role ?? '',
      color: def?.color ?? 'blue',
      description: def?.description ?? '',
      system_prompt: def?.system_prompt ?? '',
      tools: def?.tools ?? [],
      model_id: '',
      enabled: Boolean(def),
      context_window: 0,
      max_steps: 0,
      thinking: '',
      reasoning_effort: '',
      permissions: def?.permissions ?? defaultPermissions(),
    })
  }
  SUB_AGENT_SEEDS.forEach((seed, index) => {
    seeds.push({
      id: `builtin-${seed.slug}`,
      slug: seed.slug,
      kind: 'subagent',
      month: 0,
      sort_order: 100 + index,
      name: seed.def.name,
      role: seed.def.role,
      color: seed.def.color,
      description: seed.def.description,
      system_prompt: seed.def.system_prompt,
      tools: seed.def.tools,
      model_id: '',
      enabled: true,
      context_window: 0,
      max_steps: 0,
      thinking: '',
      reasoning_effort: '',
      permissions: normalizePermissions(seed.def.permissions),
    })
  })
  return seeds
}

const SEEDS = buildSeeds()
const SEED_BY_ID = new Map(SEEDS.map((seed) => [seed.id, seed]))

function nowIso(): string {
  return new Date().toISOString()
}

function seedValues(seed: AgentSeed): AgentRow {
  const timestamp = nowIso()
  return {
    id: seed.id,
    name: seed.name,
    role: seed.role,
    color: seed.color,
    description: seed.description,
    systemPrompt: seed.system_prompt,
    tools: seed.tools,
    modelId: seed.model_id,
    slug: seed.slug,
    kind: seed.kind,
    month: seed.month,
    enabled: seed.enabled,
    contextWindow: seed.context_window,
    maxSteps: seed.max_steps,
    thinking: seed.thinking,
    reasoningEffort: seed.reasoning_effort,
    permissions: seed.permissions as unknown as Record<string, unknown>,
    sortOrder: seed.sort_order,
    builtin: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
}

function toDict(row: AgentRow): AgentConfig {
  const kind: AgentKind = row.kind === 'main' || row.kind === 'subagent' ? row.kind : 'custom'
  return {
    id: row.id,
    slug: row.slug || row.id,
    kind,
    month: row.month,
    name: row.name,
    role: row.role,
    color: row.color,
    description: row.description,
    system_prompt: row.systemPrompt,
    tools: row.tools ?? [],
    model_id: row.modelId,
    enabled: Boolean(row.enabled),
    context_window: row.contextWindow,
    max_steps: row.maxSteps,
    thinking: row.thinking,
    reasoning_effort: row.reasoningEffort,
    permissions: normalizePermissions(row.permissions),
    sort_order: row.sortOrder,
    builtin: row.builtin,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

function findRow(agentId: string): AgentRow {
  const row = db.select().from(agents).where(eq(agents.id, agentId)).get()
  if (!row) throw new HttpError(404, 'Agent 不存在')
  return row
}

function ensureNameFree(name: string, exceptId = ''): void {
  const row = db.select().from(agents).where(eq(agents.name, name)).get()
  if (row && row.id !== exceptId) throw new HttpError(400, 'Agent 名称已存在')
}

/** 排序：主 Agent 按月份，其后子代理、自定义 Agent 按创建时间。 */
function sortAgents(list: AgentConfig[]): AgentConfig[] {
  const rank: Record<AgentKind, number> = { main: 0, subagent: 1, custom: 2 }
  return [...list].sort((a, b) => {
    if (a.kind !== b.kind) return rank[a.kind] - rank[b.kind]
    if (a.kind === 'main') return a.month - b.month
    if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order
    return a.created_at.localeCompare(b.created_at)
  })
}

/** 启动时补齐内置 Agent；已存在的按 ID 跳过，不覆盖用户修改。
 *
 * 例外：从未配置过的占位槽（提示词与工具都为空、且处于停用状态）在定义好职责后
 * 直接按内置默认升级，否则老库里新增的主 Agent 永远不会生效。
 */
export function ensureSeeded(): void {
  const existing = new Map(
    db
      .select()
      .from(agents)
      .all()
      .map((item) => [item.id, item])
  )
  for (const seed of SEEDS) {
    const row = existing.get(seed.id)
    if (!row) {
      db.insert(agents).values(seedValues(seed)).run()
      continue
    }
    // 内置默认提示词升级：库里仍是已废弃的旧默认时换成现行默认
    if (LEGACY_SYSTEM_PROMPTS.includes(row.systemPrompt.trim())) {
      db.update(agents)
        .set({ systemPrompt: seed.system_prompt, updatedAt: nowIso() })
        .where(eq(agents.id, seed.id))
        .run()
      continue
    }
    if (seed.kind !== 'main' || !seed.enabled) continue
    const untouched =
      !row.systemPrompt.trim() && (row.tools ?? []).length === 0 && row.enabled === false
    if (!untouched) continue
    db.update(agents)
      .set({
        role: seed.role,
        color: seed.color,
        description: seed.description,
        systemPrompt: seed.system_prompt,
        tools: seed.tools,
        enabled: true,
        permissions: seed.permissions as unknown as Record<string, unknown>,
        updatedAt: nowIso(),
      })
      .where(eq(agents.id, seed.id))
      .run()
  }
}

export function listAgents(): AgentConfig[] {
  return sortAgents(
    db
      .select()
      .from(agents)
      .orderBy(desc(agents.builtin), asc(agents.createdAt))
      .all()
      .map(toDict)
  )
}

export function getAgent(agentId: string): AgentConfig {
  return toDict(findRow(agentId))
}

/** 按 slug 定位 Agent（内置 Agent 的稳定标识）。 */
export function getAgentBySlug(slug: string): AgentConfig | null {
  const row = db.select().from(agents).where(eq(agents.slug, slug)).get()
  return row ? toDict(row) : null
}

/** 取 Agent 配置的最大执行步数：0 表示继承全局默认，传 fallback 兜底。 */
export function maxStepsOf(agent: AgentConfig | null | undefined, fallback: number): number {
  const value = Number(agent?.max_steps ?? 0)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

export interface CreateAgentInput extends Partial<AgentInput> {
  name: string
  /** 新建子代理传 subagent，用户自建传 custom（默认） */
  kind?: AgentKind
}

export function createAgent(input: CreateAgentInput): AgentConfig {
  const name = String(input.name ?? '').trim()
  if (!name) throw new HttpError(400, '请填写 Agent 名称')
  ensureNameFree(name)

  const timestamp = nowIso()
  const id = randomUUID().replace(/-/g, '')
  const row: AgentRow = {
    id,
    name,
    role: String(input.role ?? '').trim(),
    color: input.color || 'blue',
    description: String(input.description ?? '').trim(),
    systemPrompt: String(input.system_prompt ?? ''),
    tools: normalizeToolNames(input.tools ?? []),
    modelId: String(input.model_id ?? '').trim(),
    slug: id,
    kind: input.kind === 'subagent' ? 'subagent' : 'custom',
    month: 0,
    enabled: input.enabled !== false,
    contextWindow: normalizeContextWindow(input.context_window),
    maxSteps: normalizeMaxSteps(input.max_steps),
    thinking: normalizeThinking(input.thinking),
    reasoningEffort: normalizeReasoningEffort(input.reasoning_effort),
    permissions: normalizePermissions(input.permissions) as unknown as Record<string, unknown>,
    sortOrder: 0,
    builtin: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(agents).values(row).run()
  return toDict(row)
}

export function updateAgent(agentId: string, patch: Partial<AgentInput>): AgentConfig {
  const row = findRow(agentId)
  const values: Partial<AgentRow> = { updatedAt: nowIso() }

  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new HttpError(400, '请填写 Agent 名称')
    ensureNameFree(name, agentId)
    values.name = name
  }
  if (patch.role !== undefined) values.role = patch.role.trim()
  if (patch.color !== undefined) values.color = patch.color || 'blue'
  if (patch.description !== undefined) values.description = patch.description.trim()
  if (patch.system_prompt !== undefined) values.systemPrompt = patch.system_prompt
  if (patch.tools !== undefined) values.tools = normalizeToolNames(patch.tools)
  if (patch.model_id !== undefined) values.modelId = patch.model_id.trim()
  if (patch.enabled !== undefined) values.enabled = Boolean(patch.enabled)
  if (patch.context_window !== undefined) {
    values.contextWindow = normalizeContextWindow(patch.context_window)
  }
  if (patch.max_steps !== undefined) values.maxSteps = normalizeMaxSteps(patch.max_steps)
  if (patch.thinking !== undefined) values.thinking = normalizeThinking(patch.thinking)
  if (patch.reasoning_effort !== undefined) {
    values.reasoningEffort = normalizeReasoningEffort(patch.reasoning_effort)
  }
  if (patch.permissions !== undefined) {
    values.permissions = normalizePermissions(patch.permissions) as unknown as Record<
      string,
      unknown
    >
  }

  db.update(agents).set(values).where(eq(agents.id, agentId)).run()
  return toDict({ ...row, ...values })
}

export function deleteAgent(agentId: string): void {
  const row = findRow(agentId)
  if (row.builtin) throw new HttpError(400, '内置 Agent 不能删除')
  db.delete(agents).where(eq(agents.id, agentId)).run()
}

/** 重置单个内置 Agent（主 Agent 与内置子代理）：恢复内置默认的提示词、工具、权限与参数。 */
export function resetAgent(agentId: string): AgentConfig {
  const seed = SEED_BY_ID.get(agentId)
  if (!seed) throw new HttpError(400, '只有内置 Agent 支持重置')
  const row = findRow(agentId)
  const values: Partial<AgentRow> = {
    name: seed.name,
    role: seed.role,
    color: seed.color,
    description: seed.description,
    systemPrompt: seed.system_prompt,
    tools: seed.tools,
    modelId: seed.model_id,
    enabled: seed.enabled,
    contextWindow: seed.context_window,
    maxSteps: seed.max_steps,
    thinking: seed.thinking,
    reasoningEffort: seed.reasoning_effort,
    permissions: seed.permissions as unknown as Record<string, unknown>,
    sortOrder: seed.sort_order,
    updatedAt: nowIso(),
  }
  db.update(agents).set(values).where(eq(agents.id, agentId)).run()
  return toDict({ ...row, ...values })
}

/** 恢复全部内置 Agent 的默认值；不改动自定义 Agent。 */
export function resetBuiltins(): AgentConfig[] {
  for (const seed of SEEDS) ensureNameFree(seed.name, seed.id)

  for (const seed of SEEDS) {
    const existing = db.select().from(agents).where(eq(agents.id, seed.id)).get()
    if (!existing) {
      db.insert(agents).values(seedValues(seed)).run()
      continue
    }
    db.update(agents)
      .set({
        name: seed.name,
        role: seed.role,
        color: seed.color,
        description: seed.description,
        systemPrompt: seed.system_prompt,
        tools: seed.tools,
        modelId: seed.model_id,
        slug: seed.slug,
        kind: seed.kind,
        month: seed.month,
        enabled: seed.enabled,
        contextWindow: seed.context_window,
        maxSteps: seed.max_steps,
        thinking: seed.thinking,
        reasoningEffort: seed.reasoning_effort,
        permissions: seed.permissions as unknown as Record<string, unknown>,
        sortOrder: seed.sort_order,
        builtin: true,
        updatedAt: nowIso(),
      })
      .where(eq(agents.id, seed.id))
      .run()
  }
  return listAgents()
}

// ------------------------------------------------------------------ 项目层覆盖

/** 规范化项目层覆盖：字段级校验，非法字段直接丢弃由调用方决定是否报错。 */
export function normalizeAgentOverride(input: unknown): AgentOverride {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Agent 覆盖配置需为对象')
  }
  const raw = input as Record<string, unknown>
  const result: AgentOverride = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!AGENT_OVERRIDE_FIELDS.includes(key as (typeof AGENT_OVERRIDE_FIELDS)[number])) {
      throw new HttpError(400, `不支持的 Agent 覆盖字段：${key}`)
    }
    switch (key) {
      case 'system_prompt':
        if (typeof value !== 'string') throw new HttpError(400, 'system_prompt 需为字符串')
        result.system_prompt = value
        break
      case 'tools':
        if (!Array.isArray(value)) throw new HttpError(400, 'tools 需为字符串数组')
        result.tools = normalizeToolNames(value as string[])
        break
      case 'permissions':
        result.permissions = normalizePermissions(value)
        break
      case 'context_window':
        result.context_window = normalizeContextWindow(value)
        break
      case 'thinking':
        result.thinking = normalizeThinking(value)
        break
      case 'reasoning_effort':
        result.reasoning_effort = normalizeReasoningEffort(value)
        break
      case 'enabled':
        result.enabled = value !== false
        break
    }
  }
  return result
}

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

function mergeProjectAgent(agent: AgentConfig, override: AgentOverride): ProjectAgentView {
  const overridden = AGENT_OVERRIDE_FIELDS.filter(
    (field) => override[field] !== undefined
  ) as string[]
  return {
    ...agent,
    overridden,
    effective_system_prompt: override.system_prompt ?? agent.system_prompt,
    effective_tools: override.tools ?? agent.tools,
    effective_permissions: override.permissions ?? agent.permissions,
    effective_context_window: override.context_window ?? agent.context_window,
    effective_thinking: override.thinking ?? agent.thinking,
    effective_reasoning_effort: override.reasoning_effort ?? agent.reasoning_effort,
    effective_enabled: override.enabled ?? agent.enabled,
  }
}

/** 列出全部 Agent 并合并项目的字段级覆盖。 */
export function listProjectAgents(projectId: string): ProjectAgentView[] {
  const overrides = readProjectAgents(projectId)
  return listAgents().map((agent) => mergeProjectAgent(agent, overrides[agent.slug] ?? {}))
}

export function getProjectAgent(projectId: string, slug: string): ProjectAgentView {
  const agent = listAgents().find((item) => item.slug === slug)
  if (!agent) throw new HttpError(404, 'Agent 不存在')
  const overrides = readProjectAgents(projectId)
  return mergeProjectAgent(agent, overrides[slug] ?? {})
}

/** 写入项目层覆盖（字段级合并，只覆盖传入的字段）。 */
export function saveProjectAgentOverride(
  projectId: string,
  slug: string,
  patch: AgentOverride
): ProjectAgentView {
  const agent = listAgents().find((item) => item.slug === slug)
  if (!agent) throw new HttpError(404, 'Agent 不存在')
  const merged = { ...(readProjectAgents(projectId)[slug] ?? {}), ...patch }
  writeProjectAgentOverride(projectId, slug, merged)
  return getProjectAgent(projectId, slug)
}

/** 删除项目层覆盖：该 Agent 的所有字段回到继承全局。 */
export function clearProjectAgentOverrideFor(
  projectId: string,
  slug: string
): ProjectAgentView {
  const agent = listAgents().find((item) => item.slug === slug)
  if (!agent) throw new HttpError(404, 'Agent 不存在')
  clearProjectAgentOverride(projectId, slug)
  return getProjectAgent(projectId, slug)
}

// ------------------------------------------------------------------ 运行时取值

/** 生效的系统提示词：项目覆盖 → 全局配置 → 内置默认。 */
export function effectiveSystemPrompt(slug: string, projectId = ''): string {
  if (projectId) {
    const override = readProjectAgents(projectId)[slug]
    const value = override?.system_prompt
    if (typeof value === 'string' && value) return value
  }
  const agent = getAgentBySlug(slug)
  if (agent?.system_prompt) return agent.system_prompt
  const seed = SEEDS.find((item) => item.slug === slug)
  return seed?.system_prompt ?? ''
}

/** 提示词来源：项目覆盖 / 全局配置（已改过内置默认）/ 内置默认。 */
export function systemPromptSource(slug: string, projectId = ''): 'project' | 'global' | 'default' {
  if (projectId) {
    const override = readProjectAgents(projectId)[slug]?.system_prompt
    if (typeof override === 'string' && override) return 'project'
  }
  const agent = getAgentBySlug(slug)
  const seed = SEEDS.find((item) => item.slug === slug)
  if (agent?.system_prompt && agent.system_prompt !== (seed?.system_prompt ?? '')) return 'global'
  return 'default'
}

/** 内置默认提示词（重置与回退用）。 */
export function defaultSystemPrompt(slug: string): string {
  return SEEDS.find((item) => item.slug === slug)?.system_prompt ?? ''
}
