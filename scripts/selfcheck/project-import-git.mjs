/**
 * 自检探针：导入本地项目要连同 .git 一起拷贝。
 *
 * 月台自身就是一个 Git 仓库，创建/导入的项目都放在仓库内的 WorkSpace/ 下，
 * 项目目录如果没有自己的 .git，项目里的 git 会一路向上找到月台仓库，
 * Git 面板与终端就都指到了月台而不是这个项目。
 * 顺带验证空项目的 Git 初始化接口（前端「初始化 Git 仓库」按钮）。
 *
 * 全部在影子实例的临时工作区里做，不会碰真实项目。
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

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

function git(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  })
}

/** 造一个已经提交过一次的源项目（含 .gitignore、被忽略的 node_modules/dist）。 */
function buildSourceProject() {
  const source = mkdtempSync(path.join(os.tmpdir(), 'md-import-src-'))
  mkdirSync(path.join(source, 'src'), { recursive: true })
  mkdirSync(path.join(source, 'node_modules', 'pkg'), { recursive: true })
  mkdirSync(path.join(source, 'dist'), { recursive: true })
  writeFileSync(path.join(source, 'src', 'app.js'), 'export const name = "imported"\n', 'utf8')
  writeFileSync(path.join(source, '.gitignore'), 'node_modules/\ndist/\n', 'utf8')
  writeFileSync(path.join(source, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n', 'utf8')
  writeFileSync(path.join(source, 'dist', 'out.txt'), 'build output\n', 'utf8')

  git(source, ['init', '-b', 'main'])
  git(source, ['add', '-A'])
  git(source, [
    '-c',
    'user.name=MonthDev SelfCheck',
    '-c',
    'user.email=selfcheck@monthdev.local',
    'commit',
    '-m',
    '首次提交：导入前的历史',
  ])
  return source
}

const cleanups = []

try {
  const source = buildSourceProject()
  cleanups.push(source)

  // 0) 探测接口：告诉前端源目录带 .git 及其分支，由用户决定要不要拷贝
  const probe = await ok('POST', '/api/projects/import/local/probe', { path: source })
  expect(probe.exists === true, `探测应报告目录存在：${JSON.stringify(probe)}`)
  expect(probe.has_git === true, `探测应报告源目录带 .git：${JSON.stringify(probe)}`)
  expect(probe.branch === 'main', `探测应报告当前分支 main：${JSON.stringify(probe)}`)
  expect(probe.blocked === '', `可导入的目录不该有 blocked：${JSON.stringify(probe)}`)

  const missing = await ok('POST', '/api/projects/import/local/probe', {
    path: path.join(source, '__not_exists__'),
  })
  expect(
    missing.exists === false && missing.has_git === false,
    `不存在的路径应报告 exists=false：${JSON.stringify(missing)}`,
  )

  // 1) 导入本地项目
  const imported = await ok('POST', '/api/projects/import/local', { path: source })
  const importedId = imported.id
  expect(Boolean(importedId), `导入没有返回项目 id：${JSON.stringify(imported)}`)
  cleanups.unshift(() => call('DELETE', `/api/projects/${importedId}?delete_files=true`))

  // 2) 项目根应该自带 .git（仓库列表里 path 为空的那一项）
  const repos = await ok('GET', `/api/projects/${importedId}/git/repos`)
  expect(
    repos.some((item) => item.path === ''),
    `导入后的项目缺少 .git，仓库列表为空或只有子仓库：${JSON.stringify(repos)}`,
  )
  const root = repos.find((item) => item.path === '')
  expect(root.branch === 'main', `导入后分支应为 main，实际 ${root.branch}`)
  expect(
    root.changed === 0,
    `导入后工作区应为干净状态（历史与工作区一致），实际改动 ${root.changed} 个文件`,
  )

  // 3) 原有提交历史必须保留
  const commits = await ok('GET', `/api/projects/${importedId}/git/commits`)
  expect(
    commits.items.some((item) => String(item.message ?? '').includes('首次提交')),
    `导入后没有保留源仓库的提交历史：${JSON.stringify(commits.items)}`,
  )

  // 3.1) .git 元数据真的拷了（不是空目录）
  const head = await call('GET', `/api/projects/${importedId}/file?path=.git%2FHEAD`)
  expect(
    head.status < 400 && String(head.body?.content ?? '').includes('refs/heads/'),
    `.git/HEAD 没有拷过来：${head.status} ${JSON.stringify(head.body)}`,
  )

  // 4) 忽略目录照旧不拷贝，普通文件正常拷贝
  const ignored = await call(
    'GET',
    `/api/projects/${importedId}/file?path=${encodeURIComponent('node_modules/pkg/index.js')}`,
  )
  expect(ignored.status >= 400, '导入时不应拷贝 node_modules')
  const ignoredDist = await call(
    'GET',
    `/api/projects/${importedId}/file?path=${encodeURIComponent('dist/out.txt')}`,
  )
  expect(ignoredDist.status >= 400, '导入时不应拷贝 dist')
  const appFile = await ok('GET', `/api/projects/${importedId}/file?path=src%2Fapp.js`)
  expect(String(appFile.content ?? '').includes('imported'), '导入后缺少项目源文件')

  // 5) 用户选择不拷 .git：项目根没有仓库，但源文件照常导入
  const plainSource = mkdtempSync(path.join(os.tmpdir(), 'md-import-plain-'))
  cleanups.push(plainSource)
  writeFileSync(path.join(plainSource, 'readme.md'), '# plain\n', 'utf8')
  git(plainSource, ['init', '-b', 'main'])
  git(plainSource, ['add', '-A'])
  git(plainSource, [
    '-c',
    'user.name=MonthDev SelfCheck',
    '-c',
    'user.email=selfcheck@monthdev.local',
    'commit',
    '-m',
    '未选择保留的提交',
  ])

  const dropped = await ok('POST', '/api/projects/import/local', {
    path: plainSource,
    keep_git: false,
  })
  const droppedId = dropped.id
  cleanups.unshift(() => call('DELETE', `/api/projects/${droppedId}?delete_files=true`))

  const droppedRepos = await ok('GET', `/api/projects/${droppedId}/git/repos`)
  expect(
    droppedRepos.length === 0,
    `keep_git=false 时不应拷 .git，实际还有仓库：${JSON.stringify(droppedRepos)}`,
  )
  const droppedFile = await ok('GET', `/api/projects/${droppedId}/file?path=readme.md`)
  expect(String(droppedFile.content ?? '').includes('plain'), '不拷 .git 时源文件仍应正常导入')

  // 5.1) 不拷 .git 的项目可以在 Git 面板上初始化仓库
  const droppedInit = await ok('POST', `/api/projects/${droppedId}/git/init`)
  expect(Boolean(droppedInit.branch), `初始化接口没有返回分支：${JSON.stringify(droppedInit)}`)

  // 6) 空项目：新建 → 初始化仓库 → 重复初始化报错
  const created = await ok('POST', '/api/projects', { name: `自检-初始化-${Date.now()}` })
  const createdId = created.id
  cleanups.unshift(() => call('DELETE', `/api/projects/${createdId}?delete_files=true`))

  const before = await ok('GET', `/api/projects/${createdId}/git/repos`)
  expect(before.length === 0, `新建的空项目不该有仓库：${JSON.stringify(before)}`)

  const inited = await ok('POST', `/api/projects/${createdId}/git/init`)
  expect(Boolean(inited.branch), `初始化接口没有返回分支：${JSON.stringify(inited)}`)

  const again = await call('POST', `/api/projects/${createdId}/git/init`)
  expect(again.status === 400, `重复初始化应报 400，实际 ${again.status}`)

  const after = await ok('GET', `/api/projects/${createdId}/git/repos`)
  expect(
    after.some((item) => item.path === ''),
    `初始化后项目根仍没有 .git：${JSON.stringify(after)}`,
  )

  console.log('✓ 探测 .git 并可选择是否拷贝；保留时历史俱在，不保留时干净重建；空项目可初始化仓库')
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
} finally {
  for (const cleanup of cleanups) {
    try {
      if (typeof cleanup === 'function') await cleanup()
      else rmSync(cleanup, { recursive: true, force: true })
    } catch {
      // 清理失败不影响结论
    }
  }
}
