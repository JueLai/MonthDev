import { createReadStream, statSync } from 'node:fs'

import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { settings } from '../config.js'
import { HttpError } from '../lib/errors.js'
import { guessMimeType } from '../lib/mime.js'
import { beginSse } from '../lib/sse.js'
import { parseBody } from '../lib/validate.js'
import { readRaw } from '../services/docs.js'
import * as service from '../services/files.js'
import { subscribeTreeChanges } from '../services/treeWatcher.js'

const TREE_WATCH_HEARTBEAT_MS = 25_000

const WriteFileSchema = z.object({ path: z.string(), content: z.string() })
const CreateEntrySchema = z.object({
  parent: z.string().default(''),
  name: z.string().min(1),
  type: z.enum(['file', 'directory']),
})
const RenameEntrySchema = z.object({ path: z.string(), name: z.string().min(1) })
// source / target 允许空字符串：空字符串表示项目根目录
const TransferSchema = z.object({
  source: z.string(),
  target: z.string(),
  mode: z.enum(['copy', 'move']),
})
const RevealSchema = z.object({ path: z.string().default('') })

function sendFile(
  reply: FastifyReply,
  target: string,
  headers: Record<string, string>
): unknown {
  const size = statSync(target).size
  reply.type(headers['content-type'] ?? guessMimeType(target))
  reply.header('content-length', String(size))
  for (const [key, value] of Object.entries(headers)) {
    if (key !== 'content-type') reply.header(key, value)
  }
  return reply.send(createReadStream(target))
}

export async function fileRoutes(app: FastifyInstance): Promise<void> {
  app.get('/projects/:projectId/tree', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return service.buildTree(projectId)
  })

  /** 目录结构变化推送：AI、终端等任何来源新增/删除/重命名文件后通知前端刷新文件树。 */
  app.get('/projects/:projectId/tree/watch', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }

    function writeEvent(payload: unknown): void {
      if (reply.raw.writableEnded) return
      reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`)
    }

    // 先订阅以校验项目目录存在，失败时仍返回普通 JSON 错误
    const unsubscribe = subscribeTreeChanges(projectId, (change) => {
      if (change.structure) writeEvent({ type: 'tree-changed' })
      if (change.paths.length) writeEvent({ type: 'files-changed', paths: change.paths })
    })
    const controller = beginSse(reply)
    const heartbeat = setInterval(() => {
      if (reply.raw.writableEnded) return
      reply.raw.write(': ping\n\n')
    }, TREE_WATCH_HEARTBEAT_MS)

    writeEvent({ type: 'connected' })

    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      clearInterval(heartbeat)
      unsubscribe()
    }
    controller.signal.addEventListener('abort', cleanup)
    reply.raw.on('close', cleanup)
  })

  app.get('/projects/:projectId/file', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const { path: relative = '' } = request.query as { path?: string }
    return service.readFile(projectId, relative)
  })

  app.get('/projects/:projectId/raw', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const { path: relative = '' } = request.query as { path?: string }
    const { target, mediaType } = readRaw(projectId, relative)
    return sendFile(reply, target, {
      'content-type': mediaType,
      'X-Content-Type-Options': 'nosniff',
    })
  })

  app.get('/projects/:projectId/preview/*', async (request, reply) => {
    const { projectId } = request.params as { projectId: string; '*': string }
    const relative = (request.params as { '*': string })['*'] ?? ''
    const target = service.previewPath(projectId, relative)
    return sendFile(reply, target, {
      'content-type': guessMimeType(target),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
  })

  app.put('/projects/:projectId/file', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(WriteFileSchema, request.body)
    return service.writeFile(projectId, body.path, body.content)
  })

  app.post('/projects/:projectId/entry', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(CreateEntrySchema, request.body)
    const result = await service.createEntry(projectId, body.parent, body.name, body.type)
    return reply.code(201).send(result)
  })

  app.patch('/projects/:projectId/entry', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(RenameEntrySchema, request.body)
    return service.renameEntry(projectId, body.path, body.name)
  })

  app.delete('/projects/:projectId/entry', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const { path: relative = '' } = request.query as { path?: string }
    await service.deleteEntry(projectId, relative)
    return reply.code(204).send()
  })

  /** 拖入文件树上传：把系统里的文件复制到指定目录（?dir= 为目标目录，空为项目根）。 */
  app.post('/projects/:projectId/upload', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const { dir = '' } = request.query as { dir?: string }

    // 单文件上限单独放给上传接口，比全局的图片资源上限大；超限时自己拦，给出中文提示
    const file = await request.file({
      limits: { fileSize: settings.maxUploadSize, files: 1 },
      throwFileSizeLimit: false,
    })
    if (!file) throw new HttpError(400, '缺少上传文件')

    const buffer = await file.toBuffer()
    if (file.file.truncated) {
      throw new HttpError(
        413,
        `文件超过 ${Math.floor(settings.maxUploadSize / (1024 * 1024))} MB，暂不支持上传`
      )
    }

    const result = await service.uploadFile(projectId, dir, file.filename, buffer)
    return reply.code(201).send(result)
  })

  app.post('/projects/:projectId/transfer', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(TransferSchema, request.body)
    return service.transferEntry(projectId, body.source, body.target, body.mode)
  })

  app.post('/projects/:projectId/reveal', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(RevealSchema, request.body ?? {})
    service.revealInExplorer(projectId, body.path)
    return { ok: true }
  })
}
