/** Gitea 仓库内写操作：文件、分支、PR 与 Release。 */

import { HttpError } from '../../lib/errors.js'
import { giteaDelete, giteaPost, giteaPut, giteaRequest } from './client.js'
import { encodePath, type Dict } from './common.js'
import { resolveTarget } from './instances.js'
import { mapPull } from './issues.js'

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
