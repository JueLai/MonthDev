/**
 * 自检探针：验证接口测试的「测试样例」（请求体样例）能随集合一起保存与回读。
 * 在影子实例的临时数据目录里做，不会碰真实工作区。
 */

const base = (process.env.MD_BASE_URL || '').replace(/\/+$/, '')
if (!base) {
  console.error('缺少 MD_BASE_URL')
  process.exit(1)
}

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

async function request(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status}`)
  return response.status === 204 ? null : response.json()
}

const projects = await request('GET', '/api/projects')
const list = Array.isArray(projects) ? projects : []
// 优先普通项目；只剩内置自身项目时也能跑（.monthdev 已 gitignore，且 finally 里会删掉）
const project = list.find((item) => item.id !== 'monthdev-self') ?? list[0]
if (!project) fail('影子实例里没有任何项目')

const name = `样例自检-${Date.now()}`
const basePath = `/api/projects/${project.id}/api-tests`

try {
  await request('POST', `${basePath}/collections`, { name })
  const collection = await request('GET', `${basePath}/collections/${encodeURIComponent(name)}`)
  const first = collection.requests[0]
  if (!first) fail('新建集合里没有默认请求')

  first.body = { type: 'json', content: '{"name":"小月"}' }
  first.examples = [
    { name: '创建用户', type: 'json', content: '{"name":"小月"}' },
    { name: '纯文本', type: 'raw', content: 'hello' },
    { name: '', type: 'weird', content: 'x' },
  ]
  const saved = await request(
    'PUT',
    `${basePath}/collections/${encodeURIComponent(name)}`,
    collection,
  )

  const examples = saved.requests[0].examples
  if (!Array.isArray(examples)) fail('保存后没有 examples 字段')
  if (examples.length !== 3) fail(`样例数量不对：${examples.length}`)
  if (examples[0].name !== '创建用户' || examples[0].type !== 'json') fail('第一个样例内容不对')
  if (examples[1].type !== 'raw' || examples[1].content !== 'hello') fail('第二个样例内容不对')
  if (examples[2].name !== '样例 3') fail(`缺名样例没有补默认名：${examples[2].name}`)
  if (examples[2].type !== 'json') fail(`非法类型没有回落成 json：${examples[2].type}`)
  for (const item of examples) {
    if (!item.id) fail('样例缺少 id')
  }

  // 回读一遍：确认落盘后再读出来仍然带着样例
  const reread = await request('GET', `${basePath}/collections/${encodeURIComponent(name)}`)
  if ((reread.requests[0].examples ?? []).length !== 3) fail('回读后样例丢失')

  console.log('✓ 测试样例随集合保存 / 回读正常')
} finally {
  await request('DELETE', `${basePath}/collections/${encodeURIComponent(name)}`).catch(() => {})
}
