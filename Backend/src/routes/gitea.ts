/** Gitea 接入接口：实例配置、只读浏览、写操作、通知与搜索。 */

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { HttpError } from '../lib/errors.js'
import { parseBody } from '../lib/validate.js'
import * as service from '../services/gitea/index.js'
import * as network from '../services/git/network.js'
import { remoteNames } from '../services/git/read.js'
import * as remotes from '../services/git/remotes.js'
import * as projects from '../services/projects.js'

const InstanceSchema = z.object({
  name: z.string().min(1).max(80),
  base_url: z.string().min(1).max(500),
  auth_type: z.enum(['token', 'basic']).default('token'),
  username: z.string().max(120).default(''),
  secret: z.string().max(4000).default(''),
})

const TestSchema = InstanceSchema.extend({ id: z.string().default('') })

const IssueCreateSchema = z.object({
  title: z.string().min(1).max(400),
  body: z.string().max(100_000).default(''),
  assignees: z.array(z.string().max(120)).default([]),
})

const CommentSchema = z.object({ body: z.string().min(1).max(100_000) })

const IssueStateSchema = z.object({ state: z.enum(['open', 'closed']) })

const IssueMetaSchema = z.object({
  labels: z.array(z.number().int().nonnegative()).optional(),
  assignees: z.array(z.string().max(120)).optional(),
})

const ReviewSchema = z.object({
  event: z.enum(['APPROVED', 'COMMENT', 'REQUEST_CHANGES']),
  body: z.string().max(100_000).default(''),
})

const MergeSchema = z.object({
  method: z.enum(['merge', 'rebase', 'rebase-merge', 'squash', 'fast-forward-only']),
})

const RepoCreateSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(5000).default(''),
  private: z.boolean().default(false),
  auto_init: z.boolean().default(true),
  default_branch: z.string().max(100).default('main'),
})

const RepoEditSchema = z.object({
  name: z.string().max(100).optional(),
  description: z.string().max(5000).optional(),
  private: z.boolean().optional(),
  default_branch: z.string().max(100).optional(),
  archived: z.boolean().optional(),
  website: z.string().max(500).optional(),
})

const FileWriteSchema = z.object({
  path: z.string().min(1).max(1000),
  content: z.string().max(4_000_000),
  message: z.string().max(500).default(''),
  branch: z.string().max(200).default(''),
  sha: z.string().max(100).default(''),
})

const FileDeleteSchema = z.object({
  path: z.string().min(1).max(1000),
  message: z.string().max(500).default(''),
  branch: z.string().max(200).default(''),
  sha: z.string().max(100),
})

const UploadFileSchema = z.object({
  path: z.string().min(1).max(1000),
  /** base64，支持二进制文件 */
  content: z.string().max(12_000_000),
})

const UploadSchema = z.object({
  branch: z.string().min(1).max(200),
  message: z.string().max(500).default(''),
  files: z.array(UploadFileSchema).min(1).max(200),
})

const RepoCloneSchema = z.object({
  instance: z.string().default(''),
  name: z.string().max(100).optional(),
  branch: z.string().max(200).default(''),
})

const PublishSchema = z.object({
  project_id: z.string().min(1),
  instance: z.string().default(''),
  repo: z.string().default(''),
  remote: z.string().min(1).max(64),
  name: z.string().min(1).max(100),
  description: z.string().max(5000).default(''),
  private: z.boolean().default(true),
  branch: z.string().min(1).max(200),
})

const BranchCreateSchema = z.object({
  name: z.string().min(1).max(200),
  from: z.string().max(200).default(''),
})

const BranchDeleteSchema = z.object({ name: z.string().min(1).max(200) })

const CollaboratorSchema = z.object({
  login: z.string().min(1).max(120),
  permission: z.enum(['read', 'write', 'admin']).default('write'),
})

const PullCreateSchema = z.object({
  title: z.string().min(1).max(400),
  body: z.string().max(100_000).default(''),
  head: z.string().min(1).max(200),
  base: z.string().min(1).max(200),
})

const ReleaseCreateSchema = z.object({
  tag: z.string().min(1).max(200),
  target: z.string().max(200).default(''),
  name: z.string().max(200).default(''),
  body: z.string().max(100_000).default(''),
  draft: z.boolean().default(false),
  prerelease: z.boolean().default(false),
})

interface ListQueryParams {
  instance?: string
  page?: string
  pageSize?: string
  q?: string
  state?: string
  ref?: string
}

function listQuery(raw: ListQueryParams): service.ListQuery {
  return {
    page: raw.page ? Number(raw.page) : undefined,
    pageSize: raw.pageSize ? Number(raw.pageSize) : undefined,
    q: raw.q ?? '',
    state: raw.state,
    ref: raw.ref,
  }
}

export async function giteaRoutes(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------------ 实例配置
  app.get('/gitea/instances', async () => service.listInstances())

  app.post('/gitea/instances', async (request, reply) => {
    const body = parseBody(InstanceSchema, request.body ?? {})
    return reply.code(201).send(service.createInstance(body))
  })

  app.put('/gitea/instances/:id', async (request) => {
    const { id } = request.params as { id: string }
    const body = parseBody(InstanceSchema, request.body ?? {})
    return service.updateInstance(id, body)
  })

  app.delete('/gitea/instances/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    service.deleteInstance(id)
    return reply.code(204).send()
  })

  app.post('/gitea/instances/test', async (request) => {
    const body = parseBody(TestSchema, request.body ?? {})
    return service.testConnection(body)
  })

  // ------------------------------------------------------------ 概览
  app.get('/gitea/user', async (request) => {
    const { instance } = request.query as { instance?: string }
    return service.userOverview(instance ?? '')
  })

  app.get('/gitea/heatmap', async (request) => {
    const { instance, login } = request.query as { instance?: string; login?: string }
    return service.heatmap(instance ?? '', login ?? '')
  })

  app.get('/gitea/activities', async (request) => {
    const { instance, login, limit, page } = request.query as {
      instance?: string
      login?: string
      limit?: string
      page?: string
    }
    return service.activities(instance ?? '', login ?? '', {
      page: page ? Number(page) : undefined,
      pageSize: limit ? Number(limit) : undefined,
    })
  })

  // ------------------------------------------------------------ 只读浏览
  app.get('/gitea/repos', async (request) => {
    const raw = request.query as ListQueryParams
    return service.listRepos(raw.instance ?? '', listQuery(raw))
  })

  app.get('/gitea/repos/:owner/:repo', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.repoDetail(instance ?? '', owner, repo)
  })

  app.get('/gitea/repos/:owner/:repo/languages', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.repoLanguages(instance ?? '', owner, repo)
  })

  app.post('/gitea/repos/:owner/:repo/avatar', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const file = await request.file()
    if (!file) throw new HttpError(400, '缺少上传文件')
    if (!file.mimetype.startsWith('image/')) throw new HttpError(415, '仅支持图片文件')

    const buffer = await file.toBuffer()
    await service.updateRepoAvatar(instance ?? '', owner, repo, buffer)
    return reply.code(204).send()
  })

  app.delete('/gitea/repos/:owner/:repo/avatar', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    await service.removeRepoAvatar(instance ?? '', owner, repo)
    return reply.code(204).send()
  })

  app.get('/gitea/repos/:owner/:repo/branches', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const raw = request.query as ListQueryParams
    return service.listBranches(raw.instance ?? '', owner, repo, listQuery(raw))
  })

  app.get('/gitea/repos/:owner/:repo/commits', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const raw = request.query as ListQueryParams
    return service.listCommits(raw.instance ?? '', owner, repo, listQuery(raw))
  })

  app.get('/gitea/repos/:owner/:repo/commits/:sha', async (request) => {
    const { owner, repo, sha } = request.params as { owner: string; repo: string; sha: string }
    const { instance } = request.query as { instance?: string }
    return service.commitDetail(instance ?? '', owner, repo, sha)
  })

  app.get('/gitea/repos/:owner/:repo/contents', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance, path, ref, meta } = request.query as {
      instance?: string
      path?: string
      ref?: string
      meta?: string
    }
    if (meta === '1') {
      return service.repoContentsMeta(instance ?? '', owner, repo, path ?? '', ref ?? '')
    }
    return service.repoContents(instance ?? '', owner, repo, path ?? '', ref ?? '')
  })

  app.get('/gitea/repos/:owner/:repo/issues', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const raw = request.query as ListQueryParams
    return service.listIssues(raw.instance ?? '', owner, repo, listQuery(raw))
  })

  app.get('/gitea/repos/:owner/:repo/issues/:index', async (request) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    return service.issueDetail(instance ?? '', owner, repo, Number(index))
  })

  app.get('/gitea/repos/:owner/:repo/issues/:index/timeline', async (request) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    return service.issueTimeline(instance ?? '', owner, repo, Number(index))
  })

  app.get('/gitea/repos/:owner/:repo/pulls', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const raw = request.query as ListQueryParams
    return service.listPulls(raw.instance ?? '', owner, repo, listQuery(raw))
  })

  app.get('/gitea/repos/:owner/:repo/pulls/:index', async (request) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    return service.pullDetail(instance ?? '', owner, repo, Number(index))
  })

  app.get('/gitea/repos/:owner/:repo/releases', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const raw = request.query as ListQueryParams
    return service.listReleases(raw.instance ?? '', owner, repo, listQuery(raw))
  })

  app.get('/gitea/repos/:owner/:repo/actions/tasks', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.listActionTasks(instance ?? '', owner, repo)
  })

  app.get('/gitea/repos/:owner/:repo/labels', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.listLabels(instance ?? '', owner, repo)
  })

  app.get('/gitea/repos/:owner/:repo/assignees', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.listAssignees(instance ?? '', owner, repo)
  })

  // ------------------------------------------------------------ 仓库协作成员

  app.get('/gitea/repos/:owner/:repo/collaborators', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.listCollaborators(instance ?? '', owner, repo)
  })

  app.put('/gitea/repos/:owner/:repo/collaborators', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(CollaboratorSchema, request.body ?? {})
    await service.addCollaborator(instance ?? '', owner, repo, body.login, body.permission)
    return reply.code(204).send()
  })

  app.delete('/gitea/repos/:owner/:repo/collaborators/:login', async (request, reply) => {
    const { owner, repo, login } = request.params as {
      owner: string
      repo: string
      login: string
    }
    const { instance } = request.query as { instance?: string }
    await service.removeCollaborator(instance ?? '', owner, repo, login)
    return reply.code(204).send()
  })

  app.get('/gitea/users/search', async (request) => {
    const { instance, q } = request.query as { instance?: string; q?: string }
    return service.searchUsers(instance ?? '', q ?? '')
  })

  // ------------------------------------------------------------ Actions 运行

  app.get('/gitea/repos/:owner/:repo/actions/runs', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.listActionRuns(instance ?? '', owner, repo)
  })

  app.get('/gitea/repos/:owner/:repo/actions/runs/:runId/jobs', async (request) => {
    const { owner, repo, runId } = request.params as {
      owner: string
      repo: string
      runId: string
    }
    const { instance } = request.query as { instance?: string }
    return service.listActionJobs(instance ?? '', owner, repo, Number(runId))
  })

  app.get('/gitea/repos/:owner/:repo/actions/jobs/:jobId/logs', async (request) => {
    const { owner, repo, jobId } = request.params as {
      owner: string
      repo: string
      jobId: string
    }
    const { instance } = request.query as { instance?: string }
    return { logs: await service.actionJobLogs(instance ?? '', owner, repo, Number(jobId)) }
  })

  app.post('/gitea/repos/:owner/:repo/actions/runs/:runId/rerun', async (request, reply) => {
    const { owner, repo, runId } = request.params as {
      owner: string
      repo: string
      runId: string
    }
    const { instance } = request.query as { instance?: string }
    await service.rerunAction(instance ?? '', owner, repo, Number(runId))
    return reply.code(204).send()
  })

  // ------------------------------------------------------------ 写操作
  app.post('/gitea/repos/:owner/:repo/issues', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(IssueCreateSchema, request.body ?? {})
    const issue = await service.createIssue(
      instance ?? '',
      owner,
      repo,
      body.title,
      body.body,
      body.assignees
    )
    return reply.code(201).send(issue)
  })

  app.post('/gitea/repos/:owner/:repo/issues/:index/comments', async (request, reply) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(CommentSchema, request.body ?? {})
    const comment = await service.commentIssue(
      instance ?? '',
      owner,
      repo,
      Number(index),
      body.body
    )
    return reply.code(201).send(comment)
  })

  app.patch('/gitea/repos/:owner/:repo/issues/:index', async (request) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(IssueStateSchema, request.body ?? {})
    return service.updateIssueState(instance ?? '', owner, repo, Number(index), body.state)
  })

  app.patch('/gitea/repos/:owner/:repo/issues/:index/meta', async (request) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(IssueMetaSchema, request.body ?? {})
    return service.updateIssueMeta(instance ?? '', owner, repo, Number(index), body)
  })

  app.post('/gitea/repos/:owner/:repo/pulls/:index/comments', async (request, reply) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(CommentSchema, request.body ?? {})
    const comment = await service.commentPull(
      instance ?? '',
      owner,
      repo,
      Number(index),
      body.body
    )
    return reply.code(201).send(comment)
  })

  app.post('/gitea/repos/:owner/:repo/pulls/:index/reviews', async (request, reply) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(ReviewSchema, request.body ?? {})
    await service.reviewPull(instance ?? '', owner, repo, Number(index), body.event, body.body)
    return reply.code(204).send()
  })

  app.post('/gitea/repos/:owner/:repo/pulls/:index/merge', async (request, reply) => {
    const { owner, repo, index } = request.params as {
      owner: string
      repo: string
      index: string
    }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(MergeSchema, request.body ?? {})
    await service.mergePull(instance ?? '', owner, repo, Number(index), body.method)
    return reply.code(204).send()
  })

  // ------------------------------------------------------------ 仓库 / 文件 / 分支 / PR / Release 写操作

  app.post('/gitea/repos', async (request, reply) => {
    const { instance } = request.query as { instance?: string }
    const body = parseBody(RepoCreateSchema, request.body ?? {})
    const repo = await service.createRepo(instance ?? '', body)
    return reply.code(201).send(repo)
  })

  /** 在 Gitea 新建空仓库，把本地仓库配置成它的远程并推送当前分支。 */
  app.post('/gitea/publish', async (request, reply) => {
    const body = parseBody(PublishSchema, request.body ?? {})
    const remote = body.remote.trim()
    if ((await remoteNames(body.project_id, body.repo)).includes(remote)) {
      throw new HttpError(400, '远程名称已存在，请换一个名称')
    }

    const created = await service.createRepo(body.instance, {
      name: body.name,
      description: body.description,
      private: body.private,
      auto_init: false,
      default_branch: body.branch,
    })
    const owner = String(created.owner ?? '')
    const name = String(created.name ?? body.name)
    const target = await service.gitPushTarget(body.instance, owner, name)

    await remotes.addRemote(body.project_id, {
      repo: body.repo,
      name: remote,
      fetch_url: target.url,
      auth_type: target.auth_type,
      username: target.username,
      secret: target.secret,
    })

    try {
      await network.push(body.project_id, {
        repo: body.repo,
        remote,
        local_branch: body.branch,
        remote_branch: body.branch,
        set_upstream: true,
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message : '未知错误'
      throw new HttpError(
        502,
        `远程仓库 ${owner}/${name} 已创建并添加为 ${remote}，但推送失败：${detail}（可用「推送」重试）`
      )
    }

    await remotes.activateRemote(body.project_id, remote, body.repo)
    return reply.code(201).send({ repo: created, remote, branch: body.branch })
  })

  app.patch('/gitea/repos/:owner/:repo', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(RepoEditSchema, request.body ?? {})
    return service.updateRepo(instance ?? '', owner, repo, body)
  })

  app.delete('/gitea/repos/:owner/:repo', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    await service.deleteRepo(instance ?? '', owner, repo)
    return reply.code(204).send()
  })

  app.put('/gitea/repos/:owner/:repo/files', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(FileWriteSchema, request.body ?? {})
    return service.writeFile(instance ?? '', owner, repo, body)
  })

  app.post('/gitea/repos/:owner/:repo/files/delete', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(FileDeleteSchema, request.body ?? {})
    await service.deleteFile(instance ?? '', owner, repo, body)
    return reply.code(204).send()
  })

  app.post('/gitea/repos/:owner/:repo/files/upload', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(UploadSchema, request.body ?? {})
    const result = await service.uploadFiles(instance ?? '', owner, repo, body)
    return reply.code(201).send(result)
  })

  app.get('/gitea/repos/:owner/:repo/archive', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance, ref } = request.query as { instance?: string; ref?: string }
    const archive = await service.repoArchive(instance ?? '', owner, repo, ref ?? '')
    return reply
      .header('Content-Type', 'application/zip')
      .header(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(archive.filename)}`
      )
      .send(archive.buffer)
  })

  app.post('/gitea/repos/:owner/:repo/clone', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const body = parseBody(RepoCloneSchema, request.body ?? {})
    const source = service.repoCloneSource(body.instance, owner, repo)
    const project = await projects.importGit(source.url, body.name, {
      branch: body.branch,
      config: source.config,
    })
    return reply.code(201).send(project)
  })

  app.get('/gitea/repos/:owner/:repo/raw', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance, path, ref } = request.query as {
      instance?: string
      path?: string
      ref?: string
    }
    if (!path) throw new HttpError(400, '缺少文件路径')
    const file = await service.repoRawFile(instance ?? '', owner, repo, path, ref ?? '')
    return reply
      .header('Content-Type', file.contentType)
      .header('Cache-Control', 'private, max-age=60')
      .send(file.buffer)
  })

  app.post('/gitea/repos/:owner/:repo/branches', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(BranchCreateSchema, request.body ?? {})
    const branch = await service.createBranch(instance ?? '', owner, repo, body.name, body.from)
    return reply.code(201).send(branch)
  })

  app.post('/gitea/repos/:owner/:repo/branches/delete', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(BranchDeleteSchema, request.body ?? {})
    await service.deleteBranch(instance ?? '', owner, repo, body.name)
    return reply.code(204).send()
  })

  app.post('/gitea/repos/:owner/:repo/pulls', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(PullCreateSchema, request.body ?? {})
    const pull = await service.createPull(instance ?? '', owner, repo, body)
    return reply.code(201).send(pull)
  })

  app.get('/gitea/repos/:owner/:repo/tags', async (request) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    return service.listTags(instance ?? '', owner, repo)
  })

  app.post('/gitea/repos/:owner/:repo/releases', async (request, reply) => {
    const { owner, repo } = request.params as { owner: string; repo: string }
    const { instance } = request.query as { instance?: string }
    const body = parseBody(ReleaseCreateSchema, request.body ?? {})
    const release = await service.createRelease(instance ?? '', owner, repo, body)
    return reply.code(201).send(release)
  })

  // ------------------------------------------------------------ 组织（团队）
  app.get('/gitea/orgs', async (request) => {
    const raw = request.query as ListQueryParams
    return service.listOrgs(raw.instance ?? '', listQuery(raw))
  })

  app.get('/gitea/orgs/:org', async (request) => {
    const { org } = request.params as { org: string }
    const { instance } = request.query as { instance?: string }
    return service.orgDetail(instance ?? '', org)
  })

  app.get('/gitea/orgs/:org/repos', async (request) => {
    const { org } = request.params as { org: string }
    const raw = request.query as ListQueryParams
    return service.listOrgRepos(raw.instance ?? '', org, listQuery(raw))
  })

  app.get('/gitea/orgs/:org/members', async (request) => {
    const { org } = request.params as { org: string }
    const raw = request.query as ListQueryParams
    return service.listOrgMembers(raw.instance ?? '', org, listQuery(raw))
  })

  app.get('/gitea/orgs/:org/teams', async (request) => {
    const { org } = request.params as { org: string }
    const { instance } = request.query as { instance?: string }
    return service.listOrgTeams(instance ?? '', org)
  })

  // ------------------------------------------------------------ 通知与搜索
  app.get('/gitea/notifications', async (request) => {
    const { instance } = request.query as { instance?: string }
    return service.listNotifications(instance ?? '')
  })

  app.post('/gitea/notifications/read', async (request, reply) => {
    const { instance } = request.query as { instance?: string }
    const body = request.body as { ids?: Array<number | string> } | undefined
    await service.markNotificationsRead(instance ?? '', body?.ids ?? [])
    return reply.code(204).send()
  })

  app.get('/gitea/search', async (request) => {
    const { instance, q, type } = request.query as {
      instance?: string
      q?: string
      type?: string
    }
    return service.search(instance ?? '', q ?? '', type ?? 'all')
  })
}
