/**
 * 自检探针：验证数据库连接按项目隔离（存在后端 SQLite，各项目互不可见）。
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
  const a = await ok('POST', '/api/projects', { name: `库连接自检A-${stamp}` })
  const b = await ok('POST', '/api/projects', { name: `库连接自检B-${stamp}` })
  createdProjects.push(a.id, b.id)

  const sharedName = `同名校验-${stamp}`

  // 两个项目可以用同一个连接名（唯一性只在项目内判断）
  const connA = await ok('POST', `/api/projects/${a.id}/db-connections`, connectionPayload(sharedName))
  if (connA.project_id !== a.id) fail(`新建连接的 project_id 不对：${connA.project_id}`)
  const connB = await ok('POST', `/api/projects/${b.id}/db-connections`, connectionPayload(sharedName))
  if (connB.id === connA.id) fail('两个项目建出的连接 id 相同')

  // 同一项目内重名要 409
  const duplicate = await call('POST', `/api/projects/${a.id}/db-connections`, connectionPayload(sharedName))
  if (duplicate.status !== 409) fail(`同项目重名应返回 409，实际 ${duplicate.status}`)

  // 列表只能看到自己的连接
  const listA = await ok('GET', `/api/projects/${a.id}/db-connections`)
  const listB = await ok('GET', `/api/projects/${b.id}/db-connections`)
  if (listA.length !== 1 || listA[0].id !== connA.id) fail(`项目 A 的连接列表不对：${JSON.stringify(listA)}`)
  if (listB.length !== 1 || listB[0].id !== connB.id) fail(`项目 B 的连接列表不对：${JSON.stringify(listB)}`)

  // 跨项目访问别人的连接一律 404
  const crossInfo = await call('GET', `/api/projects/${b.id}/db-connections/${connA.id}/info`)
  if (crossInfo.status !== 404) fail(`跨项目读取连接应 404，实际 ${crossInfo.status}`)
  const crossDelete = await call('DELETE', `/api/projects/${b.id}/db-connections/${connA.id}`)
  if (crossDelete.status !== 404) fail(`跨项目删除连接应 404，实际 ${crossDelete.status}`)
  const crossRename = await call('PUT', `/api/projects/${b.id}/db-connections/${connA.id}`, {
    name: `改名-${stamp}`,
  })
  if (crossRename.status !== 404) fail(`跨项目修改连接应 404，实际 ${crossRename.status}`)

  // 工作区的独立连接池（/api/db-connections）与项目连接互不影响
  const seeded = await ok('GET', '/api/db-connections')
  const local = seeded.find((item) => item.name === 'MonthDev 本地数据')
  if (!local) fail(`独立连接池里没有默认的本地 SQLite 连接：${JSON.stringify(seeded)}`)
  if (local.driver !== 'sqlite' || !/\.db$/i.test(local.file_path)) {
    fail(`默认连接不是本地 SQLite：${JSON.stringify(local)}`)
  }

  const poolConn = await ok(
    'POST',
    '/api/db-connections',
    connectionPayload(`独立连接-${stamp}`),
  )
  if (poolConn.project_id !== '') fail(`独立连接池连接的 project_id 应为空：${poolConn.project_id}`)
  const poolList = await ok('GET', '/api/db-connections')
  if (!poolList.some((item) => item.id === poolConn.id)) fail('独立连接池列表里没有新建的连接')
  if (poolList.some((item) => item.id === connA.id || item.id === connB.id)) {
    fail(`项目的连接漏进了独立连接池：${JSON.stringify(poolList)}`)
  }
  const crossPool = await call('GET', `/api/projects/${a.id}/db-connections/${poolConn.id}/info`)
  if (crossPool.status !== 404) fail(`项目接口不应看到独立连接池的连接：${crossPool.status}`)
  await ok('DELETE', `/api/db-connections/${poolConn.id}`)

  // 不存在的项目直接报错
  const missing = await call('GET', '/api/projects/no-such-project/db-connections')
  if (missing.status !== 404) fail(`不存在的项目应 404，实际 ${missing.status}`)

  // 删项目时把它的连接一起清掉（连接存 SQLite，不随项目目录删除）
  await ok('DELETE', `/api/projects/${a.id}`)
  const reopened = await call('POST', '/api/projects', { name: `库连接自检A-${stamp}` })
  if (reopened.status !== 201) fail(`重建项目失败：${reopened.status}`)
  createdProjects.push(reopened.body.id)
  const afterRecreate = await ok('GET', `/api/projects/${reopened.body.id}/db-connections`)
  if (afterRecreate.length !== 0) {
    fail(`删除项目后连接没有清掉：${JSON.stringify(afterRecreate)}`)
  }

  // 同名连接在新项目里可以重新创建（旧记录确实没了）
  await ok('POST', `/api/projects/${reopened.body.id}/db-connections`, connectionPayload(sharedName))

  // 删项目不会动独立连接池
  const poolAfter = await ok('GET', '/api/db-connections')
  if (poolAfter.some((item) => item.project_id !== '')) {
    fail(`独立连接池里出现了带项目归属的连接：${JSON.stringify(poolAfter)}`)
  }
  if (!poolAfter.some((item) => item.id === local.id)) fail('删项目后默认连接不见了')

  console.log('✓ 数据库连接按项目隔离正常')
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
} finally {
  for (const projectId of createdProjects) {
    await call('DELETE', `/api/projects/${projectId}?delete_files=false`).catch(() => {})
  }
}
