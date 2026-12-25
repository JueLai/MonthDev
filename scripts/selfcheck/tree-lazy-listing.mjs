/**
 * 自检探针：目录树「一级完整 + 深层按需」的懒加载策略。
 *
 * 1) 编辑器目录树 GET /api/projects/:id/tree：项目节点数超过全局预算（5000）时，
 *    顶层目录仍必须一个不少（原来深度优先 + 全局预算，前面的子树吃满预算后，
 *    字母序靠后的顶层目录会被整块丢掉），更深层按广度优先展开；没列全的目录带 lazy 标记。
 * 1b) GET /api/projects/:id/tree?path=<目录>：只返回该目录的直接子条目，供前端展开时懒加载。
 * 2) AI 的 list_files 工具：请求的目录自身一定完整列出，行数上限只限制往更深层的
 *    展开，并在结果里给出 has_more / hint 提示继续按 path 深入。
 */

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const base = (process.env.MD_BASE_URL || '').replace(/\/+$/, '')
const distDir = process.env.MD_DIST_DIR || ''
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

async function call(method, urlPath, body) {
  const response = await fetch(`${base}${urlPath}`, {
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

async function ok(method, urlPath, body) {
  const result = await call(method, urlPath, body)
  if (result.status >= 400) {
    throw new Error(`${method} ${urlPath} → ${result.status} ${JSON.stringify(result.body)}`)
  }
  return result.body
}

// 影子实例的工作区在临时目录里（<tmp>/monthdev-selfcheck-xxxx/workspace），按项目名定位
function findProjectDir(name) {
  const root = os.tmpdir()
  for (const entry of readdirSync(root)) {
    if (!entry.startsWith('monthdev-selfcheck-')) continue
    const dir = path.join(root, entry, 'workspace', name)
    try {
      if (readdirSync(dir)) return dir
    } catch {
      // 目录不存在，继续找
    }
  }
  return ''
}

const created = []

try {
  // ---------------- 1) 编辑器目录树 ----------------
  const stamp = Date.now()
  const name = `自检-树-${stamp}`
  const project = await ok('POST', '/api/projects', { name })
  created.push(project.id)

  const projectDir = findProjectDir(name)
  expect(Boolean(projectDir), `新建项目没有工作区目录：${name}`)

  // 12 个一级目录 × 460 个文件 = 5532 个节点，远超 5000 的全局节点预算
  const topDirs = []
  for (let index = 0; index < 12; index += 1) {
    const dirName = `a${String(index).padStart(2, '0')}`
    topDirs.push(dirName)
    const dir = path.join(projectDir, dirName)
    mkdirSync(dir, { recursive: true })
    for (let file = 0; file < 460; file += 1) {
      writeFileSync(path.join(dir, `f${file}.txt`), 'x', 'utf8')
    }
  }
  const lastDir = 'zzz-最后的一级目录'
  mkdirSync(path.join(projectDir, lastDir, 'deep', 'deeper'), { recursive: true })
  writeFileSync(path.join(projectDir, lastDir, 'keep.txt'), 'x', 'utf8')
  writeFileSync(path.join(projectDir, lastDir, 'deep', 'mid.txt'), 'x', 'utf8')
  writeFileSync(path.join(projectDir, lastDir, 'deep', 'deeper', 'leaf.txt'), 'x', 'utf8')
  writeFileSync(path.join(projectDir, 'root.txt'), 'x', 'utf8')

  const tree = await ok('GET', `/api/projects/${project.id}/tree`)
  const topNames = tree.map((node) => node.name)
  for (const dirName of [...topDirs, lastDir, 'root.txt']) {
    expect(topNames.includes(dirName), `顶层节点缺少 ${dirName}（预算耗尽时一级目录被丢掉了）`)
  }

  const a00 = tree.find((node) => node.name === 'a00')
  expect(
    a00?.children?.length === 460,
    `广度优先展开时 a00 的子节点应完整（460 个），实际 ${a00?.children?.length}`,
  )
  const expanded = tree.filter(
    (node) => node.type === 'directory' && (node.children?.length ?? 0) > 0,
  ).length
  expect(
    expanded >= 10,
    `预算内应有至少 10 个一级目录被展开（广度优先逐层铺开），实际 ${expanded} 个`,
  )

  // 预算耗尽后没列全的目录带 lazy 标记，前端展开时按 path 补拉一层
  const lazyTop = tree.filter((node) => node.type === 'directory' && node.lazy === true)
  expect(lazyTop.length >= 1, '预算耗尽后未展开的目录应带 lazy 标记')
  for (const node of lazyTop) {
    expect(
      (node.children?.length ?? 0) < 460,
      `带 lazy 标记的目录 children 不可能是完整的一层：${node.name}`,
    )
  }
  const last = tree.find((node) => node.name === lastDir)
  expect(last?.lazy === true, `未展开的顶层目录应带 lazy 标记：${JSON.stringify(last)}`)
  expect(
    (last?.children?.length ?? 0) === 0,
    `未展开的目录 children 应为空，等展开时再拉：${JSON.stringify(last)}`,
  )
  expect(
    a00?.lazy !== true,
    `已完整展开的目录不应带 lazy 标记：${JSON.stringify(a00?.lazy)}`,
  )

  // ---- 1b) 按 path 懒加载一层：只返回直接子条目，子目录仍是 lazy ----
  const level1 = await ok(
    'GET',
    `/api/projects/${project.id}/tree?path=${encodeURIComponent(lastDir)}`,
  )
  const level1Names = level1.map((node) => node.name)
  expect(
    level1Names.length === 2 && level1Names.includes('deep') && level1Names.includes('keep.txt'),
    `?path= 应只返回该目录的直接子条目（deep + keep.txt），实际 ${JSON.stringify(level1Names)}`,
  )
  const deepNode = level1.find((node) => node.name === 'deep')
  expect(
    deepNode?.path === `${lastDir}/deep` && deepNode?.lazy === true,
    `返回的子目录路径要对且仍为 lazy（孙辈还没拉）：${JSON.stringify(deepNode)}`,
  )
  expect(
    (deepNode?.children?.length ?? 0) === 0,
    `懒加载回来的子目录不应带孙辈：${JSON.stringify(deepNode)}`,
  )

  const level2 = await ok(
    'GET',
    `/api/projects/${project.id}/tree?path=${encodeURIComponent(`${lastDir}/deep`)}`,
  )
  const level2Names = level2.map((node) => node.name)
  expect(
    level2Names.length === 2 && level2Names.includes('deeper') && level2Names.includes('mid.txt'),
    `第二层 ?path= 应只返回 deeper + mid.txt，实际 ${JSON.stringify(level2Names)}`,
  )

  const missingDir = await call(
    'GET',
    `/api/projects/${project.id}/tree?path=${encodeURIComponent('不存在的目录')}`,
  )
  expect(missingDir.status === 404, `?path= 指向不存在的目录应 404，实际 ${missingDir.status}`)

  // ---------------- 2) AI 的 list_files 工具 ----------------
  expect(Boolean(distDir), '缺少 MD_DIST_DIR（只能由 self_check 的 checks 调用）')

  // 造一个会被行数上限截断的目录：10 个 30 文件的目录，字母序末尾放 tphg、verify
  const fixture = mkdtempSync(path.join(os.tmpdir(), 'md-listfiles-'))
  for (let index = 0; index < 10; index += 1) {
    const dirName = `a${String(index).padStart(2, '0')}`
    const dir = path.join(fixture, dirName)
    mkdirSync(dir, { recursive: true })
    for (let file = 0; file < 30; file += 1) {
      writeFileSync(path.join(dir, `f${file}.txt`), 'x', 'utf8')
    }
  }
  for (const dirName of ['tphg', 'verify']) {
    const dir = path.join(fixture, dirName)
    mkdirSync(path.join(dir, 'sub'), { recursive: true })
    writeFileSync(path.join(dir, 'readme.md'), '# x\n', 'utf8')
    writeFileSync(path.join(dir, 'sub', 'inner.txt'), 'x', 'utf8')
  }

  // 隔离导入：让 config/db 指向临时目录，不碰真实数据
  const isolated = mkdtempSync(path.join(os.tmpdir(), 'md-listfiles-data-'))
  process.env.DATA_DIR = isolated
  process.env.LOG_DIR = path.join(isolated, 'logs')
  process.env.WORKSPACE_ROOT = path.join(isolated, 'workspace')
  process.env.DATABASE_URL = ''
  process.env.MONTHDEV_ENV_FILE = ''

  // 工具会查 projects 表判断是否自身项目，隔离数据目录要先建好表，避免 no such table
  const bootstrapModule = await import(pathToFileURL(path.join(distDir, 'db/bootstrap.js')).href)
  bootstrapModule.ensureSchema()

  const toolsModule = await import(
    pathToFileURL(path.join(distDir, 'services/agents/tools.js')).href
  )
  const context = toolsModule.createToolContext({
    run_id: 'selfcheck',
    project_id: 'selfcheck-project',
    root: fixture,
    runner: {
      async run() {
        throw new Error('list_files 不应执行命令')
      },
    },
  })

  const listed = await toolsModule.executeTool(
    'list_files',
    { depth: 2 },
    context,
  )
  const entries = listed.result?.entries ?? []
  for (const dirName of ['tphg/', 'verify/']) {
    expect(
      entries.includes(dirName),
      `list_files 的一级目录缺少 ${dirName}（返回 ${entries.length} 行，字母序靠后的目录被截掉了）`,
    )
  }
  expect(
    listed.result?.has_more === true,
    `被行数上限限制时应返回 has_more 提示：${JSON.stringify(listed.result?.hint ?? '')}`,
  )
  expect(
    String(listed.result?.hint ?? '').includes('未展开'),
    `hint 应提示还有目录未展开：${JSON.stringify(listed.result?.hint ?? '')}`,
  )
  expect(entries.length <= 260, `list_files 输出不应膨胀太多，实际 ${entries.length} 行`)

  // 指定 path 深入：该目录自身完整列出，且不再 has_more
  const drilled = await toolsModule.executeTool('list_files', { path: 'verify' }, context)
  const drilledEntries = drilled.result?.entries ?? []
  expect(
    drilledEntries.includes('verify/readme.md') && drilledEntries.includes('verify/sub/'),
    `按 path 深入应列出该目录的条目：${JSON.stringify(drilledEntries)}`,
  )
  expect(
    drilled.result?.has_more === undefined,
    `目录很小时不应有 has_more：${JSON.stringify(drilled.result)}`,
  )

  rmSync(fixture, { recursive: true, force: true })
  // SQLite 连接还开着，Windows 下删不掉被占用的 db 文件：先关连接再清临时数据目录
  const clientModule = await import(pathToFileURL(path.join(distDir, 'db/client.js')).href)
  clientModule.closeDatabase()
  rmSync(isolated, { recursive: true, force: true })

  console.log('✓ 一级目录完整 + 深层按需展开均符合预期')
} finally {
  for (const id of created) {
    try {
      await call('DELETE', `/api/projects/${id}?delete_files=true`)
    } catch {
      // 忽略清理失败
    }
  }
}
