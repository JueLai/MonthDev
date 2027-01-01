/**
 * 联网查询：web_search（Bing + 360 网页结果融合）+ web_fetch（抓取网页正文）。
 *
 * 不依赖任何 API key：搜索走搜索引擎的 HTML 结果页，抓取走普通 GET，
 * 再把 HTML 抽成「正文」纯文本交给模型。失败原因要写清楚，方便模型换关键词或改用 web_fetch。
 *
 * 质量与 token 的几个关键点：
 * - 结果融合：两个引擎各自排名 → RRF 打分 → 内容权重（导航页降权、文档页加权）→ URL 归一化去重 → 同站点限流，减少重复与灌水站点。
 * - 空摘要回填：搜索引擎没给摘要的结果等于不可用，抓一次正文取开头补上，模型才能判断相关性。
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

/** 同一站点（可注册域）最多保留多少条搜索结果，避免一个站点刷满整个列表。 */
const PER_SITE_LIMIT = 2

/** 空摘要回填：最多补几条、取正文多长、整体超时。 */
const BACKFILL_LIMIT = 3
const BACKFILL_MAX_CHARS = 600
const BACKFILL_TIMEOUT_MS = 3_000

/** 多路召回：最多把查询拓成几条变体（原句 + 去虚词）。 */
const MAX_QUERY_VARIANTS = 3

/**
 * 查询里的虚词：去掉后引擎会对准实体词。
 * 只去跨领域通用的填充词（时间强调、疑问句、教程类后缀），
 * “下载 / 官网 / 招聘”这类带意图的词一律不动。
 */
const FILLER_CJK = /最新|目前|现在|怎么|如何|怎样|为什么|是什么|有哪些|详解|大全|教程|使用方法/g
const FILLER_LATIN = /\b(latest|newest|how to|what is|what are|best|tutorial|guide|explained)\b/gi

/** 已知引擎名：engines 参数只能在这些里面选。 */
export const KNOWN_ENGINES = ['bing', 'so'] as const

/** 可选的时效窗口：按 published_at 过滤。 */
export type TimeRange = 'day' | 'month' | 'year'
const TIME_RANGE_DAYS: Record<TimeRange, number> = { day: 1, month: 31, year: 366 }

/** 域名限定最多给几个：再多的话 site: 会把查询本身押没。 */
const MAX_DOMAIN_FILTERS = 8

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
  /** 发布时间（YYYY-MM-DD），从摘要或 URL 里尽力抽取；抽不到则不给。时效查询靠它。 */
  published_at?: string
  /** 命中该结果的搜索引擎（bing / so），便于排查结果是谁给的。 */
  engines?: string[]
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

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

function isoDate(year: number, month: number, day: number): string | undefined {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return undefined
  if (year < 2000 || year > new Date().getFullYear() + 1) return undefined
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** 结果页把日期放在摘要开头时会带上这类前缀（中英文都算）。 */
const DATE_PREFIX =
  '(?:发布(?:于|时间)?|发布于|发表于|更新(?:于|时间)?|修改于|编辑于|posted|published|updated|modified)[:：\\s]*'

/** 摘要只扫开头这么长：正文里提到的日期往往不是发布时间。 */
const DATE_HEAD_CHARS = 40

/**
 * 尽力抽出发布时间：摘要开头的日期优先，其次是 URL 里的日期。
 * cleanSnippet 会把日期当杂质删掉（省 token），但时效查询需要它，所以先存成独立字段。
 *
 * 两个刻意保守的地方（宁可没日期，也不要错日期 —— time_range 靠它过滤）：
 * - 摘要里只看开头（允许「发布于 / 更新于 / Published」这类前缀），不扫正文里的日期；
 * - URL 只认无歧义的日期形式（/2026/11/26/、/2026/1126/、/20261126/、/2026-11-26/）。
 */
export function publishedAt(snippet: string, url: string): string | undefined {
  const head = decodeEntities(snippet).trim().slice(0, DATE_HEAD_CHARS)
  const atStart = (source: string): RegExpExecArray | null =>
    new RegExp(`^(?:${DATE_PREFIX})?[\\s·,，\\-|]*${source}`).exec(head)

  const cn = atStart('(20\\d{2})\\s*年\\s*(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*日')
  if (cn) return isoDate(Number(cn[1]), Number(cn[2]), Number(cn[3]))
  const iso = atStart('(20\\d{2})[-/.](\\d{1,2})[-/.](\\d{1,2})')
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const en = atStart('([A-Z][a-z]{2,8})\\.? (\\d{1,2}),? (20\\d{2})')
  if (en) {
    const month = MONTH_NAMES[(en[1] ?? '').slice(0, 3).toLowerCase()]
    if (month) return isoDate(Number(en[3]), month, Number(en[2]))
  }
  // 相对时间：3 days ago / 2天前
  const relative = atStart(
    '(\\d+)\\s*(秒|分钟|小时|天|周|个月|年|seconds?|minutes?|hours?|days?|weeks?|months?|years?)\\s*(?:前|ago)'
  )
  if (relative) {
    const count = Number(relative[1])
    const unit = (relative[2] ?? '').toLowerCase()
    const days = /^(秒|分钟|小时|second|minute|hour)/.test(unit)
      ? 0
      : /^(周|week)/.test(unit)
        ? count * 7
        : /^(个月|month)/.test(unit)
          ? count * 30
          : /^(年|year)/.test(unit)
            ? count * 365
            : count
    const at = new Date()
    if (days > 0) at.setDate(at.getDate() - days)
    return isoDate(at.getFullYear(), at.getMonth() + 1, at.getDate())
  }
  // URL 里的日期：新闻站 / 博客常用的几种无歧义写法
  const pathPatterns = [
    /\/(20\d{2})\/(\d{1,2})\/(\d{1,2})(?:\/|$)/,
    /\/(20\d{2})\/(\d{2})(\d{2})\//,
    /\/(20\d{2})(\d{2})(\d{2})(?:[-/]|$)/,
    /\/(20\d{2})-(\d{1,2})-(\d{1,2})(?:[-/]|$)/,
  ]
  for (const pattern of pathPatterns) {
    const match = pattern.exec(url)
    if (!match) continue
    const date = isoDate(Number(match[1]), Number(match[2]), Number(match[3]))
    if (date) return date
  }
  return undefined
}

/** 镜像站去重用的路径末段（去掉扩展名）：/docs/latest/Guides/Getting-Started/ → getting-started。 */
function pathSlug(raw: string): string {
  try {
    const segments = new URL(raw).pathname.split('/').filter(Boolean)
    const last = segments[segments.length - 1] ?? ''
    return last.replace(/\.[a-z0-9]{2,5}$/i, '').toLowerCase()
  } catch {
    return ''
  }
}

/** 没有区分度的 slug，不做镜像判定，否则 index / list 之类会误杀。 */
const GENERIC_SLUGS = new Set([
  'index', 'default', 'home', 'readme', 'main', 'list', 'all',
  'post', 'article', 'details', 'view', 'new', 'page', 'search',
])

/** 标题里的可比较词元：英文单词（≥3 字符）与中文段。 */
function titleTokens(title: string): string[] {
  const latin = title.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []
  const cjk = title.match(/[\u4e00-\u9fa5]{2,}/g) ?? []
  return [...latin, ...cjk]
}

/**
 * 镜像站重复判断：不同站点（eTLD+1 不同）但路径末段同名、标题又共享词元。
 * 同一篇内容被多个域名（翻译站 / 镜像站 / 多域名部署）放出来时，按域名限流拦不住，靠这条。
 */
function isMirrorOf(a: WebSearchResult, b: WebSearchResult): boolean {
  if (siteOf(a.url) === siteOf(b.url)) return false
  const slug = pathSlug(a.url)
  if (slug.length < 6 || GENERIC_SLUGS.has(slug) || slug !== pathSlug(b.url)) return false
  const other = new Set(titleTokens(b.title))
  return titleTokens(a.title).some((token) => other.has(token))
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

/** 常见的双段公共后缀：这些后缀下 siteOf 要取三段（foo.edu.cn 而不是 edu.cn）。 */
const MULTI_PART_SUFFIXES = new Set([
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'com.hk', 'com.tw', 'co.jp', 'ne.jp', 'co.kr', 'co.uk', 'org.uk', 'ac.uk',
  'com.au', 'com.sg', 'com.my', 'com.br', 'com.ru', 'com.mx',
])

/**
 * 可注册域（eTLD+1）：限流与去重按站点算而不是按主机名算。
 * 否则同一个站点的 blog. / bbs. / ask. 会被当成三个站，照样刷满整个列表。
 */
function siteOf(raw: string): string {
  const host = hostOf(raw)
  if (!host) return ''
  if (/^\d+(\.\d+){3}$/.test(host)) return host
  const parts = host.split('.')
  if (parts.length <= 2) return host
  const take = MULTI_PART_SUFFIXES.has(parts.slice(-2).join('.')) ? 3 : 2
  return parts.slice(-take).join('.')
}

/** 首页只有这些参数时仍算裸首页（来源标记、搜索参数），不影响判定。 */
const SEARCH_PARAM_KEYS =
  /^(q|query|wd|word|kw|s|search|src|from|spm|ref|fr|utm_\w+|type|cate|order)$/i

/** 域名里带这些词的站点基本是套娃 / 盗版 / 内容农场，直接不给结果。 */
const SPAM_HOST_PATTERN = /(nsfw|porn|uncensored|keygen|warez|torrent|casino|xxx)/i

/** 站内搜索结果页 / 套娃站：这类结果不回答任何问题，直接剔除。 */
export function isSpamResult(raw: string, query: string): boolean {
  try {
    const url = new URL(raw)
    if (SPAM_HOST_PATTERN.test(url.hostname)) return true
    // 搜索引擎会把空格去掉/转成连接符，两边都压掉空白再比，否则「查询带空格」时会漏网
    const keyword = query.replace(/\s+/g, '').toLowerCase()
    if (keyword.length < 6) return false
    for (const value of url.searchParams.values()) {
      if (value.replace(/\s+/g, '').toLowerCase().includes(keyword)) return true
    }
  } catch {
    return false
  }
  return false
}

/**
 * 结果内容权重：RRF 分数彼此很接近（1/40 ~ 1/49），乘上权重排序差异才明显。
 * 只做两件与领域无关的事：
 * - 品牌壳页面（站点首页、下载页、应用商店）降权：它们不回答具体问题；
 * - 有具体内容的权威页面（文档、代码仓库、学术与参考资料）加权。
 * 列表是数据而不是特例：要调就改这里的常量，不要在函数里加 if。
 */

/** 品牌壳主机：应用商店。 */
const NAVIGATION_HOSTS = new Set(['apps.apple.com', 'play.google.com', 'apps.microsoft.com'])
/** 子域即功能：download.x.com / apps.x.com 这类。 */
const NAVIGATION_HOST_PREFIX = /^(download|dl|apps?|appstore|store)\./i
/** 路径即功能：/download、/release。 */
const NAVIGATION_PATH = /\/(download|downloads|release)(\/|$)/i

/** 官方文档 / 代码仓库 / 学术与参考资料：具体问题的答案大多在这里。 */
const AUTHORITATIVE_HOSTS = new Set([
  'github.com',
  'gitlab.com',
  'gitee.com',
  'bitbucket.org',
  'sourceforge.net',
  'arxiv.org',
  'doi.org',
  'dl.acm.org',
  'ieeexplore.ieee.org',
  'pubmed.ncbi.nlm.nih.gov',
  'wikipedia.org',
  'developer.mozilla.org',
])
/** 文档 / 开发者类子域。 */
const AUTHORITATIVE_HOST_PREFIX =
  /^(docs?|api-docs|developer|developers|platform|platform-api|help|support)\./i
/** 托管文档的站点。 */
const AUTHORITATIVE_DOC_HOST = /(^|\.)(readthedocs\.io|gitbook\.io|rtfd\.io)$/
/** 路径里有文档段：/docs/、/manual/、/reference/。 */
const AUTHORITATIVE_PATH = /(^|\/)(docs?|documentation|manual|reference)(\/|$)/i

/** host 是否命中名单（含子域）：en.wikipedia.org 算命中 wikipedia.org。 */
function matchesHost(host: string, hosts: Set<string>): boolean {
  if (hosts.has(host)) return true
  for (const item of hosts) {
    if (host.endsWith(`.${item}`)) return true
  }
  return false
}

export function contentWeight(raw: string): number {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 1
  }
  const host = hostOf(raw)
  const path = url.pathname.replace(/\/+$/, '')
  // 品牌壳页面：下载页、应用商店 —— 品牌信息，不回答具体问题
  if (
    NAVIGATION_HOST_PREFIX.test(host) ||
    NAVIGATION_PATH.test(path) ||
    matchesHost(host, NAVIGATION_HOSTS)
  ) {
    return 0.4
  }
  // 裸首页：没有路径（或只有 index.html），参数也全是搜索/来源类
  const keys = [...url.searchParams.keys()]
  if ((path === '' || /\/index\.html?$/i.test(path)) && keys.every((key) => SEARCH_PARAM_KEYS.test(key))) {
    return 0.25
  }
  // 有具体内容的权威页面
  if (
    AUTHORITATIVE_HOST_PREFIX.test(host) ||
    matchesHost(host, AUTHORITATIVE_HOSTS) ||
    AUTHORITATIVE_DOC_HOST.test(host) ||
    AUTHORITATIVE_PATH.test(path)
  ) {
    return 1.4
  }
  return 1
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
    results.push({
      title: clip(title, TITLE_MAX),
      url,
      snippet: cleanSnippet(snippet),
      published_at: publishedAt(snippet, url),
    })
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
    results.push({
      title: clip(title, TITLE_MAX),
      url,
      snippet: cleanSnippet(snippet),
      published_at: publishedAt(snippet, url),
    })
  }
  return results
}

/** 融合多个引擎的结果：RRF 打分 → 内容权重 → URL 去重 → 镜像去重 → 同站点限流。 */
export function fuseResults(
  groups: WebSearchResult[][],
  limit: number,
  query = '',
  engineNames: string[] = []
): WebSearchResult[] {
  const scored = new Map<string, { item: WebSearchResult; score: number }>()
  const addEngine = (item: WebSearchResult, name: string): void => {
    if (!name) return
    const list = item.engines ?? []
    if (!list.includes(name)) list.push(name)
    item.engines = list
  }
  for (const [index, group] of groups.entries()) {
    const name = engineNames[index] ?? ''
    group.forEach((item, rank) => {
      // 站内搜索结果页、套娃站直接剔除，连限流名额都不占
      if (isSpamResult(item.url, query)) return
      const key = normalizeUrl(item.url)
      const score = (1 / (40 + rank)) * contentWeight(item.url)
      addEngine(item, name)
      const existing = scored.get(key)
      if (!existing) {
        scored.set(key, { item, score })
        return
      }
      existing.score += score
      addEngine(existing.item, name)
      // 摘要取更长的那份，信息量更大
      if (item.snippet.length > existing.item.snippet.length) existing.item.snippet = item.snippet
      if (!existing.item.published_at && item.published_at) existing.item.published_at = item.published_at
    })
  }
  const ranked = [...scored.values()].sort((a, b) => b.score - a.score)
  const picked: WebSearchResult[] = []
  const capped: WebSearchResult[] = []
  const perSite = new Map<string, number>()
  for (const entry of ranked) {
    if (picked.length >= limit) break
    const item = entry.item
    // 镜像站的同一篇文档只留一条（不同域名，站点限流拦不住）
    if (picked.some((other) => isMirrorOf(other, item))) continue
    const site = siteOf(item.url)
    const used = perSite.get(site) ?? 0
    if (site && used >= PER_SITE_LIMIT) {
      capped.push(item)
      continue
    }
    perSite.set(site, used + 1)
    picked.push(item)
  }
  // 站点限流后条数不够时，再用被限流挡下的结果补齐（镜像重复的不再补回来）
  for (const item of capped) {
    if (picked.length >= limit) break
    if (picked.includes(item)) continue
    picked.push(item)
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

/** 一次引擎请求的结果；name 用引擎名，便于融合时统计命中来源。 */
interface EngineSearch {
  name: string
  results: WebSearchResult[]
  error: string
}

/** 把某个引擎的结果包成「不抛异常」的形式，便于两个引擎各自失败也能出结果。 */
async function searchEngine(
  name: string,
  url: string,
  parse: (html: string, limit: number) => WebSearchResult[],
  limit: number,
  signal?: AbortSignal
): Promise<EngineSearch> {
  try {
    const html = await fetchSearchHtml(url, signal)
    const results = parse(html, limit)
    if (results.length === 0) return { name, results, error: '没有可解析的结果（可能被风控或关键词无结果）' }
    return { name, results, error: '' }
  } catch (error) {
    return { name, results: [], error: reasonOf(error) }
  }
}

/** 摘要为空的结果模型只能靠标题猜，这里抓一次正文取开头补上（走 webFetch，顺带进页面缓存）。 */
async function backfillSnippets(results: WebSearchResult[], signal?: AbortSignal): Promise<void> {
  const pending = results.filter((item) => !item.snippet.trim()).slice(0, BACKFILL_LIMIT)
  if (pending.length === 0) return
  const timeout = AbortSignal.timeout(BACKFILL_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  await Promise.all(
    pending.map(async (item) => {
      try {
        const page = await webFetch(item.url, BACKFILL_MAX_CHARS, combined)
        if (page.status >= 400) return
        const text = page.content.replace(/\s+/g, ' ').trim()
        if (text) item.snippet = cleanSnippet(text)
      } catch {
        // 抓不到就维持空摘要，不影响其余结果
      }
    })
  )
}

/** 搜索选项：让模型能用声明式参数收窄范围，而不是靠猜关键词。 */
export interface WebSearchOptions {
  /** 只在这些域名（含子域）里搜 */
  includeDomains?: string[]
  /** 排除这些域名（含子域） */
  excludeDomains?: string[]
  /** 只保留这个时间窗内发布的结果（没有日期的结果不丢） */
  timeRange?: TimeRange
  /** 只走这些引擎，缺省全用 */
  engines?: string[]
}

/** 域名归一：拆出主机名、去 www、小写；不是合法域名就丢掉。 */
function normalizeDomain(raw: string): string {
  const value = raw.trim().toLowerCase()
  if (!value) return ''
  let host = value
  try {
    host = new URL(/^https?:\/\//.test(value) ? value : `http://${value}`).hostname.toLowerCase()
  } catch {
    return ''
  }
  host = host.replace(/^www\./, '').replace(/\/+$/, '')
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return ''
  return host
}

function normalizeDomains(raw: unknown, skip: string[]): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : []
  const out: string[] = []
  for (const item of list) {
    const domain = normalizeDomain(String(item ?? ''))
    if (!domain || out.includes(domain) || skip.includes(domain)) continue
    if (out.length >= MAX_DOMAIN_FILTERS) break
    out.push(domain)
  }
  return out
}

/** 把工具入参整理成可信选项：域名归一、引擎白名单、非法时间窗丢弃。 */
export function normalizeSearchOptions(raw: Record<string, unknown>): WebSearchOptions {
  const includeDomains = normalizeDomains(raw.include_domains, [])
  const excludeDomains = normalizeDomains(raw.exclude_domains, includeDomains)
  const timeRangeRaw = String(raw.time_range ?? '').trim().toLowerCase()
  const timeRange = timeRangeRaw in TIME_RANGE_DAYS ? (timeRangeRaw as TimeRange) : undefined
  const engineRaw = Array.isArray(raw.engines)
    ? raw.engines
    : typeof raw.engines === 'string'
      ? raw.engines.split(/[\s,]+/)
      : []
  const engines: string[] = []
  for (const item of engineRaw) {
    const name = String(item ?? '').trim().toLowerCase()
    if (!name || engines.includes(name)) continue
    if (!(KNOWN_ENGINES as readonly string[]).includes(name)) continue
    engines.push(name)
  }
  const options: WebSearchOptions = {}
  if (includeDomains.length > 0) options.includeDomains = includeDomains
  if (excludeDomains.length > 0) options.excludeDomains = excludeDomains
  if (timeRange) options.timeRange = timeRange
  // 全选等于不限，就不要写进去了——缓存 key 才能对得上
  if (engines.length > 0 && engines.length < KNOWN_ENGINES.length) options.engines = engines
  return options
}

/**
 * 把域名限定翻译成引擎认的 site: 语法。
 * 多个 include 用 OR 包起来（否则 Bing 会把多个 site: 当成且），exclude 用 -site:。
 */
export function decorateQuery(query: string, options: WebSearchOptions): string {
  const includes = options.includeDomains ?? []
  const excludes = options.excludeDomains ?? []
  const parts: string[] = [query]
  if (includes.length === 1) parts.push(`site:${includes[0]}`)
  else if (includes.length > 1) parts.push(`(${includes.map((domain) => `site:${domain}`).join(' OR ')})`)
  for (const domain of excludes) parts.push(`-site:${domain}`)
  return parts.join(' ')
}

/** 域名是否命中（含子域）：docs.example.com 算命中 example.com。 */
function matchesDomain(url: string, domain: string): boolean {
  const host = hostOf(url)
  return host === domain || host.endsWith(`.${domain}`)
}

/** 结果过滤：域名白/黑名单 + 时效窗口。引擎没遵守 site: 时这里兵底。 */
export function applyResultFilters(results: WebSearchResult[], options: WebSearchOptions): WebSearchResult[] {
  const includes = options.includeDomains ?? []
  const excludes = options.excludeDomains ?? []
  const cutoff = options.timeRange
    ? Date.now() - TIME_RANGE_DAYS[options.timeRange] * 24 * 60 * 60 * 1000
    : 0
  return results.filter((item) => {
    if (includes.length > 0 && !includes.some((domain) => matchesDomain(item.url, domain))) return false
    if (excludes.some((domain) => matchesDomain(item.url, domain))) return false
    // 没有日期的结果不因为时间窗被丢：抽不到日期不等于旧
    if (cutoff > 0 && item.published_at) {
      const at = Date.parse(`${item.published_at}T00:00:00Z`)
      if (Number.isFinite(at) && at < cutoff) return false
    }
    return true
  })
}

/**
 * 查询改写：搜索引擎对长句里的填充词很敏感，去掉它们往往能多召回一批结果。
 * 只做跨领域通用的改写（去虚词），不假设查询意图（不会自己加 docs / 教程 / 价格 这类限定词）。
 * 召回想扩大范围由调用方给 include_domains，而不是我们猜关键词。
 */
export function queryVariants(query: string): string[] {
  const base = query.trim().replace(/\s+/g, ' ')
  if (!base) return []
  const variants = [base]
  const push = (value: string): void => {
    const trimmed = value.trim().replace(/\s+/g, ' ')
    if (trimmed.length < 2) return
    if (variants.some((item) => item.toLowerCase() === trimmed.toLowerCase())) return
    if (variants.length >= MAX_QUERY_VARIANTS) return
    variants.push(trimmed)
  }

  // 去掉「最新 / 怎么 / how to」这类虚词，让引擎对准实体词
  const stripped = base
    .replace(FILLER_CJK, ' ')
    .replace(FILLER_LATIN, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (stripped && stripped.toLowerCase() !== base.toLowerCase()) push(stripped)
  return variants
}

/** 网页搜索：把查询拓成多路变体，并行查 Bing 与 360，融合去重后返回标题、链接与摘要。 */
export async function webSearch(
  query: string,
  limit: number,
  signal?: AbortSignal,
  options: WebSearchOptions = {}
): Promise<WebSearchResult[]> {
  const opts: WebSearchOptions = {
    includeDomains: options.includeDomains ?? [],
    excludeDomains: options.excludeDomains ?? [],
    ...(options.timeRange ? { timeRange: options.timeRange } : {}),
    ...(options.engines?.length ? { engines: options.engines } : {}),
  }
  const key = `${query.toLowerCase()}::${limit}::${JSON.stringify(opts)}`
  const cached = searchCache.get(key)
  if (cached) return cached

  const variants = queryVariants(query)
  const selected = opts.engines?.length ? opts.engines : [...KNOWN_ENGINES]
  const tasks: Promise<EngineSearch>[] = []
  for (const variant of variants) {
    const encoded = encodeURIComponent(decorateQuery(variant, opts))
    // Bing 带 setlang=en，否则中文查询会被降级成只匹配首个词；360 兜底中文长尾
    if (selected.includes('bing')) {
      tasks.push(
        searchEngine(
          'bing',
          `${SEARCH_ENDPOINT}?q=${encoded}&setlang=en&count=${limit}`,
          parseBingResults,
          limit,
          signal
        )
      )
    }
    if (selected.includes('so')) {
      tasks.push(searchEngine('so', `${SO_ENDPOINT}?q=${encoded}`, parseSoResults, limit, signal))
    }
  }
  const engines = await Promise.all(tasks)

  const merged = fuseResults(
    // 先按域名与时间窗过滤，再融合：过滤剩的候选还能把名额填满
    engines.map((engine) => applyResultFilters(engine.results, opts)),
    limit,
    query,
    engines.map((engine) => engine.name)
  )
  if (merged.length === 0) {
    // 多路失败时错误可能重复，按引擎归并一次就行
    const detail = [...new Set(engines.map((engine) => `${engine.name}: ${engine.error || '无结果'}`))].join('；')
    const filterHint =
      (opts.includeDomains?.length ?? 0) > 0 || opts.timeRange
        ? `；已应用限定（include_domains=${opts.includeDomains?.join(',') || '无'}，time_range=${opts.timeRange ?? '无'}），可放宽后重试`
        : ''
    throw new Error(`搜索没有返回结果（${detail}）${filterHint}，可换关键词或直接用 web_fetch`)
  }
  await backfillSnippets(merged, signal)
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
