import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import * as network from '../services/git/network.js'
import * as read from '../services/git/read.js'
import * as remotes from '../services/git/remotes.js'
import * as write from '../services/git/write.js'

interface Query {
  repo?: string
  path?: string
  staged?: string
  year?: string
  days?: string
  branch?: string
  remote?: string
  author?: string
  query?: string
  day?: string
  page?: string
  page_size?: string
  line?: string
}

const PathsSchema = z.object({
  repo: z.string().default(''),
  paths: z.array(z.string()).min(1),
})
const CommitSchema = z.object({
  repo: z.string().default(''),
  message: z.string().min(1),
  body: z.string().default(''),
})
const BranchCreateSchema = z.object({
  repo: z.string().default(''),
  name: z.string().min(1),
  start_point: z.string().default(''),
  checkout: z.boolean().default(false),
})
const CheckoutSchema = z.object({
  repo: z.string().default(''),
  branch: z.string().min(1),
})
const GitignoreSaveSchema = z.object({
  path: z.string().min(1),
  content: z.string().default(''),
})
const FetchSchema = z.object({
  repo: z.string().default(''),
  remote: z.string().default(''),
})
const PushSchema = z.object({
  repo: z.string().default(''),
  remote: z.string().default(''),
  local_branch: z.string().min(1),
  remote_branch: z.string().default(''),
  set_upstream: z.boolean().default(true),
  force_with_lease: z.boolean().default(false),
})
const PullSchema = z.object({
  repo: z.string().default(''),
  remote: z.string().default(''),
  branch: z.string().default(''),
})
const AuthTypeSchema = z.enum(['none', 'password', 'token', 'ssh'])
const RemoteCreateSchema = z.object({
  repo: z.string().default(''),
  name: z.string().min(1),
  fetch_url: z.string().min(1),
  push_url: z.string().default(''),
  auth_type: AuthTypeSchema.default('none'),
  username: z.string().default(''),
  secret: z.string().default(''),
  key_path: z.string().default(''),
  passphrase: z.string().default(''),
})
const RemoteUpdateSchema = z.object({
  name: z.string().nullable().optional(),
  fetch_url: z.string().nullable().optional(),
  push_url: z.string().nullable().optional(),
  auth_type: AuthTypeSchema.nullable().optional(),
  username: z.string().nullable().optional(),
  secret: z.string().nullable().optional(),
  key_path: z.string().nullable().optional(),
  passphrase: z.string().nullable().optional(),
  clear_secret: z.boolean().default(false),
  clear_passphrase: z.boolean().default(false),
})

function toNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export async function gitRoutes(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------------ 只读
  app.get('/projects/:projectId/git/repos', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return read.listRepos(projectId)
  })

  app.get('/projects/:projectId/git/summary', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.summary(projectId, query.repo ?? '')
  })

  app.get('/projects/:projectId/git/heatmap', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.heatmap(projectId, {
      year: toNumber(query.year),
      repo: query.repo ?? '',
      days: toNumber(query.days) ?? 0,
    })
  })

  app.get('/projects/:projectId/git/commits', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.commits(projectId, {
      branch: query.branch,
      author: query.author,
      query: query.query,
      day: query.day,
      page: toNumber(query.page),
      pageSize: toNumber(query.page_size),
      repo: query.repo ?? '',
    })
  })

  app.get('/projects/:projectId/git/commits/:sha', async (request) => {
    const { projectId, sha } = request.params as { projectId: string; sha: string }
    const query = request.query as Query
    return read.commitDetail(projectId, sha, query.repo ?? '')
  })

  app.get('/projects/:projectId/git/commits/:sha/diff', async (request) => {
    const { projectId, sha } = request.params as { projectId: string; sha: string }
    const query = request.query as Query
    return read.commitDiff(projectId, sha, query.path ?? '', query.repo ?? '')
  })

  app.get('/projects/:projectId/git/blame', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.blame(projectId, query.path ?? '', toNumber(query.line) ?? 1, query.repo)
  })

  app.get('/projects/:projectId/git/status', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.status(projectId, query.repo ?? '')
  })

  app.get('/projects/:projectId/git/work-diff', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.workDiff(
      projectId,
      query.path ?? '',
      query.staged === 'true' || query.staged === '1',
      query.repo ?? ''
    )
  })

  app.get('/projects/:projectId/git/branches', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.branches(projectId, query.repo ?? '')
  })

  app.get('/projects/:projectId/git/remotes', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return read.remotes(projectId, query.repo ?? '')
  })

  // ------------------------------------------------------------ 写操作
  app.post('/projects/:projectId/git/init', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const result = await write.initRepo(projectId)
    return reply.code(201).send(result)
  })

  app.post('/projects/:projectId/git/stage', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(PathsSchema, request.body)
    await write.stage(projectId, body.paths, body.repo)
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/git/unstage', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(PathsSchema, request.body)
    await write.unstage(projectId, body.paths, body.repo)
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/git/discard', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(PathsSchema, request.body)
    await write.discard(projectId, body.paths, body.repo)
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/git/commit', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(CommitSchema, request.body)
    const result = await write.commit(projectId, body.message, body.body, body.repo)
    return reply.code(201).send(result)
  })

  app.post('/projects/:projectId/git/branches', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(BranchCreateSchema, request.body)
    const result = await write.createBranch(
      projectId,
      body.name,
      body.start_point,
      body.checkout,
      body.repo
    )
    return reply.code(201).send(result)
  })

  app.delete('/projects/:projectId/git/branches/*', async (request, reply) => {
    const { projectId } = request.params as { projectId: string; '*': string }
    const name = decodeURIComponent((request.params as { '*': string })['*'] ?? '')
    const query = request.query as Query
    await write.deleteBranch(projectId, name, query.repo ?? '')
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/git/checkout', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(CheckoutSchema, request.body)
    return write.checkout(projectId, body.branch, body.repo)
  })

  // ------------------------------------------------------------ gitignore
  app.get('/projects/:projectId/git/gitignore', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return write.listGitignore(projectId)
  })

  app.get('/projects/:projectId/git/gitignore/content', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return write.readGitignore(projectId, query.path ?? '')
  })

  app.put('/projects/:projectId/git/gitignore', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(GitignoreSaveSchema, request.body)
    return write.saveGitignore(projectId, body.path, body.content)
  })

  // ------------------------------------------------------------ 网络与远端管理
  app.post('/projects/:projectId/git/fetch', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(FetchSchema, request.body ?? {})
    return network.fetchRemote(projectId, body.remote, body.repo)
  })

  app.post('/projects/:projectId/git/push', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(PushSchema, request.body)
    return network.push(projectId, body)
  })

  app.post('/projects/:projectId/git/pull', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(PullSchema, request.body ?? {})
    return network.pull(projectId, body)
  })

  app.post('/projects/:projectId/git/unshallow', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return network.unshallow(projectId, query.repo ?? '')
  })

  app.post('/projects/:projectId/git/remotes', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(RemoteCreateSchema, request.body)
    const result = await remotes.addRemote(projectId, body)
    return reply.code(201).send(result)
  })

  app.patch('/projects/:projectId/git/remotes/:name', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const body = parseBody(RemoteUpdateSchema, request.body ?? {})
    const query = request.query as Query
    return remotes.updateRemote(projectId, name, { ...body, repo: query.repo ?? '' })
  })

  app.delete('/projects/:projectId/git/remotes/:name', async (request, reply) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const query = request.query as Query
    await remotes.removeRemote(projectId, name, query.repo ?? '')
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/git/remotes/:name/activate', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const query = request.query as Query
    const active = await remotes.activateRemote(projectId, name, query.repo ?? '')
    return { active_remote: active }
  })

  app.post('/projects/:projectId/git/remotes/:name/test', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const query = request.query as Query
    return network.testRemote(projectId, name, query.repo ?? '')
  })

  app.delete('/projects/:projectId/git/remote-branches', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const query = request.query as Query
    return network.deleteRemoteBranch(
      projectId,
      query.branch ?? '',
      query.remote ?? '',
      query.repo ?? ''
    )
  })
}
