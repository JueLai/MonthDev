import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { settings } from '../config.js'
import { HttpError } from './errors.js'

const execFileAsync = promisify(execFile)

export interface GitResult {
  stdout: string
  stderr: string
  code: number
  timedOut: boolean
}

/**
 * 统一的 git 调用入口。
 *
 * 两个必须保留的全局参数（与 Python 侧 _run 对齐）：
 *   core.quotePath=false —— 否则中文路径会被输出成 "\344\270\255" 转义形式
 *   http.sslBackend      —— Windows 下走 schannel，避免证书链问题
 */
export async function git(
  cwd: string,
  args: string[],
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {}
): Promise<GitResult> {
  const command = [
    '-c',
    `http.sslBackend=${settings.gitSslBackend}`,
    '-c',
    'core.quotePath=false',
    ...args,
  ]

  try {
    const { stdout, stderr } = await execFileAsync(settings.gitExecutable, command, {
      cwd,
      timeout: options.timeoutMs ?? 30_000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options.env },
      windowsHide: true,
      encoding: 'utf8',
    })
    return { stdout, stderr, code: 0, timedOut: false }
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & {
      stdout?: string
      stderr?: string
      code?: number | string
      killed?: boolean
    }
    if (failure.code === 'ENOENT') {
      throw new HttpError(
        500,
        `未找到 git 可执行文件：${settings.gitExecutable}，请检查 Env/git 或 .env 配置`
      )
    }
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? String(failure.message ?? failure),
      code: typeof failure.code === 'number' ? failure.code : 1,
      timedOut: Boolean(failure.killed),
    }
  }
}

/** 取默认分支名，失败时退回 main。 */
export async function defaultBranch(cwd: string): Promise<string> {
  const configured = await git(cwd, ['config', '--get', 'init.defaultBranch'], {
    timeoutMs: 10_000,
  })
  let branch = configured.stdout.trim()
  if (!branch) branch = 'main'

  const valid = await git(cwd, ['check-ref-format', '--branch', branch], { timeoutMs: 10_000 })
  return valid.code === 0 ? branch : 'main'
}
