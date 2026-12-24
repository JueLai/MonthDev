import { createReadStream, statSync } from 'node:fs'

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { HttpError } from '../lib/errors.js'
import { parseBody } from '../lib/validate.js'
import * as service from '../services/projects.js'

const LocalImportSchema = z.object({
  path: z.string().min(1),
  /** 是否保留源目录的 .git（不传则保留） */
  keep_git: z.boolean().optional(),
})
const GitImportSchema = z.object({
  url: z.string().min(1),
  name: z.string().nullable().optional(),
})
const CreateProjectSchema = z.object({ name: z.string().min(1) })
const UpdateProjectSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
})

export async function projectRoutes(app: FastifyInstance): Promise<void> {
  app.get('/projects', async () => service.loadProjects())

  app.post('/projects', async (request, reply) => {
    const body = parseBody(CreateProjectSchema, request.body)
    const project = await service.createEmpty(body.name)
    return reply.code(201).send(project)
  })

  app.get('/projects/:projectId', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return service.getProject(projectId)
  })

  app.patch('/projects/:projectId', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(UpdateProjectSchema, request.body)
    return service.updateProject(projectId, body)
  })

  app.post('/projects/import/local/probe', async (request) => {
    const body = parseBody(LocalImportSchema, request.body)
    return service.probeLocalImport(body.path)
  })

  app.post('/projects/import/local', async (request, reply) => {
    const body = parseBody(LocalImportSchema, request.body)
    const project = await service.importLocal(body.path, { keepGit: body.keep_git })
    return reply.code(201).send(project)
  })

  app.post('/projects/import/git', async (request, reply) => {
    const body = parseBody(GitImportSchema, request.body)
    const project = await service.importGit(body.url, body.name)
    return reply.code(201).send(project)
  })

  app.get('/projects/:projectId/logo', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const { target, mediaType } = await service.readLogo(projectId)
    reply.type(mediaType)
    reply.header('content-length', String(statSync(target).size))
    reply.header('Cache-Control', 'no-cache')
    reply.header('X-Content-Type-Options', 'nosniff')
    return reply.send(createReadStream(target))
  })

  app.post('/projects/:projectId/logo', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const file = await request.file()
    if (!file) throw new HttpError(400, '缺少上传文件')

    const buffer = await file.toBuffer()
    const project = await service.saveLogo(projectId, file.filename, buffer)
    return reply.code(201).send(project)
  })

  app.delete('/projects/:projectId/logo', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return service.clearLogo(projectId)
  })

  app.delete('/projects/:projectId', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as { delete_files?: string }
    await service.deleteProject(projectId, query.delete_files !== 'false')
    return reply.code(204).send()
  })
}
