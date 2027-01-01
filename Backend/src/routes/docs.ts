import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { HttpError } from '../lib/errors.js'
import { parseBody } from '../lib/validate.js'
import * as service from '../services/docs.js'

const RepoSchema = z.object({ repo: z.string().default('') })
const CreateLibrarySchema = z.object({ name: z.string().min(1) })

export async function docRoutes(app: FastifyInstance): Promise<void> {
  app.get('/projects/:projectId/docs/tree', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return service.buildDocsTree(projectId)
  })

  app.post('/projects/:projectId/docs/init', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(RepoSchema, request.body ?? {})
    return service.initDocs(projectId, body.repo)
  })

  app.post('/projects/:projectId/docs/migrate', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(RepoSchema, request.body ?? {})
    return service.migrateDocs(projectId, body.repo)
  })

  app.post('/projects/:projectId/docs/library', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(CreateLibrarySchema, request.body)
    const result = await service.createLibrary(projectId, body.name)
    return reply.code(201).send(result)
  })

  app.post('/projects/:projectId/docs/assets', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const { repo = '' } = request.query as { repo?: string }

    const file = await request.file()
    if (!file) throw new HttpError(400, '缺少上传文件')

    const buffer = await file.toBuffer()
    const result = await service.saveAsset(projectId, repo, file.filename, buffer)
    return reply.code(201).send(result)
  })
}
