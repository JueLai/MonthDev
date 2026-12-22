import { api } from './client'

export interface GitRepo {
  path: string
  name: string
  branch: string
  detached: boolean
  changed: number
}

export interface GitChanged {
  modified: number
  added: number
  deleted: number
  untracked: number
  total: number
}

export interface GitSummary {
  project_id: string
  repo: string
  branch: string
  detached: boolean
  upstream: string
  active_remote: string
  ahead: number
  behind: number
  changed: GitChanged
  shallow: boolean
}

export interface HeatmapDay {
  date: string
  count: number
}

export interface Heatmap {
  year: number
  start: string
  end: string
  days: HeatmapDay[]
  total: number
  active_days: number
  current_streak: number
  longest_streak: number
  max_count: number
}

export type ChangeKind =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'conflict'

export interface GitChange {
  path: string
  orig_path: string
  index_status: string
  work_status: string
  staged: boolean
  kind: ChangeKind
  additions: number
  deletions: number
}

export interface ChangeStatus {
  items: GitChange[]
  staged: number
  unstaged: number
  additions: number
  deletions: number
}

export interface GitBlameCommit {
  sha: string
  short_sha: string
  author_name: string
  author_email: string
  authored_at: string
  message: string
}

export interface GitBlame {
  /** 文件所属仓库，空串表示项目根仓库，null 表示不在任何 Git 仓库内 */
  repo: string | null
  path: string
  line: number
  uncommitted: boolean
  commit: GitBlameCommit | null
}

export interface CommitResult {
  sha: string
  short_sha: string
  message: string
  files: number
  output: string
}

export interface GitignoreFile {
  path: string
  repo: string
}

export interface GitCommit {
  sha: string
  short_sha: string
  message: string
  author_name: string
  authored_at: string
  refs: string[]
  parents: string[]
  /** 是否已推送到远端；null 表示仓库没有配置远程 */
  pushed: boolean | null
  /** Gitea 用户头像，取不到时为空串（前端退回字母头像） */
  author_avatar: string
}

export interface CommitPage {
  items: GitCommit[]
  total: number
  page: number
  page_size: number
  has_more: boolean
}

export interface CommitFile {
  path: string
  additions: number
  deletions: number
  binary: boolean
}

export interface CommitDetail {
  sha: string
  short_sha: string
  message: string
  body: string
  author_name: string
  author_email: string
  /** Gitea 用户头像，取不到时为空串（前端退回字母头像） */
  author_avatar: string
  authored_at: string
  committer_name: string
  committed_at: string
  parents: string[]
  files: CommitFile[]
  files_changed: number
  insertions: number
  deletions: number
}

export interface GitBranch {
  name: string
  type: 'local' | 'remote'
  current: boolean
  upstream: string
  ahead: number
  behind: number
  gone: boolean
  last_commit_at: string
  has_commit: boolean
}

export interface BranchList {
  current: string
  local: GitBranch[]
  remote: GitBranch[]
}

export type GitAuthType = 'none' | 'password' | 'token' | 'ssh'

export interface GitRemote {
  name: string
  fetch_url: string
  push_url: string
  auth_type: GitAuthType
  username: string
  has_secret: boolean
  key_path: string
  has_passphrase: boolean
}

export interface RemoteInput {
  name: string
  fetch_url: string
  push_url?: string
  auth_type: GitAuthType
  username?: string
  secret?: string
  key_path?: string
  passphrase?: string
  clear_secret?: boolean
  clear_passphrase?: boolean
}

export interface PushInput {
  remote: string
  local_branch: string
  remote_branch: string
  set_upstream: boolean
  force_with_lease: boolean
}

export interface CommitQuery {
  branch?: string
  author?: string
  q?: string
  date?: string
  page?: number
  page_size?: number
  repo?: string
}

function base(projectId: string) {
  return `/projects/${projectId}/git`
}

/** repo 为相对项目根目录的仓库路径，空字符串表示根仓库。 */
function query(repo: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams(extra)
  if (repo) params.set('repo', repo)
  const text = params.toString()
  return text ? `?${text}` : ''
}

export function fetchRepos(projectId: string): Promise<GitRepo[]> {
  return api.get<GitRepo[]>(`${base(projectId)}/repos`)
}

export function fetchSummary(projectId: string, repo = ''): Promise<GitSummary> {
  return api.get<GitSummary>(`${base(projectId)}/summary${query(repo)}`)
}

export function initRepo(projectId: string): Promise<{ branch: string; output: string }> {
  return api.post<{ branch: string; output: string }>(`${base(projectId)}/init`)
}

/** days 表示截至今天的近 N 天；未指定时按自然年统计。 */
export function fetchHeatmap(
  projectId: string,
  repo = '',
  options: { year?: number; days?: number } = {},
): Promise<Heatmap> {
  const extra: Record<string, string> = {}
  if (options.days) extra.days = String(options.days)
  else if (options.year) extra.year = String(options.year)
  return api.get<Heatmap>(`${base(projectId)}/heatmap${query(repo, extra)}`)
}

export function fetchCommits(projectId: string, query: CommitQuery = {}): Promise<CommitPage> {
  const params = new URLSearchParams()
  if (query.branch) params.set('branch', query.branch)
  if (query.author) params.set('author', query.author)
  if (query.q) params.set('q', query.q)
  if (query.date) params.set('date', query.date)
  if (query.repo) params.set('repo', query.repo)
  params.set('page', String(query.page ?? 1))
  params.set('page_size', String(query.page_size ?? 30))
  return api.get<CommitPage>(`${base(projectId)}/commits?${params.toString()}`)
}

export function fetchCommit(projectId: string, sha: string, repo = ''): Promise<CommitDetail> {
  return api.get<CommitDetail>(`${base(projectId)}/commits/${sha}${query(repo)}`)
}

export function fetchCommitDiff(
  projectId: string,
  sha: string,
  path: string,
  repo = '',
): Promise<{ sha: string; path: string; patch: string }> {
  return api.get<{ sha: string; path: string; patch: string }>(
    `${base(projectId)}/commits/${sha}/diff${query(repo, { path })}`,
  )
}

export function fetchStatus(projectId: string, repo = ''): Promise<ChangeStatus> {
  return api.get<ChangeStatus>(`${base(projectId)}/status${query(repo)}`)
}

/** 查询文件指定行的最后一次提交；不传 repo 时由后端自动定位所属仓库。 */
export function fetchFileBlame(
  projectId: string,
  path: string,
  line: number,
  repo?: string,
): Promise<GitBlame> {
  const params = new URLSearchParams({ path, line: String(line) })
  if (repo !== undefined) params.set('repo', repo)
  return api.get<GitBlame>(`${base(projectId)}/blame?${params.toString()}`)
}

export function fetchWorkDiff(
  projectId: string,
  path: string,
  staged: boolean,
  repo = '',
): Promise<{ path: string; staged: boolean; patch: string; binary: boolean }> {
  return api.get(`${base(projectId)}/work-diff${query(repo, { path, staged: String(staged) })}`)
}

export function stagePaths(projectId: string, paths: string[], repo = ''): Promise<void> {
  return api.post<void>(`${base(projectId)}/stage`, { paths, repo })
}

export function unstagePaths(projectId: string, paths: string[], repo = ''): Promise<void> {
  return api.post<void>(`${base(projectId)}/unstage`, { paths, repo })
}

export function discardPaths(projectId: string, paths: string[], repo = ''): Promise<void> {
  return api.post<void>(`${base(projectId)}/discard`, { paths, repo })
}

export function commitChanges(
  projectId: string,
  message: string,
  body = '',
  repo = '',
): Promise<CommitResult> {
  return api.post<CommitResult>(`${base(projectId)}/commit`, { message, body, repo })
}

export function fetchGitignores(projectId: string): Promise<GitignoreFile[]> {
  return api
    .get<{ items: GitignoreFile[] }>(`${base(projectId)}/gitignore`)
    .then((data) => data.items)
}

export function fetchGitignore(projectId: string, path: string): Promise<{ path: string; content: string }> {
  return api.get(`${base(projectId)}/gitignore/content?path=${encodeURIComponent(path)}`)
}

export function saveGitignore(
  projectId: string,
  path: string,
  content: string,
): Promise<{ path: string; content: string }> {
  return api.put(`${base(projectId)}/gitignore`, { path, content })
}

export function fetchBranches(projectId: string, repo = ''): Promise<BranchList> {
  return api.get<BranchList>(`${base(projectId)}/branches${query(repo)}`)
}

export function createBranch(
  projectId: string,
  name: string,
  checkout: boolean,
  repo = '',
): Promise<{ branch: string; checked_out: boolean }> {
  return api.post<{ branch: string; checked_out: boolean }>(`${base(projectId)}/branches`, {
    name,
    checkout,
    repo,
  })
}

export function deleteBranch(projectId: string, name: string, repo = ''): Promise<void> {
  return api.delete<void>(`${base(projectId)}/branches/${encodeURIComponent(name)}${query(repo)}`)
}

/** 删除远端分支，等价于 git push <remote> --delete <branch>。 */
export function deleteRemoteBranch(
  projectId: string,
  branch: string,
  remote = '',
  repo = '',
): Promise<{ remote: string; branch: string; output: string }> {
  const extra: Record<string, string> = { branch }
  if (remote) extra.remote = remote
  return api.delete(
    `${base(projectId)}/remote-branches${query(repo, extra)}`,
  )
}

export function checkoutBranch(
  projectId: string,
  branch: string,
  repo = '',
): Promise<{ branch: string }> {
  return api.post<{ branch: string }>(`${base(projectId)}/checkout`, { branch, repo })
}

export function fetchRemotes(projectId: string, repo = ''): Promise<GitRemote[]> {
  return api.get<GitRemote[]>(`${base(projectId)}/remotes${query(repo)}`)
}

export function addRemote(projectId: string, input: RemoteInput, repo = ''): Promise<GitRemote> {
  return api.post<GitRemote>(`${base(projectId)}/remotes`, { ...input, repo })
}

export function updateRemote(
  projectId: string,
  name: string,
  input: RemoteInput,
  repo = '',
): Promise<GitRemote> {
  return api.patch<GitRemote>(
    `${base(projectId)}/remotes/${encodeURIComponent(name)}${query(repo)}`,
    input,
  )
}

export function removeRemote(projectId: string, name: string, repo = ''): Promise<void> {
  return api.delete<void>(`${base(projectId)}/remotes/${encodeURIComponent(name)}${query(repo)}`)
}

export function fetchRemote(
  projectId: string,
  remote = '',
  repo = '',
): Promise<{ output: string }> {
  return api.post<{ output: string }>(`${base(projectId)}/fetch`, { remote, repo })
}

export function activateRemote(
  projectId: string,
  name: string,
  repo = '',
): Promise<{ active_remote: string }> {
  return api.post<{ active_remote: string }>(
    `${base(projectId)}/remotes/${encodeURIComponent(name)}/activate${query(repo)}`,
  )
}

export function testRemote(
  projectId: string,
  name: string,
  repo = '',
): Promise<{ remote: string; ok: boolean; refs: number }> {
  return api.post<{ remote: string; ok: boolean; refs: number }>(
    `${base(projectId)}/remotes/${encodeURIComponent(name)}/test${query(repo)}`,
  )
}

export function pushBranch(
  projectId: string,
  input: PushInput,
  repo = '',
): Promise<{ remote: string; local_branch: string; remote_branch: string; output: string }> {
  return api.post(`${base(projectId)}/push`, { ...input, repo })
}

export function pullBranch(
  projectId: string,
  input: { remote?: string; branch?: string } = {},
  repo = '',
): Promise<{ remote: string; branch: string; output: string }> {
  return api.post(`${base(projectId)}/pull`, { ...input, repo })
}

export function unshallowRepo(
  projectId: string,
  repo = '',
): Promise<{ shallow: boolean; output: string }> {
  return api.post<{ shallow: boolean; output: string }>(`${base(projectId)}/unshallow${query(repo)}`)
}
