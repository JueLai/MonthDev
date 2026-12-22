/** 统一 Agent 治理接口：内置主 Agent、子代理与自定义 Agent 的列表、增删改、重置与调试预览。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import { buildAgentDebug } from '../services/agents/inspect.js'
import * as registry from '../services/agents/registry.js'
import { toolCatalog } from '../services/agents/tools.js'

const PermissionsSchema = z.object({
  readonly: z.boolean().default(false),
  write_paths: z.array(z.string().max(200)).max(20).default([]),
  commands: z.enum(['inherit', 'allow', 'deny']).default('inherit'),
  network: z.boolean().default(true),
})

const SharedFields = {
  role: z.string().max(120),
  color: z.string().max(20),
  description: z.string().max(500),
  system_prompt: z.string().max(50_000),
  tools: z.array(z.string()),
  model_id: z.string().max(120),
  enabled: z.boolean(),
  context_window: z.number().int().min(0).max(2_000_000),
  /** 单轮最大执行步数，0 = 继承全局默认 */
  max_steps: z.number().int().min(0).max(500),
  thinking: z.enum(['', 'enabled', 'disabled']),
  reasoning_effort: z.enum(['', 'low', 'medium', 'high', 'max']),
  permissions: PermissionsSchema,
}

const AgentCreateSchema = z.object({
  name: z.string().min(1).max(60),
  kind: z.enum(['subagent', 'custom']).default('custom'),
  role: SharedFields.role.default(''),
  color: SharedFields.color.default('blue'),
  description: SharedFields.description.default(''),
  system_prompt: SharedFields.system_prompt.default(''),
  tools: SharedFields.tools.default([]),
  model_id: SharedFields.model_id.default(''),
  enabled: SharedFields.enabled.default(true),
  context_window: SharedFields.context_window.default(0),
  max_steps: SharedFields.max_steps.default(0),
  thinking: SharedFields.thinking.default(''),
  reasoning_effort: SharedFields.reasoning_effort.default(''),
  permissions: PermissionsSchema.default({
    readonly: false,
    write_paths: [],
    commands: 'inherit',
    network: true,
  }),
})

const AgentPatchSchema = z.object({
  name: z.string().min(1).max(60).optional(),
  role: SharedFields.role.optional(),
  color: SharedFields.color.optional(),
  description: SharedFields.description.optional(),
  system_prompt: SharedFields.system_prompt.optional(),
  tools: SharedFields.tools.optional(),
  model_id: SharedFields.model_id.optional(),
  enabled: SharedFields.enabled.optional(),
  context_window: SharedFields.context_window.optional(),
  max_steps: SharedFields.max_steps.optional(),
  thinking: SharedFields.thinking.optional(),
  reasoning_effort: SharedFields.reasoning_effort.optional(),
  permissions: PermissionsSchema.optional(),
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

  // 单个内置 Agent 重置（主 Agent 与内置子代理），恢复内置默认的提示词、工具、权限与参数
  app.post('/agents/:agentId/reset', async (request) => {
    const { agentId } = request.params as { agentId: string }
    return registry.resetAgent(agentId)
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
