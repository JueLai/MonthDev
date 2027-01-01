/**
 * 自检探针：验证数据库连接是全局的（不再按项目隔离）——
 * 只有 /api/db-connections 一套接口，项目作用域的接口已下线，删除项目不影响连接。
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

const stamp = Date.now()
const createdProjects = []
const createdConnections = []
const connectionPayload = (name) => ({
  name,
  driver: 'sqlite',
  host: '',
  port: 0,
  database: '',
  file_path: `${process.env.MD_PROJECT_ROOT ?? '.'}/data/none-probe.sqlite`,
  username: '',
  password: '',
  read_only: true,
})

try {
  // 默认连接仍然播种在全局作用域里
  const seeded = await ok('GET', '/api/db-connections')
  const local = seeded.find((item) => item.name === 'MonthDev 本地数据')
  if (!local) fail(`全局连接里没有默认的本地 SQLite 连接：${JSON.stringify(seeded)}`)
  if (local.project_id !== '') fail(`默认连接的 project_id 应为空：${local.project_id}`)

  // 新建连接落在全局里，重名 409
  const name = `全局连接-${stamp}`
  const conn = await ok('POST', '/api/db-connections', connectionPayload(name))
  createdConnections.push(conn.id)
  if (conn.project_id !== '') fail(`新建连接的 project_id 应为空：${conn.project_id}`)

  const duplicate = await call('POST', '/api/db-connections', connectionPayload(name))
  if (duplicate.status !== 409) fail(`全局重名应返回 409，实际 ${duplicate.status}`)

  const list = await ok('GET', '/api/db-connections')
  if (!list.some((item) => item.id === conn.id)) fail('全局列表里没有新建的连接')
  if (list.some((item) => item.project_id !== '')) {
    fail(`全局列表里出现了带项目归属的连接：${JSON.stringify(list)}`)
  }

  // 项目作用域的接口已经下线（404）
  const project = await ok('POST', '/api/projects', { name: `库连接自检-${stamp}` })
  createdProjects.push(project.id)
  const legacyList = await call('GET', `/api/projects/${project.id}/db-connections`)
  if (legacyList.status !== 404) {
    fail(`项目作用域的连接接口应已下线（404），实际 ${legacyList.status}`)
  }
  const legacyInfo = await call('GET', `/api/projects/${project.id}/db-connections/${conn.id}/info`)
  if (legacyInfo.status !== 404) {
    fail(`项目作用域的连接详情应已下线（404），实际 ${legacyInfo.status}`)
  }

  // 删项目不会动全局连接
  await ok('DELETE', `/api/projects/${project.id}`)
  createdProjects.pop()
  const afterDelete = await ok('GET', '/api/db-connections')
  if (!afterDelete.some((item) => item.id === conn.id)) fail('删项目后全局连接不见了')

  // 改名/删除都在全局生效
  const renamed = await ok('PUT', `/api/db-connections/${conn.id}`, { name: `${name}-改` })
  if (renamed.name !== `${name}-改`) fail(`改名未生效：${JSON.stringify(renamed)}`)
  await ok('DELETE', `/api/db-connections/${conn.id}`)
  createdConnections.pop()
  const afterRemove = await ok('GET', '/api/db-connections')
  if (afterRemove.some((item) => item.id === conn.id)) fail('删除连接后它还在列表里')

  console.log('✓ 数据库连接全局化正常')
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
} finally {
  for (const connId of createdConnections) {
    await call('DELETE', `/api/db-connections/${connId}`).catch(() => {})
  }
  for (const projectId of createdProjects) {
    await call('DELETE', `/api/projects/${projectId}?delete_files=false`).catch(() => {})
  }
}
