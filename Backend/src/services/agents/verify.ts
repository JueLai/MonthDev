/**
 * Agent 运行的自动验收：在隔离工作区内执行 package.json 中声明的 typecheck / build。
 * 未通过时不允许调用 finish 结束任务。
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'
import type { ProcessRunner } from '../execution/index.js'

const IGNORED_DIRS = new Set([...settings.ignoredDirs, '.git'])
const VERIFY_SCRIPTS = ['typecheck', 'build'] as const
const VERIFY_TIMEOUT_SECONDS = 300
const OUTPUT_LIMIT = 4000

export interface VerifyItem {
  dir: string
  script: string
  command: string
  exit_code: number | null
  timed_out: boolean
  ok: boolean
  output: string
}

export interface VerifyResult {
  passed: boolean
  skipped: boolean
  items: VerifyItem[]
}

interface PackageJson {
  scripts?: Record<string, unknown>
}

function packageDirs(root: string): string[] {
  const dirs: string[] = []
  if (existsSync(path.join(root, 'package.json'))) dirs.push(root)

  let entries: Array<{ name: string; isDirectory(): boolean }> = []
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch {
    entries = []
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name)) continue
    const dir = path.join(root, entry.name)
    if (existsSync(path.join(dir, 'package.json'))) dirs.push(dir)
  }
  return dirs
}

function readPackage(dir: string): PackageJson | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as PackageJson
  } catch {
    // 无法解析的 package.json 跳过
  }
  return null
}

function tailOutput(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= OUTPUT_LIMIT) return trimmed
  return `...[输出过长已截断]...\n${trimmed.slice(-OUTPUT_LIMIT)}`
}

function relativeDir(root: string, dir: string): string {
  const relative = path.relative(root, dir).replace(/\\/g, '/')
  return relative || '.'
}

/** 扫描工作区（根目录及一级子目录）的 package.json，依次运行 typecheck / build。 */
export async function runVerification(
  root: string,
  runner: ProcessRunner,
  signal?: AbortSignal
): Promise<VerifyResult> {
  const tasks: Array<{ dir: string; script: string }> = []
  for (const dir of packageDirs(root)) {
    const pkg = readPackage(dir)
    if (!pkg?.scripts) continue
    for (const script of VERIFY_SCRIPTS) {
      const command = pkg.scripts[script]
      if (typeof command === 'string' && command.trim()) tasks.push({ dir, script })
    }
  }

  if (tasks.length === 0) return { passed: true, skipped: true, items: [] }

  const items: VerifyItem[] = []
  for (const task of tasks) {
    if (signal?.aborted) break
    const command = `npm run ${task.script}`
    const result = await runner.run(command, task.dir, VERIFY_TIMEOUT_SECONDS, signal)
    const ok = result.exit_code === 0 && !result.timed_out && !signal?.aborted
    items.push({
      dir: relativeDir(root, task.dir),
      script: task.script,
      command,
      exit_code: result.exit_code,
      timed_out: result.timed_out,
      ok,
      output: tailOutput(`${result.stdout}\n${result.stderr}`),
    })
    if (!ok) break
  }

  return { passed: items.every((item) => item.ok), skipped: false, items }
}

export function verificationLines(result: VerifyResult): string[] {
  if (result.skipped) return ['未发现 typecheck / build 脚本，已跳过自动验收']
  const lines: string[] = []
  for (const item of result.items) {
    const state = item.ok ? '通过' : item.timed_out ? '超时' : `失败（退出码 ${String(item.exit_code)}）`
    lines.push(`${item.dir} · ${item.command} · ${state}`)
    if (item.output) lines.push(item.output)
  }
  return lines
}

export function verificationText(result: VerifyResult): string {
  if (result.skipped) return '项目未配置 typecheck / build 脚本'
  return result.items
    .map((item) => `${item.dir} ${item.script}: ${item.ok ? '通过' : '失败'}`)
    .join('\n')
}
