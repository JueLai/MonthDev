import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import path from 'node:path'

import { and, eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { gitCredentials } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import { decryptSecret, encryptSecret } from '../../lib/fernet.js'
import { git, type GitResult } from '../../lib/git.js'
import { projectPath } from '../projects.js'
import { repoDir } from '../repos.js'

export interface Credential {
  auth_type: string
  username: string
  secret: string
  key_path: string
  passphrase: string
}

const SETTINGS_DIR = '.monthdev'
const SETTINGS_FILE = 'git.json'

export function requireRepo(projectId: string, repo = ''): string {
  const cwd = repoDir(projectId, repo)
  return cwd
}

/** 在仓库目录内执行 git（不抛错，由调用方判断 code）。 */
export async function repoRun(
  projectId: string,
  repo: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}
): Promise<GitResult> {
  return git(repoDir(projectId, repo), args, options)
}

/** 与 Python 的 _error_detail 对齐：取最后三行拼成一条可读错误。 */
export function errorDetail(result: GitResult): string {
  const output = (result.stderr || result.stdout || '').trim()
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return 'Git 操作失败'
  return `Git 操作失败：${lines.slice(-3).join('；')}`
}

/** 失败即抛 400，用于必须成功的本地写操作。 */
export async function mustRun(
  projectId: string,
  repo: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}
): Promise<GitResult> {
  const result = await repoRun(projectId, repo, args, options)
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))
  return result
}

export async function hasHead(projectId: string, repo = ''): Promise<boolean> {
  const result = await repoRun(projectId, repo, ['rev-parse', '--verify', '--quiet', 'HEAD'], {
    timeoutMs: 10_000,
  })
  return result.code === 0
}

export async function validateRev(projectId: string, repo: string, rev: string): Promise<string> {
  if (!rev || rev.startsWith('-')) throw new HttpError(400, '分支或提交标识无效')
  const result = await repoRun(
    projectId,
    repo,
    ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`],
    { timeoutMs: 10_000 }
  )
  if (result.code !== 0) throw new HttpError(400, '分支或提交不存在')
  return rev
}

export async function validateBranchName(
  projectId: string,
  repo: string,
  rawName: string
): Promise<string> {
  const value = (rawName ?? '').trim()
  if (!value) throw new HttpError(400, '分支名不能为空')
  const result = await repoRun(projectId, repo, ['check-ref-format', '--branch', value], {
    timeoutMs: 10_000,
  })
  if (result.code !== 0) throw new HttpError(400, '分支名无效')
  return value
}

export async function isGitRepo(projectId: string, repo = ''): Promise<boolean> {
  let cwd: string
  try {
    cwd = repoDir(projectId, repo)
  } catch {
    return false
  }
  const result = await git(cwd, ['rev-parse', '--is-inside-work-tree'], { timeoutMs: 10_000 })
  return result.code === 0 && result.stdout.trim() === 'true'
}

// ------------------------------------------------------------ 项目内 git 偏好

function settingsPath(projectId: string): string {
  return path.join(projectPath(projectId), SETTINGS_DIR, SETTINGS_FILE)
}

export function readSettings(projectId: string): { remotes: Record<string, string> } {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(settingsPath(projectId), 'utf8'))
  } catch {
    return { remotes: {} }
  }
  const remotes = (data as { remotes?: unknown } | null)?.remotes
  if (!remotes || typeof remotes !== 'object') return { remotes: {} }

  const clean: Record<string, string> = {}
  for (const [key, value] of Object.entries(remotes as Record<string, unknown>)) {
    if (typeof value === 'string') clean[key] = value
  }
  return { remotes: clean }
}

export function writeSettings(projectId: string, data: { remotes: Record<string, string> }): void {
  const target = settingsPath(projectId)
  mkdirSync(path.dirname(target), { recursive: true })
  // 先写临时文件再替换，避免读到写了一半的 JSON
  const temp = `${target}.tmp`
  writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(temp, target)
}

export function recordedActive(projectId: string, repo = ''): string {
  return readSettings(projectId).remotes[repo || '.'] ?? ''
}

// ------------------------------------------------------------ 凭据

function normalizeCredential(row: {
  authType: string
  username: string
  secret: string
  keyPath: string
  passphrase: string
} | null): Credential {
  if (!row) return { auth_type: 'none', username: '', secret: '', key_path: '', passphrase: '' }

  let secret = ''
  let passphrase = ''
  try {
    secret = decryptSecret(row.secret)
  } catch {
    // 单条凭据损坏不应让整个列表挂掉
    secret = ''
  }
  try {
    passphrase = decryptSecret(row.passphrase)
  } catch {
    passphrase = ''
  }

  return {
    auth_type: row.authType || 'none',
    username: row.username,
    secret,
    key_path: row.keyPath,
    passphrase,
  }
}

export function credentialMap(projectId: string, repo: string): Map<string, Credential> {
  const rows = db
    .select()
    .from(gitCredentials)
    .where(
      and(eq(gitCredentials.projectId, projectId), eq(gitCredentials.repo, repo || '.'))
    )
    .all()

  const map = new Map<string, Credential>()
  for (const row of rows) map.set(row.remote, normalizeCredential(row))
  return map
}

export function getCredential(projectId: string, repo: string, remote: string): Credential {
  const row = db
    .select()
    .from(gitCredentials)
    .where(
      and(
        eq(gitCredentials.projectId, projectId),
        eq(gitCredentials.repo, repo || '.'),
        eq(gitCredentials.remote, remote)
      )
    )
    .get()
  return normalizeCredential(row ?? null)
}

/** entry 为空表示删除该条凭据；只更新显式提供的字段，与 Python 的 setattr 行为一致。 */
export function setCredential(
  projectId: string,
  repo: string,
  remote: string,
  entry: Partial<Credential> | null
): void {
  const repoKey = repo || '.'
  const where = and(
    eq(gitCredentials.projectId, projectId),
    eq(gitCredentials.repo, repoKey),
    eq(gitCredentials.remote, remote)
  )

  if (!entry) {
    db.delete(gitCredentials).where(where).run()
    return
  }

  const changes: Record<string, unknown> = {}
  if (entry.auth_type !== undefined) changes.authType = entry.auth_type
  if (entry.username !== undefined) changes.username = entry.username
  if (entry.secret !== undefined) changes.secret = encryptSecret(entry.secret)
  if (entry.key_path !== undefined) changes.keyPath = entry.key_path
  if (entry.passphrase !== undefined) changes.passphrase = encryptSecret(entry.passphrase)

  const insertValues = {
    projectId,
    repo: repoKey,
    remote,
    authType: entry.auth_type ?? 'none',
    username: entry.username ?? '',
    secret: entry.secret === undefined ? '' : encryptSecret(entry.secret),
    keyPath: entry.key_path ?? '',
    passphrase: entry.passphrase === undefined ? '' : encryptSecret(entry.passphrase),
  }

  if (Object.keys(changes).length === 0) {
    db.insert(gitCredentials).values(insertValues).onConflictDoNothing().run()
    return
  }

  db.insert(gitCredentials)
    .values(insertValues)
    .onConflictDoUpdate({
      target: [gitCredentials.projectId, gitCredentials.repo, gitCredentials.remote],
      set: changes,
    })
    .run()
}

export function deleteCredential(projectId: string, repo: string, remote: string): void {
  setCredential(projectId, repo, remote, null)
}

export function renameCredential(
  projectId: string,
  repo: string,
  oldName: string,
  newName: string
): void {
  const repoKey = repo || '.'
  const locate = (name: string) =>
    and(
      eq(gitCredentials.projectId, projectId),
      eq(gitCredentials.repo, repoKey),
      eq(gitCredentials.remote, name)
    )

  const source = db.select().from(gitCredentials).where(locate(oldName)).get()
  if (!source) return

  const target = db.select().from(gitCredentials).where(locate(newName)).get()
  if (!target) {
    db.update(gitCredentials).set({ remote: newName }).where(locate(oldName)).run()
    return
  }

  // 目标已存在时，直接搬加密后的列值，避免解密再加密
  db.update(gitCredentials)
    .set({
      authType: source.authType,
      username: source.username,
      secret: source.secret,
      keyPath: source.keyPath,
      passphrase: source.passphrase,
    })
    .where(locate(newName))
    .run()
  db.delete(gitCredentials).where(locate(oldName)).run()
}

// ------------------------------------------------------------ 当前远端偏好

export function setActiveRemote(projectId: string, repo: string, name: string): void {
  const data = readSettings(projectId)
  data.remotes[repo || '.'] = name
  writeSettings(projectId, data)
}

export function renameActiveRemote(
  projectId: string,
  repo: string,
  oldName: string,
  newName: string
): void {
  const data = readSettings(projectId)
  const key = repo || '.'
  if (data.remotes[key] !== oldName) return
  data.remotes[key] = newName
  writeSettings(projectId, data)
}

export function clearActiveRemote(projectId: string, repo: string, name: string): void {
  const data = readSettings(projectId)
  const key = repo || '.'
  if (data.remotes[key] !== name) return
  delete data.remotes[key]
  writeSettings(projectId, data)
}
