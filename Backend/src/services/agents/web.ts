/**
 * 联网查询：web_search（Bing + 360 网页结果融合）+ web_fetch（抓取网页正文）。
 *
 * 不依赖任何 API key：搜索走搜索引擎的 HTML 结果页，抓取走普通 GET，
 * 再把 HTML 抽成「正文」纯文本交给模型。失败原因要写清楚，方便模型换关键词或改用 web_fetch。
 *
 * 质量与 token 的几个关键点：
 * - 结果融合：两个引擎各自排名 → RRF 打分 → URL 归一化去重 → 同域名限流，减少重复与灌水站点。
 * - 摘要清洗：内联标签不插空格（中文会被切碎）、去掉「阅读更多」之类的尾巴、统一截断长度。
 * - 正文提取：先剥离导航/页脚/侧栏/表单等样板，再压行去重，同样 token 里塞进更多有效内容。
 * - 续读与缓存：web_fetch 支持 offset 分段读取，搜索和抓取结果短时缓存，避免重复请求重复 token。
 */

/** 请求网页时伪装的浏览器 UA：默认的 undici UA 会被部分站点直接拒绝。 */
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

const SEARCH_ENDPOINT = 'https://cn.bing.com/search'
const SO_ENDPOINT = 'https://www.so.com/s'

const SEARCH_TIMEOUT_MS = 15_000
const FETCH_TIMEOUT_MS = 30_000

/** 单条摘要与标题的长度上限：够用即可，太长只是白花 token。 */
const SNIPPET_MAX = 240
const TITLE_MAX = 120

/** 同一域名最多保留多少条搜索结果，避免一个站点刷满整个列表。 */
const PER_HOST_LIMIT = 2

const SEARCH_CACHE_TTL_MS = 5 * 60_000
const SEARCH_CACHE_MAX = 50
const PAGE_CACHE_TTL_MS = 5 * 60_000
const PAGE_CACHE_MAX = 30
/** 缓存页面正文的最大字符数，防止把超大页面整页留在内存里。 */
const PAGE_CACHE_MAX_CHARS = 400_000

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

/** 这些内联标签只影响样式，删掉标签本身即可；换成空格会把中文切成「月 之 暗 面」。 */
const INLINE_TAGS =
  'a|abbr|b|bdi|bdo|cite|code|data|dfn|em|font|i|kbd|label|mark|q|rp|rt|ruby|s|samp|small|span|strong|sub|sup|time|u|var|wbr'

/** 纯界面框架元素，连内容一起丢掉。 */
const BOILERPLATE_TAGS = new Set(
  'nav header footer aside form button select textarea iframe svg canvas template dialog'.split(' ')
)

/** 这些标签不需要配对（空元素），没有内容可丢。 */
const VOID_TAGS = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' ')
)

/** 闭标签可以省略的元素：不用它们做整块跳过，只丢标签本身，否则很容易连后文一起吞掉。 */
const OPTIONAL_CLOSE_TAGS = new Set(
  'p li td th tr dt dd option thead tbody tfoot colgroup'.split(' ')
)

/** class/id/role 里出现这些词元的基本是导航、侧栏、评论、分享、广告等样板。 */
const BOILERPLATE_WORDS = new Set(
  [
    'nav', 'navbar', 'navigation', 'menu', 'menubar', 'header', 'footer', 'sidebar', 'sidenav', 'aside', 'toc',
    'skip', 'comment', 'comments', 'share', 'social', 'related', 'recommend', 'advert', 'advertisement',
    'ad', 'ads', 'banner', 'cookie', 'consent', 'breadcrumb', 'breadcrumbs', 'pagination', 'pager',
    'subscribe', 'newsletter', 'sponsor', 'sponsors', 'promo', 'toolbar', 'popup', 'modal', 'login',
    'signup', 'complementary', 'contentinfo',
  ]
)

/** 末位词元命中这些说明它是正文容器（post-content / markdown-body），宁可保留。 */
const CONTENT_WORDS = new Set(['content', 'article', 'post', 'entry', 'markdown', 'prose', 'body', 'main'])

/** 布局修饰词：has-sidebar / with-nav 这类 class 说的是页面布局，不是容器本身。 */
const LAYOUT_MODIFIERS = new Set(['has', 'have', 'with', 'no', 'without', 'not', 'is'])

/** 把 class/id 拆成小写词元：VPContent → vp content，has-sidebar → has sidebar。 */
function attrTokens(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .map((token) => token.toLowerCase())
    .filter(Boolean)
}

/** 内联元素就算命中样板词（如 a.skip-to-content）也只是自己的标签，不用 content 保护。 */
const INLINE_TEXT_TAGS = new Set(
  'a abbr b bdi bdo cite code em font i kbd label mark q s samp small span strong sub sup time u'.split(' ')
)

/** 取一个开标签的 class/id/role 值（引号可有可无）看是否命中样板词元。 */
function attrsAreBoilerplate(attrs: string, guardContent = true): boolean {
  const attr = /(?:class|id|role)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi
  let match: RegExpExecArray | null
  while ((match = attr.exec(attrs))) {
    const tokens = attrTokens(match[1] ?? match[2] ?? match[3] ?? '')
    if (tokens.length === 0) continue
    if (guardContent && CONTENT_WORDS.has(tokens[tokens.length - 1] ?? '')) continue
    for (let i = 0; i < tokens.length; i += 1) {
      if (!BOILERPLATE_WORDS.has(tokens[i] ?? '')) continue
      // has-sidebar 这类修饰词不当作样板，否则 VPContent has-sidebar 整块正文会被删掉
      if (i > 0 && LAYOUT_MODIFIERS.has(tokens[i - 1] ?? '')) continue
      return true
    }
  }
  return false
}

/** 该开标签是否属于界面样板（导航/侧栏/广告/评论……）。 */
function isBoilerplateTag(name: string, attrs: string): boolean {
  if (BOILERPLATE_TAGS.has(name)) return true
  return attrsAreBoilerplate(attrs, !INLINE_TEXT_TAGS.has(name))
}

/** 从 from 开始找同名元素的配对闭标签，返回闭标签之后的偏移；找不到返回 -1。 */
function matchCloseTag(html: string, name: string, from: number): number {
  const scan = new RegExp(`<(/?)${name}\\b((?:[^<>"']|"[^"]*"|'[^']*')*?)(\\/?)>`, 'gi')
  scan.lastIndex = from
  let depth = 1
  let match: RegExpExecArray | null
  while ((match = scan.exec(html))) {
    if (match[1] === '/') {
      depth -= 1
      if (depth === 0) return scan.lastIndex
    } else if (match[3] !== '/') {
      depth += 1
    }
  }
  return -1
}

/** 去掉标签与多余空白，只留一行可读文本。 */
function inlineText(html: string): string {
  const stripped = html
    .replace(new RegExp(`</?(?:${INLINE_TAGS})\\b[^>]*>`, 'gi'), '')
    .replace(/<[^>]+>/g, ' ')
  return decodeEntities(stripped)
    .replace(/\s+/g, ' ')
    .trim()
}

/** 剥离脚本、样式与界面样板容器（连同其内容）。 */
function stripBoilerplate(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')

  // 逐个找样板开标签，再用同名深度计数找到它的闭标签整块跳过（正则配对在嵌套时会错位，
  // 按标签栈扫又会被 <li>/<p> 这种省略闭标签的写法带偏，所以只数同名标签）
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
  const parts: string[] = []
  let cursor = 0
  let match: RegExpExecArray | null
  while ((match = tagRe.exec(cleaned))) {
    if (match[1] === '/') continue
    const name = (match[2] ?? '').toLowerCase()
    const attrs = match[3] ?? ''
    if (!isBoilerplateTag(name, attrs)) continue

    // 空元素、自闭合标签以及可省略闭标签的元素：只丢掉标签本身，内容留给后面压行
    if (VOID_TAGS.has(name) || OPTIONAL_CLOSE_TAGS.has(name) || match[4] === '/') {
      parts.push(cleaned.slice(cursor, match.index))
      cursor = match.index + match[0].length
      continue
    }

    const closeAt = matchCloseTag(cleaned, name, match.index + match[0].length)
    // 找不到配对闭标签时保守处理：原样保留，宁可多几个字也不能吞掉正文
    if (closeAt < 0) continue
    parts.push(cleaned.slice(cursor, match.index))
    cursor = closeAt
    tagRe.lastIndex = closeAt
  }
  parts.push(cleaned.slice(cursor))
  return parts.join('')
}

/** 把整页 HTML 抽成正文文本：去掉样板容器，块级标签换行，压掉重复行与空行。 */
export function htmlToText(html: string): string {
  const stripped = stripBoilerplate(html)
    .replace(new RegExp(`</(?:${INLINE_TAGS})>`, 'gi'), '')
    .replace(new RegExp(`<(?:${INLINE_TAGS})\\b[^>]*>`, 'gi'), '')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|pre|table|ul|ol|dd|dt|figcaption)>/gi, '\n')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  const lines = decodeEntities(stripped)
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
  const kept: string[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    if (line === '') {
      // 连续空行只留一个，且不要以空行开头
      if (kept.length > 0 && kept[kept.length - 1] !== '') kept.push('')
      continue
    }
    if (line.length < 2) continue
    if (seen.has(line)) continue
    seen.add(line)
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

/** 摘要清洗：去掉「阅读更多」这类尾巴与日期杂质、压缩空白、按长度截断。 */
function cleanSnippet(text: string, max = SNIPPET_MAX): string {
  const cleaned = decodeEntities(text)
    .replace(/&nbsp(?![;\w])/gi, ' ')
    // 结果页会把发布时间塞在摘要开头：3 days ago · / 2024年3月20日 · / Mar 20, 2024 ·
    .replace(
      /^\s*(?:\d{4}年\d{1,2}月\d{1,2}日|[A-Z][a-z]{2} \d{1,2}, \d{4}|\d+\s*(?:days?|hours?|minutes?|months?|years?) ago|\d+\s*(?:天|小时|分钟|个月)前)\s*[·,，]?\s*/i,
      ''
    )
    .replace(/\s*发贴时间：\s*\S+/g, '')
    .replace(/\s*(阅读更多|查看更多|查看全文|展开全文|Read more|\.\.\.)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/(?:\s*[·|]\s*){2,}/g, ' · ')
    .trim()
  if (cleaned.length <= max) return cleaned
  return `${cleaned.slice(0, max - 1).trimEnd()}…`
}

function clip(text: string, max: number): string {
  const value = text.trim()
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`
}

/** 结果去重与域名统计用的 URL 归一化：去掉 fragment 与常见跟踪参数。 */
function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw)
    const drop = /^(utm_|spm$|from$|ref$|source$|share|_ga|fbclid|gclid|msclkid)/i
    for (const key of [...url.searchParams.keys()]) {
      if (drop.test(key)) url.searchParams.delete(key)
    }
    url.hash = ''
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '')
    if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
      url.pathname = url.pathname.replace(/\/+$/, '')
    }
    url.searchParams.sort()
    return url.toString()
  } catch {
    return raw.trim().toLowerCase()
  }
}

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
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
    results.push({ title: clip(title, TITLE_MAX), url, snippet: cleanSnippet(snippet) })
  }
  return results
}

/** 解析 360 结果页：h3.res-title 里有真实地址（data-mdurl），摘要放在 p.res-desc。 */
export function parseSoResults(html: string, limit: number): WebSearchResult[] {
  const results: WebSearchResult[] = []
  const blocks = html.split(/<li[^>]*class="[^"]*\bres-list\b[^"]*"[^>]*>/i).slice(1)
  for (const block of blocks) {
    if (results.length >= limit) break
    const heading = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block)
    if (!heading) continue
    const anchor = /<a[^>]*>([\s\S]*?)<\/a>/i.exec(heading[1] ?? '')
    const mdurl = /\bdata-mdurl="([^"]+)"/i.exec(heading[1] ?? '')
    const url = mdurl ? decodeEntities(mdurl[1] ?? '') : ''
    const title = inlineText(anchor?.[1] ?? '')
    if (!/^https?:\/\//i.test(url) || !title) continue
    const desc =
      /<p[^>]*class="[^"]*\bres-desc\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(block) ??
      /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block)
    const snippet = desc ? inlineText(desc[1] ?? '') : inlineText(block.replace(heading[0], ' '))
    results.push({ title: clip(title, TITLE_MAX), url, snippet: cleanSnippet(snippet) })
  }
  return results
}

/** 融合多个引擎的结果：RRF 打分 → URL 去重 → 同域名限流。 */
export function fuseResults(groups: WebSearchResult[][], limit: number): WebSearchResult[] {
  const scored = new Map<string, { item: WebSearchResult; score: number }>()
  for (const group of groups) {
    group.forEach((item, rank) => {
      const key = normalizeUrl(item.url)
      const score = 1 / (40 + rank)
      const existing = scored.get(key)
      if (!existing) {
        scored.set(key, { item, score })
        return
      }
      existing.score += score
      // 摘要取更长的那份，信息量更大
      if (item.snippet.length > existing.item.snippet.length) existing.item.snippet = item.snippet
    })
  }
  const ranked = [...scored.values()].sort((a, b) => b.score - a.score)
  const picked: WebSearchResult[] = []
  const perHost = new Map<string, number>()
  for (const entry of ranked) {
    if (picked.length >= limit) break
    const host = hostOf(entry.item.url)
    const used = perHost.get(host) ?? 0
    if (host && used >= PER_HOST_LIMIT) continue
    perHost.set(host, used + 1)
    picked.push(entry.item)
  }
  // 域名限流后条数不够时，再用剩下的结果补齐
  if (picked.length < limit) {
    for (const entry of ranked) {
      if (picked.length >= limit) break
      if (picked.includes(entry.item)) continue
      picked.push(entry.item)
    }
  }
  return picked
}

/** 极简 TTL 缓存（按插入顺序淘汰最旧项）。 */
class TtlCache<T> {
  private readonly items = new Map<string, { at: number; value: T }>()
  private readonly ttlMs: number
  private readonly max: number

  constructor(ttlMs: number, max: number) {
    this.ttlMs = ttlMs
    this.max = max
  }

  get(key: string): T | undefined {
    const hit = this.items.get(key)
    if (!hit) return undefined
    if (Date.now() - hit.at > this.ttlMs) {
      this.items.delete(key)
      return undefined
    }
    this.items.delete(key)
    this.items.set(key, hit)
    return hit.value
  }

  set(key: string, value: T): void {
    this.items.delete(key)
    this.items.set(key, { at: Date.now(), value })
    while (this.items.size > this.max) {
      const oldest = this.items.keys().next()
      if (oldest.done) break
      this.items.delete(oldest.value)
    }
  }
}

const searchCache = new TtlCache<WebSearchResult[]>(SEARCH_CACHE_TTL_MS, SEARCH_CACHE_MAX)
const pageCache = new TtlCache<WebFetchResult>(PAGE_CACHE_TTL_MS, PAGE_CACHE_MAX)

function reasonOf(error: unknown): string {
  const err = error as Error & { cause?: { code?: string } }
  const cause = err?.cause?.code
  return cause ? `${err.message}（${cause}）` : String(err?.message ?? error)
}

/** 抓一个搜索页面的 HTML，失败时抛出带原因的 Error。 */
async function fetchSearchHtml(url: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(url, {
    signal: signal ?? AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    redirect: 'follow',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}

/** 把某个引擎的结果包成「不抛异常」的形式，便于两个引擎各自失败也能出结果。 */
async function searchEngine(
  name: string,
  url: string,
  parse: (html: string, limit: number) => WebSearchResult[],
  limit: number,
  signal?: AbortSignal
): Promise<{ name: string; results: WebSearchResult[]; error: string }> {
  try {
    const html = await fetchSearchHtml(url, signal)
    const results = parse(html, limit)
    if (results.length === 0) return { name, results, error: '没有可解析的结果（可能被风控或关键词无结果）' }
    return { name, results, error: '' }
  } catch (error) {
    return { name, results: [], error: reasonOf(error) }
  }
}

/** 网页搜索：并行查 Bing 与 360，融合去重后返回标题、链接与摘要。 */
export async function webSearch(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<WebSearchResult[]> {
  const key = `${query.toLowerCase()}::${limit}`
  const cached = searchCache.get(key)
  if (cached) return cached

  const encoded = encodeURIComponent(query)
  // Bing 带 setlang=en，否则中文查询会被降级成只匹配首个词；360 兜底中文长尾
  const engines = await Promise.all([
    searchEngine(
      'bing',
      `${SEARCH_ENDPOINT}?q=${encoded}&setlang=en&count=${limit}`,
      parseBingResults,
      limit,
      signal
    ),
    searchEngine('so', `${SO_ENDPOINT}?q=${encoded}`, parseSoResults, limit, signal),
  ])

  const merged = fuseResults(
    engines.map((engine) => engine.results),
    limit
  )
  if (merged.length === 0) {
    const detail = engines.map((engine) => `${engine.name}: ${engine.error || '无结果'}`).join('；')
    throw new Error(`搜索没有返回结果（${detail}），可换关键词或直接用 web_fetch`)
  }
  searchCache.set(key, merged)
  return merged
}

export interface WebFetchResult {
  url: string
  status: number
  content_type: string
  title: string
  content: string
  /** 正文总字符数，便于判断还剩多少内容没读。 */
  total_chars: number
  /** 本次内容在全文中的起始位置。 */
  offset: number
  /** 还有后续内容时，下一次该传的 offset；没有则为 null。 */
  next_offset: number | null
  truncated: boolean
}

/** 抓取网页并抽成正文；JSON/纯文本按原样返回，结果按 URL 短时缓存。 */
export async function webFetch(
  target: string,
  maxChars: number,
  signal?: AbortSignal,
  offset = 0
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

  const cacheKey = normalizeUrl(parsed.toString())
  const cached = pageCache.get(cacheKey)
  const page = cached ?? (await fetchPage(parsed, signal))
  if (!cached) pageCache.set(cacheKey, page)

  const start = Math.max(0, Math.min(offset, page.total_chars))
  const slice = page.content.slice(start, start + maxChars)
  const end = start + slice.length
  return {
    ...page,
    content: slice,
    offset: start,
    next_offset: end < page.total_chars ? end : null,
    truncated: end < page.total_chars,
  }
}

/** 真正走网络的抓取 + 正文抽取，全文存进缓存以便 offset 续读。 */
async function fetchPage(parsed: URL, signal?: AbortSignal): Promise<WebFetchResult> {
  let response: Response
  try {
    response = await fetch(parsed.toString(), {
      signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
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
  const stored = text.length > PAGE_CACHE_MAX_CHARS ? text.slice(0, PAGE_CACHE_MAX_CHARS) : text
  return {
    url: response.url || parsed.toString(),
    status: response.status,
    content_type: contentType,
    title,
    content: stored,
    total_chars: stored.length,
    offset: 0,
    next_offset: null,
    truncated: false,
  }
}
