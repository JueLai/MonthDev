import { createReadStream, statSync } from 'node:fs'

import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { guessMimeType } from '../lib/mime.js'
import { parseBody } from '../lib/validate.js'
import { readRaw } from '../services/docs.js'
import * as service from '../services/files.js'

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
