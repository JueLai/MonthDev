/**
 * 自检探针：导航页 favicon 抓取（/api/nav/favicon）。
 * 在本机起几个临时静态站点，验证 <link rel="icon"> 解析、/favicon.ico 兜底、404 与缓存。
 */

import http from 'node:http'

const base = (process.env.MD_BASE_URL || '').replace(/\/+$/, '')
if (!base) {
  console.error('缺少 MD_BASE_URL')
  process.exit(1)
}

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

// 1x1 透明 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
// 最小 ICO 头
const ICO = Buffer.concat([Buffer.from([0x00, 0x00, 0x01, 0x00]), Buffer.alloc(60, 1)])

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, origin: `http://127.0.0.1:${port}` })
    })
  })
}

const servers = []
const hits = { link: 0, ico: 0, broken: 0, plain: 0 }

try {
  // A：HTML 里声明 <link rel="icon">，需解析出来并取到 PNG
  const a = await startServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html><head><link rel="icon" href="/assets/logo.png"></head><body>x</body></html>')
      return
    }
    if (req.url === '/assets/logo.png') {
      hits.link += 1
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(PNG)
      return
    }
    res.writeHead(404).end('nope')
  })
  servers.push(a.server)

  // B：页面无 link 标签，只有 /favicon.ico 兜底
  const b = await startServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<html><head><title>no icon link</title></head><body>x</body></html>')
      return
    }
    if (req.url === '/favicon.ico') {
      hits.ico += 1
      res.writeHead(200, { 'Content-Type': 'image/x-icon' })
      res.end(ICO)
      return
    }
    res.writeHead(404).end('nope')
  })
  servers.push(b.server)

  // C：link 指向 404，且没有 /favicon.ico，应返回 404（而不是把 HTML 错误页当图标）
  const c = await startServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<html><head><link rel="shortcut icon" href="/missing.png"></head><body>x</body></html>')
      return
    }
    hits.broken += 1
    res.writeHead(404, { 'Content-Type': 'text/html' })
    res.end('<html>404</html>')
  })
  servers.push(c.server)

  // D：页面无图标、/favicon.ico 返回 HTML 错误页，应判失败
  const d = await startServer((req, res) => {
    hits.plain += 1
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<html>this is not an icon</html>')
  })
  servers.push(d.server)

  async function get(url) {
    const response = await fetch(`${base}/api/nav/favicon?url=${encodeURIComponent(url)}`)
    const buffer = Buffer.from(await response.arrayBuffer())
    return { status: response.status, type: response.headers.get('content-type') || '', buffer }
  }

  // 1. 参数校验
  const noParam = await fetch(`${base}/api/nav/favicon`)
  if (noParam.status !== 400) fail(`缺 url 参数应返回 400，实际 ${noParam.status}`)
  const bad = await get('not a valid url')
  if (bad.status !== 400) fail(`非法网址应返回 400，实际 ${bad.status}`)

  // 2. HTML <link rel="icon"> 解析
  const fromLink = await get(`${a.origin}/`)
  if (fromLink.status !== 200) fail(`link 图标应 200，实际 ${fromLink.status}`)
  if (!fromLink.type.startsWith('image/png')) fail(`link 图标类型不对：${fromLink.type}`)
  if (!fromLink.buffer.equals(PNG)) fail('link 图标内容与源文件不一致')

  // 3. 命中缓存：再次请求不应再打到源站
  const again = await get(`${a.origin}/`)
  if (again.status !== 200 || !again.buffer.equals(PNG)) fail('二次请求走了缓存但内容不对')
  if (hits.link !== 1) fail(`图标未命中缓存，源站被请求了 ${hits.link} 次`)

  // 4. /favicon.ico 兜底
  const fromIco = await get(`${b.origin}/`)
  if (fromIco.status !== 200) fail(`/favicon.ico 兜底应 200，实际 ${fromIco.status}`)
  if (!fromIco.type.startsWith('image/')) fail(`ico 兜底类型不对：${fromIco.type}`)

  // 5. 完全没有图标 → 404
  const missing = await get(`${c.origin}/`)
  if (missing.status !== 404) fail(`无图标时应 404，实际 ${missing.status}`)

  // 6. /favicon.ico 返回 HTML 错误页 → 也要判失败
  const notIcon = await get(`${d.origin}/`)
  if (notIcon.status !== 404) fail(`图标地址返回 HTML 时应 404，实际 ${notIcon.status}`)

  console.log('✓ 导航页 favicon 抓取：link 解析 / ico 兜底 / 缓存 / 失败兜底 全部通过')
} catch (error) {
  fail(`探针异常：${error?.message ?? error}`)
} finally {
  for (const server of servers) {
    server.closeAllConnections?.()
    server.close()
  }
}
