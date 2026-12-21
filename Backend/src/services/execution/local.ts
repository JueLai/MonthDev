/** Windows / 本机执行实现：命令不经 PTY，直接捕获 stdout/stderr。 */

import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'

import { settings } from '../../config.js'
import { cleanupWorktree, commitWorktree, prepareWorktree } from '../agents/worktree.js'
import type { CommandResult, ProcessRunner, WorkspaceManager } from './base.js'

const IS_WINDOWS = process.platform === 'win32'

function limitOutput(text: string): string {
  const limit = Math.max(1000, settings.agentMaxOutput)
  if (text.length <= limit) return text
  const half = Math.floor(limit / 2)
  return `${text.slice(0, half)}\n...[输出过长已截断]...\n${text.slice(-half)}`
}

/** Windows PowerShell 5.1 前缀：统一输出为 UTF-8，并让文件读取类 cmdlet 默认按 UTF-8 解码 */
const PS_PREFIX = [
  "$ErrorActionPreference='Continue'",
  "$ProgressPreference='SilentlyContinue'",
  '$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8',
  "$PSDefaultParameterValues['Select-String:Encoding']='utf8'",
  "$PSDefaultParameterValues['Get-Content:Encoding']='utf8'",
].join('; ')

let gbkDecoder: TextDecoder | null = null

/**
 * 解码子进程输出：默认 UTF-8；整段出现替换字符说明是控制台代码页（GBK）字节，
 * 例如 Windows PowerShell 5.1 在解析失败时用 ANSI 写错误信息。
 */
function decodeOutput(buffer: Buffer): string {
  const utf8 = buffer.toString('utf8')
  if (!utf8.includes('\ufffd')) return utf8
  try {
    gbkDecoder ??= new TextDecoder('gbk')
    return gbkDecoder.decode(buffer)
  } catch {
    return utf8
  }
}

/** 流式回调按块解码，单块解不出时按 GBK 再解一次，避免终端实时输出乱码 */
function decodeChunk(chunk: Buffer): string {
  const text = chunk.toString('utf8')
  if (!text.includes('\ufffd')) return text
  return decodeOutput(chunk)
}

let shellCache: string | null | undefined

function powershellPath(): string | null {
  if (shellCache !== undefined) return shellCache
  for (const candidate of ['powershell.exe', 'pwsh.exe']) {
    try {
      const output = execFileSync('where.exe', [candidate], {
        encoding: 'utf8',
        windowsHide: true,
      })
      const first = output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean)
      if (first) {
        shellCache = first
        return first
      }
    } catch {
      // 该 shell 不存在，继续尝试下一个
    }
  }
  shellCache = null
  return null
}

function argvOf(command: string): string[] {
  if (IS_WINDOWS) {
    const shell = powershellPath()
    if (shell) {
      return [shell, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `${PS_PREFIX}; ${command}`]
    }
    return [process.env.COMSPEC ?? 'cmd.exe', '/d', '/s', '/c', command]
  }
  return ['/bin/bash', '-lc', command]
}

function killProcessTree(pid: number | undefined): void {
  if (!pid) return
  try {
    if (IS_WINDOWS) {
      spawnSync('taskkill', ['/pid', String(pid), '/f', '/t'], {
        windowsHide: true,
        stdio: 'ignore',
      })
    } else {
      process.kill(pid, 'SIGKILL')
    }
  } catch {
    // 进程可能已退出
  }
}

export class LocalProcessRunner implements ProcessRunner {
  describe(): Record<string, string> {
    if (IS_WINDOWS) {
      return { os: 'windows', shell: powershellPath() ? 'powershell' : 'cmd' }
    }
    return { os: 'linux', shell: 'bash' }
  }

  run(
    command: string,
    cwd: string,
    timeout?: number | null,
    signal?: AbortSignal,
    onData?: (chunk: string, stream: 'stdout' | 'stderr') => void
  ): Promise<CommandResult> {
    const started = performance.now()
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
      return Promise.resolve({
        command,
        cwd,
        exit_code: null,
        stdout: '',
        stderr: `工作目录不存在：${cwd}`,
        duration_ms: 0,
        timed_out: false,
      })
    }

    const timeoutSeconds = timeout || settings.agentCommandTimeout
    const argv = argvOf(command)

    return new Promise((resolve) => {
      const stdoutChunks: Buffer[] = []
      const stderrChunks: Buffer[] = []
      let timedOut = false
      let aborted = false
      let settled = false
      let onAbort: (() => void) | null = null

      const child = spawn(argv[0] as string, argv.slice(1), {
        cwd,
        windowsHide: true,
      })

      onAbort = (): void => {
        if (settled || aborted) return
        aborted = true
        killProcessTree(child.pid)
      }
      if (signal?.aborted) onAbort()
      else signal?.addEventListener('abort', onAbort, { once: true })

      const pushData = (text: string, stream: 'stdout' | 'stderr'): void => {
        if (!onData || !text) return
        try {
          onData(text, stream)
        } catch {
          // 展示侧异常不影响命令执行
        }
      }

      const finish = (result: CommandResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)
        resolve(result)
      }

      const timer = setTimeout(() => {
        timedOut = true
        killProcessTree(child.pid)
      }, timeoutSeconds * 1000)

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutChunks.push(chunk)
        pushData(decodeChunk(chunk), 'stdout')
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        stderrChunks.push(chunk)
        pushData(decodeChunk(chunk), 'stderr')
      })
      child.on('error', (error: Error) => {
        finish({
          command,
          cwd,
          exit_code: null,
          stdout: '',
          stderr: `命令启动失败：${error.message}`,
          duration_ms: Math.trunc(performance.now() - started),
          timed_out: false,
        })
      })
      child.on('close', (code) => {
        const elapsed = Math.trunc(performance.now() - started)
        const stdout = decodeOutput(Buffer.concat(stdoutChunks))
        const stderr = decodeOutput(Buffer.concat(stderrChunks))
        if (aborted) {
          finish({
            command,
            cwd,
            exit_code: null,
            stdout: limitOutput(stdout),
            stderr: limitOutput(`${stderr}\n命令已停止`.trim()),
            duration_ms: elapsed,
            timed_out: false,
          })
          return
        }
        if (timedOut) {
          finish({
            command,
            cwd,
            exit_code: null,
            stdout: limitOutput(stdout),
            stderr: limitOutput(`${stderr}\n命令执行超时（${timeoutSeconds}s）`.trim()),
            duration_ms: elapsed,
            timed_out: true,
          })
          return
        }
        finish({
          command,
          cwd,
          exit_code: code,
          stdout: limitOutput(stdout),
          stderr: limitOutput(stderr),
          duration_ms: elapsed,
          timed_out: false,
        })
      })
    })
  }
}

export class LocalWorkspaceManager implements WorkspaceManager {
  /** 每次运行在独立 git worktree + 分支中执行，不干扰项目当前工作区。 */
  prepare(projectId: string, runId: string, root: string): string {
    return prepareWorktree(projectId, runId, root)
  }

  finalize(
    _projectId: string,
    _runId: string,
    _root: string,
    workspace: string,
    message: string
  ): { committed: boolean; files: string[] } {
    return commitWorktree(workspace, message)
  }

  cleanup(projectId: string, runId: string, root: string, _workspace: string): void {
    cleanupWorktree(root, projectId, runId)
  }
}
