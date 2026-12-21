/** 项目级治理配置接口：读写 <project>/.monthdev/agent.json（可提交）与 agent.local.json（密钥）。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import * as agentConfig from '../services/agentConfig.js'

const ConnectionSchema = z
  .object({
    model: z.string().nullable().optional(),
    base_url: z.string().nullable().optional(),
    temperature: z.number().nullable().optional(),
    top_p: z.number().nullable().optional(),
    max_tokens: z.number().nullable().optional(),
    context_window: z.number().nullable().optional(),
    compact_ratio: z.number().nullable().optional(),
    compact_tokens: z.number().nullable().optional(),
    thinking: z.string().nullable().optional(),
    reasoning_effort: z.string().nullable().optional(),
  })
  .default({})

const SaveSchema = z.object({
  connection_id: z.string().max(200).default(''),
  connection_alias: z.string().max(200).default(''),
  connection: ConnectionSchema,
})

const SecretSchema = z.object({
  connection_id: z.string().min(1).max(200),
  api_key: z.string().max(500).default(''),
})

export async function projectAgentConfigRoutes(app: FastifyInstance): Promise<void> {
  app.get('/projects/:projectId/agent-config', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return agentConfig.describeAgentConfig(projectId)
  })

  // 只接受"被覆盖的字段"：连接字段缺键即等于删除该覆盖（回到继承）
  app.put('/projects/:projectId/agent-config', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(SaveSchema, request.body ?? {})
    agentConfig.writeProjectConfig(projectId, body)
    return agentConfig.describeAgentConfig(projectId)
  })

  app.delete('/projects/:projectId/agent-config', async (request) => {
    const { projectId } = request.params as { projectId: string }
    agentConfig.clearProjectConfig(projectId)
    return agentConfig.describeAgentConfig(projectId)
  })

  app.put('/projects/:projectId/agent-config/secret', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(SecretSchema, request.body ?? {})
    const result = await agentConfig.writeProjectSecret(projectId, body.connection_id, body.api_key)
    const detail = agentConfig.describeAgentConfig(projectId)
    const warnings = [...new Set([...result.warnings, ...((detail.warnings as string[]) ?? [])])]
    return { ...detail, warnings }
  })
}
