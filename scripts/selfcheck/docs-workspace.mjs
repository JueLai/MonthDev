/**
 * 自检探针：文档页的本地文档库（隐藏项目 + 平铺文档树 + 默认文档 + Git 仓库）。
 * 在影子实例的临时数据目录里做，不会碰真实文档库。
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

function expect(condition, message) {
  if (!condition) fail(message)
}

async function call(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = text
  }
  return { status: response.status, body: payload }
}

async function ok(method, path, body) {
  const result = await call(method, path, body)
  if (result.status >= 400) {
    throw new Error(`${method} ${path} → ${result.status} ${JSON.stringify(result.body)}`)
  }
  return result.body
}

try {
  const info = await ok('GET', '/api/docs-workspace')
  expect(typeof info.project_id === 'string' && info.project_id.length > 0, '缺少文档库 project_id')
  expect(typeof info.path === 'string' && info.path.length > 0, '缺少文档库本地路径')
  expect(info.default_doc === 'MonthDev.md', `默认文档名不对：${info.default_doc}`)

  // 隐藏项目不能出现在项目列表里
  const projects = await ok('GET', '/api/projects')
  expect(
    !projects.some((item) => item.id === info.project_id),
    '文档库项目泄漏到了项目列表',
  )

  // 文档树：单个平铺仓库、没有默认分类目录、默认文档在最前面
  const tree = await ok('GET', `/api/projects/${info.project_id}/docs/tree`)
  expect(tree.repos.length === 1, `文档树仓库数量应为 1，实际 ${tree.repos.length}`)
  const repo = tree.repos[0]
  expect(repo.flat === true, '文档树应为平铺模式（flat）')
  expect(repo.missing.length === 0, `不应出现待初始化目录：${JSON.stringify(repo.missing)}`)
  expect(
    repo.nodes.some((node) => node.name === info.default_doc && node.type === 'file'),
    `文档树根目录里没有默认文档：${JSON.stringify(repo.nodes)}`,
  )
  expect(
    !repo.nodes.some((node) => node.type === 'directory'),
    `文档库不应有默认目录：${JSON.stringify(repo.nodes)}`,
  )

  const defaultDoc = await ok(
    'GET',
    `/api/projects/${info.project_id}/file?path=${encodeURIComponent(info.default_doc)}`,
  )
  expect(defaultDoc.content.includes('MonthDev'), '默认文档内容不是 MonthDev 介绍')

  // 新建 / 写入 / 重命名 / 删除都能在这个隐藏项目上跑通
  const created = await ok('POST', `/api/projects/${info.project_id}/entry`, {
    parent: '',
    name: '自检-临时文档.md',
    type: 'file',
  })
  expect(created.path === '自检-临时文档.md', `新建文档路径不对：${created.path}`)
  await ok('PUT', `/api/projects/${info.project_id}/file`, {
    path: created.path,
    content: '# 自检\n',
  })
  const renamed = await ok('PATCH', `/api/projects/${info.project_id}/entry`, {
    path: created.path,
    name: '自检-改名.md',
  })
  expect(renamed.path === '自检-改名.md', `重命名路径不对：${renamed.path}`)
  await ok(
    'DELETE',
    `/api/projects/${info.project_id}/entry?path=${encodeURIComponent('自检-改名.md')}`,
  )

  // 文档库是本地 Git 仓库，供设置远程仓库使用
  const repos = await ok('GET', `/api/projects/${info.project_id}/git/repos`)
  expect(repos.some((item) => item.path === ''), `文档库不是 Git 仓库：${JSON.stringify(repos)}`)
  const remotes = await ok('GET', `/api/projects/${info.project_id}/git/remotes`)
  expect(Array.isArray(remotes), '远程仓库列表不可用')

  // 首次提交已完成：有分支、工作区干净，配好远程后能直接推送
  const summary = await ok('GET', `/api/projects/${info.project_id}/git/summary`)
  expect(Boolean(summary.branch), `文档库没有可用分支：${JSON.stringify(summary)}`)
  expect(
    summary.changed.total === 0,
    `新建文档库应为已提交的干净状态：${JSON.stringify(summary.changed)}`,
  )

  console.log('✓ 文档库（本地目录 + 默认文档 + 平铺文档树 + Git）正常')
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
