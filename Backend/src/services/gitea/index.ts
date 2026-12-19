/** Gitea 接入：实例配置存本地库，业务数据实时读 Gitea REST API。 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { asc, eq } from 'drizzle-orm'

import { settings } from '../../config.js'
import { db } from '../../db/client.js'
import { giteaInstances } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import { decryptSecret, encryptSecret } from '../../lib/fernet.js'
import { git } from '../../lib/git.js'
import { giteaDelete, giteaList, giteaPatch, giteaPost, giteaPut, giteaRequest, giteaText, normalizeBaseUrl, authHeaders, type GiteaTarget } from './client.js'

type Dict = Record<string, unknown>
type Row = typeof giteaInstances.$inferSelect

function nowIso(): string {
  return new Date().toISOString()
}

function toDict(row: Row): Dict {
  return {
    id: row.id,
    name: row.name,
    base_url: row.baseUrl,
    auth_type: row.authType,
    username: row.username,
    has_secret: Boolean(row.secret),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export interface InstanceInput {
  name: string
  base_url: string
  auth_type: string
  username: string
  secret: string
}

// ------------------------------------------------------------ 实例配置

export function listInstances(): Dict[] {
  return db.select().from(giteaInstances).orderBy(asc(giteaInstances.createdAt)).all().map(toDict)
}

function requireFields(input: InstanceInput): void {
  if (!input.name.trim()) throw new HttpError(400, '请填写实例名称')
  normalizeBaseUrl(input.base_url)
  if (input.auth_type === 'basic' && !input.username.trim()) {
    throw new HttpError(400, '账号密码认证需要填写用户名')
  }
}

export function createInstance(input: InstanceInput): Dict {
  requireFields(input)
  if (!input.secret) throw new HttpError(400, '请填写 Token 或密码')

  const timestamp = nowIso()
  const row: Row = {
    id: randomUUID().replace(/-/g, ''),
    name: input.name.trim(),
    baseUrl: normalizeBaseUrl(input.base_url),
    authType: input.auth_type,
    username: input.username.trim(),
    secret: encryptSecret(input.secret),
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(giteaInstances).values(row).run()
  return toDict(row)
}

export function updateInstance(id: string, input: InstanceInput): Dict {
  const existing = db.select().from(giteaInstances).where(eq(giteaInstances.id, id)).get()
  if (!existing) throw new HttpError(404, 'Gitea 实例不存在')
  requireFields(input)

  const row: Row = {
    ...existing,
    name: input.name.trim(),
    baseUrl: normalizeBaseUrl(input.base_url),
    authType: input.auth_type,
    username: input.username.trim(),
    secret: input.secret ? encryptSecret(input.secret) : existing.secret,
    updatedAt: nowIso(),
  }
  db.update(giteaInstances).set(row).where(eq(giteaInstances.id, id)).run()
  return toDict(row)
}

export function deleteInstance(id: string): void {
  const existing = db.select().from(giteaInstances).where(eq(giteaInstances.id, id)).get()
  if (!existing) throw new HttpError(404, 'Gitea 实例不存在')
  db.delete(giteaInstances).where(eq(giteaInstances.id, id)).run()
}

/** instanceId 为空时使用最早配置的实例。 */
export function resolveTarget(instanceId = ''): GiteaTarget {
  const row = instanceId
    ? db.select().from(giteaInstances).where(eq(giteaInstances.id, instanceId)).get()
    : db.select().from(giteaInstances).orderBy(asc(giteaInstances.createdAt)).limit(1).get()

  if (!row) throw new HttpError(400, '还没有配置 Gitea 实例，请先接入')

  return {
    baseUrl: row.baseUrl,
    authType: row.authType,
    username: row.username,
    secret: decryptSecret(row.secret),
  }
}

/** 从远端地址解析主机与路径，兼容 http(s)/ssh/git 与 scp 风格（git@host:owner/repo.git）。 */
function parseRemote(remote: string): { host: string; port: string; path: string } | null {
  const text = remote.trim()
  if (!text) return null

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    try {
      const url = new URL(text)
      return {
        host: url.hostname.toLowerCase(),
        port: url.port,
        path: url.pathname.replace(/^\/+|\/+$/g, ''),
      }
    } catch {
      return null
    }
  }

  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(text)
  if (!scp) return null
  return {
    host: (scp[1] ?? '').toLowerCase(),
    port: '',
    path: (scp[2] ?? '').replace(/^\/+|\/+$/g, ''),
  }
}

/** 远端地址命中已配置的 Gitea 实例时，返回实例与仓库坐标。 */
export function findInstanceByRemote(
  remote: string
): { instanceId: string; owner: string; repo: string } | null {
  const parsed = parseRemote(remote)
  if (!parsed) return null

  for (const row of db.select().from(giteaInstances).all()) {
    let base: URL
    try {
      base = new URL(normalizeBaseUrl(row.baseUrl))
    } catch {
      continue
    }
    if (base.hostname.toLowerCase() !== parsed.host) continue
    if (parsed.port && base.port && parsed.port !== base.port) continue

    const prefix = base.pathname.replace(/^\/+|\/+$/g, '')
    let rest = parsed.path
    if (prefix) {
      if (!rest.startsWith(`${prefix}/`)) continue
      rest = rest.slice(prefix.length + 1)
    }

    const segments = rest.split('/').filter(Boolean)
    const repo = (segments.pop() ?? '').replace(/\.git$/i, '')
    const owner = segments.pop() ?? ''
    if (!owner || !repo) continue
    return { instanceId: row.id, owner, repo }
  }
  return null
}

/** 仓库头像，用作项目 Logo；仓库没单独设置头像时退回所属用户头像。 */
export async function repoAvatar(instanceId: string, owner: string, repo: string): Promise<string> {
  const raw = await giteaRequest<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  )
  const repoOwner = (raw.owner ?? {}) as Dict
  return String(raw.avatar_url ?? '') || String(repoOwner.avatar_url ?? '')
}

const userAvatarCache = new Map<string, { at: number; value: string }>()
const USER_AVATAR_TTL = 10 * 60_000
const USER_AVATAR_MAX = 300

/** 按作者名匹配 Gitea 用户头像：先按登录名精确查，查不到再在仓库协作者里按登录名/姓名匹配。 */
export async function userAvatars(
  instanceId: string,
  owner: string,
  repo: string,
  names: string[]
): Promise<Record<string, string>> {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))]
  if (!unique.length) return {}

  const target = resolveTarget(instanceId)
  const avatars: Record<string, string> = {}
  let collaborators: Dict[] | null = null

  for (const name of unique) {
    const key = `${instanceId}::${name.toLowerCase()}`
    const cached = userAvatarCache.get(key)
    if (cached && Date.now() - cached.at < USER_AVATAR_TTL) {
      if (cached.value) avatars[name] = cached.value
      continue
    }

    let avatar = ''
    try {
      const raw = await giteaRequest<Dict>(target, `/users/${encodeURIComponent(name)}`)
      avatar = String(raw.avatar_url ?? '')
    } catch {
      // 登录名对不上时，用仓库协作者兜底（兼容 git 作者名写成姓名的情况）
      if (!collaborators) {
        collaborators = await giteaRequest<Dict[]>(
          target,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/assignees`,
          { limit: 100 }
        ).catch(() => [] as Dict[])
      }
      const lowered = name.toLowerCase()
      const matched = collaborators.find((user) =>
        [String(user.login ?? ''), String(user.full_name ?? '')].some(
          (value) => value.trim().toLowerCase() === lowered
        )
      )
      avatar = String(matched?.avatar_url ?? '')
    }

    if (userAvatarCache.size >= USER_AVATAR_MAX) {
      const oldest = userAvatarCache.keys().next().value
      if (oldest) userAvatarCache.delete(oldest)
    }
    userAvatarCache.set(key, { at: Date.now(), value: avatar })
    if (avatar) avatars[name] = avatar
  }

  return avatars
}

/** 更新仓库头像：Gitea 侧接收 base64 编码的图片。 */
export async function updateRepoAvatar(
  instanceId: string,
  owner: string,
  repo: string,
  data: Buffer
): Promise<void> {
  if (!data.length) throw new HttpError(400, '图片内容为空')
  if (data.length > settings.maxAssetSize) {
    throw new HttpError(413, `图片超过 ${Math.floor(settings.maxAssetSize / (1024 * 1024))} MB`)
  }

  await giteaPost<null>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/avatar`,
    { image: data.toString('base64') }
  )
}

export async function removeRepoAvatar(
  instanceId: string,
  owner: string,
  repo: string
): Promise<void> {
  await giteaDelete<null>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/avatar`
  )
}

function targetFromInput(input: InstanceInput, secret: string): GiteaTarget {
  return {
    baseUrl: normalizeBaseUrl(input.base_url),
    authType: input.auth_type,
    username: input.username.trim(),
    secret,
  }
}

/** 测试连接：优先用请求里带的完整配置，缺密码时沿用已保存的密文。 */
export async function testConnection(input: InstanceInput & { id?: string }): Promise<Dict> {
  const secret = input.secret || (input.id ? resolveTarget(input.id).secret : '')
  if (!secret) throw new HttpError(400, '请填写 Token 或密码')

  const user = await giteaRequest<Dict>(targetFromInput(input, secret), '/user')
  return {
    login: String(user.login ?? ''),
    name: String(user.full_name ?? user.login ?? ''),
    avatar_url: String(user.avatar_url ?? ''),
  }
}

// ------------------------------------------------------------ 只读业务数据

function mapRepo(raw: Dict): Dict {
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

export interface ListQuery {
  page?: number
  pageSize?: number
  q?: string
  state?: string
  ref?: string
}

export interface PageResult {
  items: Dict[]
  total: number
}

function paging(query: ListQuery): { page: number; limit: number } {
  const page = Math.max(1, Number(query.page ?? 1) || 1)
  const limit = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20))
  return { page, limit }
}

/** Gitea 有些接口返回数组，有些返回 { data: [...] }，统一取数组。 */
function asArray(payload: unknown): Dict[] {
  if (Array.isArray(payload)) return payload as Dict[]
  if (payload && typeof payload === 'object') {
    const data = (payload as Dict).data
    if (Array.isArray(data)) return data as Dict[]
  }
  return []
}

function toPage(items: Dict[], total: number | null, page: number, limit: number): PageResult {
  return { items, total: total ?? (page - 1) * limit + items.length }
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

/** 概览页：当前登录用户 + 最近仓库，一次请求带回。 */
export async function userOverview(instanceId: string): Promise<Dict> {
  const target = resolveTarget(instanceId)
  const [raw, repos] = await Promise.all([
    giteaRequest<Dict>(target, '/user'),
    giteaRequest<Dict[]>(target, '/user/repos', { limit: 20, page: 1, sort: 'updated' }).catch(
      () => []
    ),
  ])

  return {
    login: String(raw.login ?? ''),
    full_name: String(raw.full_name ?? ''),
    email: String(raw.email ?? ''),
    avatar_url: String(raw.avatar_url ?? ''),
    followers_count: Number(raw.followers_count ?? 0),
    following_count: Number(raw.following_count ?? 0),
    created: String(raw.created ?? ''),
    is_admin: Boolean(raw.is_admin),
    recent_repos: repos.map(mapRepo),
  }
}

function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** Gitea 热力图的 timestamp 是秒级时间戳，统一转成本地日期。 */
function heatDate(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return isoDate(new Date(value * 1000))
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (/^\d+$/.test(text)) return isoDate(new Date(Number(text) * 1000))
    return text.slice(0, 10)
  }
  return ''
}

/** 贡献热力图：Gitea 返回的是稀疏的「时间点 + 次数」，按天汇总后返回。 */
export async function heatmap(
  instanceId: string,
  login: string
): Promise<Array<{ date: string; count: number }>> {
  const target = resolveTarget(instanceId)
  const paths = login
    ? [`/users/${encodeURIComponent(login)}/heatmap`, '/user/heatmap']
    : ['/user/heatmap']

  for (const path of paths) {
    try {
      const rows = await giteaRequest<Dict[]>(target, path)
      const daily = new Map<string, number>()
      for (const row of rows) {
        const date = heatDate(row.timestamp ?? row.date)
        const count = Number(row.contributions ?? row.count ?? 0)
        if (!date || !Number.isFinite(count)) continue
        daily.set(date, (daily.get(date) ?? 0) + count)
      }
      if (daily.size) {
        return [...daily.entries()]
          .map(([date, count]) => ({ date, count }))
          .sort((left, right) => (left.date < right.date ? -1 : 1))
      }
    } catch {
      /* 换下一个路径 */
    }
  }
  return []
}

/** Issue / PR 类动态：Gitea 把内容拼成「编号|标题」，这里转成「#编号 标题」。 */
const ISSUE_OPS = new Set([
  'create_issue',
  'close_issue',
  'reopen_issue',
  'comment_issue',
  'create_pull_request',
  'merge_pull_request',
  'close_pull_request',
  'reopen_pull_request',
  'comment_pull',
])

function issueContent(raw: Dict, text: string): string {
  if (!ISSUE_OPS.has(String(raw.op_type ?? ''))) return text
  const matched = /^(\d+)\|(.*)$/.exec(text)
  if (!matched) return text
  const rest = (matched[2] ?? '').trim()
  return rest ? `#${matched[1]} ${rest}` : `#${matched[1]}`
}

/** Gitea 动态里的 content 常是一段 JSON 字符串，这里抽出可读文案。 */
function activityContent(raw: Dict): string {
  const content = raw.content
  if (typeof content !== 'string' || !content.trim()) return ''
  const text = content.trim()
  if (!text.startsWith('{') && !text.startsWith('[')) return issueContent(raw, text)

  try {
    const value = JSON.parse(text) as Dict
    const head = (value.HeadCommit ?? {}) as Dict
    if (typeof head.Message === 'string' && head.Message.trim()) {
      return head.Message.split('\n')[0] ?? ''
    }
    const commits = value.Commits
    if (Array.isArray(commits) && commits.length) {
      const first = commits[0] as Dict
      if (typeof first.Message === 'string' && first.Message.trim()) {
        return first.Message.split('\n')[0] ?? ''
      }
    }
    if (typeof value.Message === 'string' && value.Message.trim()) return value.Message
    return ''
  } catch {
    return text
  }
}

/** 操作日志：分页拉取动态 feeds，返回是否还有下一页。 */
export async function activities(
  instanceId: string,
  login: string,
  query: ListQuery = {}
): Promise<{ items: Dict[]; hasMore: boolean }> {
  if (!login) return { items: [], hasMore: false }
  const target = resolveTarget(instanceId)
  const { page, limit } = paging({ page: query.page, pageSize: query.pageSize ?? 20 })

  try {
    const result = await giteaList<Dict[]>(
      target,
      `/users/${encodeURIComponent(login)}/activities/feeds`,
      { page, limit }
    )
    const items = result.data.map((raw) => {
      const repo = (raw.repo ?? {}) as Dict
      const user = (raw.act_user ?? {}) as Dict
      return {
        id: raw.id,
        type: String(raw.op_type ?? ''),
        content: activityContent(raw),
        repo: String(repo.full_name ?? ''),
        user: String(user.login ?? ''),
        created: String(raw.created ?? ''),
      }
    })
    // 有的 Gitea 版本会忽略 limit/page（一次返回全部），此时条数不等于 limit，视为没有更多
    const total = result.total
    const hasMore = total !== null ? page * limit < total : result.data.length === limit
    return { items, hasMore }
  } catch {
    return { items: [], hasMore: false }
  }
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

/** 并发上限映射，避免一次请求把 Gitea 打满。 */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const result: R[] = new Array(items.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      const item = items[index]
      if (item === undefined) return
      result[index] = await fn(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return result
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

function mapIssue(raw: Dict, withBody = false): Dict {
  const user = (raw.user ?? {}) as Dict
  const labels = Array.isArray(raw.labels) ? (raw.labels as Dict[]) : []
  const item: Dict = {
    number: Number(raw.number ?? 0),
    title: String(raw.title ?? ''),
    state: String(raw.state ?? ''),
    user: String(user.login ?? ''),
    avatar_url: String(user.avatar_url ?? ''),
    labels: labels.map((label) => ({
      name: String(label.name ?? ''),
      color: String(label.color ?? ''),
    })),
    comments: Number(raw.comments ?? 0),
    created_at: String(raw.created_at ?? ''),
    updated_at: String(raw.updated_at ?? ''),
    html_url: String(raw.html_url ?? ''),
  }
  if (withBody) item.body = String(raw.body ?? '')
  return item
}

export async function listIssues(
  instanceId: string,
  owner: string,
  repo: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const { page, limit } = paging(query)
  const result = await giteaList<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
    { state: query.state ?? 'open', type: 'issues', page, limit }
  )
  return toPage(result.data.map((raw) => mapIssue(raw)), result.total, page, limit)
}

export async function issueDetail(
  instanceId: string,
  owner: string,
  repo: string,
  index: number
): Promise<Dict> {
  const target = resolveTarget(instanceId)
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${index}`
  const [raw, comments] = await Promise.all([
    giteaRequest<Dict>(target, base),
    giteaRequest<Dict[]>(target, `${base}/comments`, { limit: 50 }).catch(() => []),
  ])

  const user = (raw.user ?? {}) as Dict
  return {
    ...mapIssue(raw, true),
    user_avatar: String(user.avatar_url ?? ''),
    assignees: (Array.isArray(raw.assignees) ? (raw.assignees as Dict[]) : []).map((item) =>
      String(item.login ?? '')
    ),
    milestone: String(((raw.milestone ?? {}) as Dict).title ?? ''),
    comments_list: comments.map((comment) => {
      const author = (comment.user ?? {}) as Dict
      return {
        id: comment.id,
        user: String(author.login ?? ''),
        avatar_url: String(author.avatar_url ?? ''),
        body: String(comment.body ?? ''),
        created_at: String(comment.created_at ?? ''),
      }
    }),
  }
}

function mapPull(raw: Dict, withBody = false): Dict {
  const user = (raw.user ?? {}) as Dict
  const head = (raw.head ?? {}) as Dict
  const base = (raw.base ?? {}) as Dict
  const item: Dict = {
    number: Number(raw.number ?? 0),
    title: String(raw.title ?? ''),
    state: String(raw.state ?? ''),
    merged: Boolean(raw.merged),
    user: String(user.login ?? ''),
    avatar_url: String(user.avatar_url ?? ''),
    head: String(head.label ?? ''),
    base: String(base.label ?? ''),
    created_at: String(raw.created_at ?? ''),
    updated_at: String(raw.updated_at ?? ''),
    html_url: String(raw.html_url ?? ''),
  }
  if (withBody) item.body = String(raw.body ?? '')
  return item
}

export async function listPulls(
  instanceId: string,
  owner: string,
  repo: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const { page, limit } = paging(query)
  const result = await giteaList<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
    { state: query.state ?? 'open', page, limit }
  )
  const items = result.data.map((raw) => mapPull(raw))
  return toPage(items, result.total, page, limit)
}

export async function pullDetail(
  instanceId: string,
  owner: string,
  repo: string,
  index: number
): Promise<Dict> {
  const raw = await giteaRequest<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${index}`
  )
  return mapPull(raw, true)
}

// ------------------------------------------------------------ 时间线

/** Issue / PR 的评论与事件统一成时间线，前端按时间正序渲染。 */
export async function issueTimeline(
  instanceId: string,
  owner: string,
  repo: string,
  index: number
): Promise<Dict[]> {
  const target = resolveTarget(instanceId)
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${index}`

  const [comments, events] = await Promise.all([
    giteaRequest<Dict[]>(target, `${base}/comments`, { limit: 100 }).catch(() => []),
    giteaRequest<unknown>(target, `${base}/timeline`, { limit: 100 })
      .then((payload) => asArray(payload))
      .catch(() => [] as Dict[]),
  ])

  const timeline: Dict[] = []

  for (const comment of comments) {
    const user = (comment.user ?? {}) as Dict
    timeline.push({
      kind: 'comment',
      id: comment.id,
      user: String(user.login ?? ''),
      avatar_url: String(user.avatar_url ?? ''),
      body: String(comment.body ?? ''),
      created_at: String(comment.created_at ?? ''),
    })
  }

  for (const event of events) {
    if (event && typeof event.body === 'string' && event.body.trim()) {
      // timeline 里混着评论，跳过避免重复
      if (event.type === 'comment') continue
    }
    const user = (event.user ?? {}) as Dict
    let label = String(event.type ?? '')
    if (event.type === 'label') label = event.removed ? '移除标签' : '添加标签'
    else if (event.type === 'assignees') label = event.removed ? '取消指派' : '指派给'
    else if (event.type === 'milestone') label = '变更里程碑'
    else if (event.type === 'close') label = '关闭'
    else if (event.type === 'reopen') label = '重新打开'
    else if (event.type === 'review_request') label = '请求评审'

    const labelRef = event.label as Dict | undefined
    const assigneeRef = event.assignee as Dict | undefined
    const milestoneRef = event.milestone as Dict | undefined
    const detail = String(
      labelRef?.name ?? assigneeRef?.login ?? milestoneRef?.title ?? ''
    )

    timeline.push({
      kind: 'event',
      id: `${event.id ?? ''}-${event.type ?? ''}`,
      user: String(user.login ?? ''),
      avatar_url: String(user.avatar_url ?? ''),
      label,
      detail,
      created_at: String(event.created_at ?? ''),
    })
  }

  return timeline.sort((left, right) =>
    String(left.created_at) < String(right.created_at) ? -1 : 1
  )
}

// ------------------------------------------------------------ 写操作

export async function createIssue(
  instanceId: string,
  owner: string,
  repo: string,
  title: string,
  body: string,
  assignees: string[] = []
): Promise<Dict> {
  const text = title.trim()
  if (!text) throw new HttpError(400, '请填写 Issue 标题')

  const raw = await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
    { title: text, body, assignees }
  )
  return mapIssue(raw, true)
}

export async function commentIssue(
  instanceId: string,
  owner: string,
  repo: string,
  index: number,
  body: string
): Promise<Dict> {
  const text = body.trim()
  if (!text) throw new HttpError(400, '评论内容不能为空')

  const raw = await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${index}/comments`,
    { body: text }
  )
  const user = (raw.user ?? {}) as Dict
  return {
    kind: 'comment',
    id: raw.id,
    user: String(user.login ?? ''),
    avatar_url: String(user.avatar_url ?? ''),
    body: String(raw.body ?? ''),
    created_at: String(raw.created_at ?? ''),
  }
}

/** 仓库可用的标签，用于 Issue 分类。 */
export async function listLabels(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Dict[]> {
  const rows = await giteaRequest<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/labels`,
    { limit: 100 }
  ).catch(() => [] as Dict[])
  return rows.map((raw) => ({
    id: Number(raw.id ?? 0),
    name: String(raw.name ?? ''),
    color: String(raw.color ?? ''),
    description: String(raw.description ?? ''),
  }))
}

/** 可指派的成员。 */
export async function listAssignees(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Dict[]> {
  const rows = await giteaRequest<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/assignees`,
    { limit: 100 }
  ).catch(() => [] as Dict[])
  return rows.map((raw) => ({
    login: String(raw.login ?? ''),
    full_name: String(raw.full_name ?? ''),
    avatar_url: String(raw.avatar_url ?? ''),
  }))
}

/** 仓库协作者。列表接口不带权限，逐个回读 permission（owner/read/write/admin）。 */
export async function listCollaborators(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Dict[]> {
  const target = resolveTarget(instanceId)
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const rows = await giteaRequest<Dict[]>(target, `${base}/collaborators`, { limit: 50 }).catch(
    () => [] as Dict[]
  )
  return Promise.all(
    rows.map(async (raw) => {
      const login = String(raw.login ?? '')
      const permission = login
        ? await giteaRequest<Dict>(target, `${base}/collaborators/${encodeURIComponent(login)}/permission`)
            .then((value) => String(value.permission ?? ''))
            .catch(() => '')
        : ''
      return {
        login,
        full_name: String(raw.full_name ?? ''),
        avatar_url: String(raw.avatar_url ?? ''),
        permission,
      }
    })
  )
}

/** 添加协作者（已存在时等同改权限）。 */
export async function addCollaborator(
  instanceId: string,
  owner: string,
  repo: string,
  login: string,
  permission: string
): Promise<void> {
  await giteaPut(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(login)}`,
    { permission }
  )
}

export async function removeCollaborator(
  instanceId: string,
  owner: string,
  repo: string,
  login: string
): Promise<void> {
  await giteaDelete(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/collaborators/${encodeURIComponent(login)}`
  )
}

/** 按登录名/姓名/邮箱搜索用户，用于添加协作者。 */
export async function searchUsers(instanceId: string, keyword: string): Promise<Dict[]> {
  const text = keyword.trim()
  if (!text) return []
  const payload = await giteaRequest<unknown>(resolveTarget(instanceId), '/users/search', {
    q: text,
    limit: 20,
  }).catch(() => [] as Dict[])
  return asArray(payload).map((raw) => ({
    login: String(raw.login ?? ''),
    full_name: String(raw.full_name ?? ''),
    avatar_url: String(raw.avatar_url ?? ''),
    email: String(raw.email ?? ''),
  }))
}

export interface IssueMetaInput {
  labels?: number[]
  assignees?: string[]
}

/** 更新 Issue 的标签与指派（数组为覆盖式提交）。 */
export async function updateIssueMeta(
  instanceId: string,
  owner: string,
  repo: string,
  index: number,
  input: IssueMetaInput
): Promise<Dict> {
  const body: Dict = {}
  if (input.labels) body.labels = input.labels
  if (input.assignees) body.assignees = input.assignees
  if (!Object.keys(body).length) throw new HttpError(400, '没有需要保存的改动')

  const raw = await giteaPatch<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${index}`,
    body
  )
  return mapIssue(raw, true)
}

/** 只允许 open / closed 两种状态切换。 */
export async function updateIssueState(
  instanceId: string,
  owner: string,
  repo: string,
  index: number,
  state: string
): Promise<Dict> {
  if (state !== 'open' && state !== 'closed') throw new HttpError(400, '不支持的 Issue 状态')

  const raw = await giteaPatch<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${index}`,
    { state }
  )
  return mapIssue(raw, true)
}

export async function commentPull(
  instanceId: string,
  owner: string,
  repo: string,
  index: number,
  body: string
): Promise<Dict> {
  const text = body.trim()
  if (!text) throw new HttpError(400, '评论内容不能为空')

  const raw = await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${index}/comments`,
    { body: text }
  )
  const user = (raw.user ?? {}) as Dict
  return {
    kind: 'comment',
    id: raw.id,
    user: String(user.login ?? ''),
    avatar_url: String(user.avatar_url ?? ''),
    body: String(raw.body ?? ''),
    created_at: String(raw.created_at ?? ''),
  }
}

/** 提交 PR 评审：APPROVED / COMMENT / REQUEST_CHANGES。 */
export async function reviewPull(
  instanceId: string,
  owner: string,
  repo: string,
  index: number,
  event: string,
  body: string
): Promise<void> {
  const allowed = ['APPROVED', 'COMMENT', 'REQUEST_CHANGES']
  if (!allowed.includes(event)) throw new HttpError(400, '不支持的评审结论')

  await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${index}/reviews`,
    { event, body }
  )
}

export async function mergePull(
  instanceId: string,
  owner: string,
  repo: string,
  index: number,
  method: string
): Promise<void> {
  const map: Record<string, string> = {
    merge: 'merge',
    rebase: 'rebase',
    'rebase-merge': 'rebase-merge',
    squash: 'squash',
    'fast-forward-only': 'fast-forward-only',
  }
  const style = map[method]
  if (!style) throw new HttpError(400, '不支持的合并方式')

  await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${index}/merge`,
    { Do: style }
  )
}

// ------------------------------------------------------------ 仓库 / 文件 / 分支 / PR / Release 写操作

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

/** 路径里的每段单独编码，避免分支/目录中的斜杠被当成路由分隔符。 */
function encodePath(path: string): string {
  return path
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

export interface FileWriteInput {
  path: string
  content: string
  message: string
  branch: string
  /** 更新已有文件时必填（文件当前 sha） */
  sha: string
}

/** 新建或更新单个文件：内容按 Gitea 要求 base64 提交。 */
export async function writeFile(
  instanceId: string,
  owner: string,
  repo: string,
  input: FileWriteInput
): Promise<Dict> {
  const clean = input.path.replace(/^\/+|\/+$/g, '')
  if (!clean) throw new HttpError(400, '请填写文件路径')
  if (clean.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new HttpError(400, '文件路径不合法')
  }

  const message = input.message.trim() || `${input.sha ? '更新' : '新增'} ${clean}`
  const body: Dict = {
    content: Buffer.from(input.content, 'utf8').toString('base64'),
    message,
  }
  if (input.branch) body.branch = input.branch
  if (input.sha) body.sha = input.sha

  const raw = await giteaPut<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodePath(clean)}`,
    body
  )
  const commit = (raw?.commit ?? {}) as Dict
  const content = (raw?.content ?? {}) as Dict
  return {
    path: clean,
    sha: String(content.sha ?? ''),
    commit_sha: String(commit.sha ?? ''),
    message,
  }
}

export interface FileDeleteInput {
  path: string
  message: string
  branch: string
  sha: string
}

export async function deleteFile(
  instanceId: string,
  owner: string,
  repo: string,
  input: FileDeleteInput
): Promise<void> {
  const clean = input.path.replace(/^\/+|\/+$/g, '')
  if (!clean) throw new HttpError(400, '请选择要删除的文件')
  if (!input.sha) throw new HttpError(400, '缺少文件版本号，请刷新后重试')

  const body: Dict = {
    message: input.message.trim() || `删除 ${clean}`,
    sha: input.sha,
  }
  if (input.branch) body.branch = input.branch

  await giteaDelete<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodePath(clean)}`,
    body
  )
}

export async function createBranch(
  instanceId: string,
  owner: string,
  repo: string,
  name: string,
  from: string
): Promise<Dict> {
  const clean = name.trim()
  if (!clean) throw new HttpError(400, '请填写分支名')
  if (/\s/.test(clean)) throw new HttpError(400, '分支名不能包含空格')

  const body: Dict = { new_branch_name: clean }
  if (from.trim()) body.old_branch_name = from.trim()

  const raw = await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
    body
  )
  return { name: String(raw?.name ?? clean) }
}

export async function deleteBranch(
  instanceId: string,
  owner: string,
  repo: string,
  name: string
): Promise<void> {
  const clean = name.trim()
  if (!clean) throw new HttpError(400, '请选择要删除的分支')

  await giteaDelete<null>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodePath(clean)}`
  )
}

export interface PullCreateInput {
  title: string
  body: string
  head: string
  base: string
}

export async function createPull(
  instanceId: string,
  owner: string,
  repo: string,
  input: PullCreateInput
): Promise<Dict> {
  const title = input.title.trim()
  if (!title) throw new HttpError(400, '请填写 PR 标题')
  if (!input.head.trim() || !input.base.trim()) throw new HttpError(400, '请选择源分支与目标分支')
  if (input.head === input.base) throw new HttpError(400, '源分支与目标分支不能相同')

  const raw = await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
    {
      title,
      body: input.body,
      head: input.head.trim(),
      base: input.base.trim(),
    }
  )
  return mapPull(raw, true)
}

/** 标签列表：用于发布 Release 时选 tag。 */
export async function listTags(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Dict[]> {
  const rows = await giteaRequest<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/tags`,
    { limit: 100 }
  ).catch(() => [] as Dict[])
  return rows.map((raw) => {
    const commit = (raw.commit ?? {}) as Dict
    return { name: String(raw.name ?? ''), sha: String(commit.sha ?? '') }
  })
}

export interface ReleaseCreateInput {
  tag: string
  target: string
  name: string
  body: string
  draft: boolean
  prerelease: boolean
}

export async function createRelease(
  instanceId: string,
  owner: string,
  repo: string,
  input: ReleaseCreateInput
): Promise<Dict> {
  const tag = input.tag.trim()
  if (!tag) throw new HttpError(400, '请填写标签名')

  const body: Dict = {
    tag_name: tag,
    name: input.name.trim() || tag,
    body: input.body,
    draft: input.draft,
    prerelease: input.prerelease,
  }
  if (input.target.trim()) body.target_committish = input.target.trim()

  const raw = await giteaPost<Dict>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`,
    body
  )
  const author = (raw.author ?? {}) as Dict
  return {
    id: raw.id,
    tag: String(raw.tag_name ?? tag),
    name: String(raw.name ?? ''),
    body: String(raw.body ?? ''),
    draft: Boolean(raw.draft),
    prerelease: Boolean(raw.prerelease),
    author: String(author.login ?? ''),
    created_at: String(raw.created_at ?? ''),
    html_url: String(raw.html_url ?? ''),
  }
}

// ------------------------------------------------------------ 通知 / Release / Actions

export async function listNotifications(instanceId: string): Promise<Dict[]> {
  const target = resolveTarget(instanceId)
  const rows = await giteaList<Dict[]>(target, '/notifications', { limit: 50 })
  return rows.data.map((raw) => {
    const repo = (raw.repository ?? {}) as Dict
    const subject = (raw.subject ?? {}) as Dict
    const fullName = String(repo.full_name ?? '')
    const url = String(subject.url ?? '')
    const kind = notificationKind(url)
    const number = notificationNumber(url)
    return {
      id: raw.id,
      repo: fullName,
      title: String(subject.title ?? ''),
      type: String(subject.type ?? ''),
      state: String(subject.state ?? ''),
      unread: Boolean(raw.unread),
      updated_at: String(raw.updated_at ?? ''),
      kind,
      number,
      html_url: fullName && number ? `${target.baseUrl}/${fullName}/${kind}/${number}` : '',
    }
  })
}

/** Gitea 的 subject.url 形如 /repos/{owner}/{repo}/issues/3 或 /pulls/3。 */
function notificationKind(url: string): string {
  if (/\/pulls\/\d+/.test(url)) return 'pulls'
  if (/\/issues\/\d+/.test(url)) return 'issues'
  return ''
}

function notificationNumber(url: string): number {
  const matched = /\/(?:issues|pulls)\/(\d+)/.exec(url)
  return matched ? Number(matched[1]) : 0
}

/** ids 为空表示全部标记已读；否则逐条标记对应 thread。 */
export async function markNotificationsRead(
  instanceId: string,
  ids: Array<number | string>
): Promise<void> {
  const target = resolveTarget(instanceId)
  if (!ids.length) {
    // Gitea 的「全部已读」是 PUT /notifications，body 带 last_read_at
    await giteaPut<null>(target, '/notifications', { last_read_at: new Date().toISOString() })
    return
  }

  for (const id of ids) {
    await giteaPatch<null>(
      target,
      `/notifications/threads/${encodeURIComponent(String(id))}`,
      {}
    )
  }
}

export async function listReleases(
  instanceId: string,
  owner: string,
  repo: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const { page, limit } = paging(query)
  const result = await giteaList<Dict[]>(
    resolveTarget(instanceId),
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`,
    { page, limit }
  )
  const items = result.data.map((raw) => {
    const author = (raw.author ?? {}) as Dict
    return {
      id: raw.id,
      tag: String(raw.tag_name ?? ''),
      name: String(raw.name ?? ''),
      body: String(raw.body ?? ''),
      draft: Boolean(raw.draft),
      prerelease: Boolean(raw.prerelease),
      author: String(author.login ?? ''),
      created_at: String(raw.created_at ?? ''),
      html_url: String(raw.html_url ?? ''),
    }
  })
  return toPage(items, result.total, page, limit)
}

/** Actions 运行记录：老版本 Gitea 没有该接口，失败时返回空列表。 */
export async function listActionTasks(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Dict[]> {
  try {
    const rows = await giteaRequest<Dict[]>(
      resolveTarget(instanceId),
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/tasks`,
      { limit: 30 }
    )
    return rows.map((raw) => ({
      id: raw.id,
      name: String(raw.name ?? ''),
      status: String(raw.status ?? ''),
      workflow: String(raw.workflow_id ?? ''),
      head_branch: String(raw.head_branch ?? ''),
      event: String(raw.event ?? ''),
      started_at: String(raw.started_at ?? ''),
      stopped_at: String(raw.stopped_at ?? ''),
      display_title: String(raw.display_title ?? ''),
    }))
  } catch {
    return []
  }
}

// ------------------------------------------------------------ Actions 运行

function actionRepoBase(owner: string, repo: string): string {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
}

function mapActionRun(raw: Dict): Dict {
  return {
    id: Number(raw.id ?? 0),
    title: String(raw.display_title ?? raw.name ?? ''),
    workflow: String(raw.workflow_id ?? raw.name ?? ''),
    status: String(raw.status ?? ''),
    conclusion: String(raw.conclusion ?? ''),
    event: String(raw.event ?? ''),
    head_branch: String(raw.head_branch ?? ''),
    started_at: String(raw.started_at ?? ''),
    stopped_at: String(raw.stopped_at ?? ''),
  }
}

/** Actions 运行列表：未启用 Actions 的实例返回空数组。 */
export async function listActionRuns(
  instanceId: string,
  owner: string,
  repo: string
): Promise<Dict[]> {
  try {
    const rows = await giteaRequest<Dict[]>(
      resolveTarget(instanceId),
      `${actionRepoBase(owner, repo)}/actions/runs`,
      { limit: 20 }
    )
    return rows.map(mapActionRun)
  } catch {
    return []
  }
}

export async function listActionJobs(
  instanceId: string,
  owner: string,
  repo: string,
  runId: number
): Promise<Dict[]> {
  const rows = await giteaRequest<Dict[]>(
    resolveTarget(instanceId),
    `${actionRepoBase(owner, repo)}/actions/runs/${runId}/jobs`
  ).catch(() => [] as Dict[])

  return rows.map((raw) => ({
    id: Number(raw.id ?? 0),
    name: String(raw.name ?? ''),
    status: String(raw.status ?? ''),
    conclusion: String(raw.conclusion ?? ''),
    started_at: String(raw.started_at ?? ''),
    stopped_at: String(raw.stopped_at ?? ''),
  }))
}

/** 作业日志：Gitea 可能直接返回文本，也可能返回 { logs: "..." }。 */
export async function actionJobLogs(
  instanceId: string,
  owner: string,
  repo: string,
  jobId: number
): Promise<string> {
  const text = await giteaText(
    resolveTarget(instanceId),
    `${actionRepoBase(owner, repo)}/actions/jobs/${jobId}/logs`
  )
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Dict
      if (typeof parsed.logs === 'string') return parsed.logs
    } catch {
      /* 不是 JSON 就按纯文本处理 */
    }
  }
  return text
}

export async function rerunAction(
  instanceId: string,
  owner: string,
  repo: string,
  runId: number
): Promise<void> {
  await giteaPost<null>(
    resolveTarget(instanceId),
    `${actionRepoBase(owner, repo)}/actions/runs/${runId}/rerun`,
    {}
  )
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

// ------------------------------------------------------------ 组织（团队）

function mapOrg(raw: Dict, baseUrl = ''): Dict {
  const name = String(raw.username ?? raw.name ?? '')
  // Gitea 组织接口多数版本不返回 html_url，用实例地址拼一个
  const htmlUrl = String(raw.html_url ?? '') || (baseUrl ? `${baseUrl}/${name}` : '')
  return {
    id: raw.id,
    name,
    display_name: String(raw.full_name ?? raw.username ?? ''),
    description: String(raw.description ?? ''),
    avatar_url: String(raw.avatar_url ?? ''),
    website: String(raw.website ?? ''),
    location: String(raw.location ?? ''),
    visibility: String(raw.visibility ?? ''),
    repo_count: Number(raw.repo_count ?? 0),
    html_url: htmlUrl,
  }
}

export async function listOrgs(instanceId: string, query: ListQuery = {}): Promise<PageResult> {
  const { page, limit } = paging(query)
  const target = resolveTarget(instanceId)
  const result = await giteaList<Dict[]>(target, '/user/orgs', {
    page,
    limit,
  })
  const items = result.data.map((raw) => mapOrg(raw, target.baseUrl))
  return toPage(items, result.total, page, limit)
}

export async function orgDetail(instanceId: string, org: string): Promise<Dict> {
  const target = resolveTarget(instanceId)
  const [raw, repos] = await Promise.all([
    giteaRequest<Dict>(target, `/orgs/${encodeURIComponent(org)}`),
    giteaList<Dict[]>(target, `/orgs/${encodeURIComponent(org)}/repos`, { page: 1, limit: 50 })
      .then((result) => result.data)
      .catch(() => [] as Dict[]),
  ])
  return { ...mapOrg(raw, target.baseUrl), repo_count: repos.length }
}

export async function listOrgRepos(
  instanceId: string,
  org: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const { page, limit } = paging(query)
  const result = await giteaList<Dict[]>(
    resolveTarget(instanceId),
    `/orgs/${encodeURIComponent(org)}/repos`,
    { page, limit }
  )
  return toPage(result.data.map(mapRepo), result.total, page, limit)
}

export async function listOrgMembers(
  instanceId: string,
  org: string,
  query: ListQuery = {}
): Promise<PageResult> {
  const { page, limit } = paging(query)
  const result = await giteaList<Dict[]>(
    resolveTarget(instanceId),
    `/orgs/${encodeURIComponent(org)}/members`,
    { page, limit }
  )
  const items = result.data.map((raw) => ({
    login: String(raw.login ?? ''),
    full_name: String(raw.full_name ?? ''),
    avatar_url: String(raw.avatar_url ?? ''),
    email: String(raw.email ?? ''),
  }))
  return toPage(items, result.total, page, limit)
}

/** 组织内的团队（Gitea Team）：需要相应权限，失败时返回空列表。 */
export async function listOrgTeams(instanceId: string, org: string): Promise<Dict[]> {
  try {
    const rows = await giteaRequest<Dict[]>(
      resolveTarget(instanceId),
      `/orgs/${encodeURIComponent(org)}/teams`,
      { limit: 50 }
    )
    return rows.map((raw) => ({
      id: raw.id,
      name: String(raw.name ?? ''),
      description: String(raw.description ?? ''),
      permission: String(raw.permission ?? ''),
      includes_all_repositories: Boolean(raw.includes_all_repositories),
    }))
  } catch {
    return []
  }
}

// ------------------------------------------------------------ 全局搜索

/** type: repos / issues / users；Gitea 不支持时返回空数组。 */
export async function search(instanceId: string, keyword: string, type: string): Promise<Dict> {
  const text = keyword.trim()
  if (!text) return { repos: [], issues: [], users: [] }
  const target = resolveTarget(instanceId)

  const [repos, issues, users] = await Promise.all([
    giteaList<unknown>(target, '/repos/search', { q: text, limit: 20 })
      .then((result) => asArray(result.data).map(mapRepo))
      .catch(() => [] as Dict[]),
    type === 'issues' || type === 'all'
      ? giteaList<unknown>(target, '/repos/issues/search', { q: text, limit: 20 })
          .then((result) => asArray(result.data).map((raw) => mapIssue(raw)))
          .catch(() => [] as Dict[])
      : Promise.resolve([] as Dict[]),
    type === 'users' || type === 'all'
      ? giteaList<unknown>(target, '/users/search', { q: text, limit: 20 })
          .then((result) =>
            asArray(result.data).map((raw) => ({
              login: String(raw.login ?? ''),
              full_name: String(raw.full_name ?? ''),
              avatar_url: String(raw.avatar_url ?? ''),
              email: String(raw.email ?? ''),
            }))
          )
          .catch(() => [] as Dict[])
      : Promise.resolve([] as Dict[]),
  ])

  return { repos, issues, users }
}
