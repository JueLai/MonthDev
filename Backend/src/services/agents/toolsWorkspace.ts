/** 工具用到的文件系统沙箱与 git 辅助：路径校验、敏感文件过滤、文件遍历与命令执行。 */

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'
import type { CommandResult } from '../execution/index.js'
import { SELF_IGNORED_DIRS } from '../projects.js'
import { backupFile } from './checkpoints.js'
import { ToolError } from './toolError.js'
import type { ToolContext } from './tools.js'

export const IGNORED_DIRS = new Set([...settings.ignoredDirs, '.git'])

/**
 * 用户文档库的保留路径前缀：`user-docs/…` 代表本地用户文档库（数据目录下的隐藏项目），
 * 不在项目根目录内。只对开启了「允许四月访问用户文档」的文档 scope 生效，
 * 其他 Agent 的 ToolContext 没有 user_docs_root，碰到这个前缀直接拒绝。
 */
export const USER_DOCS_PREFIX = 'user-docs'
const SENSITIVE_NAMES = new Set([
  '.env',
  '.netrc',
  'credentials',
  'credentials.json',
  'id_rsa',
  'id_ed25519',
])
const SENSITIVE_SUFFIXES = new Set(['.pem', '.key', '.pfx', '.p12'])

function clean(relative: string): string {
  return (relative || '.').replace(/\\/g, '/').trim()
}

export function resolvePath(root: string, relative: string): string {
  const base = path.resolve(root)
  const raw = clean(relative)
  if (raw === '' || raw === '.') return base
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new ToolError('请使用工作区内的相对路径')
  }
  const target = path.resolve(base, raw)
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new ToolError('路径越界')
  }
  return target
}

export function relativePath(root: string, target: string): string {
  const base = path.resolve(root)
  const resolved = path.resolve(target)
  if (resolved === base) return ''
  if (!resolved.startsWith(base + path.sep)) return path.basename(target)
  return resolved.slice(base.length + 1).replace(/\\/g, '/')
}

/** 把工具参数里的路径解析成绝对路径：普通路径在项目根内，`user-docs/…` 映射到用户文档库根。 */
export function resolveToolPath(
  root: string,
  userDocsRoot: string | undefined,
  relative: string
): string {
  const raw = clean(relative)
  if (raw === USER_DOCS_PREFIX || raw.startsWith(`${USER_DOCS_PREFIX}/`)) {
    if (!userDocsRoot) {
      throw new ToolError(
        `${USER_DOCS_PREFIX}/… 是用户文档库路径，当前对话没有访问权限（需要用户在文档树里打开「允许四月访问用户文档」）。这是权限策略，请勿重试`
      )
    }
    const rest = raw.slice(USER_DOCS_PREFIX.length).replace(/^\/+/, '')
    return resolvePath(userDocsRoot, rest || '.')
  }
  return resolvePath(root, relative)
}

/** 工具输出展示用的相对路径：用户文档库内的目标带上 `user-docs/` 前缀。 */
export function logicalPath(
  root: string,
  userDocsRoot: string | undefined,
  target: string
): string {
  if (userDocsRoot) {
    const base = path.resolve(userDocsRoot)
    const resolved = path.resolve(target)
    if (resolved === base) return USER_DOCS_PREFIX
    if (resolved.startsWith(base + path.sep)) {
      return `${USER_DOCS_PREFIX}/${resolved.slice(base.length + 1).replace(/\\/g, '/')}`
    }
  }
  return relativePath(root, target)
}

export function isSensitive(target: string): boolean {
  const name = path.basename(target).toLowerCase()
  if (name === '.env.example') return false
  if (path.resolve(target).split(path.sep).includes('.git')) return true
  if (SENSITIVE_NAMES.has(name) || name.startsWith('.env.')) return true
  return SENSITIVE_SUFFIXES.has(path.extname(name).toLowerCase())
}

export function isBinary(target: string): boolean {
  try {
    return readFileSync(target).subarray(0, 8192).includes(0)
  } catch {
    return true
  }
}

export function readText(target: string): string {
  const info = statSync(target, { throwIfNoEntry: false })
  if (info?.isDirectory()) throw new ToolError('目标是一个目录')
  if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止访问')
  if (!info) throw new ToolError(`读取文件失败：文件不存在`)
  if (info.size > settings.agentMaxFileBytes) {
    throw new ToolError(`文件过大（${info.size} 字节），请分段读取`)
  }
  if (isBinary(target)) throw new ToolError('二进制文件不能按文本读取')
  try {
    return readFileSync(target, 'utf8')
  } catch (error) {
    throw new ToolError(`读取文件失败：${(error as Error).message}`)
  }
}

/** 修改文件前写入检查点；备份失败不阻塞执行，仅记录告警。 */
export function checkpointBeforeWrite(ctx: ToolContext, target: string): void {
  if (!ctx.checkpoint) return
  try {
    backupFile({
      sessionId: ctx.checkpoint.sessionId,
      messageId: ctx.checkpoint.messageId,
      root: ctx.root,
      target,
    })
  } catch (error) {
    console.warn(`[checkpoint] 备份失败：${target}：${(error as Error).message}`)
  }
}

export interface WorkspaceFileText {
  path: string
  content: string
  truncated: boolean
}

/** 读取工作区内文本文件供技能上下文注入，复用路径沙箱与敏感文件限制。 */
export function readWorkspaceFile(
  root: string,
  relative: string,
  maxChars = 20_000
): WorkspaceFileText {
  const target = resolvePath(root, relative)
  const content = readText(target)
  const truncated = content.length > maxChars
  return {
    path: relativePath(root, target) || relative,
    content: truncated
      ? `${content.slice(0, maxChars)}\n...[已截断 ${content.length - maxChars} 字符]`
      : content,
    truncated,
  }
}

// ---------------------------------------------------------------- 文件遍历

export function walkFiles(start: string, selfRoot = false): string[] {
  const files: string[] = []
  const base = path.resolve(start)

  const walk = (dir: string): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0
      )
    } catch {
      return
    }

    const atRoot = selfRoot && path.resolve(dir) === base
    for (const entry of entries) {
      if (files.length >= 5000) return
      const target = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        if (atRoot && SELF_IGNORED_DIRS.includes(entry.name)) continue
        walk(target)
      } else if (!isSensitive(target)) {
        files.push(target)
      }
      if (files.length >= 5000) return
    }
  }

  walk(start)
  return files
}

export function globToRegExp(glob: string): RegExp {
  let pattern = ''
  for (const char of glob) {
    if (char === '*') pattern += '.*'
    else if (char === '?') pattern += '.'
    else if (char === '[') pattern += '['
    else if (char === ']') pattern += ']'
    else pattern += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${pattern}$`, process.platform === 'win32' ? 'i' : '')
}

// ---------------------------------------------------------------- git

function gitExecutable(): string {
  const configured = settings.gitExecutable
  if (configured && existsSync(configured)) return configured
  return 'git'
}

export function gitRun(ctx: ToolContext, args: string[], timeout = 20): Promise<CommandResult> {
  const command = [gitExecutable(), '-C', ctx.root, ...args]
  return new Promise((resolve, reject) => {
    execFile(
      command[0] as string,
      command.slice(1),
      { cwd: ctx.root, timeout: timeout * 1000, windowsHide: true, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          const failure = error as NodeJS.ErrnoException & { killed?: boolean }
          if (failure.killed) {
            reject(new ToolError('Git 命令执行超时'))
            return
          }
          if (failure.code === 'ENOENT') {
            reject(new ToolError(`Git 执行失败：${failure.message}`))
            return
          }
          // git 返回非 0 退出码时仍然返回结果，由调用方判断
          resolve({
            command: command.join(' '),
            cwd: ctx.root,
            exit_code: typeof failure.code === 'number' ? failure.code : null,
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            duration_ms: 0,
            timed_out: false,
          })
          return
        }
        resolve({
          command: command.join(' '),
          cwd: ctx.root,
          exit_code: 0,
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          duration_ms: 0,
          timed_out: false,
        })
      }
    )
  })
}
