/**
 * 自检探针：删除项目时的两种模式，以及目录被占用时不丢项目记录。
 *
 * 1) 默认模式（delete_files=true）：项目记录与工作区目录一起删掉。
 * 2) 移除项目但不删除文件（delete_files=false）：记录消失，工作区目录与文件保留。
 * 3) 项目目录被占用（Windows EBUSY，例如有终端停在项目目录里）：删除失败时
 *    项目记录必须还在，否则会出现「项目从列表里消失、文件却留在磁盘上」的 404 场景。
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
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

// 影子实例的工作区目录在临时目录里（<tmp>/monthdev-selfcheck-xxxx/workspace），按项目名找到它。
function findProjectDir(name) {
  const root = os.tmpdir()
  for (const entry of readdirSync(root)) {
    if (!entry.startsWith('monthdev-selfcheck-')) continue
    const dir = path.join(root, entry, 'workspace', name)
    if (existsSync(dir)) return dir
  }
  return ''
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const stamp = Date.now()
const created = []
const children = []

try {
  // ---- 1) 默认模式：记录与目录一起删掉 ----
  const full = await ok('POST', '/api/projects', { name: `自检-删除-${stamp}` })
  created.push(full.id)
  const fullDir = findProjectDir(full.name)
  expect(Boolean(fullDir), `新建项目没有工作区目录（工作区应可定位）：${full.name}`)
  writeFileSync(path.join(fullDir, 'note.txt'), 'keep or not\n', 'utf8')

  const fullDelete = await call('DELETE', `/api/projects/${full.id}`)
  expect(fullDelete.status === 204, `默认删除应返回 204，实际 ${fullDelete.status}`)
  expect(!existsSync(fullDir), '默认删除应把项目目录一起删掉')
  const fullGone = await call('GET', `/api/projects/${full.id}`)
  expect(fullGone.status === 404, `删除后项目应查不到，实际 ${fullGone.status}`)

  // ---- 2) 移除项目但不删除文件 ----
  const keep = await ok('POST', '/api/projects', { name: `自检-移除保留-${stamp}` })
  created.push(keep.id)
  const keepDir = findProjectDir(keep.name)
  expect(Boolean(keepDir), `新建项目没有工作区目录：${keep.name}`)
  mkdirSync(path.join(keepDir, 'src'), { recursive: true })
  writeFileSync(path.join(keepDir, 'src', 'app.js'), 'export const kept = true\n', 'utf8')

  const keepDelete = await call('DELETE', `/api/projects/${keep.id}?delete_files=false`)
  expect(keepDelete.status === 204, `移除项目应返回 204，实际 ${keepDelete.status}`)
  const keepGone = await call('GET', `/api/projects/${keep.id}`)
  expect(keepGone.status === 404, `移除后项目应查不到，实际 ${keepGone.status}`)
  expect(existsSync(keepDir), 'delete_files=false 时项目目录必须保留')
  expect(
    existsSync(path.join(keepDir, 'src', 'app.js')),
    'delete_files=false 时项目文件必须保留',
  )

  // ---- 3) 目录被占用：失败时记录仍在，解除占用后可以再删 ----
  const locked = await ok('POST', '/api/projects', { name: `自检-占用-${stamp}` })
  created.push(locked.id)
  const lockedDir = findProjectDir(locked.name)
  expect(Boolean(lockedDir), `新建项目没有工作区目录：${locked.name}`)

  // 用一个 cwd 停在该目录里的进程占住它（Windows 上就是终端停在项目目录里的情况）
  const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    cwd: lockedDir,
    stdio: 'ignore',
    windowsHide: true,
  })
  children.push(holder)
  await sleep(600)

  const busyDelete = await call('DELETE', `/api/projects/${locked.id}`)
  if (busyDelete.status === 204) {
    // 该平台允许删除被占用的目录：跳过占用断言，但记录本次现象
    console.log('· 目录被占用时仍可直接删除（平台允许），跳过记录保留断言')
  } else {
    expect(
      busyDelete.status === 409,
      `目录被占用应返回 409，实际 ${busyDelete.status} ${JSON.stringify(busyDelete.body)}`,
    )
    const stillThere = await call('GET', `/api/projects/${locked.id}`)
    expect(
      stillThere.status === 200,
      `目录删除失败时项目记录必须保留（不能出现记录没了文件还在），实际 ${stillThere.status}`,
    )
    expect(existsSync(lockedDir), '目录删除失败时项目目录应保持原样')

    holder.kill()
    await sleep(500)
    const retry = await call('DELETE', `/api/projects/${locked.id}`)
    expect(retry.status === 204, `解除占用后重试应成功，实际 ${retry.status}`)
    expect(!existsSync(lockedDir), '重试成功后项目目录应被删掉')
  }

  console.log('✓ 删除项目两种模式与占用保护均符合预期')
} finally {
  for (const child of children) {
    try {
      child.kill()
    } catch {
      // 忽略清理失败
    }
  }
  for (const id of created) {
    try {
      await call('DELETE', `/api/projects/${id}?delete_files=true`)
    } catch {
      // 忽略清理失败
    }
  }
}
