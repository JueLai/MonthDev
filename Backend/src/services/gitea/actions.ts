/** Gitea Actions：运行记录、作业日志与重跑。 */

import { giteaPost, giteaRequest, giteaText } from './client.js'
import type { Dict } from './common.js'
import { resolveTarget } from './instances.js'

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
