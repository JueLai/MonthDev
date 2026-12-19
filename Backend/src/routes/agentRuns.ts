/** Agent 运行接口：启动、事件流、追加指令、停止。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { HttpError } from '../lib/errors.js'
import { beginSse } from '../lib/sse.js'
import { parseBody } from '../lib/validate.js'
import * as store from '../services/agents/store.js'
import { getRuntime } from '../services/agents/runtime.js'
import type { Dict } from '../services/agents/types.js'

const AgentSchema = z.object({
  name: z.string().default(''),
  role: z.string().default(''),
  color: z.string().default('blue'),
})

const StartSchema = z.object({
  task_id: z.string(),
  agent_id: z.string().default(''),
  agent: AgentSchema.default({ name: '', role: '', color: 'blue' }),
  task: z.record(z.string(), z.unknown()).default({}),
})

const MessageSchema = z.object({ text: z.string() })

function requireRun(projectId: string, runId: string): Dict {
  const run = store.getRun(runId)
  if (!run || run.project_id !== projectId) throw new HttpError(404, '运行不存在')
  return run
}

export async function agentRunRoutes(app: FastifyInstance): Promise<void> {
  app.post('/projects/:projectId/agent-runs', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(StartSchema, request.body ?? {})
    const run = await getRuntime().start(projectId, body as Dict)
    return reply.code(201).send(run)
  })

  app.get('/projects/:projectId/agent-runs', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as { task_id?: string; limit?: string }
    const limit = Number.parseInt(String(query.limit ?? '20'), 10)
    return store.listRuns(
      projectId,
      query.task_id ?? null,
      Number.isFinite(limit) ? limit : 20
    )
  })

  app.get('/projects/:projectId/agent-runs/:runId', async (request) => {
    const { projectId, runId } = request.params as { projectId: string; runId: string }
    const run = requireRun(projectId, runId)
    return { run, steps: store.listSteps(runId) }
  })

  app.get('/projects/:projectId/agent-runs/:runId/events', async (request, reply) => {
    const { projectId, runId } = request.params as { projectId: string; runId: string }
    requireRun(projectId, runId)

    const header = request.headers['last-event-id']
    const parsed = Number.parseInt(String(header ?? '0'), 10)
    const after = Number.isFinite(parsed) ? Math.max(0, parsed) : 0

    const controller = beginSse(reply)
    const raw = reply.raw
    try {
      for await (const frame of getRuntime().stream(runId, after, controller.signal)) {
        if (raw.writableEnded) break
        raw.write(frame)
      }
    } catch (error) {
      request.log.error(error)
    } finally {
      if (!raw.writableEnded) raw.end()
    }
  })

  app.post('/projects/:projectId/agent-runs/:runId/messages', async (request, reply) => {
    const { projectId, runId } = request.params as { projectId: string; runId: string }
    requireRun(projectId, runId)
    const body = parseBody(MessageSchema, request.body ?? {})
    getRuntime().addMessage(runId, body.text)
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/agent-runs/:runId/stop', async (request, reply) => {
    const { projectId, runId } = request.params as { projectId: string; runId: string }
    requireRun(projectId, runId)
    getRuntime().stop(runId)
    return reply.code(204).send()
  })
}
