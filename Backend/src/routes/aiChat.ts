/** 代码页 AI 助手接口：模型接入、流式对话、工具审批。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { beginSse } from '../lib/sse.js'
import { parseBody } from '../lib/validate.js'
import * as aiModels from '../services/aiModels.js'
import * as chatService from '../services/agents/chat.js'
import type { Dict } from '../services/agents/types.js'

const ModelSchema = z.object({
  name: z.string().min(1).max(120),
  base_url: z.string().max(500).default(''),
  model: z.string().min(1).max(120),
  api_key: z.string().max(4000).default(''),
})

const ApprovalSchema = z.object({ approved: z.boolean() })

const ChatSchema = z.object({
  message: z.string(),
  mode: z.enum(['agent', 'chat']).default('agent'),
  approval_mode: z.enum(['auto', 'ask']).default('ask'),
  model_id: z.string().default(''),
  chat_id: z.string().default(''),
  history: z
    .array(z.object({ role: z.string(), content: z.string().default('') }))
    .default([]),
})

export async function aiChatRoutes(app: FastifyInstance): Promise<void> {
  app.get('/ai/models', async () => aiModels.listModels())

  app.post('/ai/models', async (request, reply) => {
    const body = parseBody(ModelSchema, request.body ?? {})
    const model = aiModels.createModel(body.name, body.base_url, body.model, body.api_key)
    return reply.code(201).send(model)
  })

  app.delete('/ai/models/:modelId', async (request, reply) => {
    const { modelId } = request.params as { modelId: string }
    aiModels.deleteModel(modelId)
    return reply.code(204).send()
  })

  app.post('/chat/approvals/:approvalId', async (request, reply) => {
    const { approvalId } = request.params as { approvalId: string }
    const body = parseBody(ApprovalSchema, request.body ?? {})
    chatService.resolveApproval(approvalId, body.approved)
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/chat/stream', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const payload = parseBody(ChatSchema, request.body ?? {}) as Dict

    // 校验在写出 SSE 头之前完成，失败时仍返回普通 JSON 错误
    const controller = new AbortController()
    const frames = chatService.startStream(projectId, payload, controller.signal)

    beginSse(reply, controller)
    const raw = reply.raw
    try {
      for await (const frame of frames) {
        if (raw.writableEnded) break
        raw.write(frame)
      }
    } catch (error) {
      request.log.error(error)
    } finally {
      if (!raw.writableEnded) raw.end()
    }
  })
}
