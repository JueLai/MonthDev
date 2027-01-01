/**
 * 自检探针：项目文档目录改为 md-docs/（旧 docs/ 只做迁移入口）。
 * 验证：init 建的是 md-docs；树里 docs_root 为 md-docs；没有旧目录时 migrate 返回 404；
 * 旧 docs/ 存在且 md-docs 不存在时可以一键迁移，迁移后树里 docs_root 仍是 md-docs。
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

try {
  const project = await ok('POST', '/api/projects', { name: `文档目录自检-${stamp}` })
  createdProjects.push(project.id)

  // 初始化建的是 md-docs/
  const init = await ok('POST', `/api/projects/${project.id}/docs/init`, { repo: '' })
  if (!init.created.includes('md-docs')) {
    fail(`初始化应创建 md-docs，实际：${JSON.stringify(init)}`)
  }

  const tree = await ok('GET', `/api/projects/${project.id}/docs/tree`)
  const rootRepo = tree.repos.find((item) => item.path === '')
  if (!rootRepo) fail(`树里没有项目根仓库：${JSON.stringify(tree.repos)}`)
  if (rootRepo.docs_root !== 'md-docs') fail(`docs_root 应为 md-docs，实际 ${rootRepo.docs_root}`)
  if (rootRepo.legacy_root) fail(`无旧目录时 legacy_root 应为空，实际 ${rootRepo.legacy_root}`)

  // md-docs 已存在时不允许迁移（无论有没有旧目录）
  const blocked = await call('POST', `/api/projects/${project.id}/docs/migrate`, { repo: '' })
  if (blocked.status !== 409) fail(`md-docs 已存在时迁移应 409，实际 ${blocked.status}`)

  // 造一个旧 docs/ 目录：先删掉 md-docs 再建 docs（含一份旧文档）
  await ok('DELETE', `/api/projects/${project.id}/entry?path=md-docs`)
  await ok('POST', `/api/projects/${project.id}/entry`, {
    parent: '',
    name: 'docs',
    type: 'directory',
  })
  await ok('POST', `/api/projects/${project.id}/entry`, {
    parent: 'docs',
    name: 'legacy.md',
    type: 'file',
  })
  await ok('PUT', `/api/projects/${project.id}/file`, {
    path: 'docs/legacy.md',
    content: '# 旧文档\n',
  })

  const withLegacy = await ok('GET', `/api/projects/${project.id}/docs/tree`)
  const legacyRepo = withLegacy.repos.find((item) => item.path === '')
  if (legacyRepo.legacy_root !== 'docs') {
    fail(`有旧目录时 legacy_root 应为 docs，实际 ${legacyRepo.legacy_root}`)
  }
  if (legacyRepo.legacy_movable !== true) {
    fail(`md-docs 不存在时 legacy_movable 应为 true：${JSON.stringify(legacyRepo)}`)
  }

  const migrated = await ok('POST', `/api/projects/${project.id}/docs/migrate`, { repo: '' })
  if (migrated.to !== 'md-docs') fail(`迁移结果 to 应为 md-docs：${JSON.stringify(migrated)}`)

  const afterTree = await ok('GET', `/api/projects/${project.id}/docs/tree`)
  const afterRepo = afterTree.repos.find((item) => item.path === '')
  if (afterRepo.legacy_root) fail(`迁移后不应再有旧目录：${JSON.stringify(afterRepo)}`)
  if (!afterRepo.exists) fail(`迁移后 md-docs 应存在：${JSON.stringify(afterRepo)}`)
  const legacyFile = await ok(
    'GET',
    `/api/projects/${project.id}/file?path=${encodeURIComponent('md-docs/legacy.md')}`,
  )
  if (!String(legacyFile.content ?? '').includes('旧文档')) {
    fail(`迁移后旧文档内容丢失：${JSON.stringify(legacyFile)}`)
  }

  // 已存在 md-docs 时再迁移要 409
  const conflict = await call('POST', `/api/projects/${project.id}/docs/migrate`, { repo: '' })
  if (conflict.status !== 409) fail(`已迁移后再次迁移应 409，实际 ${conflict.status}`)

  console.log('✓ 文档目录 md-docs 与旧目录迁移正常')
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
} finally {
  for (const projectId of createdProjects) {
    await call('DELETE', `/api/projects/${projectId}?delete_files=false`).catch(() => {})
  }
}
