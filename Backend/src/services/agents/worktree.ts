/**
 * Agent 运行的 Git worktree 隔离。
 *
 * 每次运行从项目当前 HEAD 创建一个独立 worktree 与分支，Agent 只在该目录中读写和验证；
 * 运行成功后改动提交到运行分支，由用户确认合并或丢弃；失败/取消则直接清理。
 */

import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'

const WORKTREE_ROOT = path.join(settings.dataDir, 'worktrees')
const SKIP_DIRS = new Set([...settings.ignoredDirs, '.git'])
const AGENT_GIT_IDENTITY = ['-c', 'user.name=MonthDev Agent', '-c', 'user.email=agent@monthdev.local']
const MAX_DIFF_CHARS = 80_000

interface GitOutput {
  ok: boolean
  stdout: string
  stderr: string
}

function gitExecutable(): string {
  const configured = settings.gitExecutable
  if (configured && existsSync(configured)) return configured
  return 'git'
}

function git(root: string, args: string[], timeout = 60_000): GitOutput {
  try {
    const stdout = execFileSync(gitExecutable(), ['-C', root, '-c', 'core.quotePath=false', ...args], {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, stdout: (stdout ?? '').trim(), stderr: '' }
  } catch (error) {
    const failure = error as Error & {
      stdout?: string | Buffer
      stderr?: string | Buffer
      killed?: boolean
    }
    const stdout = typeof failure.stdout === 'string' ? failure.stdout : (failure.stdout?.toString('utf8') ?? '')
    const stderr = typeof failure.stderr === 'string' ? failure.stderr : (failure.stderr?.toString('utf8') ?? '')
    return {
      ok: false,
      stdout: stdout.trim(),
      stderr: (stderr || failure.message || '').trim(),
    }
  }
}

export function runBranch(runId: string): string {
  return `monthdev/run-${runId.slice(0, 12)}`
}

export function worktreePath(projectId: string, runId: string): string {
  return path.join(WORKTREE_ROOT, projectId, runId)
}

function branchExists(root: string, branch: string): boolean {
  return git(root, ['rev-parse', '--verify', `refs/heads/${branch}`]).ok
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string): string => {
    try {
      return realpathSync.native(value)
    } catch {
      return path.resolve(value)
    }
  }
  const a = normalize(left)
  const b = normalize(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function ensureRepoRoot(root: string): void {
  const inside = git(root, ['rev-parse', '--is-inside-work-tree'])
  if (!inside.ok || inside.stdout !== 'true') {
    throw new HttpError(400, '项目不是 Git 仓库，无法创建隔离工作区')
  }
  const top = git(root, ['rev-parse', '--show-toplevel'])
  if (!top.ok || !samePath(top.stdout, root)) {
    throw new HttpError(400, '仅支持以 Git 仓库根目录作为项目目录，无法创建隔离工作区')
  }
  if (!git(root, ['rev-parse', '--verify', 'HEAD']).ok) {
    throw new HttpError(400, '项目还没有任何提交，无法创建隔离工作区')
  }
}

/** 将主目录中已安装的依赖目录以软链接（Windows junction）挂到 worktree，避免重新 npm install。 */
function linkNodeModules(root: string, target: string): void {
  const candidates: string[] = [path.join(root, 'node_modules')]
  let entries: Array<{ name: string; isDirectory(): boolean }> = []
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    entries = []
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue
    candidates.push(path.join(root, entry.name, 'node_modules'))
  }

  for (const source of candidates) {
    if (!statSync(source, { throwIfNoEntry: false })?.isDirectory()) continue
    const relative = path.relative(root, source)
    const link = path.join(target, relative)
    if (existsSync(link)) continue
    try {
      mkdirSync(path.dirname(link), { recursive: true })
      symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir')
    } catch {
      // 依赖挂载失败不阻断运行，验收命令会给出明确报错
    }
  }
}

/** 先摘除依赖软链接，避免递归删除时误删主目录的 node_modules。 */
function unlinkNodeModuleLinks(target: string): void {
  const candidates: string[] = [path.join(target, 'node_modules')]
  let entries: Array<{ name: string; isDirectory(): boolean }> = []
  try {
    entries = readdirSync(target, { withFileTypes: true })
  } catch {
    entries = []
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue
    candidates.push(path.join(target, entry.name, 'node_modules'))
  }
  for (const link of candidates) {
    try {
      const info = lstatSync(link, { throwIfNoEntry: false })
      if (!info?.isSymbolicLink()) continue
      try {
        unlinkSync(link)
      } catch {
        rmdirSync(link)
      }
    } catch {
      // 软链接已被移除或无法访问，忽略
    }
  }
}

/** 创建本次运行的 worktree 与分支，返回隔离工作目录。 */
export function prepareWorktree(projectId: string, runId: string, root: string): string {
  ensureRepoRoot(root)
  const branch = runBranch(runId)
  const target = worktreePath(projectId, runId)

  mkdirSync(path.dirname(target), { recursive: true })
  // 清理上次异常中断可能残留的同名 worktree / 分支
  if (existsSync(target) || branchExists(root, branch)) {
    unlinkNodeModuleLinks(target)
    git(root, ['worktree', 'remove', '--force', target])
    if (existsSync(target)) rmSync(target, { recursive: true, force: true })
    git(root, ['worktree', 'prune'])
    if (branchExists(root, branch)) git(root, ['branch', '-D', branch])
  }

  const added = git(root, ['worktree', 'add', '-b', branch, target, 'HEAD'], 120_000)
  if (!added.ok) {
    throw new HttpError(500, `创建隔离工作区失败：${added.stderr || added.stdout || '未知错误'}`)
  }

  linkNodeModules(root, target)
  return path.resolve(target)
}

/** 将 worktree 内的改动提交到运行分支。 */
export function commitWorktree(
  workspace: string,
  message: string
): { committed: boolean; files: string[] } {
  const added = git(workspace, ['add', '-A'])
  if (!added.ok) {
    throw new HttpError(500, `暂存运行改动失败：${added.stderr || added.stdout}`)
  }
  const staged = git(workspace, ['diff', '--cached', '--name-only'])
  if (!staged.ok || !staged.stdout) return { committed: false, files: [] }

  const committed = git(
    workspace,
    [...AGENT_GIT_IDENTITY, 'commit', '-m', message.slice(0, 200)],
    60_000
  )
  if (!committed.ok) {
    throw new HttpError(500, `提交运行改动失败：${committed.stderr || committed.stdout}`)
  }
  const names = git(workspace, ['show', '--name-only', '--pretty=format:', 'HEAD'])
  const files = names.ok ? names.stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) : []
  return { committed: true, files }
}

/** 删除运行 worktree 与分支。 */
export function cleanupWorktree(root: string, projectId: string, runId: string): void {
  const target = worktreePath(projectId, runId)
  const branch = runBranch(runId)
  const repoExists = statSync(root, { throwIfNoEntry: false })?.isDirectory() === true
  if (existsSync(target)) unlinkNodeModuleLinks(target)
  if (repoExists) git(root, ['worktree', 'remove', '--force', target])
  if (existsSync(target)) rmSync(target, { recursive: true, force: true })
  if (repoExists) {
    git(root, ['worktree', 'prune'])
    if (branchExists(root, branch)) git(root, ['branch', '-D', branch])
  }
}

export interface RunWorktreeInfo {
  branch: string
  exists: boolean
}

export function runWorktreeInfo(projectId: string, runId: string, root: string): RunWorktreeInfo {
  const branch = runBranch(runId)
  const exists =
    branchExists(root, branch) || statSync(worktreePath(projectId, runId), { throwIfNoEntry: false })?.isDirectory() === true
  return { branch, exists }
}

export interface RunDiffResult {
  branch: string
  exists: boolean
  files: string[]
  diff: string
}

/** 读取运行分支相对创建时基线的改动；未提交时直接读取 worktree 工作区差异。 */
export function getRunDiff(projectId: string, runId: string, root: string): RunDiffResult {
  const branch = runBranch(runId)
  const workspace = worktreePath(projectId, runId)
  if (!branchExists(root, branch)) {
    return { branch, exists: false, files: [], diff: '' }
  }

  const base = git(root, ['merge-base', 'HEAD', branch])
  const baseRef = base.ok ? base.stdout : 'HEAD'
  const committedDiff = git(root, ['diff', baseRef, branch], 60_000)
  const committedFiles = git(root, ['diff', '--name-only', baseRef, branch])

  let diff = committedDiff.ok ? committedDiff.stdout : ''
  let files = committedFiles.ok
    ? committedFiles.stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
    : []

  if (!diff && statSync(workspace, { throwIfNoEntry: false })?.isDirectory()) {
    const pending = git(workspace, ['diff', 'HEAD'], 60_000)
    const pendingFiles = git(workspace, ['diff', '--name-only', 'HEAD'])
    if (pending.ok && pending.stdout) {
      diff = pending.stdout
      files = pendingFiles.ok
        ? pendingFiles.stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
        : []
    }
  }

  return {
    branch,
    exists: true,
    files,
    diff: diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n...[diff 过长已截断]` : diff,
  }
}

/** 将运行分支合并回项目当前分支，成功后清理 worktree 与分支。 */
export function mergeRun(
  projectId: string,
  runId: string,
  root: string
): { merged: boolean; files: string[] } {
  const branch = runBranch(runId)
  if (!branchExists(root, branch)) throw new HttpError(404, '运行分支不存在或已处理')

  const status = git(root, ['status', '--porcelain'])
  if (!status.ok) throw new HttpError(400, `无法检查项目 Git 状态：${status.stderr}`)
  if (status.stdout) {
    throw new HttpError(409, '项目工作区有未提交改动，请先提交或暂存后再合并')
  }

  const pending = git(root, ['rev-list', '--count', branch, '^HEAD'])
  if (!pending.ok) throw new HttpError(400, `无法检查运行分支：${pending.stderr}`)
  if (Number(pending.stdout || '0') === 0) {
    cleanupWorktree(root, projectId, runId)
    return { merged: false, files: [] }
  }

  const changed = git(root, ['diff', '--name-only', 'HEAD', branch])
  const files = changed.ok
    ? changed.stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
    : []

  const merged = git(
    root,
    [
      ...AGENT_GIT_IDENTITY,
      'merge',
      '--no-ff',
      branch,
      '-m',
      `merge: 合并 Agent 运行 ${runId.slice(0, 8)}`,
    ],
    120_000
  )
  if (!merged.ok) {
    git(root, ['merge', '--abort'])
    throw new HttpError(409, `合并失败（可能存在冲突）：${merged.stderr || merged.stdout}`)
  }

  cleanupWorktree(root, projectId, runId)
  return { merged: true, files }
}

/** 丢弃运行结果：删除 worktree 与分支。 */
export function discardRun(projectId: string, runId: string, root: string): void {
  const branch = runBranch(runId)
  const exists =
    branchExists(root, branch) || statSync(worktreePath(projectId, runId), { throwIfNoEntry: false })?.isDirectory() === true
  if (!exists) throw new HttpError(404, '运行工作区不存在或已处理')
  cleanupWorktree(root, projectId, runId)
}
