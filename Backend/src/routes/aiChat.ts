/** 代码页 AI 助手接口：模型接入、会话持久化、流式对话、工具审批。 */

import { readFile } from 'node:fs/promises'

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { HttpError } from '../lib/errors.js'
import { beginSse } from '../lib/sse.js'
import { parseBody } from '../lib/validate.js'
import * as aiModels from '../services/aiModels.js'
import * as chatService from '../services/agents/chat.js'
import * as chatSessions from '../services/agents/chatSessions.js'
import type { Dict } from '../services/agents/types.js'

const AdvancedSchema = z.object({
  temperature: z.number().min(0).max(2).nullable().optional(),
  top_p: z.number().min(0).max(1).nullable().optional(),
  max_tokens: z.number().int().min(1).max(200_000).nullable().optional(),
  context_window: z.number().int().min(1000).max(2_000_000).nullable().optional(),
  thinking: z.enum(['', 'enabled', 'disabled']).optional(),
  reasoning_effort: z.enum(['', 'high', 'max']).optional(),
})

const ModelSchema = AdvancedSchema.extend({
  name: z.string().min(1).max(120),
  base_url: z.string().max(500).default(''),
  model: z.string().min(1).max(120),
  api_key: z.string().max(4000).default(''),
})

const ModelPatchSchema = AdvancedSchema.extend({
  name: z.string().min(1).max(120).optional(),
  base_url: z.string().max(500).optional(),
  model: z.string().min(1).max(120).optional(),
  api_key: z.string().max(4000).optional(),
})

const ModelTestSchema = z.object({
  base_url: z.string().max(500).default(''),
  model: z.string().max(120).default(''),
  api_key: z.string().max(4000).default(''),
  model_id: z.string().max(120).default(''),
})

const ApprovalSchema = z.object({ approved: z.boolean() })

const ImageSchema = z.string().max(8_000_000)

const ChatSchema = z.object({
  message: z.string(),
  images: z.array(ImageSchema).max(6).default([]),
  mode: z.enum(['agent', 'chat']).default('agent'),
  approval_mode: z.enum(['auto', 'ask']).default('ask'),
  model_id: z.string().default(''),
  session_id: z.string().max(64).default(''),
})

const SessionCreateSchema = z.object({
  title: z.string().max(120).optional(),
  model_id: z.string().max(120).optional(),
  mode: z.enum(['agent', 'chat']).optional(),
  approval_mode: z.enum(['auto', 'ask']).optional(),
})

const SessionPatchSchema = z.object({
  title: z.string().min(1).max(120),
})

const SessionForkSchema = z.object({
  message_id: z.string().max(64).optional(),
})

const RetrySchema = z.object({
  session_id: z.string().min(1).max(64),
  message_id: z.string().min(1).max(64),
  model_id: z.string().default(''),
  mode: z.enum(['agent', 'chat']).default('agent'),
  approval_mode: z.enum(['auto', 'ask']).default('ask'),
})

/** 把流式事件帧写入 SSE 响应。 */
async function pipeSse(
  reply: { raw: import('node:http').ServerResponse },
  frames: AsyncGenerator<string>
): Promise<void> {
  const raw = reply.raw
  try {
    for await (const frame of frames) {
      if (raw.writableEnded) break
      raw.write(frame)
    }
  } finally {
    if (!raw.writableEnded) raw.end()
  }
}

export async function aiChatRoutes(app: FastifyInstance): Promise<void> {
  app.get('/ai/models', async () => aiModels.listModels())

  app.post('/ai/models', async (request, reply) => {
    const body = parseBody(ModelSchema, request.body ?? {})
    const model = aiModels.createModel(body.name, body.base_url, body.model, body.api_key, {
      temperature: body.temperature,
      top_p: body.top_p,
      max_tokens: body.max_tokens,
      context_window: body.context_window,
      thinking: body.thinking,
      reasoning_effort: body.reasoning_effort,
    })
    return reply.code(201).send(model)
  })

  app.patch('/ai/models/:modelId', async (request) => {
    const { modelId } = request.params as { modelId: string }
    const body = parseBody(ModelPatchSchema, request.body ?? {})
    return aiModels.updateModel(modelId, body)
  })

  app.post('/ai/models/test', async (request) => {
    const body = parseBody(ModelTestSchema, request.body ?? {})
    return aiModels.testConnection({
      baseUrl: body.base_url,
      model: body.model,
      apiKey: body.api_key,
      modelId: body.model_id || undefined,
    })
  })

  app.delete('/ai/models/:modelId', async (request, reply) => {
    const { modelId } = request.params as { modelId: string }
    aiModels.deleteModel(modelId)
    return reply.code(204).send()
  })

  app.get('/projects/:projectId/chat/sessions', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return chatSessions.listSessions(projectId)
  })

  app.post('/projects/:projectId/chat/sessions', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(SessionCreateSchema, request.body ?? {})
    return reply.code(201).send(chatSessions.createSession(projectId, body))
  })

  app.get('/chat/sessions/:sessionId', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    return chatSessions.getSessionDetail(sessionId)
  })

  app.patch('/chat/sessions/:sessionId', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    const body = parseBody(SessionPatchSchema, request.body ?? {})
    return chatSessions.renameSession(sessionId, body.title)
  })

  app.delete('/chat/sessions/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string }
    await chatSessions.deleteSession(sessionId)
    return reply.code(204).send()
  })

  app.post('/chat/sessions/:sessionId/fork', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string }
    const body = parseBody(SessionForkSchema, request.body ?? {})
    return reply.code(201).send(chatSessions.forkSession(sessionId, body.message_id ?? ''))
  })

  app.get('/chat/attachments/:sessionId/:file', async (request, reply) => {
    const { sessionId, file } = request.params as { sessionId: string; file: string }
    const target = chatSessions.attachmentPath(sessionId, file)
    if (!target) throw new HttpError(404, '附件不存在')
    let data: Buffer
    try {
      data = await readFile(target)
    } catch {
      throw new HttpError(404, '附件不存在')
    }
    return reply
      .type(chatSessions.attachmentMime(file))
      .header('Cache-Control', 'private, max-age=86400')
      .send(data)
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
    try {
      await pipeSse(reply, frames)
    } catch (error) {
      request.log.error(error)
    }
  })

  app.post('/projects/:projectId/chat/retry', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(RetrySchema, request.body ?? {})
    chatSessions.assertSessionProject(body.session_id, projectId)
    chatService.assertModelReady(body.model_id)
    chatService.assertSessionIdle(body.session_id)
    const target = chatSessions.prepareRetry(body.session_id, body.message_id)
    const payload: Dict = {
      message: target.message,
      images: target.images,
      mode: body.mode,
      approval_mode: body.approval_mode,
      model_id: body.model_id,
      session_id: body.session_id,
    }

    const controller = new AbortController()
    const frames = chatService.startStream(projectId, payload, controller.signal)
    beginSse(reply, controller)
    try {
      await pipeSse(reply, frames)
    } catch (error) {
      request.log.error(error)
    }
  })
}
