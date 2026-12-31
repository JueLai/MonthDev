import { randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

import { HttpError } from '../../lib/errors.js'
import { relativeTo } from '../../lib/paths.js'
import { projectPath } from '../projects.js'

const require = createRequire(import.meta.url)
const pty = require('node-pty') as typeof import('node-pty')

export const MAX_SCROLLBACK = 256 * 1024
/**
 * 回放上限等于滚动缓冲上限：重新连接的终端（切换页面、组件重建、断线重连）
 * 要把还留着的历史全部拿回来，而不是只看到最后一小段
 */
export const REPLAY_LIMIT = MAX_SCROLLBACK
export const MAX_TAIL_LINES = 500
export const MAX_SESSIONS_PER_PROJECT = 8
export const IDLE_TIMEOUT = 30 * 60 * 1000
export const EXITED_RETENTION = 5 * 60 * 1000
/** 已退出的 Agent 终端保留 30 分钟供查看输出，超时后自动回收 */
export const AGENT_EXITED_RETENTION = 30 * 60 * 1000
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
  /** command 为只读条目：不挂 PTY，仅把一次性命令的输出写进滚动缓冲 */
  kind?: 'local' | 'ssh' | 'command'
  remoteDir?: string
  sshArgs?: string[]
  sshTarget?: SshTarget | null
  sshPassword?: string
  scriptPath?: string
  scriptText?: string
  owner?: 'user' | 'agent'
  agentSessionId?: string
}

export type SessionListener = (chunk: string) => void
export type SessionExitListener = (code: number | null) => void
export type SessionBusyListener = (busy: boolean) => void

export class TerminalSession {
  readonly id: string
  readonly projectId: string
  readonly cwd: string
  readonly kind: 'local' | 'ssh' | 'command'
  readonly title: string
  readonly remoteDir: string
  readonly sshTarget: SshTarget | null
  readonly sshPassword: string
  readonly scriptPath: string
  readonly scriptText: string
  readonly hasScript: boolean
  readonly createdAt: number
  readonly owner: 'user' | 'agent'
  readonly agentSessionId: string

  state: 'running' | 'exited' = 'running'
  exitCode: number | null = null
  attached = false
  detachedAt = 0
  agentBusy = false
  /** 用户是否在这个终端里亲自输入过：接管过的终端不由轮次收尾自动关闭 */
  touchedByUser = false

  private readonly sshArgs: string[]
  private proc: ReturnType<typeof pty.spawn> | null = null
  private scrollback = ''
  /** 自会话开始以来写入过的字符总数：滚出缓冲的旧输出也算，输出标记据此保持有效 */
  private totalWritten = 0
  private listeners = new Set<SessionListener>()
  private exitListeners = new Set<SessionExitListener>()
  private busyListeners = new Set<SessionBusyListener>()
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
    this.owner = options.owner ?? 'user'
    this.agentSessionId = options.agentSessionId ?? ''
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
    this.totalWritten += chunk.length
    const overflow = this.scrollback.length - MAX_SCROLLBACK
    if (overflow > 0) {
      // 裁掉旧输出时不能把转义序列截成两半，否则回放会从半个序列开始
      this.scrollback = this.scrollback.slice(safeSliceStart(this.scrollback, overflow))
    }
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
      this.afterKill(proc)
    }
    this.clearListeners()
  }

  /**
   * 退出时的异步终止：杀进程树改成异步子进程，不阻塞事件循环。
   * 服务关闭（自举重启）时用这个，避免 taskkill 卡住时连退出兜底定时器都无法执行。
   */
  async terminateAsync(): Promise<void> {
    const proc = this.proc
    if (proc) {
      await killTreeAsync(proc.pid)
      this.afterKill(proc)
    }
    this.clearListeners()
  }

  private afterKill(proc: import('node-pty').IPty): void {
    try {
      proc.kill()
    } catch {
      /* 已退出 */
    }
    this.proc = null
  }

  private clearListeners(): void {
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

  /** 订阅 AI 占用状态变化，用于通知已连接的终端界面锁定或解锁输入。 */
  subscribeBusy(listener: SessionBusyListener): () => void {
    this.busyListeners.add(listener)
    return () => {
      this.busyListeners.delete(listener)
    }
  }

  setAgentBusy(busy: boolean): void {
    if (this.agentBusy === busy) return
    this.agentBusy = busy
    for (const listener of this.busyListeners) {
      try {
        listener(busy)
      } catch {
        /* 单个订阅者异常不影响其他窗口 */
      }
    }
  }

  get busy(): boolean {
    return this.attached && this.state === 'running'
  }

  // ------------------------------------------------------------ 只读命令会话

  /** 只读命令会话：追加输出片段（命令回显或进程输出），并推给已连接的终端界面。 */
  appendOutput(text: string): void {
    if (!text) return
    this.pushScrollback(text)
    for (const listener of this.listeners) {
      try {
        listener(text)
      } catch {
        /* 单个订阅者异常不影响其他窗口 */
      }
    }
  }

  /** 只读命令会话：标记命令结束并记录退出码。 */
  finishCommand(exitCode: number | null): void {
    if (this.state === 'exited') return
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
  }

  private replay(): string {
    const desired = this.scrollback.length - REPLAY_LIMIT
    return this.scrollback.slice(safeSliceStart(this.scrollback, desired))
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

  /** 用户在终端里手动输入：先标记为已接管，再写入。 */
  writeUser(data: string): void {
    this.touchedByUser = true
    this.write(data)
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
    // offset 是「自会话开始以来写入的字符数」里的绝对位置，
    // 滚动缓冲裁掉旧输出后要换算回当前缓冲的下标，否则标记会指向错误的内容
    const base = this.totalWritten - this.scrollback.length
    const start = Math.max(0, Math.min(offset - base, this.scrollback.length))
    return stripAnsi(this.scrollback.slice(start)).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  }

  /** 自会话开始以来写入的字符总数（单调递增，不会因裁剪而回退）。 */
  get scrollbackSize(): number {
    return this.totalWritten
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
      owner: this.owner,
      agent_session_id: this.agentSessionId,
      title: this.title,
      cwd: cwdValue,
      ssh: this.sshTarget,
      state: this.state,
      exit_code: this.exitCode,
      created_at: this.createdAt,
      attached: this.attached,
      agent_busy: this.agentBusy,
      has_script: this.hasScript,
    }
  }
}

// ------------------------------------------------------------ 工具

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '').replace(CONTROL_RE, '')
}

/** 开头的完整转义序列（用于判断切入位置是否落在某个序列中间）。 */
const ANSI_HEAD_RE = /^\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*?(?:\x07|\x1B\\)|[@-Z\\-_])/

/**
 * 计算安全的切入位置：不能落在转义序列中间。
 * 从半个 CSI / OSC 开始回放时，新终端会把后面的输出当成序列参数吞掉，
 * 表现就是「历史突然没了」。
 */
export function safeSliceStart(text: string, desired: number): number {
  if (desired <= 0) return 0
  const limit = Math.min(desired, text.length)
  const esc = text.lastIndexOf('\x1b', limit - 1)
  if (esc === -1) return limit
  // 只看 ESC 后面的一小段：序列都很短，超长说明不是合法序列
  const head = text.slice(esc, Math.min(text.length, esc + 8192))
  const match = ANSI_HEAD_RE.exec(head)
  if (!match) return limit
  const end = esc + match[0].length
  return end > limit ? Math.min(end, text.length) : limit
}

export function killTree(pid: number | undefined): void {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      // 加超时：taskkill 在少数情况下会卡很久，不能让它长期阻塞事件循环
      spawnSync('taskkill', ['/pid', String(pid), '/f', '/t'], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 5_000,
      })
    } else {
      process.kill(-pid, 'SIGKILL')
    }
  } catch {
    /* 进程可能已退出 */
  }
}

/** killTree 的异步版本：退出时批量清理会话用，不阻塞事件循环，超时就直接放弃等待。 */
export function killTreeAsync(pid: number | undefined): Promise<void> {
  if (!pid) return Promise.resolve()
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      /* 进程可能已退出 */
    }
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    try {
      const child = spawn('taskkill', ['/pid', String(pid), '/f', '/t'], {
        windowsHide: true,
        stdio: 'ignore',
      })
      child.once('exit', finish)
      child.once('error', finish)
    } catch {
      finish()
    }
    const timer = setTimeout(finish, 3_000)
    timer.unref?.()
  })
}

function shellCommand(scriptPath: string): string[] {
  const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/bash'
  if (!scriptPath) return [shell, '-NoLogo']
  return [shell, '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath]
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export interface SessionCommandResult {
  output: string
  state: 'running' | 'exited'
  exitCode: number | null
  /** 输出静默后仍未回到 Shell 提示符，说明进程停在交互提示上等待输入 */
  awaitingInput: boolean
  /** 等待超过 waitSeconds 仍未静默，命令可能仍在输出 */
  timedOut: boolean
  /** 等待超过 maxWaitSeconds 仍未结束，已向 PTY 写 Ctrl+C 打断 */
  interrupted: boolean
}

/** 常见交互按键到终端实际写入字符的映射 */
const KEY_SEQUENCES: Record<string, string> = {
  enter: '\r',
  return: '\r',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  space: ' ',
  tab: '\t',
  escape: '\x1b',
  esc: '\x1b',
  backspace: '\x7f',
  'ctrl+c': '\x03',
  'ctrl-c': '\x03',
  ctrlc: '\x03',
}

/** 将按键名或文本片段转换为写入 PTY 的字符串，按键按顺序拼接。 */
export function resolveInputKeys(keys: string[]): string {
  return keys
    .map((key) => {
      const name = key.trim().toLowerCase()
      if (Object.prototype.hasOwnProperty.call(KEY_SEQUENCES, name)) {
        return KEY_SEQUENCES[name] as string
      }
      return key
    })
    .join('')
}

/** 判断终端末尾画面是否已回到 Shell 提示符。 */
function endsWithShellPrompt(session: TerminalSession): boolean {
  const recent = session.recentText(40)
  const lines = Array.isArray(recent.lines) ? (recent.lines as string[]) : []
  // PowerShell 提示符较长时会折行，合并末尾几行再匹配
  const tail = lines.slice(-5).join(' ')
  if (/PS\s+[A-Za-z]:\\[^>]*>\s*$/.test(tail)) return true
  if (/[A-Za-z]:\\[^>]*>\s*$/.test(tail)) return true
  if (/[\w.-]+@[\w.-]+:[^$#]*[$#]\s*$/.test(tail)) return true
  if (/(?:^|\s)(?:bash|sh|zsh)[-\w.]*[$#]\s*$/.test(tail)) return true
  return false
}

/** 进程是否停在交互提示上，等待输入（而非已回到 Shell 提示符）。 */
export function isAwaitingInput(session: TerminalSession): boolean {
  if (session.state !== 'running') return false
  const recent = session.recentText(40)
  const lines = Array.isArray(recent.lines) ? (recent.lines as string[]) : []
  const last = [...lines].reverse().find((line) => line.trim() !== '')
  if (!last) return false
  return !endsWithShellPrompt(session)
}

/**
 * 每条 Agent 命令的起点：Wait 窗口只有 waitSeconds（≤30s），模型可能反复轮询，
 * 所以跨多次调用记一个起点，到 maxWaitSeconds 就写 Ctrl+C 收场，而不是一直等下去。
 */
const pendingCommands = new WeakMap<TerminalSession, number>()

/** 向 PTY 写 Ctrl+C：只打断前台进程，Shell 本身保留。 */
export function interrupt(session: TerminalSession): void {
  session.write('\x03')
}

/** 记下命令起点：上一条命令还挂在终端里就沿用它的起点，否则从现在开始计时。 */
function beginCommand(session: TerminalSession): number {
  const previous = pendingCommands.get(session)
  const startedAt = previous !== undefined && isAwaitingInput(session) ? previous : Date.now()
  pendingCommands.set(session, startedAt)
  return startedAt
}

/** 响应窗口：不超过 waitSeconds，也不超过命令最长等待的剩余时间。 */
function waitBudget(waitSeconds: number, startedAt: number, maxWaitSeconds?: number): number {
  const window = Math.max(1, Number(waitSeconds) || 3)
  const limit = Number(maxWaitSeconds ?? 0)
  if (limit <= 0) return window
  const remaining = Math.ceil((startedAt + limit * 1000 - Date.now()) / 1000)
  return Math.max(1, Math.min(window, remaining))
}

/** 静默等待终端输出：持续有新输出则继续等，静默约 800ms 或超时后返回。 */
async function waitForOutput(
  session: TerminalSession,
  marker: number,
  waitSeconds: number,
  signal?: AbortSignal
): Promise<{ quiet: boolean }> {
  const timeout = Math.max(1, Math.min(Number(waitSeconds) || 3, 30))
  const started = Date.now()
  const deadline = started + timeout * 1000
  let lastSize = marker
  let quietSince: number | null = null

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      // 「停止」= 中断等待 + 向 PTY 写 Ctrl+C，否则命令会继续在终端里跑
      interrupt(session)
      pendingCommands.delete(session)
      throw new HttpError(409, '命令已停止')
    }
    await sleep(200)
    const size = session.scrollbackSize
    if (size !== lastSize) {
      lastSize = size
      quietSince = null
      continue
    }
    if (quietSince === null) quietSince = Date.now()
    else if (Date.now() - quietSince >= 800 && Date.now() - started >= 800) {
      return { quiet: true }
    }
  }
  return { quiet: false }
}

function buildResult(
  session: TerminalSession,
  marker: number,
  quiet: boolean,
  interrupted = false
): SessionCommandResult {
  return {
    output: session.readAfter(marker).replace(/^\n+|\n+$/g, ''),
    state: session.state,
    exitCode: session.exitCode,
    // 超时说明命令仍在持续输出，不认为停在交互提示
    awaitingInput: quiet && isAwaitingInput(session),
    timedOut: !quiet,
    interrupted,
  }
}

/**
 * 等一次响应窗口并收尾：「静默」不等于命令结束（`Start-Sleep`、编译这类命令全程无输出），
 * 只有 Shell 回到提示符才算完。在最长等待内会继续下一轮窗口，直到回到提示符或到点 Ctrl+C。
 */
async function settleCommand(
  session: TerminalSession,
  marker: number,
  waitSeconds: number,
  startedAt: number,
  options: { signal?: AbortSignal; maxWaitSeconds?: number }
): Promise<SessionCommandResult> {
  const limit = Number(options.maxWaitSeconds ?? 0)
  while (true) {
    const { quiet } = await waitForOutput(
      session,
      marker,
      waitBudget(waitSeconds, startedAt, options.maxWaitSeconds),
      options.signal
    )
    if (quiet) {
      const stillRunning = isAwaitingInput(session)
      // 回到提示符说明命令结束了；没配最长等待时沿用旧行为，静默即返回
      if (!stillRunning || limit <= 0) {
        if (!stillRunning) pendingCommands.delete(session)
        return buildResult(session, marker, true)
      }
      // 静默但命令还在跑：没到最长等待就再等一轮窗口
    }
    if (limit > 0 && Date.now() - startedAt >= limit * 1000) {
      pendingCommands.delete(session)
      interrupt(session)
      return buildResult(session, marker, false, true)
    }
    // 窗口结束但未到最长等待：先把控制权交回去，下次轮询沿用同一个起点继续算
    if (!quiet) return buildResult(session, marker, false)
  }
}

/** 向 PTY 会话写入一条命令，并等待输出静默或超时后返回新增输出。 */
export async function runSessionCommand(
  session: TerminalSession,
  command: string,
  waitSeconds: number,
  options: { signal?: AbortSignal; lock?: boolean; maxWaitSeconds?: number } = {}
): Promise<SessionCommandResult> {
  const text = (command ?? '').trim()
  if (!text) throw new HttpError(400, '命令不能为空')
  if (session.state !== 'running') throw new HttpError(409, '终端会话已结束，无法执行命令')
  // 已经按了停止：不能再往 PTY 写新命令，否则就是「停了之后又跑起来」
  if (options.signal?.aborted) throw new HttpError(409, '命令已停止')

  const marker = session.scrollbackSize
  const lock = options.lock ?? true
  if (lock) session.setAgentBusy(true)
  const startedAt = beginCommand(session)

  try {
    session.write(`${text}\r`)
    return await settleCommand(session, marker, waitSeconds, startedAt, options)
  } finally {
    if (lock) session.setAgentBusy(false)
  }
}

/** 向停在交互提示上的 PTY 会话发送按键或文本，等待下一步输出。 */
export async function sendSessionInput(
  session: TerminalSession,
  keys: string[],
  waitSeconds: number,
  options: { signal?: AbortSignal; lock?: boolean; maxWaitSeconds?: number } = {}
): Promise<SessionCommandResult> {
  if (session.state !== 'running') throw new HttpError(409, '终端会话已结束，无法输入')
  const data = resolveInputKeys(keys)
  if (!data) throw new HttpError(400, 'keys 不能为空')
  if (options.signal?.aborted) throw new HttpError(409, '命令已停止')

  const marker = session.scrollbackSize
  const lock = options.lock ?? true
  if (lock) session.setAgentBusy(true)
  const startedAt = beginCommand(session)

  try {
    session.write(data)
    return await settleCommand(session, marker, waitSeconds, startedAt, options)
  } finally {
    if (lock) session.setAgentBusy(false)
  }
}

/** 校验 cwd 在项目内；允许空值、"." 与 "./" 表示项目根目录。 */
export function resolveCwd(projectId: string, relative: string): string {
  const root = projectPath(projectId)
  const clean = (relative ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (/^[A-Za-z]:/.test(clean)) throw new HttpError(400, '工作目录无效')

  const segments = clean.split('/').filter((segment) => segment && segment !== '.')
  if (segments.some((segment) => segment === '..')) {
    throw new HttpError(400, '工作目录无效')
  }
  if (segments.length === 0) return root

  const target = path.resolve(root, ...segments)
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
