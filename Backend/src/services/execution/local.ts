/** Windows / 本机执行实现：命令不经 PTY，直接捕获 stdout/stderr。 */

import { execFileSync, spawn } from 'node:child_process'
import { statSync } from 'node:fs'

import { settings } from '../../config.js'
import type { CommandResult, ProcessRunner, WorkspaceManager } from './base.js'

const IS_WINDOWS = process.platform === 'win32'

function limitOutput(text: string): string {
  const limit = Math.max(1000, settings.agentMaxOutput)
  if (text.length <= limit) return text
  const half = Math.floor(limit / 2)
  return `${text.slice(0, half)}\n...[输出过长已截断]...\n${text.slice(-half)}`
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
      const prefix = '$OutputEncoding=[Console]::OutputEncoding=[Text.Encoding]::UTF8; '
      return [shell, '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', prefix + command]
    }
    return [process.env.COMSPEC ?? 'cmd.exe', '/d', '/s', '/c', command]
  }
  return ['/bin/bash', '-lc', command]
}

export class LocalProcessRunner implements ProcessRunner {
  describe(): Record<string, string> {
    if (IS_WINDOWS) {
      return { os: 'windows', shell: powershellPath() ? 'powershell' : 'cmd' }
    }
    return { os: 'linux', shell: 'bash' }
  }

  run(command: string, cwd: string, timeout?: number | null): Promise<CommandResult> {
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
      let stdout = ''
      let stderr = ''
      let timedOut = false
      let settled = false

      const child = spawn(argv[0] as string, argv.slice(1), {
        cwd,
        windowsHide: true,
      })

      const finish = (result: CommandResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      }

      const timer = setTimeout(() => {
        timedOut = true
        child.kill()
      }, timeoutSeconds * 1000)

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8')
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
  /** 个人版直接使用项目根目录。 */
  prepare(_projectId: string, _runId: string, root: string): string {
    return root
  }

  cleanup(_projectId: string, _runId: string, _workspace: string): void {
    // 本地执行不做清理
  }
}
