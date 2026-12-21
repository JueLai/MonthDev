/** 项目任务：手动维护与 AI 生成。 */

import { randomUUID } from 'node:crypto'

import { and, asc, eq } from 'drizzle-orm'

import { db } from '../db/client.js'
import { projectTasks } from '../db/schema.js'
import { HttpError } from '../lib/errors.js'
import { resolveAgentConfig } from './agentConfig.js'
import { OpenAICompatibleProvider } from './agents/providers.js'
import { getProject } from './projects.js'

type TaskRow = typeof projectTasks.$inferSelect

export const TASK_STATUSES = ['todo', 'doing', 'done'] as const
export const TASK_PRIORITIES = ['high', 'medium', 'low'] as const

export type TaskStatus = (typeof TASK_STATUSES)[number]
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

export interface ProjectTask {
  id: string
  project_id: string
  title: string
  description: string
  status: TaskStatus
  priority: TaskPriority
  source: 'manual' | 'ai'
  created_at: string
  updated_at: string
}

export interface TaskInput {
  title: string
  description?: string
  status?: string
  priority?: string
  source?: string
}

export interface TaskPatch {
  title?: string
  description?: string
  status?: string
  priority?: string
}

function nowIso(): string {
  return new Date().toISOString()
}

function normalizeStatus(value: string | undefined, fallback: TaskStatus = 'todo'): TaskStatus {
  return (TASK_STATUSES as readonly string[]).includes(value ?? '')
    ? (value as TaskStatus)
    : fallback
}

function normalizePriority(
  value: string | undefined,
  fallback: TaskPriority = 'medium'
): TaskPriority {
  return (TASK_PRIORITIES as readonly string[]).includes(value ?? '')
    ? (value as TaskPriority)
    : fallback
}

function toDict(row: TaskRow): ProjectTask {
  return {
    id: row.id,
    project_id: row.projectId,
    title: row.title,
    description: row.description,
    status: normalizeStatus(row.status),
    priority: normalizePriority(row.priority),
    source: row.source === 'ai' ? 'ai' : 'manual',
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

function findRow(projectId: string, taskId: string): TaskRow {
  const row = db
    .select()
    .from(projectTasks)
    .where(and(eq(projectTasks.id, taskId), eq(projectTasks.projectId, projectId)))
    .get()
  if (!row) throw new HttpError(404, '任务不存在')
  return row
}

export function getTask(projectId: string, taskId: string): ProjectTask {
  getProject(projectId)
  return toDict(findRow(projectId, taskId))
}

export function listTasks(projectId: string): ProjectTask[] {
  getProject(projectId)
  return db
    .select()
    .from(projectTasks)
    .where(eq(projectTasks.projectId, projectId))
    .orderBy(asc(projectTasks.createdAt))
    .all()
    .map(toDict)
}

export function createTask(projectId: string, input: TaskInput): ProjectTask {
  getProject(projectId)
  const title = input.title.trim()
  if (!title) throw new HttpError(400, '请填写任务标题')
  if (title.length > 200) throw new HttpError(400, '任务标题过长')

  const timestamp = nowIso()
  const row: TaskRow = {
    id: randomUUID().replace(/-/g, ''),
    projectId,
    title,
    description: (input.description ?? '').trim().slice(0, 4000),
    status: normalizeStatus(input.status),
    priority: normalizePriority(input.priority),
    source: input.source === 'ai' ? 'ai' : 'manual',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(projectTasks).values(row).run()
  return toDict(row)
}

export function updateTask(projectId: string, taskId: string, patch: TaskPatch): ProjectTask {
  const row = findRow(projectId, taskId)
  const values: Partial<TaskRow> = { updatedAt: nowIso() }

  if (patch.title !== undefined) {
    const title = patch.title.trim()
    if (!title) throw new HttpError(400, '请填写任务标题')
    values.title = title.slice(0, 200)
  }
  if (patch.description !== undefined) {
    values.description = patch.description.trim().slice(0, 4000)
  }
  if (patch.status !== undefined) values.status = normalizeStatus(patch.status, row.status as TaskStatus)
  if (patch.priority !== undefined) {
    values.priority = normalizePriority(patch.priority, row.priority as TaskPriority)
  }

  db.update(projectTasks)
    .set(values)
    .where(and(eq(projectTasks.id, taskId), eq(projectTasks.projectId, projectId)))
    .run()
  return toDict({ ...row, ...values })
}

export function deleteTask(projectId: string, taskId: string): void {
  findRow(projectId, taskId)
  db.delete(projectTasks)
    .where(and(eq(projectTasks.id, taskId), eq(projectTasks.projectId, projectId)))
    .run()
}

interface DraftTask {
  title: string
  description: string
  priority: TaskPriority
}

function parseDraftTasks(content: string): DraftTask[] {
  let text = content.trim()
  if (!text) throw new HttpError(502, '模型没有返回任务内容')

  text = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start >= 0 && end > start) text = text.slice(start, end + 1)

  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new HttpError(502, '模型返回的任务不是合法 JSON')
  }
  if (!Array.isArray(value)) throw new HttpError(502, '模型返回的任务格式不正确')

  const drafts: DraftTask[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const entry = item as Record<string, unknown>
    const title = String(entry.title ?? '').trim()
    if (!title) continue
    drafts.push({
      title: title.slice(0, 200),
      description: String(entry.description ?? '').trim().slice(0, 2000),
      priority: normalizePriority(String(entry.priority ?? '')),
    })
    if (drafts.length >= 8) break
  }
  if (drafts.length === 0) throw new HttpError(502, '模型没有生成有效任务')
  return drafts
}

/** 调用已接入模型，把一句目标拆成任务并写入项目。 */
export async function generateTasks(
  projectId: string,
  goal: string,
  modelId = ''
): Promise<ProjectTask[]> {
  const project = getProject(projectId)
  const text = goal.trim()
  if (!text) throw new HttpError(400, '请填写任务目标')

  const model = resolveAgentConfig(projectId, { modelId }).model
  if (!model.model || !model.api_key) {
    throw new HttpError(400, '还没有接入模型，请先在模型菜单中接入模型')
  }

  const existing = listTasks(projectId)
    .filter((task) => task.status !== 'done')
    .slice(-20)
    .map((task) => `- ${task.title}`)
    .join('\n')

  const provider = new OpenAICompatibleProvider([], model)
  const result = await provider.complete([
    {
      role: 'system',
      content:
        '你是项目任务规划助手。把用户目标拆成 3-6 条可执行任务，每条任务要有明确动作和可验证结果。' +
        '只输出 JSON 数组，不要输出解释。每项格式：' +
        '{"title":"任务标题","description":"一句话说明","priority":"high|medium|low"}。用中文。',
    },
    {
      role: 'user',
      content: `项目：${project.name}\n项目描述：${project.description || '无'}\n已有未完成任务：\n${
        existing || '无'
      }\n目标：${text}`,
    },
  ])

  const drafts = parseDraftTasks(result.content)
  return drafts.map((draft) =>
    createTask(projectId, {
      title: draft.title,
      description: draft.description,
      priority: draft.priority,
      status: 'todo',
      source: 'ai',
    })
  )
}
