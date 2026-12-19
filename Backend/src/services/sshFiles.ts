import { readFileSync } from 'node:fs'
import posix from 'node:path/posix'

import { Client, type SFTPWrapper } from 'ssh2'

import { HttpError } from '../lib/errors.js'
import type { TerminalSession } from './terminal/session.js'

const MAX_ENTRIES = 1000
const CONNECT_TIMEOUT = 10_000
/** 目录列表缓存时间：SSH 服务器单次目录读取就要 2s 以上，短缓存保证首屏与刷新都够快 */
const LIST_TTL = 5_000

function quoteShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

interface RemoteEntry {
  filename: string
  attrs: {
    size?: number
    mtime?: number
    mode?: number
  }
}

/** 单个终端会话复用的 SFTP 连接。 */
class RemoteFileClient {
  private client: Client | null = null
  private sftp: SFTPWrapper | null = null
  private connecting: Promise<void> | null = null
  /** 已解析过的目录路径，省掉每次都跑的 realpath 往返 */
  private readonly resolved = new Map<string, string>()
  /** 目录列表短缓存 + 并发去重 */
  private readonly cache = new Map<string, { at: number; data: Record<string, unknown> }>()
  private readonly pending = new Map<string, Promise<Record<string, unknown>>>()

  constructor(
    private readonly target: Record<string, unknown>,
    private readonly password: string
  ) {}

  private async connect(): Promise<void> {
    const client = new Client()

    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接超时')), CONNECT_TIMEOUT)
      client.once('ready', () => {
        clearTimeout(timer)
        resolve()
      })
      client.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
    })

    const authType = String(this.target.auth_type ?? 'agent')
    const options: Record<string, unknown> = {
      host: String(this.target.host ?? ''),
      port: Number(this.target.port ?? 22),
      username: String(this.target.username ?? ''),
      readyTimeout: CONNECT_TIMEOUT,
    }

    if (authType === 'key' && this.target.key_path) {
      options.privateKey = readFileSync(String(this.target.key_path))
      options.tryKeyboard = false
    } else if (this.password) {
      options.password = this.password
      options.tryKeyboard = true
    }

    try {
      client.connect(options as never)
      await ready
    } catch (error) {
      client.end()
      const message = (error as Error).message ?? String(error)
      if (/authentication|all configured authentication methods failed/i.test(message)) {
        throw new HttpError(400, 'SSH 认证失败，请检查用户名、密码或私钥')
      }
      throw new HttpError(502, `无法连接远程服务器：${message}`)
    }

    this.sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((error, sftp) => (error ? reject(error) : resolve(sftp)))
    })
    this.client = client
  }

  private async ensure(): Promise<SFTPWrapper> {
    if (this.sftp) return this.sftp
    if (!this.connecting) {
      this.connecting = this.connect().finally(() => {
        this.connecting = null
      })
    }
    await this.connecting
    if (!this.sftp) throw new HttpError(502, '无法建立 SFTP 连接')
    return this.sftp
  }

  private reset(): void {
    try {
      this.sftp?.end()
    } catch {
      /* 已关闭 */
    }
    try {
      this.client?.end()
    } catch {
      /* 已关闭 */
    }
    this.sftp = null
    this.client = null
    this.cache.clear()
  }

  close(): void {
    this.reset()
  }

  /** 会话建立后预热：只完成 SSH 握手与根目录解析，目录列表留给真正打开时再读。 */
  async warmUp(): Promise<void> {
    try {
      const sftp = await this.ensure()
      await this.normalize(sftp, '')
    } catch {
      /* 预热失败不影响后续正常请求 */
    }
  }

  async listDir(rawPath: string, force = false): Promise<Record<string, unknown>> {
    const key = (rawPath ?? '').trim()

    if (!force) {
      const cached = this.cache.get(key)
      if (cached && Date.now() - cached.at < LIST_TTL) return cached.data
      const inflight = this.pending.get(key)
      if (inflight) return inflight
    }

    const task = this.run(key)
    this.pending.set(key, task)
    try {
      const data = await task
      this.cache.set(key, { at: Date.now(), data })
      return data
    } finally {
      this.pending.delete(key)
    }
  }

  private async run(rawPath: string): Promise<Record<string, unknown>> {
    try {
      return await this.listOnce(rawPath)
    } catch (error) {
      if (error instanceof HttpError) throw error
      // 连接可能被服务端回收，重连一次
      this.reset()
      try {
        return await this.listOnce(rawPath)
      } catch (retryError) {
        this.reset()
        if (retryError instanceof HttpError) throw retryError
        throw new HttpError(502, `读取远程目录失败：${(retryError as Error).message}`)
      }
    }
  }

  private async listOnce(rawPath: string): Promise<Record<string, unknown>> {
    const requested =
      (rawPath ?? '').trim() || String((this.target.remote_dir as string) ?? '')

    // 优先用一次 find 拿到所有条目：SFTP 的 readdir 要为每个条目回传属性，
    // 在慢速服务器上实测比 find 慢一倍以上；find 不可用时再退回 SFTP。
    const viaFind = await this.listViaFind(requested).catch(() => null)
    if (viaFind) return viaFind
    return this.listViaSftp(requested)
  }

  private async listViaFind(requested: string): Promise<Record<string, unknown>> {
    const sftp = await this.ensure()
    const resolved = await this.normalize(sftp, requested)
    const command = `find -L ${quoteShell(resolved)} -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%T@\\t%f\\0'`
    const { out, code } = await this.exec(command)
    if (code !== 0) throw new Error('find 不可用')

    const items: Array<Record<string, unknown>> = []
    for (const record of out.split('\u0000')) {
      if (!record) continue
      const first = record.indexOf('\t')
      const second = record.indexOf('\t', first + 1)
      const third = record.indexOf('\t', second + 1)
      if (first < 0 || second < 0 || third < 0) continue

      const kind = record.slice(0, first)
      const size = Number(record.slice(first + 1, second))
      const mtime = Number(record.slice(second + 1, third))
      const name = record.slice(third + 1)
      if (!name) continue

      items.push({
        name,
        path: posix.join(resolved, name),
        type: kind === 'd' ? 'directory' : 'file',
        size: Number.isFinite(size) ? size : 0,
        modified: Number.isFinite(mtime) ? Math.round(mtime * 1000) : null,
      })
    }

    return this.paginate(resolved, items)
  }

  private async listViaSftp(requested: string): Promise<Record<string, unknown>> {
    const sftp = await this.ensure()
    const resolved = await this.normalize(sftp, requested)
    const entries = await new Promise<RemoteEntry[]>((resolve, reject) => {
      sftp.readdir(resolved, (error, list) => {
        if (error) reject(error)
        else resolve(list as unknown as RemoteEntry[])
      })
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || /no such file/i.test(error.message)) {
        throw new HttpError(404, '远程目录不存在')
      }
      if (error.code === 'EACCES' || /permission denied/i.test(error.message)) {
        throw new HttpError(403, '没有权限访问该远程目录')
      }
      throw error
    })

    // 符号链接要额外 stat 才能确定类型，并发发起避免串行等待
    const items = await Promise.all(
      entries.map(async (entry) => {
        const full = posix.join(resolved, entry.filename)
        const isDirectory = await this.isDirectory(sftp, full, entry)
        return {
          name: entry.filename,
          path: full,
          type: isDirectory ? 'directory' : 'file',
          size: Number(entry.attrs.size ?? 0),
          modified: entry.attrs.mtime ? Number(entry.attrs.mtime) * 1000 : null,
        } as Record<string, unknown>
      })
    )

    return this.paginate(resolved, items)
  }

  private paginate(
    resolved: string,
    items: Array<Record<string, unknown>>
  ): Record<string, unknown> {
    items.sort((a, b) => {
      const aDir = a.type === 'directory' ? 0 : 1
      const bDir = b.type === 'directory' ? 0 : 1
      if (aDir !== bDir) return aDir - bDir
      const left = String(a.name).toLowerCase()
      const right = String(b.name).toLowerCase()
      return left < right ? -1 : left > right ? 1 : 0
    })

    return {
      path: resolved,
      entries: items.slice(0, MAX_ENTRIES),
      truncated: items.length > MAX_ENTRIES,
    }
  }

  private exec(command: string): Promise<{ out: string; code: number | null }> {
    return new Promise((resolve, reject) => {
      const client = this.client
      if (!client) {
        reject(new Error('SSH 连接未就绪'))
        return
      }
      client.exec(command, (error, stream) => {
        if (error) {
          reject(error)
          return
        }
        let out = ''
        stream.setEncoding('utf8')
        stream.on('data', (chunk: string) => {
          out += chunk
        })
        stream.stderr.resume()
        stream.on('close', (code: number | null) => resolve({ out, code }))
      })
    })
  }

  private async normalize(sftp: SFTPWrapper, target: string): Promise<string> {
    const key = (target ?? '').trim()
    const cached = this.resolved.get(key)
    if (cached) return cached

    let value = key
    if (value === '~' || value.startsWith('~/')) {
      const home = await this.realpath(sftp, '.')
      value = home + value.slice(1)
    }
    const result = value ? await this.realpath(sftp, value) : await this.realpath(sftp, '.')
    this.resolved.set(key, result)
    return result
  }

  private realpath(sftp: SFTPWrapper, target: string): Promise<string> {
    return new Promise((resolve, reject) => {
      sftp.realpath(target, (error, resolved) => (error ? reject(error) : resolve(resolved)))
    })
  }

  private async isDirectory(
    sftp: SFTPWrapper,
    full: string,
    entry: RemoteEntry
  ): Promise<boolean> {
    const mode = entry.attrs.mode ?? 0
    const isSymlink = (mode & 0o170000) === 0o120000

    if (isSymlink) {
      try {
        const stats = await new Promise<{ mode: number }>((resolve, reject) => {
          sftp.stat(full, (error, value) =>
            error ? reject(error) : resolve(value as unknown as { mode: number })
          )
        })
        return (stats.mode & 0o170000) === 0o040000
      } catch {
        return false
      }
    }
    return (mode & 0o170000) === 0o040000
  }
}

const clients = new Map<string, RemoteFileClient>()

function clientFor(session: TerminalSession): RemoteFileClient {
  const target = (session.sshTarget ?? {}) as Record<string, unknown>
  if (!target.host) throw new HttpError(400, '该终端不是 SSH 会话')

  const existing = clients.get(session.id)
  if (existing) return existing

  const created = new RemoteFileClient(target, session.sshPassword)
  clients.set(session.id, created)
  return created
}

export async function listDir(
  session: TerminalSession,
  remotePath: string,
  force = false
): Promise<Record<string, unknown>> {
  return clientFor(session).listDir(remotePath, force)
}

/** SSH 会话建立后后台预热文件树，避免用户首次点开时再等握手。 */
export function warmUp(session: TerminalSession): void {
  const target = (session.sshTarget ?? {}) as Record<string, unknown>
  if (!target.host) return
  void clientFor(session).warmUp()
}

export function closeSession(sessionId: string): void {
  const client = clients.get(sessionId)
  if (!client) return
  clients.delete(sessionId)
  client.close()
}
