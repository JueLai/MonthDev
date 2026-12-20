/** Gitea Issue / PR：列表、详情、时间线、评论、标签、指派、协作与评审合并。 */

import { HttpError } from '../../lib/errors.js'
import {
  giteaDelete,
  giteaList,
  giteaPatch,
  giteaPost,
  giteaPut,
  giteaRequest,
} from './client.js'
import {
  asArray,
  paging,
  toPage,
  type Dict,
  type ListQuery,
  type PageResult,
} from './common.js'
import { resolveTarget } from './instances.js'

export function mapIssue(raw: Dict, withBody = false): Dict {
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

export function mapPull(raw: Dict, withBody = false): Dict {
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
