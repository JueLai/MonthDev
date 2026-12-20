/** Gitea 实例配置：存在本地库，其他模块通过 resolveTarget 取连接信息。 */

import { randomUUID } from 'node:crypto'

import { asc, eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { giteaInstances } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import { decryptSecret, encryptSecret } from '../../lib/fernet.js'
import {
  giteaRequest,
  normalizeBaseUrl,
  type GiteaTarget,
} from './client.js'
import type { Dict } from './common.js'

type Row = typeof giteaInstances.$inferSelect

function nowIso(): string {
  return new Date().toISOString()
}

function toDict(row: Row): Dict {
  return {
    id: row.id,
    name: row.name,
    base_url: row.baseUrl,
    auth_type: row.authType,
    username: row.username,
    has_secret: Boolean(row.secret),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export interface InstanceInput {
  name: string
  base_url: string
  auth_type: string
  username: string
  secret: string
}

export function listInstances(): Dict[] {
  return db.select().from(giteaInstances).orderBy(asc(giteaInstances.createdAt)).all().map(toDict)
}

function requireFields(input: InstanceInput): void {
  if (!input.name.trim()) throw new HttpError(400, '请填写实例名称')
  normalizeBaseUrl(input.base_url)
  if (input.auth_type === 'basic' && !input.username.trim()) {
    throw new HttpError(400, '账号密码认证需要填写用户名')
  }
}

export function createInstance(input: InstanceInput): Dict {
  requireFields(input)
  if (!input.secret) throw new HttpError(400, '请填写 Token 或密码')

  const timestamp = nowIso()
  const row: Row = {
    id: randomUUID().replace(/-/g, ''),
    name: input.name.trim(),
    baseUrl: normalizeBaseUrl(input.base_url),
    authType: input.auth_type,
    username: input.username.trim(),
    secret: encryptSecret(input.secret),
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(giteaInstances).values(row).run()
  return toDict(row)
}

export function updateInstance(id: string, input: InstanceInput): Dict {
  const existing = db.select().from(giteaInstances).where(eq(giteaInstances.id, id)).get()
  if (!existing) throw new HttpError(404, 'Gitea 实例不存在')
  requireFields(input)

  const row: Row = {
    ...existing,
    name: input.name.trim(),
    baseUrl: normalizeBaseUrl(input.base_url),
    authType: input.auth_type,
    username: input.username.trim(),
    secret: input.secret ? encryptSecret(input.secret) : existing.secret,
    updatedAt: nowIso(),
  }
  db.update(giteaInstances).set(row).where(eq(giteaInstances.id, id)).run()
  return toDict(row)
}

export function deleteInstance(id: string): void {
  const existing = db.select().from(giteaInstances).where(eq(giteaInstances.id, id)).get()
  if (!existing) throw new HttpError(404, 'Gitea 实例不存在')
  db.delete(giteaInstances).where(eq(giteaInstances.id, id)).run()
}

/** instanceId 为空时使用最早配置的实例。 */
export function resolveTarget(instanceId = ''): GiteaTarget {
  const row = instanceId
    ? db.select().from(giteaInstances).where(eq(giteaInstances.id, instanceId)).get()
    : db.select().from(giteaInstances).orderBy(asc(giteaInstances.createdAt)).limit(1).get()

  if (!row) throw new HttpError(400, '还没有配置 Gitea 实例，请先接入')

  return {
    baseUrl: row.baseUrl,
    authType: row.authType,
    username: row.username,
    secret: decryptSecret(row.secret),
  }
}

/** 从远端地址解析主机与路径，兼容 http(s)/ssh/git 与 scp 风格（git@host:owner/repo.git）。 */
function parseRemote(remote: string): { host: string; port: string; path: string } | null {
  const text = remote.trim()
  if (!text) return null

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    try {
      const url = new URL(text)
      return {
        host: url.hostname.toLowerCase(),
        port: url.port,
        path: url.pathname.replace(/^\/+|\/+$/g, ''),
      }
    } catch {
      return null
    }
  }

  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(text)
  if (!scp) return null
  return {
    host: (scp[1] ?? '').toLowerCase(),
    port: '',
    path: (scp[2] ?? '').replace(/^\/+|\/+$/g, ''),
  }
}

/** 远端地址命中已配置的 Gitea 实例时，返回实例与仓库坐标。 */
export function findInstanceByRemote(
  remote: string
): { instanceId: string; owner: string; repo: string } | null {
  const parsed = parseRemote(remote)
  if (!parsed) return null

  for (const row of db.select().from(giteaInstances).all()) {
    let base: URL
    try {
      base = new URL(normalizeBaseUrl(row.baseUrl))
    } catch {
      continue
    }
    if (base.hostname.toLowerCase() !== parsed.host) continue
    if (parsed.port && base.port && parsed.port !== base.port) continue

    const prefix = base.pathname.replace(/^\/+|\/+$/g, '')
    let rest = parsed.path
    if (prefix) {
      if (!rest.startsWith(`${prefix}/`)) continue
      rest = rest.slice(prefix.length + 1)
    }

    const segments = rest.split('/').filter(Boolean)
    const repo = (segments.pop() ?? '').replace(/\.git$/i, '')
    const owner = segments.pop() ?? ''
    if (!owner || !repo) continue
    return { instanceId: row.id, owner, repo }
  }
  return null
}

function targetFromInput(input: InstanceInput, secret: string): GiteaTarget {
  return {
    baseUrl: normalizeBaseUrl(input.base_url),
    authType: input.auth_type,
    username: input.username.trim(),
    secret,
  }
}

/** 测试连接：优先用请求里带的完整配置，缺密码时沿用已保存的密文。 */
export async function testConnection(input: InstanceInput & { id?: string }): Promise<Dict> {
  const secret = input.secret || (input.id ? resolveTarget(input.id).secret : '')
  if (!secret) throw new HttpError(400, '请填写 Token 或密码')

  const user = await giteaRequest<Dict>(targetFromInput(input, secret), '/user')
  return {
    login: String(user.login ?? ''),
    name: String(user.full_name ?? user.login ?? ''),
    avatar_url: String(user.avatar_url ?? ''),
  }
}
