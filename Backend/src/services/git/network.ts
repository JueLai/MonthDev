import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import type { GitResult } from '../../lib/git.js'
import { lockKey, withLock } from '../../lib/lock.js'
import {
  errorDetail,
  getCredential,
  repoRun,
  requireRepo,
  validateBranchName,
  type Credential,
} from './base.js'
import { activeRemote } from './read.js'
import { resolveRemote } from './remotes.js'

const execFileAsync = promisify(execFile)

const NETWORK_TIMEOUT = 120_000
const UNSHALLOW_TIMEOUT = 600_000

function sshExecutable(): string {
  const configured = path.isAbsolute(settings.gitExecutable) ? settings.gitExecutable : ''
  const candidates = configured
    ? [path.join(path.dirname(configured), '..', 'usr', 'bin', 'ssh.exe')]
    : []

  candidates.push(
    path.join(process.env.WINDIR ?? 'C:/Windows', 'System32', 'OpenSSH', 'ssh.exe')
  )

  for (const candidate of candidates) {
    if (existsSync(candidate)) return path.resolve(candidate)
  }
  throw new HttpError(500, '未找到 ssh 可执行文件')
}

function sshKeygenExecutable(): string {
  const configured = path.isAbsolute(settings.gitExecutable) ? settings.gitExecutable : ''
  const candidates = [
    path.join(process.env.WINDIR ?? 'C:/Windows', 'System32', 'OpenSSH', 'ssh-keygen.exe'),
  ]
  if (configured) {
    candidates.push(path.join(path.dirname(configured), '..', 'usr', 'bin', 'ssh-keygen.exe'))
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return path.resolve(candidate)
  }
  throw new HttpError(500, '未找到 ssh-keygen 可执行文件')
}

/**
 * 有口令的私钥需要先解密到临时文件，再交给 git 使用；
 * 返回的 cleanup 目录必须在调用结束后删除。
 */
async function prepareSshKey(
  credential: Credential
): Promise<{ keyPath: string; cleanup: string[] }> {
  const keyPath = credential.key_path
  if (!keyPath || !existsSync(keyPath)) {
    throw new HttpError(400, 'SSH 私钥文件不存在')
  }

  const passphrase = credential.passphrase ?? ''
  if (!passphrase) return { keyPath, cleanup: [] }

  const workdir = await mkdtemp(path.join(os.tmpdir(), 'monthdev-git-key-'))
  const tempKey = path.join(workdir, 'id_key')

  try {
    await copyFile(keyPath, tempKey)

    if (process.platform === 'win32') {
      const user = process.env.USERNAME ?? ''
      if (user) {
        try {
          await execFileAsync('icacls', [tempKey, '/inheritance:r', '/grant:r', `${user}:F`], {
            timeout: 20_000,
            windowsHide: true,
          })
        } catch {
          throw new HttpError(500, '无法设置临时私钥文件权限')
        }
      }
    } else {
      await chmod(tempKey, 0o600)
    }

    await execFileAsync(
      sshKeygenExecutable(),
      ['-p', '-P', passphrase, '-N', '', '-f', tempKey],
      { timeout: 30_000, windowsHide: true }
    )
  } catch (error) {
    await rm(workdir, { recursive: true, force: true })
    if (error instanceof HttpError) throw error
    throw new HttpError(400, 'SSH 私钥口令错误或私钥不可用')
  }

  return { keyPath: tempKey, cleanup: [workdir] }
}

async function remoteUrl(projectId: string, repo: string, remote: string): Promise<string> {
  const result = await repoRun(projectId, repo, ['remote', 'get-url', remote], {
    timeoutMs: 10_000,
  })
  return result.stdout.trim()
}

interface NetworkContext {
  args: string[]
  env: NodeJS.ProcessEnv
  cleanup: string[]
}

/** token/password 走 HTTP Basic；ssh 走临时私钥 + GIT_SSH_COMMAND。 */
async function networkContext(
  projectId: string,
  repo: string,
  remote: string
): Promise<NetworkContext> {
  const credential = getCredential(projectId, repo, remote)
  const env: NodeJS.ProcessEnv = { GIT_TERMINAL_PROMPT: '0' }
  const cleanup: string[] = []
  let args: string[] = []

  if (credential.auth_type === 'password' || credential.auth_type === 'token') {
    const url = await remoteUrl(projectId, repo, remote)
    if (url.startsWith('https://') && credential.secret) {
      const basic = Buffer.from(`${credential.username}:${credential.secret}`, 'utf8').toString(
        'base64'
      )
      args = ['-c', `http.extraHeader=Authorization: Basic ${basic}`]
    }
  } else if (credential.auth_type === 'ssh') {
    const prepared = await prepareSshKey(credential)
    cleanup.push(...prepared.cleanup)
    env.GIT_SSH_COMMAND =
      `"${sshExecutable()}" -i "${prepared.keyPath}" -o IdentitiesOnly=yes ` +
      '-o StrictHostKeyChecking=accept-new -o BatchMode=yes'
  }

  return { args, env, cleanup }
}

async function networkRun(
  projectId: string,
  repo: string,
  remote: string,
  args: string[],
  timeoutMs = NETWORK_TIMEOUT
): Promise<GitResult> {
  const context = await networkContext(projectId, repo, remote)
  try {
    return await repoRun(projectId, repo, [...context.args, ...args], {
      timeoutMs,
      env: context.env,
    })
  } finally {
    for (const dir of context.cleanup) {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

function tailLines(result: GitResult, count = 5): string {
  return (result.stderr || result.stdout)
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(-count)
    .join('\n')
}

export async function fetchRemote(
  projectId: string,
  remote = '',
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  const target = await resolveRemote(projectId, repo, remote)

  const result = await withLock(lockKey(projectId, repo), () =>
    networkRun(projectId, repo, target, ['fetch', target, '--prune'])
  )
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  return { remote: target, output: tailLines(result) }
}

export async function testRemote(
  projectId: string,
  remote = '',
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  const target = await resolveRemote(projectId, repo, remote)

  const result = await networkRun(projectId, repo, target, ['ls-remote', target], 60_000)
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  const refs = result.stdout.split(/\r?\n/).filter((line) => line.trim()).length
  return { remote: target, ok: true, refs }
}

export async function push(
  projectId: string,
  input: {
    remote?: string
    local_branch: string
    remote_branch?: string
    set_upstream?: boolean
    force_with_lease?: boolean
    repo?: string
  }
): Promise<Record<string, unknown>> {
  const repo = input.repo ?? ''
  requireRepo(projectId, repo)

  const targetRemote = await resolveRemote(projectId, repo, input.remote ?? '')
  const local = await validateBranchName(projectId, repo, input.local_branch)

  const exists = await repoRun(
    projectId,
    repo,
    ['rev-parse', '--verify', '--quiet', `refs/heads/${local}`],
    { timeoutMs: 10_000 }
  )
  if (exists.code !== 0) throw new HttpError(400, '本地分支不存在')

  const target = await validateBranchName(projectId, repo, input.remote_branch || local)

  const args = ['push']
  if (input.force_with_lease) args.push('--force-with-lease')
  if (input.set_upstream !== false) args.push('--set-upstream')
  args.push(targetRemote, `refs/heads/${local}:refs/heads/${target}`)

  const result = await withLock(lockKey(projectId, repo), () =>
    networkRun(projectId, repo, targetRemote, args)
  )
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  return {
    remote: targetRemote,
    local_branch: local,
    remote_branch: target,
    output: tailLines(result),
  }
}

export async function pull(
  projectId: string,
  input: { remote?: string; branch?: string; repo?: string }
): Promise<Record<string, unknown>> {
  const repo = input.repo ?? ''
  requireRepo(projectId, repo)
  const targetRemote = await resolveRemote(projectId, repo, input.remote ?? '')

  let branch = (input.branch ?? '').trim()
  if (!branch) {
    const head = await repoRun(projectId, repo, ['rev-parse', '--abbrev-ref', 'HEAD'], {
      timeoutMs: 10_000,
    })
    branch = head.stdout.trim()
    if (head.code !== 0 || !branch || branch === 'HEAD') {
      throw new HttpError(400, '仓库还没有可拉取的分支')
    }
  }
  const local = await validateBranchName(projectId, repo, branch)

  // 仅允许快进合并：避免在文档库里静默生成合并提交或冲突标记
  const result = await withLock(lockKey(projectId, repo), () =>
    networkRun(projectId, repo, targetRemote, ['pull', '--ff-only', targetRemote, local])
  )
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  return { remote: targetRemote, branch: local, output: tailLines(result) }
}

export async function unshallow(projectId: string, repo = ''): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)

  const shallowResult = await repoRun(projectId, repo, ['rev-parse', '--is-shallow-repository'], {
    timeoutMs: 10_000,
  })
  if (shallowResult.stdout.trim() !== 'true') {
    return { shallow: false, output: '当前仓库不是浅克隆' }
  }

  const target = await activeRemote(projectId, repo)
  if (!target) throw new HttpError(400, '仓库没有配置远程，无法补全历史')

  const result = await withLock(lockKey(projectId, repo), () =>
    networkRun(projectId, repo, target, ['fetch', '--unshallow', '--tags', target], UNSHALLOW_TIMEOUT)
  )
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  return { shallow: false, output: tailLines(result) }
}

export async function deleteRemoteBranch(
  projectId: string,
  branch: string,
  remote = '',
  repo = ''
): Promise<Record<string, unknown>> {
  requireRepo(projectId, repo)
  const targetRemote = await resolveRemote(projectId, repo, remote)

  let name = (branch ?? '').trim()
  const prefix = `${targetRemote}/`
  if (name.startsWith(prefix)) name = name.slice(prefix.length)
  if (!name) throw new HttpError(400, '请指定远程分支')

  const branchName = await validateBranchName(projectId, repo, name)

  // 先到远端确认分支仍存在，避免误删本地残留的远程跟踪引用
  const refs = await networkRun(
    projectId,
    repo,
    targetRemote,
    ['ls-remote', '--heads', targetRemote, `refs/heads/${branchName}`],
    60_000
  )
  if (refs.code !== 0) throw new HttpError(400, errorDetail(refs))

  const expected = `refs/heads/${branchName}`
  const exists = refs.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .some((line) => (line.split('\t').pop() ?? '').trim() === expected)
  if (!exists) throw new HttpError(404, '远程分支不存在或无权访问')

  const result = await withLock(lockKey(projectId, repo), () =>
    networkRun(projectId, repo, targetRemote, ['push', targetRemote, '--delete', branchName])
  )
  if (result.code !== 0) throw new HttpError(400, errorDetail(result))

  return { remote: targetRemote, branch: branchName, output: tailLines(result) }
}
