import { existsSync, statSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { HttpError } from '../../lib/errors.js'
import { defaultBranch, git } from '../../lib/git.js'
import { lockKey, withLock } from '../../lib/lock.js'
import { normalizeRelative, resolveWithin } from '../../lib/paths.js'
import { readFile } from '../files.js'
import { projectPath, refreshProject } from '../projects.js'
import { scanProject } from '../repos.js'
import {
  errorDetail,
  hasHead,
  repoRun,
  requireRepo,
  mustRun,
  validateBranchName,
  validateRev,
} from './base.js'
import { status } from './read.js'

function validatePaths(paths: string[]): string[] {
  if (!paths || paths.length === 0) throw new HttpError(400, '请选择文件')
  return paths.map((item) => {
    const clean = normalizeRelative(item)
    if (!clean || clean.split('/').some((segment) => segment === '.' || segment === '..')) {
      throw new HttpError(400, '文件路径无效')
    }
    return clean
  })
}

/**
 * 在项目根目录初始化 Git 仓库（前端「初始化 Git 仓库」按钮，用于没有自身 .git 的项目）。
 *
 * 以项目根有没有 .git 判断是否已初始化：项目目录就在月台仓库的 WorkSpace/ 下，
 * 用「是否位于仓库内」判断会一路向上找到月台仓库，误以为已经是仓库。
 */
export async function initRepo(projectId: string): Promise<{ branch: string; output: string }> {
  const cwd = requireRepo(projectId, '')
  if (existsSync(path.join(cwd, '.git'))) throw new HttpError(400, '该项目已经是 Git 仓库')

  const branch = await defaultBranch(cwd)
  const result = await git(cwd, ['init', '-b', branch], { timeoutMs: 30_000 })
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  const lines = (result.stdout || result.stderr).split(/\r?\n/).filter((line) => line.trim())
  return { branch, output: lines.slice(-3).join('\n') }
}

export async function stage(projectId: string, paths: string[], repo = ''): Promise<void> {
  requireRepo(projectId, repo)
  const targets = validatePaths(paths)
  await withLock(lockKey(projectId, repo), () =>
    mustRun(projectId, repo, ['add', '-A', '--', ...targets], { timeoutMs: 60_000 })
  )
}

export async function unstage(projectId: string, paths: string[], repo = ''): Promise<void> {
  requireRepo(projectId, repo)
  const targets = validatePaths(paths)

  const args = (await hasHead(projectId, repo))
    ? ['reset', '--quiet', 'HEAD', '--', ...targets]
    : ['rm', '--cached', '--quiet', '-r', '--', ...targets]

  await withLock(lockKey(projectId, repo), () =>
    mustRun(projectId, repo, args, { timeoutMs: 60_000 })
  )
}

/** 放弃变更：已跟踪文件还原到 HEAD，未跟踪文件直接删除。 */
export async function discard(projectId: string, paths: string[], repo = ''): Promise<void> {
  requireRepo(projectId, repo)
  const targets = validatePaths(paths)
  const targetSet = new Set(targets)

  await withLock(lockKey(projectId, repo), async () => {
    if (await hasHead(projectId, repo)) {
      await repoRun(projectId, repo, ['reset', '--quiet', 'HEAD', '--', ...targets], {
        timeoutMs: 60_000,
      })
    } else {
      await repoRun(projectId, repo, ['rm', '--cached', '--quiet', '-r', '--', ...targets], {
        timeoutMs: 60_000,
      })
    }

    const current = (await status(projectId, repo)).items as Array<Record<string, unknown>>
    const tracked = current
      .filter((item) => targetSet.has(String(item.path)) && item.kind !== 'untracked')
      .map((item) => String(item.path))
    const untracked = current
      .filter((item) => targetSet.has(String(item.path)) && item.kind === 'untracked')
      .map((item) => String(item.path))

    if (tracked.length && (await hasHead(projectId, repo))) {
      await repoRun(projectId, repo, ['checkout', 'HEAD', '--', ...tracked], { timeoutMs: 60_000 })
    }
    if (untracked.length) {
      await repoRun(projectId, repo, ['clean', '--force', '--', ...untracked], { timeoutMs: 60_000 })
    }
  })
}

export async function commit(
  projectId: string,
  message: string,
  body = '',
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  const text = (message ?? '').trim()
  if (!text) throw new HttpError(400, '请填写提交说明')

  const staged = (
    await repoRun(projectId, repo, ['diff', '--cached', '--name-only'], { timeoutMs: 30_000 })
  ).stdout
  const files = staged.split(/\r?\n/).filter((line) => line.trim()).length
  if (!files) throw new HttpError(400, '没有已暂存的变更，请先暂存文件')

  const args = ['commit', '-m', text]
  if (body.trim()) args.push('-m', body.trim())

  const result = await withLock(lockKey(projectId, repo), () =>
    repoRun(projectId, repo, args, { timeoutMs: 60_000 })
  )
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  const sha = (
    await repoRun(projectId, repo, ['rev-parse', 'HEAD'], { timeoutMs: 10_000 })
  ).stdout.trim()
  const lines = (result.stdout || result.stderr).split(/\r?\n/).filter((line) => line.trim())

  return {
    sha,
    short_sha: sha.slice(0, 7),
    message: text,
    files,
    output: lines.slice(-3).join('\n'),
  }
}

export async function checkout(
  projectId: string,
  branch: string,
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  const name = await validateBranchName(projectId, repo, branch)
  await validateRev(projectId, repo, name)

  const result = await withLock(lockKey(projectId, repo), () =>
    mustRun(projectId, repo, ['checkout', name], { timeoutMs: 60_000 })
  )

  return { branch: name, output: (result.stderr || result.stdout).trim() }
}

export async function createBranch(
  projectId: string,
  name: string,
  startPoint = '',
  checkoutBranch = false,
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  const branchName = await validateBranchName(projectId, repo, name)

  const exists = await repoRun(
    projectId,
    repo,
    ['rev-parse', '--verify', '--quiet', `refs/heads/${branchName}`],
    { timeoutMs: 10_000 }
  )
  if (exists.code === 0) throw new HttpError(400, '分支已存在')

  const args = checkoutBranch ? ['checkout', '-b'] : ['branch']
  args.push(branchName)
  if (startPoint.trim()) {
    await validateRev(projectId, repo, startPoint.trim())
    args.push(startPoint.trim())
  }

  await withLock(lockKey(projectId, repo), () =>
    mustRun(projectId, repo, args, { timeoutMs: 60_000 })
  )

  return { branch: branchName, checked_out: checkoutBranch }
}

export async function deleteBranch(projectId: string, name: string, repo = ''): Promise<void> {
  requireRepo(projectId, repo)
  const branchName = await validateBranchName(projectId, repo, name)

  const head = await repoRun(projectId, repo, ['symbolic-ref', '--short', '-q', 'HEAD'], {
    timeoutMs: 10_000,
  })
  if (head.code === 0 && head.stdout.trim() === branchName) {
    throw new HttpError(400, '不能删除当前分支')
  }

  const exists = await repoRun(
    projectId,
    repo,
    ['rev-parse', '--verify', '--quiet', `refs/heads/${branchName}`],
    { timeoutMs: 10_000 }
  )
  if (exists.code !== 0) throw new HttpError(404, '分支不存在')

  await withLock(lockKey(projectId, repo), () =>
    mustRun(projectId, repo, ['branch', '-D', branchName], { timeoutMs: 30_000 })
  )
}

// ------------------------------------------------------------ gitignore

export async function listGitignore(
  projectId: string
): Promise<{ items: Array<{ path: string; repo: string }> }> {
  const { repos, ignores } = await scanProject(projectId)

  const items = ignores.map((ignorePath) => {
    const directory = ignorePath.includes('/')
      ? ignorePath.slice(0, ignorePath.lastIndexOf('/'))
      : ''

    let owner = ''
    for (const candidate of repos) {
      const inScope =
        !candidate || directory === candidate || directory.startsWith(`${candidate}/`)
      if (inScope && candidate.length > owner.length) owner = candidate
    }
    return { path: ignorePath, repo: owner }
  })

  return { items }
}

function gitignoreTarget(projectId: string, relative: string): { target: string; clean: string } {
  const root = projectPath(projectId)
  const clean = normalizeRelative(relative)
  if (!clean) throw new HttpError(400, '请指定 .gitignore 文件路径')
  if (!clean.endsWith('/.gitignore') && clean !== '.gitignore') {
    throw new HttpError(400, '文件名必须是 .gitignore')
  }

  const target = resolveWithin(root, clean)
  if (!statSync(path.dirname(target), { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(404, '目录不存在')
  }
  return { target, clean }
}

export async function readGitignore(
  projectId: string,
  relative: string
): Promise<{ path: string; content: string }> {
  const { target, clean } = gitignoreTarget(projectId, relative)
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
    return { path: clean, content: '' }
  }
  const result = await readFile(projectId, clean)
  return { path: result.path, content: result.content }
}

export async function saveGitignore(
  projectId: string,
  relative: string,
  content: string
): Promise<{ path: string; content: string }> {
  const { target, clean } = gitignoreTarget(projectId, relative)
  await writeFile(target, content.replace(/\r\n/g, '\n'), 'utf8')
  await refreshProject(projectId)
  return { path: clean, content }
}
