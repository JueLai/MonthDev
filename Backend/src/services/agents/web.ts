/**
 * 联网查询：web_search（Bing 网页结果）+ web_fetch（抓取网页正文）。
 *
 * 不依赖任何 API key：搜索走 bing 的 HTML 结果页，抓取走普通 GET，
 * 再把 HTML 压成纯文本交给模型。失败原因要写清楚，方便模型换关键词或改用 web_fetch。
 */

/** 请求网页时伪装的浏览器 UA：默认的 undici UA 会被部分站点直接拒绝。 */
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

const SEARCH_ENDPOINT = 'https://cn.bing.com/search'

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  middot: '·',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
}

export interface WebSearchResult {
  title: string
  url: string
  snippet: string
}

/** 解码 HTML 实体（命名实体 + 十进制/十六进制数字实体）。 */
function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
    const raw = String(body)
    if (raw.startsWith('#')) {
      const hex = raw[1] === 'x' || raw[1] === 'X'
      const code = Number.parseInt(raw.slice(hex ? 2 : 1), hex ? 16 : 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    return NAMED_ENTITIES[raw.toLowerCase()] ?? whole
  })
}

/** 去掉标签与多余空白，只留一行可读文本。 */
function inlineText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

/** 把整页 HTML 压成纯文本：脚本/样式/注释直接删掉，块级标签换成换行。 */
export function htmlToText(html: string): string {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|blockquote|pre|table|ul|ol)>/gi, '\n')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  const lines = decodeEntities(stripped)
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
  const kept: string[] = []
  for (const line of lines) {
    if (line === '' && kept[kept.length - 1] === '') continue
    kept.push(line)
  }
  return kept.join('\n').trim()
}

/** Bing 的结果链接常常是 /ck/a?...&u=a1<base64url> 形式，还原成真实地址。 */
function unwrapBingUrl(href: string): string {
  const decoded = decodeEntities(href)
  if (!/bing\.com\/ck\/a/i.test(decoded)) return decoded
  const match = /[?&]u=a1([^&]+)/i.exec(decoded)
  if (!match) return decoded
  const payload = match[1] ?? ''
  try {
    const base = payload.replace(/-/g, '+').replace(/_/g, '/')
    const normalized = base + '='.repeat((4 - (base.length % 4)) % 4)
    const url = Buffer.from(normalized, 'base64').toString('utf8')
    return /^https?:\/\//i.test(url) ? url : decoded
  } catch {
    return decoded
  }
}

/** 解析 Bing 结果页：每个 b_algo 块里取标题、链接与摘要。 */
export function parseBingResults(html: string, limit: number): WebSearchResult[] {
  const results: WebSearchResult[] = []
  const blocks = html.split(/<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1)
  for (const block of blocks) {
    if (results.length >= limit) break
    const heading = /<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
    if (!heading) continue
    const url = unwrapBingUrl(heading[1] ?? '')
    const title = inlineText(heading[2] ?? '')
    if (!url || !title) continue
    const paragraphs = block.match(/<p[^>]*>[\s\S]*?<\/p>/gi) ?? []
    let snippet = ''
    for (const paragraph of paragraphs) {
      const text = inlineText(paragraph)
      if (text.length > snippet.length) snippet = text
    }
    // 有些结果用 b_lineclamp / b_caption 之类的容器放摘要，<p> 抓不到时退化到整块文本
    if (!snippet) {
      snippet = inlineText(block.replace(heading[0], ' ')).slice(0, 240)
    }
    results.push({ title, url, snippet: snippet.slice(0, 400) })
  }
  return results
}

function reasonOf(error: unknown): string {
  const err = error as Error & { cause?: { code?: string } }
  const cause = err?.cause?.code
  return cause ? `${err.message}（${cause}）` : String(err?.message ?? error)
}

/** 网页搜索：返回标题、链接与摘要。 */
export async function webSearch(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<WebSearchResult[]> {
  const url = `${SEARCH_ENDPOINT}?q=${encodeURIComponent(query)}&setlang=en&count=${limit}`
  let response: Response
  try {
    response = await fetch(url, {
      signal: signal ?? AbortSignal.timeout(20_000),
      redirect: 'follow',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })
  } catch (error) {
    throw new Error(`搜索请求失败：${reasonOf(error)}`)
  }
  if (!response.ok) {
    throw new Error(`搜索请求失败：HTTP ${response.status}`)
  }
  const html = await response.text()
  const results = parseBingResults(html, limit)
  if (results.length === 0) {
    throw new Error('搜索没有返回可解析的结果（可能被风控或关键词无结果），可换关键词或直接用 web_fetch')
  }
  return results
}

export interface WebFetchResult {
  url: string
  status: number
  content_type: string
  title: string
  content: string
  truncated: boolean
}

/** 抓取网页并转成纯文本；JSON/纯文本按原样返回。 */
export async function webFetch(
  target: string,
  maxChars: number,
  signal?: AbortSignal
): Promise<WebFetchResult> {
  let parsed: URL
  try {
    parsed = new URL(target)
  } catch {
    throw new Error('url 不是合法的绝对地址')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只支持 http/https 地址')
  }

  let response: Response
  try {
    response = await fetch(parsed.toString(), {
      signal: signal ?? AbortSignal.timeout(30_000),
      redirect: 'follow',
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })
  } catch (error) {
    throw new Error(`抓取失败：${reasonOf(error)}`)
  }

  const contentType = response.headers.get('content-type') ?? ''
  const raw = await response.text()
  const isHtml = /html/i.test(contentType) || /^\s*<(!doctype|html)/i.test(raw)
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)
  const title = isHtml && titleMatch ? inlineText(titleMatch[1] ?? '') : ''
  const text = isHtml ? htmlToText(raw) : raw
  const truncated = text.length > maxChars
  return {
    url: response.url || parsed.toString(),
    status: response.status,
    content_type: contentType,
    title,
    content: truncated ? text.slice(0, maxChars) : text,
    truncated,
  }
}
