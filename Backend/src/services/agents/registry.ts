/** 统一 Agent 注册表：内置默认值、创建、编辑与删除。 */

import { randomUUID } from 'node:crypto'

import { asc, desc, eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { agents } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import { normalizeToolNames } from './tools.js'

type AgentRow = typeof agents.$inferSelect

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

const READ_TOOLS = ['list_files', 'read_file', 'search_code', 'git_status', 'git_diff']
const BASE_TOOLS = [...READ_TOOLS, 'todo_write']

const FULL_TOOLS = [
  ...BASE_TOOLS,
  'write_file',
  'apply_patch',
  'delete_file',
  'run_command',
  'search_runs',
  'update_acceptance',
  'record_decision',
  'finish',
]

const BUILTINS: Array<AgentInput & { id: string }> = [
  {
    id: 'builtin-chat-agent',
    name: 'chat-agent',
    role: '对话问答',
    color: 'teal',
    description: '阅读代码与历史运行，回答项目问题。',
    system_prompt:
      '你负责回答项目相关问题。只阅读代码与历史记录，不修改文件、不执行命令。回答时引用具体文件路径与关键代码，不确定的地方先查证。',
    tools: [...BASE_TOOLS, 'search_runs', 'record_decision', 'finish'],
    model_id: '',
  },
  {
    id: 'builtin-plan-agent',
    name: 'plan-agent',
    role: '计划拆解',
    color: 'purple',
    description: '理解需求并拆解为可验收的任务步骤。',
    system_prompt:
      '你负责把目标拆解为可执行的步骤。先阅读现有代码与历史决策，明确范围、依赖与验收标准，再给出顺序清晰的实施方案。不要修改文件。',
    tools: [...BASE_TOOLS, 'search_runs', 'record_decision', 'finish'],
    model_id: '',
  },
  {
    id: 'builtin-dev-agent',
    name: 'dev-agent',
    role: '开发实现',
    color: 'blue',
    description: '读写代码、执行命令，完成功能实现。',
    system_prompt:
      '你负责功能实现与代码修改。先读懂任务卡与现有实现，再做最小改动；每处改动说明原因，完成后运行可行的验证命令。',
    tools: FULL_TOOLS,
    model_id: '',
  },
  {
    id: 'builtin-test-agent',
    name: 'test-agent',
    role: '测试验证',
    color: 'amber',
    description: '运行测试与检查命令，确认验收项。',
    system_prompt:
      '你负责验证任务是否达标。优先运行项目已有测试或构建命令，检查边界与回归风险，逐项更新验收项，不改动业务代码。',
    tools: [...BASE_TOOLS, 'run_command', 'search_runs', 'update_acceptance', 'record_decision', 'finish'],
    model_id: '',
  },
  {
    id: 'builtin-review-agent',
    name: 'review-agent',
    role: '代码审查',
    color: 'rose',
    description: '审查改动质量、风险与遗漏。',
    system_prompt:
      '你负责代码审查。阅读改动与上下文，指出缺陷、风险与可简化之处，按严重程度排序；只做必要的小修复，不扩大改动范围。',
    tools: [...BASE_TOOLS, 'search_runs', 'update_acceptance', 'record_decision', 'finish'],
    model_id: '',
  },
  {
    id: 'builtin-ops-agent',
    name: 'ops-agent',
    role: '部署运维',
    color: 'green',
    description: '执行构建、发布与运行状态检查。',
    system_prompt:
      '你负责构建、部署与运行检查。使用一次性命令完成操作，确认输出与退出码；不要启动长期运行的服务，不做与任务无关的系统变更。',
    tools: [...BASE_TOOLS, 'run_command', 'search_runs', 'update_acceptance', 'record_decision', 'finish'],
    model_id: '',
  },
]

function nowIso(): string {
  return new Date().toISOString()
}

function toDict(row: AgentRow): AgentConfig {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    color: row.color,
    description: row.description,
    system_prompt: row.systemPrompt,
    tools: row.tools ?? [],
    model_id: row.modelId,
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

/** 启动时补齐内置 Agent；已存在的按 ID 跳过，不覆盖用户修改。 */
export function ensureSeeded(): void {
  const existing = new Set(
    db
      .select({ id: agents.id })
      .from(agents)
      .all()
      .map((item) => item.id)
  )
  const timestamp = nowIso()

  for (const seed of BUILTINS) {
    if (existing.has(seed.id)) continue
    db.insert(agents)
      .values({
        id: seed.id,
        name: seed.name,
        role: seed.role,
        color: seed.color,
        description: seed.description,
        systemPrompt: seed.system_prompt,
        tools: seed.tools,
        modelId: seed.model_id,
        builtin: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run()
  }
}

export function listAgents(): AgentConfig[] {
  return db
    .select()
    .from(agents)
    .orderBy(desc(agents.builtin), asc(agents.createdAt))
    .all()
    .map(toDict)
}

export function getAgent(agentId: string): AgentConfig {
  return toDict(findRow(agentId))
}

export function createAgent(input: AgentInput): AgentConfig {
  const name = input.name.trim()
  if (!name) throw new HttpError(400, '请填写 Agent 名称')
  ensureNameFree(name)

  const timestamp = nowIso()
  const row: AgentRow = {
    id: randomUUID().replace(/-/g, ''),
    name,
    role: input.role.trim(),
    color: input.color || 'blue',
    description: input.description.trim(),
    systemPrompt: input.system_prompt,
    tools: normalizeToolNames(input.tools),
    modelId: input.model_id.trim(),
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

  db.update(agents).set(values).where(eq(agents.id, agentId)).run()
  return toDict({ ...row, ...values })
}

export function deleteAgent(agentId: string): void {
  const row = findRow(agentId)
  if (row.builtin) throw new HttpError(400, '内置 Agent 不能删除')
  db.delete(agents).where(eq(agents.id, agentId)).run()
}

/** 恢复内置 Agent 的默认提示词与工具；不改动自定义 Agent。 */
export function resetBuiltins(): AgentConfig[] {
  const timestamp = nowIso()
  for (const seed of BUILTINS) {
    ensureNameFree(seed.name, seed.id)
  }

  for (const seed of BUILTINS) {
    const existing = db.select().from(agents).where(eq(agents.id, seed.id)).get()
    if (existing) {
      db.update(agents)
        .set({
          name: seed.name,
          role: seed.role,
          color: seed.color,
          description: seed.description,
          systemPrompt: seed.system_prompt,
          tools: seed.tools,
          modelId: seed.model_id,
          builtin: true,
          updatedAt: timestamp,
        })
        .where(eq(agents.id, seed.id))
        .run()
      continue
    }

    db.insert(agents)
      .values({
        id: seed.id,
        name: seed.name,
        role: seed.role,
        color: seed.color,
        description: seed.description,
        systemPrompt: seed.system_prompt,
        tools: seed.tools,
        modelId: seed.model_id,
        builtin: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run()
  }
  return listAgents()
}
