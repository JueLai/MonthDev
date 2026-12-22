/**
 * 导航页快捷链接的 favicon 抓取与缓存（类似 iTab 的「自动获取站点图标」）。
 *
 * 由后端代理抓取，绕开浏览器跨域与站点防盗链限制；顺序为：
 * 1. 抓页面 HTML，解析 <link rel="icon"> / apple-touch-icon；
 * 2. 都没命中时退回 /favicon.ico（https 失败再试 http）。
 * 命中的图标按主机名缓存到数据目录 favicons/ 下，内存再缓存一层短期结果。
 */

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

import { settings } from '../config.js'
import { HttpError } from '../lib/errors.js'

/** 伪装浏览器 UA：默认 undici UA 会被部分站点拒绝或返回精简页面 */
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

const PAGE_TIMEOUT_MS = 6000
const ICON_TIMEOUT_MS = 6000
const MAX_HTML_BYTES = 400 * 1024
const MAX_ICON_BYTES = 512 * 1024
/** 成功结果缓存 7 天，失败结果只记 30 分钟，避免反复请求拖慢页面 */
const SUCCESS_TTL_MS = 7 * 24 * 60 * 60 * 1000
const FAILURE_TTL_MS = 30 * 60 * 1000

export interface Favicon {
  body: Buffer
  contentType: string
}

interface CacheEntry {
  icon: Favicon | null
  expires: number
}

const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<Favicon | null>>()

/** 把用户输入的网址或主机名归一化成 http(s) URL。 */
export function parseTargetUrl(raw: string): URL | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname) return null
    url.hash = ''
    return url
  } catch {
    return null
  }
}

function hostKey(host: string): string {
  // 带端口的主机（127.0.0.1:3000）要区分开，否则同主机的不同本地服务会互相串图标
  return host.toLowerCase()
}

function cachePath(host: string): string {
  const hash = createHash('sha1').update(host).digest('hex')
  return path.join(settings.faviconDir, hash)
}

async function readDiskCache(host: string): Promise<Favicon | null> {
  const file = cachePath(host)
  try {
    const stat = await fs.stat(file)
    if (Date.now() - stat.mtimeMs > SUCCESS_TTL_MS) {
      await fs.rm(file, { force: true })
      return null
    }
    const body = await fs.readFile(file)
    const contentType = sniffImageType(body)
    if (!contentType) return null
    return { body, contentType }
  } catch {
    return null
  }
}

async function writeDiskCache(host: string, icon: Favicon): Promise<void> {
  try {
    await fs.mkdir(settings.faviconDir, { recursive: true })
    await fs.writeFile(cachePath(host), icon.body)
  } catch {
    /* 缓存写不进去不影响本次返回 */
  }
}

/** 按文件头识别图片类型，避免信任站点返回的 Content-Type。 */
function sniffImageType(body: Buffer): string | null {
  if (body.length < 4) return null
  if (body[0] === 0x00 && body[1] === 0x00 && (body[2] === 0x01 || body[2] === 0x02) && body[3] === 0x00) {
    return 'image/x-icon'
  }
  if (body[0] === 0x89 && body[1] === 0x50 && body[2] === 0x4e && body[3] === 0x47) return 'image/png'
  if (body.subarray(0, 3).toString('latin1') === 'GIF') return 'image/gif'
  if (
    body.subarray(0, 4).toString('latin1') === 'RIFF' &&
    body.length >= 12 &&
    body.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (body[0] === 0xff && body[1] === 0xd8) return 'image/jpeg'
  if (body[0] === 0x42 && body[1] === 0x4d) return 'image/bmp'
  const head = body.subarray(0, 512).toString('utf8').trimStart()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
    return 'image/svg+xml'
  }
  return null
}

/** 从 HTML 里挑出候选图标地址，rel=icon 优先，apple-touch-icon 其次。 */
export function extractIconLinks(html: string, baseUrl: string): string[] {
  const primary: string[] = []
  const secondary: string[] = []
  const linkPattern = /<link\b[^>]*>/gi

  for (const tag of html.match(linkPattern) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? ''
    if (!rel) continue
    const isTouchIcon = rel.includes('apple-touch-icon')
    const isIcon = /(^|\s)(shortcut\s+)?icon(\s|$)/.test(rel)
    if (!isTouchIcon && !isIcon) continue

    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)
    const raw = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim()
    if (!raw || raw.startsWith('data:')) continue

    let resolved: URL
    try {
      resolved = new URL(raw.replace(/&amp;/g, '&'), baseUrl)
    } catch {
      continue
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue

    const target = resolved.toString()
    if (isTouchIcon) secondary.push(target)
    else primary.push(target)
  }

  return [...primary, ...secondary]
}

/** 读取响应体，超过上限时截断（只读到上限为止）。 */
async function readLimited(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (!reader) {
    const buffer = Buffer.from(await response.arrayBuffer())
    return buffer.subarray(0, limit)
  }

  const chunks: Buffer[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    const chunk = Buffer.from(value)
    chunks.push(chunk)
    size += chunk.length
    if (size >= limit) {
      await reader.cancel().catch(() => {})
      break
    }
  }
  return Buffer.concat(chunks).subarray(0, limit)
}

async function fetchPageHtml(target: URL): Promise<{ html: string; finalUrl: string } | null> {
  try {
    const response = await fetch(target.toString(), {
      redirect: 'follow',
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml',
      },
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const body = await readLimited(response, MAX_HTML_BYTES)
    return { html: body.toString('utf8'), finalUrl: response.url || target.toString() }
  } catch {
    return null
  }
}

async function downloadIcon(url: string): Promise<Favicon | null> {
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(ICON_TIMEOUT_MS),
      headers: { 'User-Agent': BROWSER_UA, Accept: 'image/*,*/*;q=0.8' },
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const declared = response.headers.get('content-length')
    if (declared && Number(declared) > MAX_ICON_BYTES) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const body = await readLimited(response, MAX_ICON_BYTES)
    // 有些站点把 404 页面（HTML）当图标返回，这里靠文件头把非图片挡掉
    const contentType = sniffImageType(body)
    if (!contentType) return null
    return { body, contentType }
  } catch {
    return null
  }
}

async function fetchIcon(target: URL): Promise<Favicon | null> {
  const candidates: string[] = []

  // 直接指向图标的地址就跳过解析 HTML
  const directIcon = /\.(ico|png|svg|jpe?g|gif|webp)$/i.test(target.pathname)
  if (!directIcon) {
    const page = await fetchPageHtml(target)
    if (page) candidates.push(...extractIconLinks(page.html, page.finalUrl))
  }

  const origins = [target.origin]
  if (target.protocol === 'https:') origins.push(`http://${target.host}`)
  for (const origin of origins) candidates.push(`${origin}/favicon.ico`)

  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue
    seen.add(candidate)
    const icon = await downloadIcon(candidate)
    if (icon) return icon
  }
  return null
}

/** 取一个站点的 favicon；抓不到返回 null（调用方决定如何回退）。 */
export async function getFavicon(rawUrl: string): Promise<Favicon | null> {
  const target = parseTargetUrl(rawUrl)
  if (!target) throw new HttpError(400, '网址无效')

  const host = hostKey(target.host)
  const cached = memory.get(host)
  if (cached && cached.expires > Date.now()) return cached.icon

  const disk = await readDiskCache(host)
  if (disk) {
    memory.set(host, { icon: disk, expires: Date.now() + SUCCESS_TTL_MS })
    return disk
  }

  const running = inflight.get(host)
  if (running) return running

  const task = (async () => {
    const icon = await fetchIcon(target)
    memory.set(host, {
      icon,
      expires: Date.now() + (icon ? SUCCESS_TTL_MS : FAILURE_TTL_MS),
    })
    if (icon) await writeDiskCache(host, icon)
    return icon
  })()

  inflight.set(host, task)
  try {
    return await task
  } finally {
    inflight.delete(host)
  }
}
