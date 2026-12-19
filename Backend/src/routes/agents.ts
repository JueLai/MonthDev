/** 统一 Agent 管理接口：列表、增删改、工具目录与调试预览。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import { buildAgentDebug } from '../services/agents/inspect.js'
import * as registry from '../services/agents/registry.js'
import { toolCatalog } from '../services/agents/tools.js'

const AgentCreateSchema = z.object({
  name: z.string().min(1).max(60),
  role: z.string().max(120).default(''),
  color: z.string().max(20).default('blue'),
  description: z.string().max(500).default(''),
  system_prompt: z.string().max(20000).default(''),
  tools: z.array(z.string()).default([]),
  model_id: z.string().max(120).default(''),
})

const AgentPatchSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  role: z.string().max(120).optional(),
  color: z.string().max(20).optional(),
  description: z.string().max(500).optional(),
  system_prompt: z.string().max(20000).optional(),
  tools: z.array(z.string()).optional(),
  model_id: z.string().max(120).optional(),
})

const DebugSchema = z.object({
  project_id: z.string().default(''),
  task: z.record(z.string(), z.unknown()).default({}),
})

export async function agentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/agents', async () => registry.listAgents())

  app.get('/agents/tools', async () => toolCatalog())

  app.post('/agents', async (request, reply) => {
    const body = parseBody(AgentCreateSchema, request.body ?? {})
    const agent = registry.createAgent(body)
    return reply.code(201).send(agent)
  })

  app.post('/agents/reset', async () => registry.resetBuiltins())

  app.patch('/agents/:agentId', async (request) => {
    const { agentId } = request.params as { agentId: string }
    const body = parseBody(AgentPatchSchema, request.body ?? {})
    return registry.updateAgent(agentId, body)
  })

  app.delete('/agents/:agentId', async (request, reply) => {
    const { agentId } = request.params as { agentId: string }
    registry.deleteAgent(agentId)
    return reply.code(204).send()
  })

  app.post('/agents/:agentId/debug', async (request) => {
    const { agentId } = request.params as { agentId: string }
    const body = parseBody(DebugSchema, request.body ?? {})
    return buildAgentDebug(registry.getAgent(agentId), body)
  })
}
