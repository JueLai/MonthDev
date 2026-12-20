import { existsSync, statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import path from 'node:path'

import { settings } from '../config.js'
import { HttpError } from '../lib/errors.js'
import { defaultBranch, git } from '../lib/git.js'
import { normalizeRelative, resolveWithin } from '../lib/paths.js'
import { isSelfProject, projectPath, SELF_IGNORED_DIRS } from './projects.js'

const MAX_SCAN_DIRS = 20000

/** 解析项目内的仓库目录（repo 为空表示项目根）。 */
export function repoDir(projectId: string, repo = ''): string {
  const root = projectPath(projectId)
  const clean = normalizeRelative(repo)
  if (!clean) return root

  if (clean.split('/').some((segment) => segment === '.' || segment === '..')) {
    throw new HttpError(400, '仓库路径无效')
  }

  const target = resolveWithin(root, clean)
  if (!statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(404, '仓库目录不存在')
  }
  return target
}

/** 查找文件所属的最近 Git 仓库（相对项目根，空串表示项目根仓库）；不属于任何仓库时返回 null。 */
export function findRepoForFile(projectId: string, relative: string): string | null {
  const root = resolveWithin(projectPath(projectId), '')
  const target = resolveWithin(root, relative)
  let dir = path.dirname(target)

  while (true) {
    if (existsSync(path.join(dir, '.git'))) {
      return path.relative(root, dir).split(path.sep).join('/')
    }
    if (dir === root) return null
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** 扫描项目内的所有 Git 仓库与 .gitignore，路径相对项目根。 */
export async function scanProject(
  projectId: string
): Promise<{ repos: string[]; ignores: string[] }> {
  const root = projectPath(projectId)
  const self = isSelfProject(projectId)
  const repos: string[] = []
  const ignores: string[] = []
  let visited = 0

  async function walk(dir: string): Promise<void> {
    visited += 1
    if (visited > MAX_SCAN_DIRS) return

    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }

    const relative = path.relative(root, dir).split(path.sep).join('/')
    const names = entries.map((entry) => entry.name)

    if (names.includes('.git')) repos.push(relative)
    if (names.includes('.gitignore')) {
      ignores.push(relative ? `${relative}/.gitignore` : '.gitignore')
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (settings.ignoredDirs.includes(entry.name)) continue
      // 自身项目的仓库根包含本地工作区与运行数据，不把里面的其他仓库算进来
      if (self && relative === '' && SELF_IGNORED_DIRS.includes(entry.name)) continue
      await walk(path.join(dir, entry.name))
    }
  }

  await walk(root)

  repos.sort((a, b) => {
    if (a === b) return 0
    if (a === '') return -1
    if (b === '') return 1
    return a.localeCompare(b)
  })
  ignores.sort()

  return { repos, ignores }
}

export async function scanRepos(projectId: string): Promise<string[]> {
  return (await scanProject(projectId)).repos
}

export async function isRepo(projectId: string, repo = ''): Promise<boolean> {
  let cwd: string
  try {
    cwd = repoDir(projectId, repo)
  } catch {
    return false
  }

  const result = await git(cwd, ['rev-parse', '--is-inside-work-tree'], { timeoutMs: 10_000 })
  return result.code === 0 && result.stdout.trim() === 'true'
}

/** 在项目内的指定目录初始化仓库（目录必须已存在）。 */
export async function initRepoAt(
  projectId: string,
  relative: string
): Promise<{ branch: string; output: string }> {
  const repo = normalizeRelative(relative)
  if (!repo) throw new HttpError(400, '仓库路径无效')

  const cwd = repoDir(projectId, repo)
  if (await isRepo(projectId, repo)) {
    throw new HttpError(400, '该目录已经是 Git 仓库')
  }

  const branch = await defaultBranch(cwd)
  const result = await git(cwd, ['init', '-b', branch], { timeoutMs: 30_000 })
  const lines = (result.stdout || result.stderr).split(/\r?\n/).filter((line) => line.trim())

  return { branch, output: lines.slice(-3).join('\n') }
}
