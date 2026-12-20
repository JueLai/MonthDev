/** Gitea 仓库：列表、详情、分支、提交、目录浏览、源码归档与上传。 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import { git } from '../../lib/git.js'
import {
  authHeaders,
  giteaDelete,
  giteaList,
  giteaPatch,
  giteaPost,
  giteaRequest,
  normalizeBaseUrl,
} from './client.js'
import {
  asArray,
  mapLimit,
  paging,
  toPage,
  type Dict,
  type ListQuery,
  type PageResult,
} from './common.js'
import { resolveTarget } from './instances.js'

export function mapRepo(raw: Dict): Dict {
  const owner = (raw.owner ?? {}) as Dict
  return {
    id: raw.id,
    name: raw.name,
    full_name: raw.full_name,
    owner: String(owner.login ?? ''),
    // Gitea 仓库有自己的头像（repo-avatars），没有时才退回所属用户头像
    avatar_url: String(raw.avatar_url ?? '') || String(owner.avatar_url ?? ''),
    description: String(raw.description ?? ''),
    private: Boolean(raw.private),
    fork: Boolean(raw.fork),
    default_branch: String(raw.default_branch ?? ''),
    language: String(raw.language ?? ''),
    open_issues_count: Number(raw.open_issues_count ?? 0),
    stars_count: Number(raw.stars_count ?? 0),
    forks_count: Number(raw.forks_count ?? 0),
    archived: Boolean(raw.archived),
    website: String(raw.website ?? ''),
    clone_url: String(raw.clone_url ?? ''),
    ssh_url: String(raw.ssh_url ?? ''),
    size: Number(raw.size ?? 0),
    empty: Boolean(raw.empty),
    updated_at: String(raw.updated_at ?? ''),
    html_url: String(raw.html_url ?? ''),
  }
}

export async function listRepos(
  instanceId: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const target = resolveTarget(instanceId)
  const { page, limit } = paging(query)
  const keyword = (query.q ?? '').trim()

  if (keyword) {
    const result = await giteaList<unknown>(target, '/repos/search', {
      q: keyword,
      page,
      limit,
    })
    const items = asArray(result.data).map(mapRepo)
    return toPage(items, result.total, page, limit)
  }

  const result = await giteaList<Dict[]>(target, '/user/repos', {
    page,
    limit,
    sort: 'updated',
  })
  return toPage(result.data.map(mapRepo), result.total, page, limit)
}

export async function repoDetail(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Dict> {
  const raw = await giteaRequest<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  )
  return {
    ...mapRepo(raw),
    watchers_count: Number(raw.watchers_count ?? 0),
    size: Number(raw.size ?? 0),
    created_at: String(raw.created_at ?? ''),
  }
}

/** 各编程语言的字节数统计，用于绘制语言占比条。 */
export async function repoLanguages(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Record<string, number>> {
  const raw = await giteaRequest<Record<string, unknown>>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/languages`
  ).catch(() => ({}) as Record<string, unknown>)
  const stats: Record<string, number> = {}
  for (const [language, bytes] of Object.entries(raw ?? {})) {
    const value = Number(bytes)
    if (value > 0) stats[language] = value
  }
  return stats
}

export async function listBranches(
  instanceId: string,
  owner: string,
  repo: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const { page, limit } = paging(query)
  const result = await giteaList<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
    { page, limit }
  )
  const items = result.data.map((raw) => {
    const commit = (raw.commit ?? {}) as Dict
    const author = (commit.author ?? {}) as Dict
    return {
      name: String(raw.name ?? ''),
      protected: Boolean(raw.protected),
      sha: String(commit.id ?? ''),
      message: String(commit.message ?? '').split('\n')[0],
      author: String(author.name ?? ''),
      date: String(commit.timestamp ?? ''),
    }
  })
  return toPage(items, result.total, page, limit)
}

export async function listCommits(
  instanceId: string,
  owner: string,
  repo: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const { page, limit } = paging(query)
  const result = await giteaList<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits`,
    { page, limit, sha: query.ref }
  )
  const items = result.data.map((raw) => {
    const commit = (raw.commit ?? {}) as Dict
    const author = (commit.author ?? {}) as Dict
    const user = (raw.author ?? {}) as Dict
    const parents = Array.isArray(raw.parents) ? (raw.parents as Dict[]) : []
    return {
      sha: String(raw.sha ?? ''),
      message: String(commit.message ?? '').split('\n')[0],
      author: String(author.name ?? user.login ?? ''),
      avatar_url: String(user.avatar_url ?? ''),
      date: String(author.date ?? ''),
      html_url: String(raw.html_url ?? ''),
      // 父提交 sha 列表，前端据此绘制提交泳道图
      parents: parents.map((parent) => String(parent.sha ?? '')),
    }
  })
  return toPage(items, result.total, page, limit)
}

/** 提交详情：文件变更与 patch，用于前端 diff 展示。 */
export async function commitDetail(
  instanceId: string,
  owner: string,
  repo: string,
  sha: string
): Promise<Dict> {
  const target = resolveTarget(instanceId)
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const raw = await giteaRequest<Dict>(target, `${base}/git/commits/${encodeURIComponent(sha)}`)

  const commit = (raw.commit ?? {}) as Dict
  const message = String(commit.message ?? '')
  const author = (commit.author ?? {}) as Dict
  const stats = (raw.stats ?? {}) as Dict
  const files = Array.isArray(raw.files) ? (raw.files as Dict[]) : []

  return {
    sha: String(raw.sha ?? sha),
    message,
    title: message.split('\n')[0] ?? '',
    author: String(author.name ?? ''),
    email: String(author.email ?? ''),
    date: String(author.date ?? ''),
    html_url: String(raw.html_url ?? ''),
    stats: {
      total: Number(stats.total ?? files.length),
      additions: Number(stats.additions ?? 0),
      deletions: Number(stats.deletions ?? 0),
    },
    files: files.map((file) => ({
      filename: String(file.filename ?? ''),
      status: String(file.status ?? ''),
      additions: Number(file.additions ?? 0),
      deletions: Number(file.deletions ?? 0),
      patch: String(file.patch ?? ''),
    })),
  }
}

/** 仓库目录浏览：目录返回条目列表，文件返回解码后的文本内容。 */
export async function repoContents(
  instanceId: string,
  owner: string,
  repo: string,
  filePath = '',
  ref = ''
): Promise<Dict> {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`
  const clean = filePath.replace(/^\/+|\/+$/g, '')
  const path = clean
    ? `${base}/${clean.split('/').map((segment) => encodeURIComponent(segment)).join('/')}`
    : base

  const raw = await giteaRequest<unknown>(resolveTarget(instanceId), path, { ref })

  if (Array.isArray(raw)) {
    const entries = (raw as Dict[])
      .map((item) => ({
        name: String(item.name ?? ''),
        path: String(item.path ?? ''),
        type: String(item.type ?? 'file'),
        size: Number(item.size ?? 0),
      }))
      .sort((left, right) => {
        if (left.type !== right.type) return left.type === 'dir' ? -1 : 1
        return left.name.toLowerCase() < right.name.toLowerCase() ? -1 : 1
      })
    return { type: 'dir', path: clean, entries }
  }

  const file = (raw ?? {}) as Dict
  const encoding = String(file.encoding ?? '')
  const content = String(file.content ?? '')
  const binary = encoding !== 'base64'
  const text = binary
    ? ''
    : Buffer.from(content, 'base64').toString('utf8')

  return {
    type: 'file',
    path: String(file.path ?? clean),
    name: String(file.name ?? ''),
    size: Number(file.size ?? text.length),
    sha: String(file.sha ?? ''),
    html_url: String(file.html_url ?? ''),
    binary,
    truncated: text.length > 400_000,
    content: text.slice(0, 400_000),
  }
}

const contentsMetaCache = new Map<string, { at: number; value: Dict }>()
const CONTENTS_META_TTL = 30_000

/** 目录列表附带每个条目的最后一次提交，供「最后提交 / 最后更新」两列使用。 */
export async function repoContentsMeta(
  instanceId: string,
  owner: string,
  repo: string,
  filePath = '',
  ref = ''
): Promise<Dict> {
  const base = await repoContents(instanceId, owner, repo, filePath, ref)
  if (base.type !== 'dir') return base

  const key = `${instanceId}|${owner}/${repo}|${ref}|${String(base.path ?? '')}`
  const hit = contentsMetaCache.get(key)
  if (hit && Date.now() - hit.at < CONTENTS_META_TTL) return hit.value

  const target = resolveTarget(instanceId)
  const entries = (base.entries ?? []) as Dict[]
  const commitsBase = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits`

  const next = await mapLimit(entries, 6, async (entry) => {
    try {
      const result = await giteaList<Dict[]>(target, commitsBase, {
        path: String(entry.path ?? ''),
        sha: ref || undefined,
        limit: 1,
      })
      const raw = result.data[0] ?? {}
      const commit = (raw.commit ?? {}) as Dict
      const author = (commit.author ?? {}) as Dict
      return {
        ...entry,
        last_commit: {
          message: String(commit.message ?? '').split('\n')[0] ?? '',
          author: String(author.name ?? ''),
          date: String(author.date ?? ''),
        },
      }
    } catch {
      return { ...entry, last_commit: null }
    }
  })

  const value: Dict = { ...base, entries: next }
  if (contentsMetaCache.size >= 60) contentsMetaCache.clear()
  contentsMetaCache.set(key, { at: Date.now(), value })
  return value
}

/** 源码归档（zip）：走鉴权请求取回二进制，避免前端暴露 Token。 */
export async function repoArchive(
  instanceId: string,
  owner: string,
  repo: string,
  ref = ''
): Promise<{ filename: string; buffer: Buffer }> {
  const target = resolveTarget(instanceId)
  const branch = ref.trim() || 'HEAD'
  const url = `${normalizeBaseUrl(target.baseUrl)}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/archive/${encodeURIComponent(branch)}.zip`

  let response: Response
  try {
    response = await fetch(url, { headers: { Accept: 'application/zip', ...authHeaders(target) } })
  } catch (error) {
    throw new HttpError(502, `无法连接 Gitea：${(error as Error).message}`)
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(401, 'Gitea 认证失败，或当前 Token 没有该操作权限')
    }
    if (response.status === 404) throw new HttpError(404, '该分支或标签不存在，无法下载源码')
    throw new HttpError(502, `Gitea 接口返回 ${response.status}`)
  }

  return {
    filename: `${repo}-${branch.replace(/[\\/:*?"<>|]/g, '_')}.zip`,
    buffer: Buffer.from(await response.arrayBuffer()),
  }
}

/** “拉取到本地项目”用：带实例凭据的克隆地址与 git 配置。 */
export function repoCloneSource(
  instanceId: string,
  owner: string,
  repo: string
): { url: string; config: string[] } {
  const target = resolveTarget(instanceId)
  const base = normalizeBaseUrl(target.baseUrl)
  const url = `${base}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.git`
  const auth =
    target.authType === 'basic'
      ? `Basic ${Buffer.from(`${target.username}:${target.secret}`, 'utf8').toString('base64')}`
      : `token ${target.secret}`

  // 鉴权头只对当前实例生效，不会写入全局 git 配置
  return { url, config: [`http.${base}/.extraheader=Authorization: ${auth}`] }
}

/** “推送本地代码到 Gitea”用：http 克隆地址与 git 凭据（凭据由后端保管，不下发前端）。 */
export async function gitPushTarget(
  instanceId: string,
  owner: string,
  repo: string
): Promise<{ url: string; auth_type: 'token' | 'password'; username: string; secret: string }> {
  const target = resolveTarget(instanceId)
  const base = normalizeBaseUrl(target.baseUrl)

  // HTTP Basic 需要用户名：Token 认证且没填用户名时用当前账号登录名
  let username = target.username
  if (!username) {
    const user = await giteaRequest<Dict>(target, '/user').catch(() => ({}) as Dict)
    username = String(user.login ?? '')
  }

  return {
    url: `${base}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.git`,
    auth_type: target.authType === 'basic' ? 'password' : 'token',
    username,
    secret: target.secret,
  }
}

/** 原始文件内容（图片等二进制预览）：走鉴权请求取回字节，避免前端暴露 Token。 */
export async function repoRawFile(
  instanceId: string,
  owner: string,
  repo: string,
  filePath: string,
  ref = ''
): Promise<{ contentType: string; buffer: Buffer }> {
  const target = resolveTarget(instanceId)
  const clean = filePath.replace(/^\/+|\/+$/g, '')
  const encodedPath = clean
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  const query = ref.trim() ? `?ref=${encodeURIComponent(ref.trim())}` : ''
  const url = `${normalizeBaseUrl(target.baseUrl)}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/raw/${encodedPath}${query}`

  let response: Response
  try {
    response = await fetch(url, { headers: authHeaders(target) })
  } catch (error) {
    throw new HttpError(502, `无法连接 Gitea：${(error as Error).message}`)
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(401, 'Gitea 认证失败，或当前 Token 没有该操作权限')
    }
    if (response.status === 404) throw new HttpError(404, '文件不存在')
    throw new HttpError(502, `Gitea 接口返回 ${response.status}`)
  }

  return {
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    buffer: Buffer.from(await response.arrayBuffer()),
  }
}

export interface UploadFileItem {
  /** 仓库内相对路径 */
  path: string
  /** base64 编码的文件内容 */
  content: string
}

export interface UploadInput {
  branch: string
  message: string
  files: UploadFileItem[]
}

function gitTail(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  return lines.slice(-2).join('；') || '未知错误'
}

/**
 * 上传文件 / 文件夹：临时浅克隆目标分支，写入文件后一次性提交并推送。
 * 相比逐文件调 contents 接口，一个文件夹只会产生一个提交，且支持二进制文件。
 */
export async function uploadFiles(
  instanceId: string,
  owner: string,
  repo: string,
  input: UploadInput
): Promise<Dict> {
  const target = resolveTarget(instanceId)
  const branch = input.branch.trim()
  if (!branch) throw new HttpError(400, '请先选择目标分支')
  if (!input.files.length) throw new HttpError(400, '没有待上传的文件')

  const user = await giteaRequest<Dict>(target, '/user').catch(() => ({}) as Dict)
  const login = String(user.login ?? target.username ?? '')
  if (!login) throw new HttpError(400, '无法获取当前 Gitea 账号，请检查 Token')
  const author = String(user.full_name ?? '') || login
  const email = String(user.email ?? '') || `${login}@${new URL(normalizeBaseUrl(target.baseUrl)).hostname}`
  const message = input.message.trim() || `上传 ${input.files.length} 个文件`

  const tmpRoot = path.join(settings.dataDir, 'tmp')
  mkdirSync(tmpRoot, { recursive: true })
  const dir = mkdtempSync(path.join(tmpRoot, 'upload-'))

  // 认证走环境变量注入 git config，避免 Token 出现在进程参数或 .git/config 里
  const authEnv = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraheader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`${login}:${target.secret}`, 'utf8').toString('base64')}`,
  }
  const remote = `${normalizeBaseUrl(target.baseUrl)}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.git`
  const timeoutMs = settings.gitCloneTimeout * 1000

  try {
    const clone = await git(
      dir,
      ['clone', '--depth', '1', '--single-branch', '--branch', branch, remote, '.'],
      { env: authEnv, timeoutMs }
    )
    if (clone.code !== 0) {
      throw new HttpError(400, `克隆分支 ${branch} 失败：${gitTail(clone.stderr || clone.stdout)}`)
    }

    for (const item of input.files) {
      const clean = item.path.replace(/\\/g, '/').replace(/^\/+/, '')
      if (!clean || clean.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
        throw new HttpError(400, `文件路径不合法：${item.path}`)
      }
      const absolute = path.join(dir, clean)
      mkdirSync(path.dirname(absolute), { recursive: true })
      writeFileSync(absolute, Buffer.from(item.content, 'base64'))
    }

    await git(dir, ['add', '-A'], { env: authEnv, timeoutMs })
    const commit = await git(
      dir,
      ['-c', `user.name=${author}`, '-c', `user.email=${email}`, 'commit', '-m', message],
      { env: authEnv, timeoutMs }
    )
    if (commit.code !== 0) {
      throw new HttpError(400, `提交失败：${gitTail(commit.stderr || commit.stdout)}`)
    }

    const push = await git(dir, ['push', 'origin', `HEAD:refs/heads/${branch}`], {
      env: authEnv,
      timeoutMs,
    })
    if (push.code !== 0) {
      throw new HttpError(400, `推送到 ${branch} 失败：${gitTail(push.stderr || push.stdout)}`)
    }

    const head = await git(dir, ['rev-parse', 'HEAD'], { env: authEnv, timeoutMs: 10_000 })
    contentsMetaCache.clear()
    return {
      branch,
      sha: head.stdout.trim(),
      files: input.files.length,
      message,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export interface RepoCreateInput {
  name: string
  description: string
  private: boolean
  auto_init: boolean
  default_branch: string
}

export interface RepoEditInput {
  name?: string
  description?: string
  private?: boolean
  default_branch?: string
  archived?: boolean
  website?: string
}

export async function createRepo(instanceId: string, input: RepoCreateInput): Promise<Dict> {
  const name = input.name.trim()
  if (!name) throw new HttpError(400, '请填写仓库名称')
  if (!/^[A-Za-z0-9._-]+$/.test(name)) {
    throw new HttpError(400, '仓库名只能包含字母、数字、下划线、点和中划线')
  }

  const raw = await giteaPost<Dict>(resolveTarget(instanceId), '/user/repos', {
    name,
    description: input.description.trim(),
    private: input.private,
    auto_init: input.auto_init,
    readme: input.auto_init ? 'Default' : '',
    default_branch: input.default_branch.trim() || 'main',
  })
  return mapRepo(raw)
}

export async function updateRepo(
  instanceId: string,
  owner: string,
  repo: string,
  input: RepoEditInput
): Promise<Dict> {
  const body: Dict = {}
  if (input.name !== undefined && input.name.trim()) body.name = input.name.trim()
  if (input.description !== undefined) body.description = input.description
  if (input.private !== undefined) body.private = input.private
  if (input.default_branch !== undefined && input.default_branch.trim()) {
    body.default_branch = input.default_branch.trim()
  }
  if (input.archived !== undefined) body.archived = input.archived
  if (input.website !== undefined) body.website = input.website
  if (!Object.keys(body).length) throw new HttpError(400, '没有需要保存的改动')

  const raw = await giteaPatch<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    body
  )
  return mapRepo(raw)
}

/** 删除仓库：高危操作，前端已做输入仓库名确认。 */
export async function deleteRepo(
  instanceId: string,
  owner: string,
  repo: string
): Promise<void> {
  await giteaDelete<null>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  )
}
