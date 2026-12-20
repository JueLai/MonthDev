/** Gitea 组织：列表、详情、仓库、成员与团队。 */

import { giteaList, giteaRequest } from './client.js'
import { paging, toPage, type Dict, type ListQuery, type PageResult } from './common.js'
import { resolveTarget } from './instances.js'
import { mapRepo } from './repos.js'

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
