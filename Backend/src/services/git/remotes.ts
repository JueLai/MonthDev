import { statSync } from 'node:fs'
import path from 'node:path'

import { HttpError } from '../../lib/errors.js'
import { lockKey, withLock } from '../../lib/lock.js'
import {
  clearActiveRemote,
  deleteCredential,
  getCredential,
  recordedActive,
  renameActiveRemote,
  renameCredential,
  repoRun,
  requireRepo,
  setActiveRemote,
  setCredential,
  type Credential,
} from './base.js'
import { remoteNames, remotes } from './read.js'

export type CredentialInput = Partial<Credential>

export function validateRemoteName(raw: string): string {
  const value = (raw ?? '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)) {
    throw new HttpError(400, '远程名称只能包含字母、数字、点、下划线或短横线')
  }
  return value
}

export function validateRemoteUrl(raw: string): string {
  const value = (raw ?? '').trim()
  if (!/^(https?:\/\/|ssh:\/\/|git:\/\/|git@|file:\/\/)/.test(value)) {
    throw new HttpError(400, '仅支持 http(s)、ssh、git@ 或 file 形式的仓库地址')
  }
  return value
}

function validateKeyPath(raw: string): string {
  const target = path.resolve(raw)
  const info = statSync(target, { throwIfNoEntry: false })
  if (!info?.isFile()) throw new HttpError(400, 'SSH 私钥文件不存在')
  return target
}

/**
 * 合并出最终凭据。secret / passphrase 为空且未显式清除时沿用已有值，
 * 这样前端只改用户名不会把密码抹掉。
 */
export function composeCredential(input: {
  auth_type?: string | null
  username?: string | null
  secret?: string | null
  key_path?: string | null
  passphrase?: string | null
  existing?: CredentialInput
  clear_secret?: boolean
  clear_passphrase?: boolean
}): CredentialInput {
  const current = input.existing ?? {}
  const auth = (input.auth_type || current.auth_type || 'none').trim()

  if (auth === 'none') return {}

  if (auth === 'password' || auth === 'token') {
    const username = (input.username ?? current.username ?? '').trim()
    let value = input.secret === undefined || input.secret === null ? '' : input.secret.trim()
    if (!value && !input.clear_secret && current.auth_type === auth) {
      value = current.secret ?? ''
    }
    if (!value) throw new HttpError(400, '请填写密码或 Token')
    return { auth_type: auth, username, secret: value }
  }

  if (auth === 'ssh') {
    const rawPath = (input.key_path ?? current.key_path ?? '').trim()
    if (!rawPath) throw new HttpError(400, '请填写 SSH 私钥路径')

    const entry: CredentialInput = { auth_type: 'ssh', key_path: validateKeyPath(rawPath) }
    let value = input.passphrase ?? ''
    if (!value && !input.clear_passphrase && current.auth_type === 'ssh') {
      value = current.passphrase ?? ''
    }
    if (value) entry.passphrase = value
    return entry
  }

  throw new HttpError(400, '不支持的认证方式')
}

export async function requireRemote(projectId: string, repo: string, name: string): Promise<string> {
  const names = await remoteNames(projectId, repo)
  if (!names.includes(name)) throw new HttpError(404, '远程仓库不存在')
  return name
}

export async function resolveRemote(
  projectId: string,
  repo: string,
  remote: string
): Promise<string> {
  const trimmed = (remote ?? '').trim()
  const names = await remoteNames(projectId, repo)
  const target = trimmed || chooseActive(projectId, repo, names)
  if (!target) throw new HttpError(400, '仓库没有配置远程')
  if (!names.includes(target)) throw new HttpError(404, '远程仓库不存在')
  return target
}

function chooseActive(projectId: string, repo: string, names: string[]): string {
  if (!names.length) return ''
  const recorded = recordedActive(projectId, repo)
  if (names.includes(recorded)) return recorded
  if (names.includes('origin')) return 'origin'
  return names[0] ?? ''
}

export async function addRemote(
  projectId: string,
  input: {
    name: string
    fetch_url: string
    push_url?: string
    auth_type?: string
    username?: string
    secret?: string
    key_path?: string
    passphrase?: string
    repo?: string
  }
): Promise<Record<string, unknown>> {
  const repo = input.repo ?? ''
  requireRepo(projectId, repo)

  const name = validateRemoteName(input.name)
  if ((await remoteNames(projectId, repo)).includes(name)) {
    throw new HttpError(400, '远程仓库已存在')
  }
  const fetchUrl = validateRemoteUrl(input.fetch_url)
  const credential = composeCredential({
    auth_type: input.auth_type,
    username: input.username,
    secret: input.secret,
    key_path: input.key_path,
    passphrase: input.passphrase,
    existing: {},
  })

  await withLock(lockKey(projectId, repo), async () => {
    const added = await repoRun(projectId, repo, ['remote', 'add', name, fetchUrl], {
      timeoutMs: 30_000,
    })
    if (added.code !== 0) throw new HttpError(400, '远程仓库添加失败')

    if (input.push_url?.trim()) {
      await repoRun(
        projectId,
        repo,
        ['remote', 'set-url', '--push', name, validateRemoteUrl(input.push_url)],
        { timeoutMs: 30_000 }
      )
    }
  })

  if (Object.keys(credential).length) {
    setCredential(projectId, repo, name, credential as never)
  }

  const list = await remotes(projectId, repo)
  const created = list.find((item) => item.name === name)
  if (!created) throw new HttpError(400, '远程仓库添加失败')
  return created
}

export async function updateRemote(
  projectId: string,
  name: string,
  input: {
    name?: string | null
    fetch_url?: string | null
    push_url?: string | null
    auth_type?: string | null
    username?: string | null
    secret?: string | null
    key_path?: string | null
    passphrase?: string | null
    clear_secret?: boolean
    clear_passphrase?: boolean
    repo?: string
  }
): Promise<Record<string, unknown>> {
  const repo = input.repo ?? ''
  requireRepo(projectId, repo)

  const current = await requireRemote(projectId, repo, name)
  const existing = getCredential(projectId, repo, current)
  let target = current

  await withLock(lockKey(projectId, repo), async () => {
    if (input.name?.trim() && input.name.trim() !== current) {
      target = validateRemoteName(input.name)
      if ((await remoteNames(projectId, repo)).includes(target)) {
        throw new HttpError(400, '远程仓库已存在')
      }
      const renamed = await repoRun(projectId, repo, ['remote', 'rename', current, target], {
        timeoutMs: 30_000,
      })
      if (renamed.code !== 0) throw new HttpError(400, '远程仓库重命名失败')
    }

    if (input.fetch_url !== undefined && input.fetch_url !== null && input.fetch_url.trim()) {
      const url = validateRemoteUrl(input.fetch_url)
      await repoRun(projectId, repo, ['remote', 'set-url', target, url], { timeoutMs: 30_000 })
      if (!input.push_url?.trim()) {
        await repoRun(projectId, repo, ['remote', 'set-url', '--push', target, url], {
          timeoutMs: 30_000,
        })
      }
    }

    if (input.push_url !== undefined && input.push_url !== null && input.push_url.trim()) {
      await repoRun(
        projectId,
        repo,
        ['remote', 'set-url', '--push', target, validateRemoteUrl(input.push_url)],
        { timeoutMs: 30_000 }
      )
    }
  })

  const credential = composeCredential({
    auth_type: input.auth_type,
    username: input.username,
    secret: input.secret,
    key_path: input.key_path,
    passphrase: input.passphrase,
    existing,
    clear_secret: input.clear_secret,
    clear_passphrase: input.clear_passphrase,
  })

  if (target !== current) {
    renameCredential(projectId, repo, current, target)
    renameActiveRemote(projectId, repo, current, target)
  }
  setCredential(projectId, repo, target, credential as never)

  const list = await remotes(projectId, repo)
  const updated = list.find((item) => item.name === target)
  if (!updated) throw new HttpError(404, '远程仓库不存在')
  return updated
}

export async function removeRemote(projectId: string, name: string, repo = ''): Promise<void> {
  requireRepo(projectId, repo)
  await requireRemote(projectId, repo, name)

  await withLock(lockKey(projectId, repo), async () => {
    const result = await repoRun(projectId, repo, ['remote', 'remove', name], { timeoutMs: 30_000 })
    if (result.code !== 0) throw new HttpError(400, '远程仓库删除失败')
  })

  deleteCredential(projectId, repo, name)
  clearActiveRemote(projectId, repo, name)
}

export async function activateRemote(
  projectId: string,
  name: string,
  repo = ''
): Promise<string> {
  requireRepo(projectId, repo)
  await requireRemote(projectId, repo, name)
  setActiveRemote(projectId, repo, name)
  return name
}
