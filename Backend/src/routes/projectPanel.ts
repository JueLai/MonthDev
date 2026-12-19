/** 项目控制面板数据：任务、脚本与项目规模。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import {
  createProjectScript,
  deleteProjectScript,
  listProjectScripts,
  updateProjectScript,
} from '../services/projectScripts.js'
import {
  ensureStatsConfig,
  getProjectStats,
} from '../services/projectStats.js'
import * as tasks from '../services/projectTasks.js'

const TaskCreateSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(4000).default(''),
  status: z.enum(tasks.TASK_STATUSES).optional(),
  priority: z.enum(tasks.TASK_PRIORITIES).optional(),
})

const TaskPatchSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(4000).optional(),
  status: z.enum(tasks.TASK_STATUSES).optional(),
  priority: z.enum(tasks.TASK_PRIORITIES).optional(),
})

const GenerateSchema = z.object({
  goal: z.string().min(1).max(2000),
  model_id: z.string().max(120).default(''),
})

const ScriptSchema = z.object({
  name: z.string().min(1).max(80),
  kind: z.enum(['file', 'custom']).default('custom'),
  path: z.string().max(500).default(''),
  command: z.string().max(2000).default(''),
})

export async function projectPanelRoutes(app: FastifyInstance): Promise<void> {
  app.get('/projects/:projectId/tasks', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return tasks.listTasks(projectId)
  })

  app.post('/projects/:projectId/tasks', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(TaskCreateSchema, request.body ?? {})
    return reply.code(201).send(tasks.createTask(projectId, body))
  })

  app.post('/projects/:projectId/tasks/generate', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(GenerateSchema, request.body ?? {})
    const created = await tasks.generateTasks(projectId, body.goal, body.model_id)
    return reply.code(201).send(created)
  })

  app.patch('/projects/:projectId/tasks/:taskId', async (request) => {
    const { projectId, taskId } = request.params as { projectId: string; taskId: string }
    const body = parseBody(TaskPatchSchema, request.body ?? {})
    return tasks.updateTask(projectId, taskId, body)
  })

  app.delete('/projects/:projectId/tasks/:taskId', async (request, reply) => {
    const { projectId, taskId } = request.params as { projectId: string; taskId: string }
    tasks.deleteTask(projectId, taskId)
    return reply.code(204).send()
  })

  app.get('/projects/:projectId/scripts', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return listProjectScripts(projectId)
  })

  app.post('/projects/:projectId/scripts', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(ScriptSchema, request.body ?? {})
    return reply.code(201).send(createProjectScript(projectId, body))
  })

  app.patch('/projects/:projectId/scripts/:scriptId', async (request) => {
    const { projectId, scriptId } = request.params as { projectId: string; scriptId: string }
    const body = parseBody(ScriptSchema, request.body ?? {})
    return updateProjectScript(projectId, scriptId, body)
  })

  app.delete('/projects/:projectId/scripts/:scriptId', async (request) => {
    const { projectId, scriptId } = request.params as { projectId: string; scriptId: string }
    return deleteProjectScript(projectId, scriptId)
  })

  app.get('/projects/:projectId/stats', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const { refresh } = request.query as { refresh?: string }
    return getProjectStats(projectId, refresh === '1' || refresh === 'true')
  })

  app.post('/projects/:projectId/stats/config', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const result = ensureStatsConfig(projectId)
    return reply.code(result.created ? 201 : 200).send(result)
  })
}
