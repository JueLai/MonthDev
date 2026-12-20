/** Gitea 用户维度：个人概览、热力图、操作日志与头像。 */

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import { giteaDelete, giteaList, giteaPost, giteaRequest } from './client.js'
import { paging, type Dict, type ListQuery } from './common.js'
import { resolveTarget } from './instances.js'
import { mapRepo } from './repos.js'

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
