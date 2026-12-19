/** 接口测试用的极简 HTTP 客户端：Cookie 保持、TLS 开关、重定向、压缩与限流读取。 */

import http from 'node:http'
import https from 'node:https'
import type { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

export interface CookieEntry {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  expires: number | null
}

/** 对齐 httpx.Cookies：保存 set-cookie，后续请求自动带上。 */
export class CookieJar {
  private entries: CookieEntry[] = []

  clear(): void {
    this.entries = []
  }

  toObject(): Record<string, string> {
    const result: Record<string, string> = {}
    const now = Date.now()
    for (const entry of this.entries) {
      if (entry.expires !== null && entry.expires <= now) continue
      result[entry.name] = entry.value
    }
    return result
  }

  header(url: string): string {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return ''
    }

    const host = parsed.hostname.toLowerCase()
    const now = Date.now()
    const pairs: string[] = []
    for (const entry of this.entries) {
      if (entry.expires !== null && entry.expires <= now) continue
      if (!hostMatches(host, entry.domain)) continue
      if (!parsed.pathname.startsWith(entry.path)) continue
      if (entry.secure && parsed.protocol !== 'https:') continue
      pairs.push(`${entry.name}=${entry.value}`)
    }
    return pairs.join('; ')
  }

  store(url: string, setCookies: string[] | undefined): void {
    if (!setCookies?.length) return

    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return
    }

    const host = parsed.hostname.toLowerCase()
    const defaultPath = parsed.pathname.includes('/')
      ? parsed.pathname.slice(0, parsed.pathname.lastIndexOf('/')) || '/'
      : '/'

    for (const raw of setCookies) {
      const segments = raw.split(';')
      const pair = segments.shift() ?? ''
      const mark = pair.indexOf('=')
      if (mark < 0) continue
      const name = pair.slice(0, mark).trim()
      const value = pair.slice(mark + 1).trim()
      if (!name) continue

      let domain = host
      let path = defaultPath
      let secure = false
      let expires: number | null = null

      for (const segment of segments) {
        const index = segment.indexOf('=')
        const key = (index < 0 ? segment : segment.slice(0, index)).trim().toLowerCase()
        const val = index < 0 ? '' : segment.slice(index + 1).trim()

        if (key === 'domain' && val) domain = val.replace(/^\./, '').toLowerCase()
        else if (key === 'path' && val) path = val
        else if (key === 'secure') secure = true
        else if (key === 'max-age') {
          const seconds = Number(val)
          if (Number.isFinite(seconds)) expires = Date.now() + seconds * 1000
        } else if (key === 'expires') {
          const at = Date.parse(val)
          if (!Number.isNaN(at)) expires = at
        }
      }

      this.entries = this.entries.filter(
        (entry) => !(entry.name === name && entry.domain === domain && entry.path === path)
      )
      if (expires !== null && expires <= Date.now()) continue
      this.entries.push({ name, value, domain, path, secure, expires })
    }
  }
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

export interface HttpRequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: string | Buffer | null
  verifyTls?: boolean
  /** 单次读写超时（秒），与 httpx 的 timeout 语义接近 */
  timeoutSeconds?: number
  /** 最多读取的字节数 */
  maxBytes?: number
  cookieJar?: CookieJar | null
  httpAgent?: http.Agent | null
  httpsAgent?: https.Agent | null
}

export interface HttpResponse {
  status: number
  /** 与 httpx 一致：全部小写，重名头用 ", " 合并 */
  headers: Record<string, string>
  body: Buffer
  truncated: boolean
  url: string
}

interface RawResponse {
  status: number
  headers: Record<string, string>
  setCookies: string[]
  body: Buffer
  truncated: boolean
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 10

function headerNameOf(headers: Record<string, string>, name: string): string | undefined {
  const target = name.toLowerCase()
  return Object.keys(headers).find((key) => key.toLowerCase() === target)
}

function dropHeader(headers: Record<string, string>, name: string): void {
  const existing = headerNameOf(headers, name)
  if (existing !== undefined) delete headers[existing]
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  return headerNameOf(headers, name) !== undefined
}

function decodeStream(response: http.IncomingMessage): Readable {
  const encoding = String(response.headers['content-encoding'] ?? '')
    .trim()
    .toLowerCase()
  if (encoding === 'gzip' || encoding === 'x-gzip') return response.pipe(createGunzip())
  if (encoding === 'deflate') return response.pipe(createInflate())
  if (encoding === 'br') return response.pipe(createBrotliDecompress())
  return response
}

function readLimited(stream: Readable, limit: number): Promise<{ body: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let truncated = false
    let settled = false

    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve({ body: Buffer.concat(chunks), truncated })
    }

    const stop = (): void => {
      truncated = true
      stream.removeAllListeners('data')
      stream.destroy()
      finish()
    }

    stream.on('data', (chunk: Buffer) => {
      const remaining = limit - size
      if (remaining <= 0) {
        stop()
        return
      }
      if (chunk.length > remaining) {
        chunks.push(chunk.subarray(0, remaining))
        size = limit
        stop()
        return
      }
      chunks.push(chunk)
      size += chunk.length
    })
    stream.on('end', () => finish())
    stream.on('close', () => finish())
    stream.on('error', (error: Error) => {
      if (truncated) finish()
      else finish(error)
    })
  })
}

function collectHeaders(response: http.IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {}
  const raw = response.rawHeaders
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const key = (raw[index] as string).toLowerCase()
    const value = raw[index + 1] as string
    headers[key] = headers[key] === undefined ? value : `${headers[key]}, ${value}`
  }
  return headers
}

function sendOnce(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | Buffer | null,
  options: HttpRequestOptions
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      reject(new Error(`无效的请求地址：${url}`))
      return
    }

    const isHttps = parsed.protocol === 'https:'
    if (!isHttps && parsed.protocol !== 'http:') {
      reject(new Error(`不支持的协议：${parsed.protocol}`))
      return
    }

    const outgoing = { ...headers }
    if (!hasHeader(outgoing, 'accept')) outgoing.accept = '*/*'
    if (!hasHeader(outgoing, 'accept-encoding')) outgoing['accept-encoding'] = 'gzip, deflate, br'
    if (!hasHeader(outgoing, 'user-agent')) outgoing['user-agent'] = 'MonthDev-API-Test/0.1'

    const cookieJar = options.cookieJar
    if (cookieJar && !hasHeader(outgoing, 'cookie')) {
      const cookie = cookieJar.header(url)
      if (cookie) outgoing.cookie = cookie
    }

    const payload = body === null || body === undefined ? null : Buffer.from(body)
    if (payload === null && method !== 'GET' && method !== 'HEAD' && !hasHeader(outgoing, 'content-length')) {
      outgoing['content-length'] = '0'
    }

    const timeoutMs = Math.max(1, Number(options.timeoutSeconds ?? 30)) * 1000
    const requestOptions: https.RequestOptions = {
      method,
      headers: outgoing,
      // 与 Python 侧一致：校验开关来自集合的 verify_tls
      rejectUnauthorized: options.verifyTls !== false,
      agent: (isHttps ? options.httpsAgent : options.httpAgent) ?? undefined,
    }

    const request = (isHttps ? https : http).request(parsed, requestOptions, (response) => {
      const result = {
        status: response.statusCode ?? 0,
        headers: collectHeaders(response),
        setCookies: (response.headers['set-cookie'] as string[] | undefined) ?? [],
      }

      readLimited(decodeStream(response), Math.max(1, Number(options.maxBytes ?? 2 * 1024 * 1024)))
        .then(({ body: content, truncated }) => {
          resolve({ ...result, body: content, truncated })
        })
        .catch(() => {
          // 响应体读取失败时按空体处理，状态码仍然可用
          resolve({ ...result, body: Buffer.alloc(0), truncated: false })
        })
        .finally(() => {
          response.destroy()
        })
    })

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）`))
    })

    request.on('error', (error: Error) => reject(error))

    if (payload !== null) request.write(payload)
    request.end()
  })
}

/** 发请求并自动跟随重定向，保持 Cookie。 */
export async function request(url: string, options: HttpRequestOptions = {}): Promise<HttpResponse> {
  let currentUrl = url
  let method = String(options.method ?? 'GET').toUpperCase()
  let body = options.body ?? null
  const headers = { ...(options.headers ?? {}) }

  for (let redirects = 0; ; redirects += 1) {
    const response = await sendOnce(currentUrl, method, headers, body, options)
    options.cookieJar?.store(currentUrl, response.setCookies)

    const location = response.headers.location
    if (!REDIRECTS.has(response.status) || !location || redirects >= MAX_REDIRECTS) {
      return {
        status: response.status,
        headers: response.headers,
        body: response.body,
        truncated: response.truncated,
        url: currentUrl,
      }
    }

    let nextUrl: string
    try {
      nextUrl = new URL(location, currentUrl).toString()
    } catch {
      return {
        status: response.status,
        headers: response.headers,
        body: response.body,
        truncated: response.truncated,
        url: currentUrl,
      }
    }

    const switchToGet =
      response.status === 303 || ((response.status === 301 || response.status === 302) && method !== 'HEAD')
    if (switchToGet && method !== 'GET' && method !== 'HEAD') {
      method = 'GET'
      body = null
      dropHeader(headers, 'content-type')
      dropHeader(headers, 'content-length')
    }

    const sameOrigin = new URL(nextUrl).origin === new URL(currentUrl).origin
    if (!sameOrigin) {
      // 与 httpx 一致：跨域重定向丢弃凭据头，由 Cookie 罐按域名重新匹配
      dropHeader(headers, 'authorization')
      dropHeader(headers, 'cookie')
    }

    currentUrl = nextUrl
  }
}
