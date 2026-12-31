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
import * as chatDrafts from '../services/agents/chatDrafts.js'
import { removeTurnCheckpoints } from '../services/agents/checkpoints.js'
import { normalizeChatScope } from '../services/agents/scopes.js'
import { previewRewind, rewindSession } from '../services/agents/rewind.js'
import type { Dict } from '../services/agents/types.js'
import { projectPath } from '../services/projects.js'
import { listBuiltinCommands } from '../services/commands/builtin.js'
import { listSkills, toSkillSummary } from '../services/skills/loader.js'

const AdvancedSchema = z.object({
  temperature: z.number().min(0).max(2).nullable().optional(),
  top_p: z.number().min(0).max(1).nullable().optional(),
  max_tokens: z.number().int().min(1).max(200_000).nullable().optional(),
  context_window: z.number().int().min(1000).max(2_000_000).nullable().optional(),
  compact_ratio: z.number().min(0.3).max(0.95).nullable().optional(),
  compact_tokens: z.number().int().min(1000).max(2_000_000).nullable().optional(),
  thinking: z.enum(['', 'enabled', 'disabled']).optional(),
  reasoning_effort: z.enum(['', 'low', 'medium', 'high', 'max']).optional(),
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

const ModelEnabledSchema = z.object({
  enabled: z.boolean(),
})

const ApprovalSchema = z.object({ approved: z.boolean() })
const TurnApprovalSchema = z.object({ approval_mode: z.enum(['auto', 'ask']) })

const QuestionAnswersSchema = z.object({
  answers: z.array(z.array(z.string().max(2000)).max(10)).max(8).default([]),
  canceled: z.boolean().default(false),
})

const ImageSchema = z.string().max(8_000_000)

const ReferenceSchema = z.object({
  type: z.enum(['file', 'selection']),
  path: z.string().min(1).max(500),
  start_line: z.number().int().min(1).optional(),
  end_line: z.number().int().min(1).optional(),
  content: z.string().max(20_000).optional(),
})

const ScopeSchema = z.enum(['code', 'docs', 'apitest'])

const ChatSchema = z.object({
  message: z.string(),
  images: z.array(ImageSchema).max(6).default([]),
  references: z.array(ReferenceSchema).max(20).default([]),
  mode: z.enum(['agent', 'chat']).default('agent'),
  approval_mode: z.enum(['auto', 'ask']).default('ask'),
  /** 发起页：code = 代码页（July），docs = 文档页（四月），apitest = 接口测试页（八月） */
  scope: ScopeSchema.default('code'),
  model_id: z.string().default(''),
  session_id: z.string().max(64).default(''),
  skill_id: z.string().max(200).default(''),
  active_file: z.string().max(500).default(''),
  edit_message_id: z.string().max(64).default(''),
})

const RewindSchema = z.object({
  message_id: z.string().min(1).max(64),
  restore_code: z.boolean().default(true),
})

const SessionCreateSchema = z.object({
  title: z.string().max(120).optional(),
  model_id: z.string().max(120).optional(),
  mode: z.enum(['agent', 'chat']).optional(),
  approval_mode: z.enum(['auto', 'ask']).optional(),
  scope: ScopeSchema.optional(),
})

const SessionPatchSchema = z.object({
  title: z.string().min(1).max(120),
})

const SessionPinSchema = z.object({
  pinned: z.boolean(),
})

const SessionForkSchema = z.object({
  message_id: z.string().max(64).optional(),
})

const DraftSkillSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  slash: z.string().max(100).optional(),
  active_file: z.string().max(500).optional(),
})

/** 输入框草稿：images 不传表示图片未变（沿用服务端已有附件） */
const DraftSchema = z.object({
  session_id: z.string().max(64).default(''),
  scope: ScopeSchema.default('code'),
  content: z.string().max(200_000).default(''),
  references: z.array(ReferenceSchema).max(20).default([]),
  skill: DraftSkillSchema.nullable().optional(),
  images: z.array(ImageSchema).max(6).optional(),
})

const SessionCompactSchema = z.object({
  model_id: z.string().max(120).default(''),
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
      compact_ratio: body.compact_ratio,
      compact_tokens: body.compact_tokens,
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
    try {
      const result = await aiModels.testConnection({
        baseUrl: body.base_url,
        model: body.model,
        apiKey: body.api_key,
        modelId: body.model_id || undefined,
      })
      if (body.model_id) aiModels.recordModelCheck(body.model_id, '')
      return result
    } catch (error) {
      if (body.model_id) {
        aiModels.recordModelCheck(body.model_id, error instanceof Error ? error.message : '连接测试失败')
      }
      throw error
    }
  })

  app.post('/ai/models/:modelId/default', async (request) => {
    const { modelId } = request.params as { modelId: string }
    return aiModels.setDefaultModel(modelId)
  })

  app.put('/ai/models/:modelId/enabled', async (request) => {
    const { modelId } = request.params as { modelId: string }
    const body = parseBody(ModelEnabledSchema, request.body ?? {})
    return aiModels.setModelEnabled(modelId, body.enabled)
  })

  app.delete('/ai/models/:modelId', async (request, reply) => {
    const { modelId } = request.params as { modelId: string }
    aiModels.deleteModel(modelId)
    return reply.code(204).send()
  })

  // 内置指令注册表：宿主自己执行的固定动作（不请求模型），与技能分开
  app.get('/chat/commands', async () => listBuiltinCommands())

  app.get('/projects/:projectId/skills', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return listSkills(projectPath(projectId)).map(toSkillSummary)
  })

  app.get('/projects/:projectId/chat/sessions', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as { scope?: string }
    return chatSessions.listSessions(projectId, normalizeChatScope(query?.scope))
  })

  app.post('/projects/:projectId/chat/sessions', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(SessionCreateSchema, request.body ?? {})
    return reply.code(201).send(chatSessions.createSession(projectId, body))
  })

  // 输入框草稿：按会话持久化文本、引用、技能与图片（session_id 为空表示未落库的新对话）
  app.get('/projects/:projectId/chat/draft', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as { session_id?: string; scope?: string }
    return chatDrafts.getDraft(
      projectId,
      String(query?.session_id ?? ''),
      normalizeChatScope(query?.scope)
    )
  })

  app.put('/projects/:projectId/chat/draft', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(DraftSchema, request.body ?? {})
    return chatDrafts.saveDraft(projectId, body)
  })

  app.delete('/projects/:projectId/chat/draft', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as { session_id?: string; scope?: string }
    chatDrafts.clearDraft(
      projectId,
      String(query?.session_id ?? ''),
      normalizeChatScope(query?.scope)
    )
    return reply.code(204).send()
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

  app.patch('/chat/sessions/:sessionId/pinned', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    const body = parseBody(SessionPinSchema, request.body ?? {})
    return chatSessions.setSessionPinned(sessionId, body.pinned)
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

  app.post('/chat/sessions/:sessionId/compact', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    const body = parseBody(SessionCompactSchema, request.body ?? {})
    return chatService.compactSession(sessionId, body.model_id)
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

  app.get('/chat/sessions/:sessionId/rewind-preview', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    const query = request.query as { message_id?: string }
    const messageId = String(query?.message_id ?? '').trim()
    if (!messageId) throw new HttpError(400, '缺少 message_id')
    return previewRewind(sessionId, messageId)
  })

  app.post('/chat/sessions/:sessionId/rewind', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    const body = parseBody(RewindSchema, request.body ?? {})
    return rewindSession(sessionId, body.message_id, body.restore_code)
  })

  app.post('/chat/approvals/:approvalId', async (request, reply) => {
    const { approvalId } = request.params as { approvalId: string }
    const body = parseBody(ApprovalSchema, request.body ?? {})
    chatService.resolveApproval(approvalId, body.approved)
    return reply.code(204).send()
  })

  app.post('/chat/questions/:questionId', async (request, reply) => {
    const { questionId } = request.params as { questionId: string }
    const body = parseBody(QuestionAnswersSchema, request.body ?? {})
    chatService.resolveQuestion(questionId, body.answers, body.canceled)
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/chat/stream', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const payload = parseBody(ChatSchema, request.body ?? {}) as Dict

    // 校验在写出 SSE 头之前完成，失败时仍返回普通 JSON 错误
    const { turn_id: turnId } = chatService.startTurn(projectId, payload)
    const frames = chatService.subscribeTurn(turnId)

    beginSse(reply)
    try {
      await pipeSse(reply, frames)
    } catch (error) {
      request.log.error(error)
    }
  })

  /** 会话当前是否有正在进行的回答，供前端判断是否续接；last_message_* 用于发现本地落后。 */
  app.get('/chat/sessions/:sessionId/live', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    const last = chatSessions.lastMessageState(sessionId)
    return {
      ...chatService.liveTurn(sessionId),
      last_message_id: last.id,
      last_message_status: last.status,
    }
  })

  /** 续接一轮仍在进行的回答：从头发送回全部事件，再实时跟随到结束。 */
  app.get('/chat/turns/:turnId/stream', async (request, reply) => {
    const { turnId } = request.params as { turnId: string }
    if (!chatService.turnExists(turnId)) throw new HttpError(404, '该回答已结束')
    const frames = chatService.subscribeTurn(turnId)
    beginSse(reply)
    try {
      await pipeSse(reply, frames)
    } catch (error) {
      request.log.error(error)
    }
  })

  /** 主动停止会话当前正在进行的回答（不再依赖前端断开连接）。 */
  app.post('/chat/sessions/:sessionId/stop', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string }
    chatService.stopTurn(sessionId)
    return reply.code(204).send()
  })

  /** 运行中切换本轮审批方式：等待审批时也能改成自动审批，后续工具调用立即生效。 */
  app.post('/chat/sessions/:sessionId/approval-mode', async (request) => {
    const { sessionId } = request.params as { sessionId: string }
    const body = parseBody(TurnApprovalSchema, request.body ?? {})
    return { approval_mode: chatService.setTurnApprovalMode(sessionId, body.approval_mode) }
  })

  app.post('/projects/:projectId/chat/retry', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(RetrySchema, request.body ?? {})
    chatSessions.assertSessionProject(body.session_id, projectId)
    chatService.assertModelReady(body.model_id, projectId)
    chatService.assertSessionIdle(body.session_id)
    const target = chatSessions.getRetryTarget(body.session_id, body.message_id)
    const payload: Dict = {
      message: target.message,
      images: target.images,
      references: target.references,
      mode: body.mode,
      approval_mode: body.approval_mode,
      model_id: body.model_id,
      session_id: body.session_id,
      skill_id: target.skill?.id ?? '',
      active_file: target.skill?.active_file ?? '',
    }

    // 先通过流创建的全部校验，再截断旧消息，避免重试启动失败时丢失原对话
    const { turn_id: turnId } = chatService.startTurn(projectId, payload, {
      beforeRun: () => {
        const removedTurns = chatSessions.listUserMessageIdsFrom(body.session_id, target.userSeq)
        chatSessions.truncateFromUserMessage(body.session_id, target.userSeq)
        removeTurnCheckpoints(body.session_id, removedTurns)
      },
    })
    const frames = chatService.subscribeTurn(turnId)
    beginSse(reply)
    try {
      await pipeSse(reply, frames)
    } catch (error) {
      request.log.error(error)
    }
  })
}
