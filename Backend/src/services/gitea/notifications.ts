/** Gitea 通知与 Release 列表。 */

import { giteaList, giteaPatch, giteaPut } from './client.js'
import { paging, toPage, type Dict, type ListQuery, type PageResult } from './common.js'
import { resolveTarget } from './instances.js'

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
