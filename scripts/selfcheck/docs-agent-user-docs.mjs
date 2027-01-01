/**
 * self_check 探针：文档助手（四月）访问用户文档库的 user-docs/ 前缀。
 *
 * 直接加载隔离构建产物里的工具层，验证：
 * - 没给 user_docs_root（开关关闭 / 其他 Agent）时，读 user-docs/… 一律被拒；
 * - 给了 user_docs_root 时能正常读取与列出，输出路径仍带 user-docs/ 前缀；
 * - 普通路径不受影响，仍然被限制在项目根内。
 *
 * 任何断言失败都以非 0 退出码结束。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distDir = process.env.MD_DIST_DIR
if (!distDir) {
  console.error('缺少 MD_DIST_DIR（只能由 self_check 的 checks 调用）')
  process.exit(2)
}

const load = (relative) => import(pathToFileURL(path.join(distDir, relative)).href)
const tools = await load('services/agents/tools.js')

const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'monthdev-userdocs-'))
const projectRoot = path.join(tempRoot, 'project')
const userDocsRoot = path.join(tempRoot, 'user-docs')
mkdirSync(path.join(projectRoot, 'md-docs'), { recursive: true })
mkdirSync(path.join(userDocsRoot, 'notes'), { recursive: true })
writeFileSync(path.join(projectRoot, 'md-docs', 'a.md'), '# 项目文档\n', 'utf8')
writeFileSync(path.join(userDocsRoot, 'notes', 'b.md'), '# 用户文档\n', 'utf8')

function context(extra = {}) {
  return tools.createToolContext({
    run_id: 'probe-run',
    project_id: 'probe-project',
    root: projectRoot,
    runner: { describe: () => ({ os: 'windows', shell: 'powershell' }) },
    ...extra,
  })
}

const checks = []
async function check(name, run) {
  try {
    await run()
    checks.push(`[通过] ${name}`)
  } catch (error) {
    checks.push(`[失败] ${name}：${error.message}`)
    process.exitCode = 1
  }
}

await check('没有 user_docs_root 时读 user-docs/… 被拒绝', async () => {
  const outcome = await tools.executeTool('read_file', { path: 'user-docs/notes/b.md' }, context())
  assert.equal(outcome.state, 'error')
  assert.match(String(outcome.summary), /用户文档库路径/)
})

await check('有 user_docs_root 时能读到用户文档，输出仍带 user-docs/ 前缀', async () => {
  const outcome = await tools.executeTool(
    'read_file',
    { path: 'user-docs/notes/b.md' },
    context({ user_docs_root: userDocsRoot })
  )
  assert.notEqual(outcome.state, 'error', String(outcome.summary))
  assert.equal(outcome.result.path, 'user-docs/notes/b.md')
  assert.match(String(outcome.result.content), /用户文档/)
})

await check('有 user_docs_root 时 list_files user-docs 列出用户文档库', async () => {
  const outcome = await tools.executeTool(
    'list_files',
    { path: 'user-docs', depth: 2 },
    context({ user_docs_root: userDocsRoot })
  )
  assert.notEqual(outcome.state, 'error', String(outcome.summary))
  const text = JSON.stringify(outcome.result)
  assert.match(text, /user-docs\/notes\//)
})

await check('普通路径仍在项目根内，越界被拒', async () => {
  const ok = await tools.executeTool(
    'read_file',
    { path: 'md-docs/a.md' },
    context({ user_docs_root: userDocsRoot })
  )
  assert.notEqual(ok.state, 'error', String(ok.summary))
  assert.equal(ok.result.path, 'md-docs/a.md')

  const escaped = await tools.executeTool(
    'read_file',
    { path: '../user-docs/notes/b.md' },
    context({ user_docs_root: userDocsRoot })
  )
  assert.equal(escaped.state, 'error')
})

await check('逻辑路径与解析：user-docs/ 前缀映射到用户文档库，越界仍被拦', async () => {
  const ws = await load('services/agents/toolsWorkspace.js')
  assert.equal(
    ws.resolveToolPath(projectRoot, userDocsRoot, 'user-docs/notes/b.md'),
    path.resolve(userDocsRoot, 'notes/b.md')
  )
  assert.equal(ws.logicalPath(projectRoot, userDocsRoot, path.resolve(userDocsRoot, 'notes/b.md')), 'user-docs/notes/b.md')
  // 逻辑路径带前缀后，可写路径白名单里没有 user-docs/ 就不算命中
  const allowed = ['md-docs/', 'README.md'].some(
    (root) => 'user-docs/notes/b.md' === root || 'user-docs/notes/b.md'.startsWith(`${root}/`)
  )
  assert.equal(allowed, false)
  assert.equal(
    ws.logicalPath(projectRoot, userDocsRoot, path.resolve(projectRoot, 'md-docs/a.md')),
    'md-docs/a.md'
  )
  assert.throws(() => ws.resolveToolPath(projectRoot, userDocsRoot, 'user-docs/../x.md'))
})

for (const line of checks) console.log(line)
rmSync(tempRoot, { recursive: true, force: true })
