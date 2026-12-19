import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import path from 'node:path'

import { asc, eq } from 'drizzle-orm'

import { db } from '../db/client.js'
import { sshHosts } from '../db/schema.js'
import { HttpError } from '../lib/errors.js'
import { decryptSecret, encryptSecret } from '../lib/fernet.js'

const AUTH_TYPES = new Set(['key', 'password', 'agent'])

export interface SshHostDto {
  id: string
  name: string
  host: string
  port: number
  username: string
  auth_type: string
  key_path: string
  has_password: boolean
  remote_dir: string
  created_at: string
  updated_at: string
}

export interface NormalizedHost {
  name: string
  host: string
  port: number
  username: string
  auth_type: string
  key_path: string
  remote_dir: string
}

type HostRow = typeof sshHosts.$inferSelect

function nowIso(): string {
  return new Date().toISOString()
}

function toDict(row: HostRow): SshHostDto {
  return {
    id: row.id,
    name: row.name || row.host,
    host: row.host,
    port: row.port,
    username: row.username,
    auth_type: row.authType,
    key_path: row.keyPath,
    has_password: Boolean(row.password),
    remote_dir: row.remoteDir,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export function cleanHost(value: string): string {
  let host = (value ?? '').trim()
  if (!host) throw new HttpError(400, '请填写主机地址')

  const lowered = host.toLowerCase()
  for (const scheme of ['http://', 'https://', 'ssh://', 'sftp://']) {
    if (lowered.startsWith(scheme)) {
      host = host.slice(scheme.length)
      break
    }
  }
  host = host.split('/', 1)[0]?.trim() ?? ''
  if (host.includes('@')) host = host.split('@').pop() ?? ''
  if (!host) throw new HttpError(400, '请填写主机地址')
  if (/\s/.test(host) || host.startsWith('-') || host.includes('://')) {
    throw new HttpError(400, '主机地址格式无效，不要带 http:// 等前缀')
  }
  return host.slice(0, 255)
}

export function cleanUsername(value: string): string {
  const user = (value ?? '').trim()
  if (/\s/.test(user) || user.startsWith('-')) throw new HttpError(400, '用户名格式无效')
  return user.slice(0, 120)
}

function cleanAuth(authType: string, keyPath: string): [string, string] {
  const auth = (authType || 'agent').trim()
  if (!AUTH_TYPES.has(auth)) throw new HttpError(400, '不支持的认证方式')
  if (auth !== 'key') return [auth, '']

  const raw = (keyPath ?? '').trim()
  if (!raw) throw new HttpError(400, '请填写私钥路径')
  const target = path.resolve(raw.replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? '~'))
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
    throw new HttpError(400, '私钥文件不存在')
  }
  return [auth, target]
}

function cleanPort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new HttpError(400, '端口应在 1-65535 之间')
  }
  return port
}

function cleanPassword(value: string): string {
  return (value ?? '').slice(0, 1024)
}

export function normalize(
  name: string,
  host: string,
  port: number,
  username: string,
  authType: string,
  keyPath: string,
  remoteDir: string
): NormalizedHost {
  const [auth, key] = cleanAuth(authType, keyPath)
  const cleanedHost = cleanHost(host)
  const cleanedUser = cleanUsername(username)
  const label = (name ?? '').trim().slice(0, 120)

  return {
    name: label || (cleanedUser ? `${cleanedUser}@${cleanedHost}` : cleanedHost),
    host: cleanedHost,
    port: cleanPort(port),
    username: cleanedUser,
    auth_type: auth,
    key_path: key,
    remote_dir: (remoteDir ?? '').trim().slice(0, 500),
  }
}

export function listHosts(): SshHostDto[] {
  return db.select().from(sshHosts).orderBy(asc(sshHosts.createdAt)).all().map(toDict)
}

export function createHost(data: NormalizedHost, password = ''): SshHostDto {
  const timestamp = nowIso()
  const row: HostRow = {
    id: randomUUID().replace(/-/g, ''),
    name: data.name,
    host: data.host,
    port: data.port,
    username: data.username,
    authType: data.auth_type,
    keyPath: data.key_path,
    password: encryptSecret(cleanPassword(password)),
    remoteDir: data.remote_dir,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(sshHosts).values(row).run()
  return toDict(row)
}

export function updateHost(hostId: string, data: NormalizedHost, password = ''): SshHostDto {
  const existing = db.select().from(sshHosts).where(eq(sshHosts.id, hostId)).get()
  if (!existing) throw new HttpError(404, 'SSH 主机不存在')

  const updated: HostRow = {
    ...existing,
    name: data.name,
    host: data.host,
    port: data.port,
    username: data.username,
    authType: data.auth_type,
    keyPath: data.key_path,
    password: password ? encryptSecret(cleanPassword(password)) : existing.password,
    remoteDir: data.remote_dir,
    updatedAt: nowIso(),
  }

  db.update(sshHosts).set(updated).where(eq(sshHosts.id, hostId)).run()
  return toDict(updated)
}

export function deleteHost(hostId: string): void {
  const existing = db.select().from(sshHosts).where(eq(sshHosts.id, hostId)).get()
  if (!existing) throw new HttpError(404, 'SSH 主机不存在')
  db.delete(sshHosts).where(eq(sshHosts.id, hostId)).run()
}

/** 优先使用本次输入的密码，否则按主机 ID 取已保存的密码。 */
export function resolvePassword(hostId: string, password: string): string {
  if (password) return cleanPassword(password)
  if (!hostId) return ''

  const row = db.select().from(sshHosts).where(eq(sshHosts.id, hostId)).get()
  if (!row) return ''
  try {
    return decryptSecret(row.password)
  } catch {
    return ''
  }
}
