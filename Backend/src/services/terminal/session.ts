import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

import { HttpError } from '../../lib/errors.js'
import { relativeTo } from '../../lib/paths.js'
import { projectPath } from '../projects.js'

const require = createRequire(import.meta.url)
const pty = require('node-pty') as typeof import('node-pty')

export const MAX_SCROLLBACK = 256 * 1024
export const REPLAY_LIMIT = 64 * 1024
export const MAX_TAIL_LINES = 500
export const MAX_SESSIONS_PER_PROJECT = 8
export const IDLE_TIMEOUT = 30 * 60 * 1000
export const EXITED_RETENTION = 5 * 60 * 1000
export const REAP_INTERVAL = 60 * 1000

const ANSI_RE = /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*?(?:\x07|\x1B\\)|[@-Z\\-_])/g
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g
const PASSWORD_PROMPT_RE = /(?:password|密码)[^\n]*[:：]\s*$/i

export interface SshTarget {
  name?: string
  host: string
  port: number
  username: string
  auth_type: string
  key_path: string
  remote_dir: string
  host_id?: string
}

export interface SessionOptions {
  projectId: string
  cwd: string
  title: string
  kind?: 'local' | 'ssh'
  remoteDir?: string
  sshArgs?: string[]
  sshTarget?: SshTarget | null
  sshPassword?: string
  scriptPath?: string
  scriptText?: string
}

export type SessionListener = (chunk: string) => void
export type SessionExitListener = (code: number | null) => void

export class TerminalSession {
  readonly id: string
  readonly projectId: string
  readonly cwd: string
  readonly kind: 'local' | 'ssh'
  readonly title: string
  readonly remoteDir: string
  readonly sshTarget: SshTarget | null
  readonly sshPassword: string
  readonly scriptPath: string
  readonly scriptText: string
  readonly hasScript: boolean
  readonly createdAt: number

  state: 'running' | 'exited' = 'running'
  exitCode: number | null = null
  attached = false
  detachedAt = 0

  private readonly sshArgs: string[]
  private proc: ReturnType<typeof pty.spawn> | null = null
  private scrollback = ''
  private listeners = new Set<SessionListener>()
  private exitListeners = new Set<SessionExitListener>()
  private passwordSent = false
  private promptTail = ''

  constructor(options: SessionOptions) {
    this.id = randomUUID().replace(/-/g, '')
    this.projectId = options.projectId
    this.cwd = options.cwd
    this.title = options.title
    this.kind = options.kind ?? 'local'
    this.remoteDir = options.remoteDir ?? ''
    this.sshTarget = options.sshTarget ?? null
    this.sshPassword = options.sshPassword ?? ''
    this.sshArgs = options.sshArgs ?? []
    this.scriptPath = options.scriptPath ?? ''
    this.scriptText = (options.scriptText ?? '').trim()
    this.hasScript = Boolean(options.scriptPath)
    this.createdAt = Date.now()
  }

  // ------------------------------------------------------------ 生命周期

  start(rows: number, cols: number): void {
    const isSsh = this.kind === 'ssh'
    const argv = isSsh ? this.sshArgs : shellCommand(this.scriptPath)
    const env = isSsh ? { ...process.env, TERM: 'xterm-256color' } : { ...process.env }

    this.proc = pty.spawn(argv[0] ?? 'powershell.exe', argv.slice(1), {
      name: 'xterm-256color',
      cols: Math.max(2, cols),
      rows: Math.max(2, rows),
      cwd: this.cwd,
      env,
      useConpty: true,
    })

    this.proc.onData((chunk: string) => {
      this.answerPassword(chunk)
      this.pushScrollback(chunk)
      for (const listener of this.listeners) {
        try {
          listener(chunk)
        } catch {
          /* 单个订阅者异常不影响其他窗口 */
        }
      }
    })

    this.proc.onExit(({ exitCode }: { exitCode: number }) => {
      this.state = 'exited'
      this.exitCode = exitCode
      this.attached = false
      this.detachedAt = Date.now()
      for (const listener of this.exitListeners) {
        try {
          listener(exitCode)
        } catch {
          /* 忽略 */
        }
      }
      this.listeners.clear()
      this.exitListeners.clear()
      this.cleanupScript()
    })
  }

  private pushScrollback(chunk: string): void {
    this.scrollback += chunk
    const overflow = this.scrollback.length - MAX_SCROLLBACK
    if (overflow > 0) this.scrollback = this.scrollback.slice(overflow)
  }

  /** 识别到 SSH 密码提示时自动填入预置密码，只尝试一次。 */
  private answerPassword(chunk: string): void {
    if (!this.sshPassword || this.passwordSent || !this.proc) return

    this.promptTail = (this.promptTail + chunk).slice(-512)
    const text = stripAnsi(this.promptTail)
    const lines = text.replace(/\r/g, '\n').split('\n').filter((line) => line.trim())
    const last = lines.at(-1)
    if (!last || !PASSWORD_PROMPT_RE.test(last)) return

    this.passwordSent = true
    this.promptTail = ''
    try {
      this.proc.write(`${this.sshPassword}\r`)
    } catch {
      /* 进程可能已退出 */
    }
  }

  private cleanupScript(): void {
    if (!this.scriptPath) return
    try {
      unlinkSync(this.scriptPath)
    } catch {
      /* 已删除 */
    }
  }

  terminate(): void {
    const proc = this.proc
    if (proc) {
      // 先杀进程树：脚本会话的 npm/node 子进程挂在 PTY 下面，
      // 先 kill 父进程会让 taskkill 找不到子进程，导致进程残留。
      killTree(proc.pid)
      try {
        proc.kill()
      } catch {
        /* 已退出 */
      }
      this.proc = null
    }
    this.listeners.clear()
    this.exitListeners.clear()
    this.cleanupScript()
  }

  // ------------------------------------------------------------ 订阅

  subscribe(onData: SessionListener, onExit: SessionExitListener): string {
    this.listeners.add(onData)
    this.exitListeners.add(onExit)
    this.attached = true
    this.detachedAt = 0
    return this.replay()
  }

  unsubscribe(onData: SessionListener, onExit: SessionExitListener): void {
    this.listeners.delete(onData)
    this.exitListeners.delete(onExit)
    if (this.listeners.size === 0) {
      this.attached = false
      this.detachedAt = Date.now()
    }
  }

  get busy(): boolean {
    return this.attached && this.state === 'running'
  }

  private replay(): string {
    return this.scrollback.slice(-REPLAY_LIMIT)
  }

  // ------------------------------------------------------------ 输入输出

  write(data: string): void {
    if (!this.proc || this.state !== 'running') return
    try {
      this.proc.write(data)
    } catch {
      /* 进程可能已退出 */
    }
  }

  resize(rows: number, cols: number): void {
    if (!this.proc) return
    try {
      // 注意：node-pty 的参数顺序是 (cols, rows)，与 winpty 的 (rows, cols) 相反
      this.proc.resize(Math.max(2, cols), Math.max(2, rows))
    } catch {
      /* 进程可能已退出 */
    }
  }

  recentText(lines: number): Record<string, unknown> {
    const text = stripAnsi(this.scrollback).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    return {
      lines: text.split('\n').slice(-lines),
      command: this.commandLine(),
      state: this.state,
      exit_code: this.exitCode,
    }
  }

  readAfter(offset: number): string {
    const start = Math.max(0, Math.min(offset, this.scrollback.length))
    return stripAnsi(this.scrollback.slice(start)).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  }

  get scrollbackSize(): number {
    return this.scrollback.length
  }

  private commandLine(): string {
    if (!this.scriptText) return ''
    return `PS ${this.cwd}> ${this.scriptText}`
  }

  toDict(): Record<string, unknown> {
    let cwdValue: string
    if (this.kind === 'ssh') {
      cwdValue = this.remoteDir
    } else if (!this.projectId) {
      // 独立终端不隶属项目，直接暴露绝对路径
      cwdValue = this.cwd
    } else {
      const root = projectPath(this.projectId)
      const relative = relativeTo(root, this.cwd)
      cwdValue = relative === '' ? '' : relative
    }

    return {
      id: this.id,
      project_id: this.projectId,
      kind: this.kind,
      title: this.title,
      cwd: cwdValue,
      ssh: this.sshTarget,
      state: this.state,
      exit_code: this.exitCode,
      created_at: this.createdAt,
      attached: this.attached,
      has_script: this.hasScript,
    }
  }
}

// ------------------------------------------------------------ 工具

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '').replace(CONTROL_RE, '')
}

export function killTree(pid: number | undefined): void {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(pid), '/f', '/t'], {
        windowsHide: true,
        stdio: 'ignore',
      })
    } else {
      process.kill(-pid, 'SIGKILL')
    }
  } catch {
    /* 进程可能已退出 */
  }
}

function shellCommand(scriptPath: string): string[] {
  const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/bash'
  if (!scriptPath) return [shell, '-NoLogo']
  return [shell, '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath]
}

/** 校验 cwd 在项目内。 */
export function resolveCwd(projectId: string, relative: string): string {
  const root = projectPath(projectId)
  const clean = (relative ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!clean) return root

  const segments = clean.split('/').filter(Boolean)
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new HttpError(400, '工作目录无效')
  }

  const target = path.resolve(root, clean)
  const rel = path.relative(root, target)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new HttpError(400, '工作目录无效')
  }
  if (!statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(404, '工作目录不存在')
  }
  return target
}

export { pty }
