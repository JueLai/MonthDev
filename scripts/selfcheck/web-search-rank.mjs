/**
 * self_check 探针：验证网页搜索的结果融合（内容权重、站点限流、垃圾结果剔除）。
 *
 * 由 self_check 的 checks 参数触发，环境变量 MD_DIST_DIR 指向隔离构建产物。
 * 任何断言失败都以非 0 退出码结束。
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distDir = process.env.MD_DIST_DIR
if (!distDir) {
  console.error('缺少 MD_DIST_DIR（只能由 self_check 的 checks 调用）')
  process.exit(2)
}

const load = (relative) => import(pathToFileURL(path.join(distDir, relative)).href)
const web = await load('services/agents/web.js')

const checks = []
function check(name, run) {
  try {
    run()
    checks.push(`[通过] ${name}`)
  } catch (error) {
    checks.push(`[失败] ${name}：${error.message}`)
    process.exitCode = 1
  }
}

const item = (url, snippet = '摘要') => ({ title: url, url, snippet })
const titled = (title, url) => ({ title, url, snippet: '摘要' })

check('裸首页与下载页被降权，官方文档被加权', () => {
  assert.ok(web.contentWeight('https://www.deepseek.com/') < 0.5)
  assert.ok(web.contentWeight('https://download.deepseek.com/') < 0.5)
  assert.ok(web.contentWeight('https://baike.baidu.com/item/xxx') < 0.5)
  assert.ok(web.contentWeight('https://api-docs.deepseek.com/zh-cn/quick_start/') > 1)
  assert.equal(web.contentWeight('https://juejin.cn/post/123'), 1)
})

check('首页带搜索参数仍算裸首页，带路径的文章不算', () => {
  assert.ok(web.contentWeight('https://example.com/?q=deepseek') < 0.5)
  assert.equal(web.contentWeight('https://example.com/posts/123'), 1)
})

check('站内搜索结果页与套娃域名被剔除', () => {
  const query = 'deepseek 最新模型 2026'
  assert.equal(
    web.isSpamResult('https://tv.360kan.com/s?q=deepseek%20%E6%9C%80%E6%96%B0%E6%A8%A1%E5%9E%8B%202026', query),
    true
  )
  assert.equal(web.isSpamResult('https://deepseeknsfw.com/', query), true)
  assert.equal(web.isSpamResult('https://juejin.cn/post/7712561672913813531', query), false)
})

check('查询带空格时，站内搜索页（参数不带空格）也要能识别', () => {
  assert.equal(
    web.isSpamResult('https://tv.360kan.com/s?q=deepseek%E6%9C%80%E6%96%B0%E6%A8%A1%E5%9E%8B2026&src=x', 'deepseek 最新模型 2026'),
    true
  )
  // 查询太短时不参与这个判定，避免误杀带普通参数的正常页面
  assert.equal(web.isSpamResult('https://example.com/a?q=abc', 'abc'), false)
})

check('同一站点的不同子域共用限流配额', () => {
  const group = [
    item('https://blog.csdn.net/a/article/details/1'),
    item('https://bbs.csdn.net/topics/2'),
    item('https://ask.csdn.net/questions/3'),
    item('https://blog.csdn.net/b/article/details/4'),
    item('https://juejin.cn/post/5'),
    item('https://www.zhihu.com/question/6'),
  ]
  // limit 取 3：前三名正好被两个 csdn 子域加一个其它站点填满，限流才会生效
  const picked = web.fuseResults([group], 3)
  const csdn = picked.filter((entry) => entry.url.includes('csdn.net'))
  assert.equal(csdn.length, 2, `csdn 系应只留 2 条，实际 ${csdn.length} 条`)
  assert.equal(picked.length, 3)
  assert.ok(picked.some((entry) => entry.url.includes('juejin.cn')))
})

check('品牌首页让位给内容页，顺序按权重重排', () => {
  const query = 'deepseek 最新模型 2026'
  // 首页在两个引擎都排第一（RRF 分翻倍），内容页只在单个引擎排第三
  const bing = [
    item('https://www.deepseek.com/'),
    item('https://baike.baidu.com/item/x'),
    item('https://juejin.cn/post/7712561672913813531'),
  ]
  const so = [item('https://www.deepseek.com/'), item('https://huggingface.co/docs', '模型卡')]
  const picked = web.fuseResults([bing, so], 10, query)
  assert.notEqual(picked[0].url, 'https://www.deepseek.com/')
  const home = picked.findIndex((entry) => entry.url === 'https://www.deepseek.com/')
  const content = picked.findIndex((entry) => entry.url === 'https://juejin.cn/post/7712561672913813531')
  assert.ok(content >= 0 && home > content, `内容页应在首页之前（content=${content} home=${home}）`)
})

check('从摘要与 URL 里抽出发布时间', () => {
  assert.equal(web.publishedAt('2026年11月27日 · 【收藏备用】…', 'https://juejin.cn/post/1'), '2026-11-27')
  assert.equal(web.publishedAt('发布于2026-05-23 16:02 来自iPhone', 'https://xueqiu.com/1'), '2026-05-23')
  assert.equal(web.publishedAt('Mar 20, 2024 · some text', 'https://example.com/a'), '2024-03-20')
  // URL 里的日期：/2026/11/26/ 与 /2026/1126/
  assert.equal(web.publishedAt('没有日期', 'https://www.sspu.edu.cn/2026/1126/c3089a174041/page.htm'), '2026-11-26')
  assert.equal(web.publishedAt('没有日期', 'https://example.com/2026/11/26/post'), '2026-11-26')
  // 抽不到就不给，不乱猜
  assert.equal(web.publishedAt('普通摘要，没有日期', 'https://juejin.cn/post/7712561672913813531'), undefined)
  // 非法月日不当作日期
  assert.equal(web.publishedAt('2026-13-45 无意义', 'https://example.com/a'), undefined)
})

check('镜像站的同一篇文档只留一条', () => {
  const group = [
    titled('快速入门 | Fastify 框架', 'https://fastify.node.org.cn/docs/latest/Guides/Getting-Started/'),
    titled('Getting-Started | Fastify中文文档', 'https://www.fastify.cn/docs/latest/Guides/Getting-Started/'),
    titled('入门 | Fastify 中文网', 'https://fastify.nodejs.cn/docs/Guides/Getting-Started/'),
    titled('提升 Node.js 服务端性能：Fastify 框架 - 知乎', 'https://zhuanlan.zhihu.com/p/684317580'),
  ]
  const picked = web.fuseResults([group], 10)
  const mirrors = picked.filter((entry) => /getting-started/i.test(entry.url))
  assert.equal(mirrors.length, 1, `镜像文档应只留 1 条，实际 ${mirrors.length} 条`)
  assert.ok(picked.some((entry) => entry.url.includes('zhuanlan.zhihu.com')))
})

check('同站点但不同文章不会被当成镜像误删', () => {
  const group = [
    titled('入门 | Fastify', 'https://fastify.cn/docs/Guides/Getting-Started/'),
    titled('插件 | Fastify', 'https://fastify.dev/docs/latest/Reference/Plugins/'),
  ]
  assert.equal(web.fuseResults([group], 10).length, 2)
})

check('结果带上命中引擎，且多引擎命中会合并', () => {
  const bing = [titled('A', 'https://juejin.cn/post/1'), titled('B', 'https://juejin.cn/post/2')]
  const so = [titled('A', 'https://juejin.cn/post/1/'), titled('C', 'https://zhihu.com/question/1')]
  const picked = web.fuseResults([bing, so], 10, '', ['bing', 'so'])
  const shared = picked.find((entry) => entry.url.startsWith('https://juejin.cn/post/1'))
  assert.deepEqual(shared.engines, ['bing', 'so'])
  assert.deepEqual(picked.find((entry) => entry.url === 'https://juejin.cn/post/2').engines, ['bing'])
  assert.deepEqual(picked.find((entry) => entry.url === 'https://zhihu.com/question/1').engines, ['so'])
})

check('查询改写：去虚词 + 追文档关键词，最多三路', () => {
  const variants = web.queryVariants('DeepSeek 最新模型 2026')
  assert.equal(variants.length, 3)
  assert.equal(variants[0], 'DeepSeek 最新模型 2026')
  assert.equal(variants[1], 'DeepSeek 模型 2026')
  assert.equal(variants[2], 'DeepSeek 最新模型 2026 文档')
})

check('查询改写：英文查询追 docs，已带文档词时不再重复追', () => {
  assert.deepEqual(web.queryVariants('fastify sse reconnect'), [
    'fastify sse reconnect',
    'fastify sse reconnect docs',
  ])
  assert.deepEqual(web.queryVariants('fastify sse docs'), ['fastify sse docs'])
  assert.deepEqual(web.queryVariants('fastify 文档'), ['fastify 文档'])
  // 空查询不产生变体（上游会报 query 不能为空）
  assert.deepEqual(web.queryVariants('   '), [])
})

check('查询改写：去虚词后太短则不产生空变体', () => {
  assert.deepEqual(web.queryVariants('最新'), ['最新', '最新 文档'])
})

check('多路命中同一结果时得分叠加，单路召回的也能进榜', () => {
  const query = 'DeepSeek 最新模型 2026'
  const docsOnly = titled('DeepSeek API 文档', 'https://api-docs.deepseek.com/zh-cn/quick_start/')
  // 原查询四路里排第三，只有文档变体召回到 docs，但它带官方域加权
  const original = [titled('首页', 'https://www.deepseek.com/'), item('https://juejin.cn/post/1')]
  const docs = [docsOnly, item('https://juejin.cn/post/1')]
  const picked = web.fuseResults([original, docs], 10, query, ['bing', 'bing'])
  const docsItem = picked.find((entry) => entry.url === docsOnly.url)
  assert.ok(docsItem, 'docs 结果应该被召回并保留')
  assert.deepEqual(docsItem.engines, ['bing'])
})

check('被剔除的垃圾结果不占名额，条数不够时不再补回来', () => {
  const query = 'fastify sse 断线重连'
  const group = [
    item('https://tv.360kan.com/s?q=fastify%20sse%20%E6%96%AD%E7%BA%BF%E9%87%8D%E8%BF%9E'),
    item('https://www.cnblogs.com/lionxu1/p/24097316'),
  ]
  const picked = web.fuseResults([group], 10, query)
  assert.equal(picked.length, 1)
  assert.match(picked[0].url, /cnblogs\.com/)
})

console.log(checks.join('\n'))
