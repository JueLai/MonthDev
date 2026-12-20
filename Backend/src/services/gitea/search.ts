/** Gitea 全局搜索：仓库、Issue 与用户。 */

import { giteaList } from './client.js'
import { asArray, type Dict } from './common.js'
import { resolveTarget } from './instances.js'
import { mapIssue } from './issues.js'
import { mapRepo } from './repos.js'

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
