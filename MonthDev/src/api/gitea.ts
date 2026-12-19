import { API_BASE, api } from './client'
import type { Project } from './types'

export interface GiteaInstance {
  id: string
  name: string
  base_url: string
  auth_type: 'token' | 'basic'
  username: string
  has_secret: boolean
  created_at: string
  updated_at: string
}

export interface GiteaInstanceInput {
  name: string
  base_url: string
  auth_type: 'token' | 'basic'
  username: string
  secret: string
}

export interface GiteaRepo {
  id: number
  name: string
  full_name: string
  owner: string
  avatar_url: string
  description: string
  private: boolean
  fork: boolean
  default_branch: string
  language: string
  open_issues_count: number
  stars_count: number
  forks_count: number
  archived?: boolean
  website?: string
  watchers_count?: number
  size?: number
  /** HTTP(S) 克隆地址 */
  clone_url?: string
  /** SSH 克隆地址 */
  ssh_url?: string
  empty?: boolean
  created_at?: string
  updated_at: string
  html_url: string
}

export interface GiteaBranch {
  name: string
  protected: boolean
  sha: string
  message: string
  author: string
  date: string
}

export interface GiteaCommit {
  sha: string
  message: string
  author: string
  avatar_url: string
  date: string
  html_url: string
  /** 父提交 sha 列表，用于绘制提交泳道图 */
  parents?: string[]
}

export interface GiteaLabel {
  name: string
  color: string
}

export interface GiteaComment {
  kind: 'comment'
  id: number
  user: string
  avatar_url: string
  body: string
  created_at: string
}

export interface GiteaEvent {
  kind: 'event'
  id: string
  user: string
  avatar_url: string
  label: string
  detail: string
  created_at: string
}

export type GiteaTimelineItem = GiteaComment | GiteaEvent

export interface GiteaIssue {
  number: number
  title: string
  state: string
  user: string
  avatar_url: string
  labels: GiteaLabel[]
  comments: number
  created_at: string
  updated_at: string
  html_url: string
  body?: string
  assignees?: string[]
  milestone?: string
  comments_list?: GiteaComment[]
}

export interface GiteaPull {
  number: number
  title: string
  state: string
  merged: boolean
  user: string
  avatar_url: string
  head: string
  base: string
  created_at: string
  updated_at: string
  html_url: string
  body?: string
}

export interface GiteaUserOverview {
  login: string
  full_name: string
  email: string
  avatar_url: string
  followers_count: number
  following_count: number
  created: string
  is_admin: boolean
  recent_repos: GiteaRepo[]
}

export interface GiteaHeatCell {
  date: string
  count: number
}

export interface GiteaActivity {
  id: number
  type: string
  content: string
  repo: string
  user: string
  created: string
}

export interface GiteaCommitFile {
  filename: string
  status: string
  additions: number
  deletions: number
  patch: string
}

export interface GiteaCommitDetail {
  sha: string
  message: string
  title: string
  author: string
  email: string
  date: string
  html_url: string
  stats: { total: number; additions: number; deletions: number }
  files: GiteaCommitFile[]
}

export interface GiteaDirEntry {
  name: string
  path: string
  type: 'file' | 'dir'
  size: number
  /** 仅 meta 查询返回：该条目最后一次提交 */
  last_commit?: GiteaEntryCommit | null
}

export interface GiteaEntryCommit {
  message: string
  author: string
  date: string
}

export interface GiteaDirListing {
  type: 'dir'
  path: string
  entries: GiteaDirEntry[]
}

export interface GiteaFileContent {
  type: 'file'
  path: string
  name: string
  size: number
  sha: string
  html_url: string
  binary: boolean
  truncated: boolean
  content: string
}

export type GiteaContents = GiteaDirListing | GiteaFileContent

export interface GiteaRelease {
  id: number
  tag: string
  name: string
  body: string
  draft: boolean
  prerelease: boolean
  author: string
  created_at: string
  html_url: string
}

export interface GiteaActionTask {
  id: number
  name: string
  status: string
  workflow: string
  head_branch: string
  event: string
  started_at: string
  stopped_at: string
  display_title: string
}

export interface GiteaNotification {
  id: string
  repo: string
  title: string
  type: string
  state: string
  unread: boolean
  updated_at: string
  /** issues / pulls，空串表示不能站内定位 */
  kind: string
  number: number
  html_url: string
}

export interface GiteaLabelOption {
  id: number
  name: string
  color: string
  description: string
}

export interface GiteaAssignee {
  login: string
  full_name: string
  avatar_url: string
}

export interface GiteaCollaborator extends GiteaAssignee {
  /** owner / read / write / admin，回读失败时为空 */
  permission: string
}

export interface GiteaUserOption extends GiteaAssignee {
  email: string
}

export interface GiteaActionRun {
  id: number
  title: string
  workflow: string
  status: string
  conclusion: string
  event: string
  head_branch: string
  started_at: string
  stopped_at: string
}

export interface GiteaActionJob {
  id: number
  name: string
  status: string
  conclusion: string
  started_at: string
  stopped_at: string
}

export interface GiteaSearchResult {
  repos: GiteaRepo[]
  issues: GiteaIssue[]
  users: Array<{ login: string; full_name: string; avatar_url: string; email: string }>
}

export interface GiteaOrg {
  id: number
  name: string
  display_name: string
  description: string
  avatar_url: string
  website: string
  location: string
  visibility: string
  repo_count: number
  html_url: string
}

export interface GiteaOrgMember {
  login: string
  full_name: string
  avatar_url: string
  email: string
}

export interface GiteaOrgTeam {
  id: number
  name: string
  description: string
  permission: string
  includes_all_repositories: boolean
}

export interface PageResult<T> {
  items: T[]
  total: number
}

export interface ListQuery {
  page?: number
  pageSize?: number
  q?: string
  state?: string
  ref?: string
}

function withInstance(instance: string, extra: Record<string, string | number | undefined> = {}) {
  const params = new URLSearchParams()
  if (instance) params.set('instance', instance)
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === '') continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

function repoBase(owner: string, repo: string) {
  return `/gitea/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
}

export function listGiteaInstances(): Promise<GiteaInstance[]> {
  return api.get<GiteaInstance[]>('/gitea/instances')
}

export function createGiteaInstance(input: GiteaInstanceInput): Promise<GiteaInstance> {
  return api.post<GiteaInstance>('/gitea/instances', input)
}

export function updateGiteaInstance(
  id: string,
  input: GiteaInstanceInput,
): Promise<GiteaInstance> {
  return api.put<GiteaInstance>(`/gitea/instances/${id}`, input)
}

export function deleteGiteaInstance(id: string): Promise<void> {
  return api.delete<void>(`/gitea/instances/${id}`)
}

export function testGiteaConnection(
  input: GiteaInstanceInput & { id?: string },
): Promise<{ login: string; name: string; avatar_url: string }> {
  return api.post<{ login: string; name: string; avatar_url: string }>(
    '/gitea/instances/test',
    input,
  )
}

export function fetchGiteaUser(instance: string): Promise<GiteaUserOverview> {
  return api.get<GiteaUserOverview>(`/gitea/user${withInstance(instance)}`)
}

export function fetchGiteaHeatmap(instance: string, login: string): Promise<GiteaHeatCell[]> {
  return api.get<GiteaHeatCell[]>(`/gitea/heatmap${withInstance(instance, { login })}`)
}

export function fetchGiteaActivities(
  instance: string,
  login: string,
  page = 1,
  pageSize = 20,
): Promise<{ items: GiteaActivity[]; hasMore: boolean }> {
  return api.get<{ items: GiteaActivity[]; hasMore: boolean }>(
    `/gitea/activities${withInstance(instance, { login, page, pageSize })}`,
  )
}

export function listGiteaRepos(
  instance: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaRepo>> {
  return api.get<PageResult<GiteaRepo>>(`/gitea/repos${withInstance(instance, { ...query })}`)
}

export function fetchGiteaRepo(instance: string, owner: string, repo: string): Promise<GiteaRepo> {
  return api.get<GiteaRepo>(`${repoBase(owner, repo)}${withInstance(instance)}`)
}

/** 语言 → 字节数，用于绘制语言占比条。 */
export function fetchGiteaRepoLanguages(
  instance: string,
  owner: string,
  repo: string,
): Promise<Record<string, number>> {
  return api.get<Record<string, number>>(
    `${repoBase(owner, repo)}/languages${withInstance(instance)}`,
  )
}

export function listGiteaBranches(
  instance: string,
  owner: string,
  repo: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaBranch>> {
  return api.get<PageResult<GiteaBranch>>(
    `${repoBase(owner, repo)}/branches${withInstance(instance, { ...query })}`,
  )
}

export function listGiteaCommits(
  instance: string,
  owner: string,
  repo: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaCommit>> {
  return api.get<PageResult<GiteaCommit>>(
    `${repoBase(owner, repo)}/commits${withInstance(instance, { ...query })}`,
  )
}

export function fetchGiteaCommit(
  instance: string,
  owner: string,
  repo: string,
  sha: string,
): Promise<GiteaCommitDetail> {
  return api.get<GiteaCommitDetail>(
    `${repoBase(owner, repo)}/commits/${encodeURIComponent(sha)}${withInstance(instance)}`,
  )
}

export function fetchGiteaContents(
  instance: string,
  owner: string,
  repo: string,
  path = '',
  ref = '',
): Promise<GiteaContents> {
  return api.get<GiteaContents>(
    `${repoBase(owner, repo)}/contents${withInstance(instance, { path, ref })}`,
  )
}

/** 目录列表附带每个条目的最后一次提交（用于「最后提交 / 最后更新」列）。 */
export function fetchGiteaContentsMeta(
  instance: string,
  owner: string,
  repo: string,
  path = '',
  ref = '',
): Promise<GiteaContents> {
  return api.get<GiteaContents>(
    `${repoBase(owner, repo)}/contents${withInstance(instance, { path, ref, meta: '1' })}`,
  )
}

export interface GiteaUploadInput {
  branch: string
  message: string
  /** content 为 base64 */
  files: Array<{ path: string; content: string }>
}

export interface GiteaUploadResult {
  branch: string
  sha: string
  files: number
  message: string
}

/** 上传文件 / 文件夹：后端临时克隆后一次性提交推送。 */
export function uploadGiteaFiles(
  instance: string,
  owner: string,
  repo: string,
  input: GiteaUploadInput,
): Promise<GiteaUploadResult> {
  return api.post<GiteaUploadResult>(
    `${repoBase(owner, repo)}/files/upload${withInstance(instance)}`,
    input,
  )
}

/** 源码 zip 下载地址（由后端带鉴权取回）。 */
export function giteaArchiveUrl(
  instance: string,
  owner: string,
  repo: string,
  ref = '',
): string {
  return `${API_BASE}${repoBase(owner, repo)}/archive${withInstance(instance, { ref })}`
}

/** 把仓库克隆到本地工作区并注册成项目（后端带上实例凭据）。 */
export function cloneGiteaRepo(
  instance: string,
  owner: string,
  repo: string,
  input: { name: string; branch: string },
): Promise<Project> {
  return api.post<Project>(`${repoBase(owner, repo)}/clone`, { instance, ...input })
}

/** 原始文件地址（由后端带鉴权取回），用于图片等二进制预览。 */
export function giteaRawFileUrl(
  instance: string,
  owner: string,
  repo: string,
  path: string,
  ref = '',
): string {
  return `${API_BASE}${repoBase(owner, repo)}/raw${withInstance(instance, { path, ref })}`
}

export function listGiteaIssues(
  instance: string,
  owner: string,
  repo: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaIssue>> {
  return api.get<PageResult<GiteaIssue>>(
    `${repoBase(owner, repo)}/issues${withInstance(instance, { ...query })}`,
  )
}

export function fetchGiteaIssue(
  instance: string,
  owner: string,
  repo: string,
  index: number,
): Promise<GiteaIssue> {
  return api.get<GiteaIssue>(
    `${repoBase(owner, repo)}/issues/${index}${withInstance(instance)}`,
  )
}

export function fetchGiteaTimeline(
  instance: string,
  owner: string,
  repo: string,
  index: number,
): Promise<GiteaTimelineItem[]> {
  return api.get<GiteaTimelineItem[]>(
    `${repoBase(owner, repo)}/issues/${index}/timeline${withInstance(instance)}`,
  )
}

export function listGiteaPulls(
  instance: string,
  owner: string,
  repo: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaPull>> {
  return api.get<PageResult<GiteaPull>>(
    `${repoBase(owner, repo)}/pulls${withInstance(instance, { ...query })}`,
  )
}

export function fetchGiteaPull(
  instance: string,
  owner: string,
  repo: string,
  index: number,
): Promise<GiteaPull> {
  return api.get<GiteaPull>(`${repoBase(owner, repo)}/pulls/${index}${withInstance(instance)}`)
}

export function createGiteaIssue(
  instance: string,
  owner: string,
  repo: string,
  title: string,
  body: string,
  assignees: string[] = [],
): Promise<GiteaIssue> {
  return api.post<GiteaIssue>(`${repoBase(owner, repo)}/issues${withInstance(instance)}`, {
    title,
    body,
    assignees,
  })
}

export function commentGiteaIssue(
  instance: string,
  owner: string,
  repo: string,
  index: number,
  body: string,
): Promise<GiteaComment> {
  return api.post<GiteaComment>(
    `${repoBase(owner, repo)}/issues/${index}/comments${withInstance(instance)}`,
    { body },
  )
}

export function updateGiteaIssueState(
  instance: string,
  owner: string,
  repo: string,
  index: number,
  state: 'open' | 'closed',
): Promise<GiteaIssue> {
  return api.patch<GiteaIssue>(
    `${repoBase(owner, repo)}/issues/${index}${withInstance(instance)}`,
    { state },
  )
}

export function commentGiteaPull(
  instance: string,
  owner: string,
  repo: string,
  index: number,
  body: string,
): Promise<GiteaComment> {
  return api.post<GiteaComment>(
    `${repoBase(owner, repo)}/pulls/${index}/comments${withInstance(instance)}`,
    { body },
  )
}

export function reviewGiteaPull(
  instance: string,
  owner: string,
  repo: string,
  index: number,
  event: 'APPROVED' | 'COMMENT' | 'REQUEST_CHANGES',
  body = '',
): Promise<void> {
  return api.post<void>(
    `${repoBase(owner, repo)}/pulls/${index}/reviews${withInstance(instance)}`,
    { event, body },
  )
}

export function mergeGiteaPull(
  instance: string,
  owner: string,
  repo: string,
  index: number,
  method: 'merge' | 'rebase' | 'rebase-merge' | 'squash' | 'fast-forward-only',
): Promise<void> {
  return api.post<void>(
    `${repoBase(owner, repo)}/pulls/${index}/merge${withInstance(instance)}`,
    { method },
  )
}

export interface GiteaRepoInput {
  name: string
  description: string
  private: boolean
  auto_init: boolean
  default_branch: string
}

export interface GiteaRepoEdit {
  name?: string
  description?: string
  private?: boolean
  default_branch?: string
  archived?: boolean
  website?: string
}

export interface GiteaFileWriteInput {
  path: string
  content: string
  message: string
  branch: string
  sha: string
}

export interface GiteaFileDeleteInput {
  path: string
  message: string
  branch: string
  sha: string
}

export interface GiteaTag {
  name: string
  sha: string
}

export interface GiteaReleaseInput {
  tag: string
  target: string
  name: string
  body: string
  draft: boolean
  prerelease: boolean
}

export function createGiteaRepo(
  instance: string,
  input: GiteaRepoInput,
): Promise<GiteaRepo> {
  return api.post<GiteaRepo>(`/gitea/repos${withInstance(instance)}`, input)
}

export interface GiteaPublishInput {
  project_id: string
  instance: string
  /** 子仓库相对路径，空字符串表示根仓库 */
  repo: string
  remote: string
  name: string
  description: string
  private: boolean
  branch: string
}

export interface GiteaPublishResult {
  repo: GiteaRepo
  remote: string
  branch: string
}

/** 在 Gitea 新建空仓库，并把它配置成本地仓库的远程后推送当前分支。 */
export function publishGiteaRepo(input: GiteaPublishInput): Promise<GiteaPublishResult> {
  return api.post<GiteaPublishResult>('/gitea/publish', input)
}

export function updateGiteaRepo(
  instance: string,
  owner: string,
  repo: string,
  input: GiteaRepoEdit,
): Promise<GiteaRepo> {
  return api.patch<GiteaRepo>(`${repoBase(owner, repo)}${withInstance(instance)}`, input)
}

export function uploadGiteaRepoAvatar(
  instance: string,
  owner: string,
  repo: string,
  file: File,
): Promise<void> {
  const body = new FormData()
  body.append('file', file, file.name)
  return api.upload<void>(`${repoBase(owner, repo)}/avatar${withInstance(instance)}`, body)
}

export function removeGiteaRepoAvatar(
  instance: string,
  owner: string,
  repo: string,
): Promise<void> {
  return api.delete<void>(`${repoBase(owner, repo)}/avatar${withInstance(instance)}`)
}

export function writeGiteaFile(
  instance: string,
  owner: string,
  repo: string,
  input: GiteaFileWriteInput,
): Promise<{ path: string; sha: string; commit_sha: string; message: string }> {
  return api.put<{ path: string; sha: string; commit_sha: string; message: string }>(
    `${repoBase(owner, repo)}/files${withInstance(instance)}`,
    input,
  )
}

export function deleteGiteaFile(
  instance: string,
  owner: string,
  repo: string,
  input: GiteaFileDeleteInput,
): Promise<void> {
  return api.post<void>(`${repoBase(owner, repo)}/files/delete${withInstance(instance)}`, input)
}

export function createGiteaBranch(
  instance: string,
  owner: string,
  repo: string,
  name: string,
  from = '',
): Promise<{ name: string }> {
  return api.post<{ name: string }>(
    `${repoBase(owner, repo)}/branches${withInstance(instance)}`,
    { name, from },
  )
}

export function deleteGiteaBranch(
  instance: string,
  owner: string,
  repo: string,
  name: string,
): Promise<void> {
  return api.post<void>(
    `${repoBase(owner, repo)}/branches/delete${withInstance(instance)}`,
    { name },
  )
}

export function createGiteaPull(
  instance: string,
  owner: string,
  repo: string,
  input: { title: string; body: string; head: string; base: string },
): Promise<GiteaPull> {
  return api.post<GiteaPull>(`${repoBase(owner, repo)}/pulls${withInstance(instance)}`, input)
}

export function listGiteaTags(
  instance: string,
  owner: string,
  repo: string,
): Promise<GiteaTag[]> {
  return api.get<GiteaTag[]>(`${repoBase(owner, repo)}/tags${withInstance(instance)}`)
}

export function createGiteaRelease(
  instance: string,
  owner: string,
  repo: string,
  input: GiteaReleaseInput,
): Promise<GiteaRelease> {
  return api.post<GiteaRelease>(
    `${repoBase(owner, repo)}/releases${withInstance(instance)}`,
    input,
  )
}

export function listGiteaReleases(
  instance: string,
  owner: string,
  repo: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaRelease>> {
  return api.get<PageResult<GiteaRelease>>(
    `${repoBase(owner, repo)}/releases${withInstance(instance, { ...query })}`,
  )
}

export function listGiteaActionTasks(
  instance: string,
  owner: string,
  repo: string,
): Promise<GiteaActionTask[]> {
  return api.get<GiteaActionTask[]>(
    `${repoBase(owner, repo)}/actions/tasks${withInstance(instance)}`,
  )
}

export function listGiteaActionRuns(
  instance: string,
  owner: string,
  repo: string,
): Promise<GiteaActionRun[]> {
  return api.get<GiteaActionRun[]>(
    `${repoBase(owner, repo)}/actions/runs${withInstance(instance)}`,
  )
}

export function listGiteaActionJobs(
  instance: string,
  owner: string,
  repo: string,
  runId: number,
): Promise<GiteaActionJob[]> {
  return api.get<GiteaActionJob[]>(
    `${repoBase(owner, repo)}/actions/runs/${runId}/jobs${withInstance(instance)}`,
  )
}

export function fetchGiteaActionLogs(
  instance: string,
  owner: string,
  repo: string,
  jobId: number,
): Promise<{ logs: string }> {
  return api.get<{ logs: string }>(
    `${repoBase(owner, repo)}/actions/jobs/${jobId}/logs${withInstance(instance)}`,
  )
}

export function rerunGiteaAction(
  instance: string,
  owner: string,
  repo: string,
  runId: number,
): Promise<void> {
  return api.post<void>(
    `${repoBase(owner, repo)}/actions/runs/${runId}/rerun${withInstance(instance)}`,
    {},
  )
}

export function fetchGiteaLabels(
  instance: string,
  owner: string,
  repo: string,
): Promise<GiteaLabelOption[]> {
  return api.get<GiteaLabelOption[]>(`${repoBase(owner, repo)}/labels${withInstance(instance)}`)
}

export function fetchGiteaAssignees(
  instance: string,
  owner: string,
  repo: string,
): Promise<GiteaAssignee[]> {
  return api.get<GiteaAssignee[]>(
    `${repoBase(owner, repo)}/assignees${withInstance(instance)}`,
  )
}

export function updateGiteaIssueMeta(
  instance: string,
  owner: string,
  repo: string,
  index: number,
  input: { labels?: number[]; assignees?: string[] },
): Promise<GiteaIssue> {
  return api.patch<GiteaIssue>(
    `${repoBase(owner, repo)}/issues/${index}/meta${withInstance(instance)}`,
    input,
  )
}

export function listGiteaCollaborators(
  instance: string,
  owner: string,
  repo: string,
): Promise<GiteaCollaborator[]> {
  return api.get<GiteaCollaborator[]>(
    `${repoBase(owner, repo)}/collaborators${withInstance(instance)}`,
  )
}

export function addGiteaCollaborator(
  instance: string,
  owner: string,
  repo: string,
  input: { login: string; permission: string },
): Promise<void> {
  return api.put<void>(
    `${repoBase(owner, repo)}/collaborators${withInstance(instance)}`,
    input,
  )
}

export function removeGiteaCollaborator(
  instance: string,
  owner: string,
  repo: string,
  login: string,
): Promise<void> {
  return api.delete<void>(
    `${repoBase(owner, repo)}/collaborators/${encodeURIComponent(login)}${withInstance(instance)}`,
  )
}

export function searchGiteaUsers(
  instance: string,
  q: string,
): Promise<GiteaUserOption[]> {
  return api.get<GiteaUserOption[]>(`/gitea/users/search${withInstance(instance, { q })}`)
}

export function deleteGiteaRepo(
  instance: string,
  owner: string,
  repo: string,
): Promise<void> {
  return api.delete<void>(`${repoBase(owner, repo)}${withInstance(instance)}`)
}

export function listGiteaOrgs(
  instance: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaOrg>> {
  return api.get<PageResult<GiteaOrg>>(`/gitea/orgs${withInstance(instance, { ...query })}`)
}

export function fetchGiteaOrg(instance: string, org: string): Promise<GiteaOrg> {
  return api.get<GiteaOrg>(`/gitea/orgs/${encodeURIComponent(org)}${withInstance(instance)}`)
}

export function listGiteaOrgRepos(
  instance: string,
  org: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaRepo>> {
  return api.get<PageResult<GiteaRepo>>(
    `/gitea/orgs/${encodeURIComponent(org)}/repos${withInstance(instance, { ...query })}`,
  )
}

export function listGiteaOrgMembers(
  instance: string,
  org: string,
  query: ListQuery = {},
): Promise<PageResult<GiteaOrgMember>> {
  return api.get<PageResult<GiteaOrgMember>>(
    `/gitea/orgs/${encodeURIComponent(org)}/members${withInstance(instance, { ...query })}`,
  )
}

export function listGiteaOrgTeams(instance: string, org: string): Promise<GiteaOrgTeam[]> {
  return api.get<GiteaOrgTeam[]>(
    `/gitea/orgs/${encodeURIComponent(org)}/teams${withInstance(instance)}`,
  )
}

export function listGiteaNotifications(instance: string): Promise<GiteaNotification[]> {
  return api.get<GiteaNotification[]>(`/gitea/notifications${withInstance(instance)}`)
}

export function markGiteaNotificationsRead(
  instance: string,
  ids: Array<string | number> = [],
): Promise<void> {
  return api.post<void>(`/gitea/notifications/read${withInstance(instance)}`, { ids })
}

export function searchGitea(
  instance: string,
  q: string,
  type: 'all' | 'issues' | 'users' = 'all',
): Promise<GiteaSearchResult> {
  return api.get<GiteaSearchResult>(`/gitea/search${withInstance(instance, { q, type })}`)
}
