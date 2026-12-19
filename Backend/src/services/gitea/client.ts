/** Gitea REST API 调用封装：统一鉴权、超时、分页总数与短缓存。 */

import { HttpError } from '../../lib/errors.js'

export interface GiteaTarget {
  baseUrl: string
  authType: string
  username: string
  secret: string
}

export interface GiteaResult<T> {
  data: T
  /** Gitea 在 X-Total-Count 头里给出总数，没有时为 null */
  total: number | null
}

const TIMEOUT = 20_000
/** 列表类 GET 缓存时间：避免切 tab 反复打远端 */
const CACHE_TTL = 30_000
const CACHE_MAX = 120

/** 允许用户填 10.0.0.1:3000、http(s)://host:port、带 /api/v1 的完整地址。 */
export function normalizeBaseUrl(raw: string): string {
  let value = (raw ?? '').trim().replace(/\/+$/, '')
  if (!value) throw new HttpError(400, '请填写 Gitea 地址')
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`
  return value.replace(/\/api\/v1$/i, '')
}

export function authHeaders(target: GiteaTarget): Record<string, string> {
  if (target.authType === 'basic') {
    const encoded = Buffer.from(`${target.username}:${target.secret}`, 'utf8').toString('base64')
    return { Authorization: `Basic ${encoded}` }
  }
  return { Authorization: `token ${target.secret}` }
}

interface CacheItem<T> {
  at: number
  value: GiteaResult<T>
}

const cache = new Map<string, CacheItem<unknown>>()

/** 写操作后调用，避免读到旧列表。 */
export function clearCache(): void {
  cache.clear()
}

function cacheKey(method: string, url: string): string {
  return `${method} ${url}`
}

function readCache<T>(key: string): GiteaResult<T> | null {
  const item = cache.get(key) as CacheItem<T> | undefined
  if (!item) return null
  if (Date.now() - item.at > CACHE_TTL) {
    cache.delete(key)
    return null
  }
  return item.value
}

function writeCache<T>(key: string, value: GiteaResult<T>): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
  cache.set(key, { at: Date.now(), value })
}

async function request<T>(
  target: GiteaTarget,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  params: Record<string, string | number | undefined> = {},
  body?: unknown
): Promise<GiteaResult<T>> {
  const url = new URL(`${normalizeBaseUrl(target.baseUrl)}/api/v1${path}`)
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    url.searchParams.set(key, String(value))
  }

  const cacheable = method === 'GET'
  const key = cacheKey(method, url.toString())
  if (cacheable) {
    const hit = readCache<T>(key)
    if (hit) return hit
  }

  let response: Response
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...authHeaders(target),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT),
    })
  } catch (error) {
    throw new HttpError(502, `无法连接 Gitea：${(error as Error).message}`)
  }

  if (response.ok) {
    const totalHeader = response.headers.get('x-total-count')
    const total = totalHeader && /^\d+$/.test(totalHeader) ? Number(totalHeader) : null

    if (response.status === 204) {
      const empty = { data: null as T, total }
      if (cacheable) writeCache(key, empty)
      else clearCache()
      return empty
    }

    const text = await response.text()
    let data: T
    try {
      data = (text ? JSON.parse(text) : null) as T
    } catch {
      throw new HttpError(502, 'Gitea 返回内容不是合法 JSON')
    }

    const result = { data, total }
    if (cacheable) writeCache(key, result)
    else clearCache()
    return result
  }

  const detail = (await response.text()).slice(0, 300)
  if (response.status === 401 || response.status === 403) {
    throw new HttpError(401, 'Gitea 认证失败，或当前 Token 没有该操作权限')
  }
  if (response.status === 404) {
    throw new HttpError(404, 'Gitea 资源不存在或无权限访问')
  }
  if (response.status === 409 || response.status === 422) {
    throw new HttpError(400, detail || 'Gitea 拒绝了本次操作')
  }
  throw new HttpError(502, `Gitea 接口返回 ${response.status}：${detail}`)
}

export async function giteaRequest<T>(
  target: GiteaTarget,
  path: string,
  params: Record<string, string | number | undefined> = {}
): Promise<T> {
  return (await request<T>(target, 'GET', path, params)).data
}

/** 需要分页总数的列表接口。 */
export async function giteaList<T>(
  target: GiteaTarget,
  path: string,
  params: Record<string, string | number | undefined> = {}
): Promise<GiteaResult<T>> {
  return request<T>(target, 'GET', path, params)
}

export async function giteaPost<T>(
  target: GiteaTarget,
  path: string,
  body: unknown
): Promise<T> {
  return (await request<T>(target, 'POST', path, {}, body)).data
}

export async function giteaPatch<T>(
  target: GiteaTarget,
  path: string,
  body: unknown
): Promise<T> {
  return (await request<T>(target, 'PATCH', path, {}, body)).data
}

export async function giteaPut<T>(
  target: GiteaTarget,
  path: string,
  body: unknown
): Promise<T> {
  return (await request<T>(target, 'PUT', path, {}, body)).data
}

export async function giteaDelete<T>(
  target: GiteaTarget,
  path: string,
  body?: unknown
): Promise<T> {
  return (await request<T>(target, 'DELETE', path, {}, body)).data
}

/** 纯文本接口（Actions 日志这类返回 text/plain 的）。 */
export async function giteaText(
  target: GiteaTarget,
  path: string,
  params: Record<string, string | number | undefined> = {}
): Promise<string> {
  const url = new URL(`${normalizeBaseUrl(target.baseUrl)}/api/v1${path}`)
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    url.searchParams.set(key, String(value))
  }

  let response: Response
  try {
    response = await fetch(url, {
      headers: { Accept: 'text/plain, application/json', ...authHeaders(target) },
      signal: AbortSignal.timeout(TIMEOUT),
    })
  } catch (error) {
    throw new HttpError(502, `无法连接 Gitea：${(error as Error).message}`)
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(401, 'Gitea 认证失败，或当前 Token 没有该操作权限')
    }
    if (response.status === 404) throw new HttpError(404, 'Gitea 资源不存在或无权限访问')
    throw new HttpError(502, `Gitea 接口返回 ${response.status}`)
  }
  return response.text()
}
