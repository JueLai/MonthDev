import { readFileSync } from 'node:fs'
import path from 'node:path'

import { HttpError } from '../../lib/errors.js'
import { normalizeRelative } from '../../lib/paths.js'
import { getProject, projectPath } from '../projects.js'
import { findInstanceByRemote, userAvatars } from '../gitea/index.js'
import { findRepoForFile, repoDir, scanProject } from '../repos.js'
import { credentialMap, recordedActive, repoRun, requireRepo, validateRev } from './base.js'

const COMMIT_FORMAT = '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%aI%x1f%D%x1f%P'
const HEATMAP_TTL = 60_000

const STATUS_KINDS: Record<string, string> = {
  M: 'modified',
  T: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
}

const heatmapCache = new Map<string, { at: number; data: unknown }>()

// ------------------------------------------------------------ 日期工具

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function toISODate(value: Date): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}

function parseISODate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!match) return null
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? null : date
}

function addDays(value: Date, delta: number): Date {
  const copy = new Date(value.getFullYear(), value.getMonth(), value.getDate())
  copy.setDate(copy.getDate() + delta)
  return copy
}

function rangeDays(start: Date, end: Date): string[] {
  const days: string[] = []
  let cursor = start
  while (cursor <= end) {
    days.push(toISODate(cursor))
    cursor = addDays(cursor, 1)
  }
  return days
}

interface DayCount {
  date: string
  count: number
}

function computeStreaks(days: DayCount[], year: number): [number, number] {
  let longest = 0
  let running = 0
  for (const item of days) {
    if (item.count > 0) {
      running += 1
      longest = Math.max(longest, running)
    } else {
      running = 0
    }
  }

  const counts = new Map(days.map((item) => [item.date, item.count]))
  const today = new Date()
  let streak = 0
  if (year === today.getFullYear()) {
    let cursor = (counts.get(toISODate(today)) ?? 0) > 0 ? today : addDays(today, -1)
    while (cursor.getFullYear() === year && (counts.get(toISODate(cursor)) ?? 0) > 0) {
      streak += 1
      cursor = addDays(cursor, -1)
    }
  }
  return [streak, longest]
}

function computeRangeStreaks(days: DayCount[], end: Date): [number, number] {
  let longest = 0
  let running = 0
  for (const item of days) {
    if (item.count > 0) {
      running += 1
      longest = Math.max(longest, running)
    } else {
      running = 0
    }
  }

  const counts = new Map(days.map((item) => [item.date, item.count]))
  let cursor = (counts.get(toISODate(end)) ?? 0) > 0 ? end : addDays(end, -1)
  let streak = 0
  while ((counts.get(toISODate(cursor)) ?? 0) > 0) {
    streak += 1
    cursor = addDays(cursor, -1)
  }
  return [streak, longest]
}

// ------------------------------------------------------------ 仓库列表

export async function listRepos(projectId: string): Promise<Array<Record<string, unknown>>> {
  const project = getProject(projectId)
  const { repos } = await scanProject(projectId)
  const items: Array<Record<string, unknown>> = []

  for (const repoPath of repos) {
    const head = await repoRun(projectId, repoPath, ['symbolic-ref', '--short', '-q', 'HEAD'], {
      timeoutMs: 10_000,
    })
    const detached = head.code !== 0
    let branch = head.stdout.trim()
    if (detached) {
      const sha = await repoRun(projectId, repoPath, ['rev-parse', '--short', 'HEAD'], {
        timeoutMs: 10_000,
      })
      branch = sha.stdout.trim()
    }

    const status = await repoRun(
      projectId,
      repoPath,
      ['status', '--porcelain=v1', '--untracked-files=normal'],
      { timeoutMs: 10_000 }
    )
    const changed =
      status.code === 0 ? status.stdout.split(/\r?\n/).filter((line) => line.trim()).length : 0

    items.push({
      path: repoPath,
      name: repoPath ? path.basename(repoPath) : project.name,
      branch,
      detached,
      changed,
    })
  }

  return items
}

// ------------------------------------------------------------ 概览

export async function summary(projectId: string, repo = ''): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)

  const status = await repoRun(
    projectId,
    repo,
    ['status', '--porcelain=v1', '--branch', '--untracked-files=normal'],
    { timeoutMs: 30_000 }
  )
  if (status.code !== 0) throw new HttpError(400, '该目录不是 Git 仓库')

  let branch = ''
  let detached = false
  let upstream = ''
  let ahead = 0
  let behind = 0
  const changed = { modified: 0, added: 0, deleted: 0, untracked: 0, total: 0 }

  const lines = status.stdout.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (index === 0 && line.startsWith('## ')) {
      let header = line.slice(3)
      if (header.startsWith('No commits yet on ')) {
        branch = header.slice('No commits yet on '.length)
      } else if (header.startsWith('Initial commit on ')) {
        branch = header.slice('Initial commit on '.length)
      } else if (header.startsWith('HEAD (no branch)')) {
        detached = true
        const sha = await repoRun(projectId, repo, ['rev-parse', '--short', 'HEAD'], {
          timeoutMs: 10_000,
        })
        branch = sha.stdout.trim()
      } else {
        let track = ''
        const bracket = header.indexOf(' [')
        if (bracket >= 0) {
          track = header.slice(bracket + 2).replace(/\]$/, '')
          header = header.slice(0, bracket)
        }
        if (header.includes('...')) {
          const [left, right] = header.split('...', 2)
          branch = left ?? ''
          upstream = right ?? ''
        } else {
          branch = header
        }
        const aheadMatch = /ahead (\d+)/.exec(track)
        const behindMatch = /behind (\d+)/.exec(track)
        ahead = aheadMatch ? Number(aheadMatch[1]) : 0
        behind = behindMatch ? Number(behindMatch[1]) : 0
      }
      continue
    }

    if (!line.trim()) continue
    const code = line.slice(0, 2)
    changed.total += 1
    if (code === '??') changed.untracked += 1
    else if (code.includes('D')) changed.deleted += 1
    else if (code.includes('A')) changed.added += 1
    else changed.modified += 1
  }

  const shallowResult = await repoRun(projectId, repo, ['rev-parse', '--is-shallow-repository'], {
    timeoutMs: 10_000,
  })
  const shallow = shallowResult.stdout.trim() === 'true'

  const recorded = recordedActive(projectId, repo)
  const active = recorded || (upstream.includes('/') ? upstream.split('/', 1)[0] : '')

  return {
    project_id: projectId,
    repo,
    branch,
    detached,
    upstream,
    active_remote: active,
    ahead,
    behind,
    changed,
    shallow,
  }
}

// ------------------------------------------------------------ 变更

function numstatMap(
  projectId: string,
  repo: string,
  args: string[]
): Promise<Map<string, [number, number]>> {
  return repoRun(projectId, repo, args, { timeoutMs: 30_000 }).then((result) => {
    const data = new Map<string, [number, number]>()
    if (result.code !== 0) return data
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const parts = line.split('\t')
      if (parts.length < 3) continue
      const [added, removed] = parts
      const filePath = parts.slice(2).join('\t')
      data.set(filePath, [
        /^\d+$/.test(added ?? '') ? Number(added) : 0,
        /^\d+$/.test(removed ?? '') ? Number(removed) : 0,
      ])
    }
    return data
  })
}

async function untrackedLines(
  projectId: string,
  repo: string,
  relative: string
): Promise<[number, number]> {
  const root = projectPath(projectId)
  const { readFile, stat } = await import('node:fs/promises')
  const target = path.resolve(root, relative)

  try {
    const info = await stat(target)
    if (!info.isFile() || info.size > 512 * 1024) return [0, 0]
    const data = await readFile(target)
    if (data.includes(0)) return [0, 0]
    let lines = data.reduce((total, byte) => (byte === 0x0a ? total + 1 : total), 0)
    if (data.length && data[data.length - 1] !== 0x0a) lines += 1
    return [lines, 0]
  } catch {
    return [0, 0]
  }
}

export async function status(projectId: string, repo = ''): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)

  const result = await repoRun(
    projectId,
    repo,
    ['status', '--porcelain=v1', '-z', '--untracked-files=all'],
    { timeoutMs: 30_000 }
  )

  const entries = result.stdout.split('\0')
  const changes: Array<Record<string, unknown>> = []
  let index = 0

  while (index < entries.length) {
    const entry = entries[index] ?? ''
    index += 1
    if (!entry) continue

    const code = entry.slice(0, 2)
    const filePath = entry.slice(3)
    let origPath = ''
    if ((code[0] === 'R' || code[0] === 'C') && index < entries.length) {
      origPath = entries[index] ?? ''
      index += 1
    }

    const stagedStatus = code[0] ?? ' '
    const workStatus = code[1] ?? ' '
    const untracked = code === '??'
    let kind: string
    if (untracked) kind = 'untracked'
    else if (code.includes('U') || code === 'AA' || code === 'DD') kind = 'conflict'
    else {
      const marker = ' ?!'.includes(stagedStatus) ? workStatus : stagedStatus
      kind = STATUS_KINDS[marker] ?? 'modified'
    }

    changes.push({
      path: filePath,
      orig_path: origPath,
      index_status: stagedStatus,
      work_status: workStatus,
      staged: !untracked && !' ?!'.includes(stagedStatus),
      kind,
    })
  }

  const stagedStats = await numstatMap(projectId, repo, [
    'diff',
    '--cached',
    '--numstat',
    '--no-renames',
  ])
  const workStats = await numstatMap(projectId, repo, ['diff', '--numstat', '--no-renames'])

  const totals = { additions: 0, deletions: 0 }
  for (const item of changes) {
    const filePath = String(item.path)
    let additions = 0
    let deletions = 0

    if (item.kind === 'untracked') {
      ;[additions, deletions] = await untrackedLines(projectId, repo, filePath)
    } else if (item.kind === 'conflict') {
      additions = 0
      deletions = 0
    } else if (item.staged) {
      ;[additions, deletions] = stagedStats.get(filePath) ?? [0, 0]
    } else {
      ;[additions, deletions] = workStats.get(filePath) ?? [0, 0]
    }

    item.additions = additions
    item.deletions = deletions
    totals.additions += additions
    totals.deletions += deletions
  }

  const stagedCount = changes.filter((item) => item.staged).length
  return {
    items: changes,
    staged: stagedCount,
    unstaged: changes.length - stagedCount,
    additions: totals.additions,
    deletions: totals.deletions,
  }
}

export async function workDiff(
  projectId: string,
  relative: string,
  staged = false,
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  const clean = normalizeRelative(relative)
  if (!clean) throw new HttpError(400, '文件路径无效')

  let patch: string
  if (staged) {
    patch = (await repoRun(projectId, repo, ['diff', '--cached', '--no-color', '--patch', '--', clean], { timeoutMs: 60_000 })).stdout
  } else {
    patch = (await repoRun(projectId, repo, ['diff', '--no-color', '--patch', '--', clean], { timeoutMs: 60_000 })).stdout
    if (!patch) {
      const tracked = await repoRun(projectId, repo, ['ls-files', '--error-unmatch', '--', clean], {
        timeoutMs: 10_000,
      })
      if (tracked.code !== 0) {
        const result = await repoRun(
          projectId,
          repo,
          ['diff', '--no-color', '--no-index', '--', '/dev/null', clean],
          { timeoutMs: 30_000 }
        )
        patch = result.code === 0 || result.code === 1 ? result.stdout : ''
      }
    }
  }

  if (patch.length > 400_000) patch = `${patch.slice(0, 400_000)}\n... diff 内容过长，已截断`

  return {
    path: clean,
    staged,
    patch,
    binary: Boolean(patch) && !patch.split(/\r?\n/).some((line) => line.startsWith('@@')),
  }
}

// ------------------------------------------------------------ 行归属

const BLAME_ZERO_SHA = /^0+$/

function emptyBlame(
  repo: string | null,
  filePath: string,
  line: number
): Record<string, unknown> {
  return { repo, path: filePath, line, uncommitted: false, commit: null }
}

/** 查询指定文件某一行的最后一次提交；未纳入版本控制或仓库不存在时 commit 为 null。 */
export async function blame(
  projectId: string,
  relative: string,
  line: number,
  repo?: string
): Promise<Record<string, unknown>> {
  const clean = normalizeRelative(relative)
  if (!clean) throw new HttpError(400, '文件路径无效')
  if (!Number.isInteger(line) || line < 1) throw new HttpError(400, '行号无效')

  const repoPath = repo === undefined ? findRepoForFile(projectId, clean) : normalizeRelative(repo)
  if (repoPath === null) return emptyBlame(null, clean, line)

  const repoPrefix = repoPath ? `${repoPath}/` : ''
  if (repoPath && !clean.startsWith(repoPrefix)) {
    throw new HttpError(400, '文件不在指定仓库内')
  }
  const fileInRepo = repoPath ? clean.slice(repoPrefix.length) : clean

  const result = await repoRun(
    projectId,
    repoPath,
    ['blame', '--line-porcelain', '-L', `${line},${line}`, '--', fileInRepo],
    { timeoutMs: 20_000 }
  )
  if (result.code !== 0) return emptyBlame(repoPath, clean, line)

  const rows = result.stdout.split(/\r?\n/)
  const sha = (rows[0] ?? '').split(' ')[0]?.replace(/^\^/, '') ?? ''
  if (!/^[0-9a-f]{4,40}$/i.test(sha)) return emptyBlame(repoPath, clean, line)
  if (BLAME_ZERO_SHA.test(sha)) {
    return { repo: repoPath, path: clean, line, uncommitted: true, commit: null }
  }

  const meta: Record<string, string> = {}
  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index] ?? ''
    if (row.startsWith('\t')) break
    const space = row.indexOf(' ')
    if (space <= 0) continue
    meta[row.slice(0, space)] = row.slice(space + 1)
  }

  const authorTime = Number(meta['author-time'])
  const authoredAt =
    Number.isFinite(authorTime) && authorTime > 0
      ? new Date(authorTime * 1000).toISOString()
      : ''

  return {
    repo: repoPath,
    path: clean,
    line,
    uncommitted: false,
    commit: {
      sha,
      short_sha: sha.slice(0, 7),
      author_name: meta['author'] ?? '',
      author_email: (meta['author-mail'] ?? '').replace(/^<|>$/g, ''),
      authored_at: authoredAt,
      message: meta['summary'] ?? '',
    },
  }
}

// ------------------------------------------------------------ 提交

function parseCommitItems(output: string): Array<Record<string, unknown>> {
  const items: Array<Record<string, unknown>> = []
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue
    const parts = line.split('\x1f')
    if (parts.length < 7) continue
    const [sha, shortSha, message, authorName, authoredAt, refs, parents] = parts
    items.push({
      sha,
      short_sha: shortSha,
      message,
      author_name: authorName,
      authored_at: authoredAt,
      refs: (refs ?? '').split(',').map((ref) => ref.trim()).filter(Boolean),
      parents: (parents ?? '').split(/\s+/).filter(Boolean),
    })
  }
  return items
}

/** 远端分支可达的提交集合；没有配置远程仓库时返回 null，前端据此不显示推送状态。 */
async function remoteReachable(projectId: string, repo: string): Promise<Set<string> | null> {
  const remotes = await repoRun(projectId, repo, ['remote'], { timeoutMs: 10_000 })
  if (remotes.code !== 0 || !remotes.stdout.trim()) return null

  const result = await repoRun(projectId, repo, ['rev-list', '--remotes'], { timeoutMs: 60_000 })
  if (result.code !== 0) return null
  return new Set(
    result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  )
}

/** 远端是已接入的 Gitea 仓库时，返回实例与仓库坐标。 */
async function remoteInstance(
  projectId: string,
  repo: string
): Promise<{ instanceId: string; owner: string; repo: string } | null> {
  const list = await repoRun(projectId, repo, ['remote'], { timeoutMs: 10_000 })
  if (list.code !== 0) return null

  for (const name of list.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    const url = await repoRun(projectId, repo, ['remote', 'get-url', name], { timeoutMs: 10_000 })
    const match = url.code === 0 ? findInstanceByRemote(url.stdout.trim()) : null
    if (match) return match
  }
  return null
}

/** 作者名 → Gitea 头像；项目远端不是 Gitea 仓库时返回空表，前端退回字母头像。 */
async function authorAvatars(
  projectId: string,
  repo: string,
  names: string[]
): Promise<Record<string, string>> {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))]
  if (!unique.length) return {}

  try {
    const remote = await remoteInstance(projectId, repo)
    if (!remote) return {}
    return await userAvatars(remote.instanceId, remote.owner, remote.repo, unique)
  } catch {
    return {}
  }
}

export async function commits(
  projectId: string,
  options: {
    branch?: string
    author?: string
    query?: string
    day?: string
    page?: number
    pageSize?: number
    repo?: string
  } = {}
): Promise<Record<string, unknown>> {
  const repo = options.repo ?? ''
  requireRepo(projectId, repo)

  const page = Math.max(1, options.page ?? 1)
  const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 30))

  let revision: string[]
  const branch = options.branch?.trim() ?? ''
  if (branch && branch !== '*') {
    await validateRev(projectId, repo, branch)
    revision = [branch]
  } else {
    revision = ['--all']
  }

  const filters: string[] = []
  if (options.author?.trim()) filters.push(`--author=${options.author.trim()}`)
  if (options.query?.trim()) filters.push('--grep', options.query.trim(), '--regexp-ignore-case')

  const day = options.day?.trim() ?? ''
  let items: Array<Record<string, unknown>> = []
  let total = 0

  if (day) {
    if (!parseISODate(day)) throw new HttpError(400, '日期格式应为 YYYY-MM-DD')

    const listing = await repoRun(
      projectId,
      repo,
      ['log', ...filters, ...revision, '--pretty=format:%H%x1f%aI'],
      { timeoutMs: 60_000 }
    )
    const shas: string[] = []
    if (listing.code === 0) {
      for (const line of listing.stdout.split(/\r?\n/)) {
        const parts = line.split('\x1f')
        if (parts.length >= 2 && (parts[1] ?? '').slice(0, 10) === day) shas.push(parts[0] ?? '')
      }
    }

    total = shas.length
    const pageShas = shas.slice((page - 1) * pageSize, page * pageSize)
    if (pageShas.length) {
      const log = await repoRun(
        projectId,
        repo,
        ['log', '--no-walk=unsorted', ...pageShas, COMMIT_FORMAT],
        { timeoutMs: 60_000 }
      )
      if (log.code === 0) items = parseCommitItems(log.stdout)
    }
  } else {
    const count = await repoRun(projectId, repo, ['rev-list', '--count', ...filters, ...revision], {
      timeoutMs: 60_000,
    })
    const raw = count.stdout.trim()
    total = count.code === 0 && /^\d+$/.test(raw) ? Number(raw) : 0

    const log = await repoRun(
      projectId,
      repo,
      [
        'log',
        ...filters,
        ...revision,
        `--skip=${(page - 1) * pageSize}`,
        `--max-count=${pageSize}`,
        COMMIT_FORMAT,
      ],
      { timeoutMs: 60_000 }
    )
    items = log.code === 0 ? parseCommitItems(log.stdout) : []
  }

  const reachable = await remoteReachable(projectId, repo)
  const avatars = await authorAvatars(
    projectId,
    repo,
    items.map((item) => String(item.author_name ?? ''))
  )
  return {
    items: items.map((item) => ({
      ...item,
      // null 表示没有远程仓库，无法判断推送状态
      pushed: reachable ? reachable.has(String(item.sha)) : null,
      author_avatar: avatars[String(item.author_name ?? '')] ?? '',
    })),
    total,
    page,
    page_size: pageSize,
    has_more: page * pageSize < total,
  }
}

export async function commitDetail(
  projectId: string,
  sha: string,
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  if (!/^[0-9a-fA-F]{4,40}$/.test(sha)) throw new HttpError(400, '提交标识无效')

  const resolved = (
    await repoRun(projectId, repo, ['rev-parse', '--verify', `${sha}^{commit}`], {
      timeoutMs: 10_000,
    })
  ).stdout.trim()

  const meta = (
    await repoRun(
      projectId,
      repo,
      [
        'show',
        '--no-patch',
        '--pretty=format:%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%cI%x1f%P',
        resolved,
      ],
      { timeoutMs: 30_000 }
    )
  ).stdout

  const parts = meta.split('\x1f')
  while (parts.length < 10) parts.push('')

  const files: Array<Record<string, unknown>> = []
  let insertions = 0
  let deletions = 0

  const numstat = await repoRun(
    projectId,
    repo,
    ['show', '--numstat', '--format=', '--find-renames', resolved],
    { timeoutMs: 60_000 }
  )
  if (numstat.code === 0) {
    for (const line of numstat.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const columns = line.split('\t')
      if (columns.length < 3) continue
      const [added, removed] = columns
      const filePath = columns.slice(2).join('\t')
      const binary = added === '-' || removed === '-'
      const additions = binary ? 0 : Number(added)
      const removals = binary ? 0 : Number(removed)
      insertions += additions
      deletions += removals
      files.push({ path: filePath, additions, deletions: removals, binary })
    }
  }

  const authorName = parts[4] ?? ''
  const avatars = await authorAvatars(projectId, repo, [authorName])

  return {
    sha: parts[0] ?? '',
    short_sha: parts[1] ?? '',
    message: parts[2] ?? '',
    body: (parts[3] ?? '').trim(),
    author_name: authorName,
    author_email: parts[5] ?? '',
    author_avatar: avatars[authorName] ?? '',
    authored_at: parts[6] ?? '',
    committer_name: parts[7] ?? '',
    committed_at: parts[8] ?? '',
    parents: (parts[9] ?? '').split(/\s+/).filter(Boolean),
    files,
    files_changed: files.length,
    insertions,
    deletions,
  }
}

export async function commitDiff(
  projectId: string,
  sha: string,
  relative: string,
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  if (!/^[0-9a-fA-F]{4,40}$/.test(sha)) throw new HttpError(400, '提交标识无效')

  const clean = normalizeRelative(relative)
  if (!clean) throw new HttpError(400, '文件路径无效')

  const resolved = (
    await repoRun(projectId, repo, ['rev-parse', '--verify', `${sha}^{commit}`], {
      timeoutMs: 10_000,
    })
  ).stdout.trim()

  let patch = (
    await repoRun(projectId, repo, ['show', '--format=', '--find-renames', resolved, '--', clean], {
      timeoutMs: 60_000,
    })
  ).stdout
  if (patch.length > 400_000) patch = `${patch.slice(0, 400_000)}\n... diff 内容过长，已截断`

  return { sha: resolved, path: clean, patch }
}

// ------------------------------------------------------------ 热力图

export async function heatmap(
  projectId: string,
  options: { year?: number; repo?: string; days?: number } = {}
): Promise<Record<string, unknown>> {
  const repo = options.repo ?? ''
  const days = options.days ?? 0
  requireRepo(projectId, repo)

  const today = new Date()
  let start: Date
  let end: Date
  let key: string

  if (days > 0) {
    end = today
    start = addDays(end, -(days - 1))
    key = `${projectId}|${repo}|days:${days}`
  } else {
    const targetYear = options.year ?? today.getFullYear()
    start = new Date(targetYear, 0, 1)
    end = new Date(targetYear, 11, 31)
    key = `${projectId}|${repo}|year:${targetYear}`
  }

  const now = Date.now()
  const cached = heatmapCache.get(key)
  if (cached && now - cached.at < HEATMAP_TTL) return cached.data as Record<string, unknown>

  const result = await repoRun(
    projectId,
    repo,
    [
      'log',
      '--all',
      `--since=${toISODate(start)} 00:00:00`,
      `--until=${toISODate(end)} 23:59:59`,
      '--date=short',
      '--pretty=format:%ad',
    ],
    { timeoutMs: 60_000 }
  )

  const counts = new Map<string, number>()
  if (result.code === 0) {
    for (const line of result.stdout.split(/\r?\n/)) {
      const value = line.trim()
      const parsed = parseISODate(value)
      if (!parsed) continue
      if (parsed >= start && parsed <= end) {
        counts.set(value, (counts.get(value) ?? 0) + 1)
      }
    }
  }

  const dayList: DayCount[] = rangeDays(start, end).map((date) => ({
    date,
    count: counts.get(date) ?? 0,
  }))

  const total = [...counts.values()].reduce((sum, value) => sum + value, 0)
  const activeDays = [...counts.values()].filter((value) => value > 0).length
  const [streak, longest] =
    days > 0 ? computeRangeStreaks(dayList, end) : computeStreaks(dayList, end.getFullYear())

  const data = {
    year: end.getFullYear(),
    start: toISODate(start),
    end: toISODate(end),
    days: dayList,
    total,
    active_days: activeDays,
    current_streak: streak,
    longest_streak: longest,
    max_count: Math.max(0, ...dayList.map((item) => item.count)),
  }

  heatmapCache.set(key, { at: now, data })
  return data
}

// ------------------------------------------------------------ 分支

function parseTrack(text: string): [number, number, boolean] {
  const aheadMatch = /ahead (\d+)/.exec(text)
  const behindMatch = /behind (\d+)/.exec(text)
  return [
    aheadMatch ? Number(aheadMatch[1]) : 0,
    behindMatch ? Number(behindMatch[1]) : 0,
    text.includes('gone'),
  ]
}

function headBranchHint(projectId: string, repo: string): string {
  try {
    const content = readFileSync(path.join(repoDir(projectId, repo), '.git', 'HEAD'), 'utf8').trim()
    const prefix = 'ref: refs/heads/'
    return content.startsWith(prefix) ? content.slice(prefix.length) : ''
  } catch {
    return ''
  }
}

export async function branches(projectId: string, repo = ''): Promise<Record<string, unknown>> {
  const result = await repoRun(
    projectId,
    repo,
    [
      'for-each-ref',
      '--format=%(refname)\t%(refname:short)\t%(HEAD)\t%(upstream:short)\t%(upstream:track)\t%(symref)\t%(committerdate:iso-strict)',
      'refs/heads',
      'refs/remotes',
    ],
    { timeoutMs: 30_000 }
  )
  if (result.code !== 0) throw new HttpError(400, '该目录不是 Git 仓库')

  let current = ''
  const local: Array<Record<string, unknown>> = []
  const remote: Array<Record<string, unknown>> = []

  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 7) continue
    const [refname, name, head, upstream, track, symref, lastCommitAt] = parts

    if ((refname ?? '').startsWith('refs/heads/')) {
      const isCurrent = (head ?? '').trim() === '*'
      if (isCurrent) current = name ?? ''
      const [ahead, behind, gone] = parseTrack(track ?? '')
      local.push({
        name,
        type: 'local',
        current: isCurrent,
        upstream,
        ahead,
        behind,
        gone,
        last_commit_at: lastCommitAt,
        has_commit: true,
      })
    } else if ((refname ?? '').startsWith('refs/remotes/')) {
      if ((symref ?? '').trim()) continue
      remote.push({
        name,
        type: 'remote',
        current: false,
        upstream: '',
        ahead: 0,
        behind: 0,
        gone: false,
        last_commit_at: lastCommitAt,
        has_commit: true,
      })
    }
  }

  const hint = headBranchHint(projectId, repo)
  if (hint && !local.some((item) => item.name === hint)) {
    current = hint
    local.unshift({
      name: hint,
      type: 'local',
      current: true,
      upstream: '',
      ahead: 0,
      behind: 0,
      gone: false,
      last_commit_at: '',
      has_commit: false,
    })
  }

  return { current, local, remote }
}

// ------------------------------------------------------------ 远端

export async function remotes(
  projectId: string,
  repo = ''
): Promise<Array<Record<string, unknown>>> {
  const result = await repoRun(projectId, repo, ['remote', '-v'], { timeoutMs: 10_000 })
  if (result.code !== 0) throw new HttpError(400, '该目录不是 Git 仓库')

  const order: string[] = []
  const fetchUrls = new Map<string, string>()
  const pushUrls = new Map<string, string>()

  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue
    let name: string
    let rest: string
    const tabIndex = line.indexOf('\t')
    if (tabIndex >= 0) {
      name = line.slice(0, tabIndex)
      rest = line.slice(tabIndex + 1)
    } else {
      const parts = line.split(/\s+/, 2)
      if (parts.length < 2) continue
      name = parts[0] ?? ''
      rest = parts[1] ?? ''
    }
    rest = rest.trim()

    if (rest.endsWith('(fetch)')) {
      if (!order.includes(name)) order.push(name)
      fetchUrls.set(name, rest.slice(0, -7).trim())
    } else if (rest.endsWith('(push)')) {
      if (!order.includes(name)) order.push(name)
      pushUrls.set(name, rest.slice(0, -6).trim())
    }
  }

  const scope = credentialMap(projectId, repo)
  return order.map((name) => {
    const fetchUrl = fetchUrls.get(name) ?? ''
    const pushUrl = pushUrls.get(name) ?? fetchUrl
    const credential = scope.get(name) ?? {
      auth_type: 'none',
      username: '',
      secret: '',
      key_path: '',
      passphrase: '',
    }
    return {
      name,
      fetch_url: fetchUrl,
      push_url: pushUrl,
      auth_type: credential.auth_type,
      username: credential.username,
      has_secret: Boolean(credential.secret),
      key_path: credential.key_path,
      has_passphrase: Boolean(credential.passphrase),
    }
  })
}

export async function remoteNames(projectId: string, repo = ''): Promise<string[]> {
  return (await remotes(projectId, repo)).map((item) => String(item.name))
}

export async function activeRemote(projectId: string, repo = ''): Promise<string> {
  const names = await remoteNames(projectId, repo)
  if (!names.length) return ''
  const saved = recordedActive(projectId, repo)
  if (names.includes(saved)) return saved
  if (names.includes('origin')) return 'origin'
  return names[0] ?? ''
}
