/**
 * 自举校验：对 MonthDev 自身仓库做「静态 + 运行时」验证，不触碰正在运行的主实例。
 *
 * 1. 后端 typecheck
 * 2. 后端隔离构建到 Backend/.selfcheck-dist（不覆盖正在运行的 dist）
 * 3. 用临时数据目录和随机端口启动改后的后端，探活并请求基础接口冒烟
 * 4. 前端构建（vue-tsc + vite build）
 *
 * scope 为 typecheck 时只跑两端类型检查（不构建产物、不启影子实例），用于快速回归。
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { summarizeOutput } from '../lib/output.js'
import { createExecution } from './execution/index.js'

const OUTPUT_LIMIT = 4000
const TYPE_CHECK_TIMEOUT = 180
const BUILD_TIMEOUT = 180
const FRONTEND_BUILD_TIMEOUT = 300
const PROBE_TIMEOUT = 90
const READY_TIMEOUT_MS = 35_000

export type SelfCheckScope = 'all' | 'backend' | 'frontend' | 'typecheck'

export interface SelfCheckStep {
  name: string
  dir: string
  command: string
  ok: boolean
  exit_code: number | null
  timed_out: boolean
  duration_ms: number
  output: string
}

export interface SelfCheckResult {
  passed: boolean
  steps: SelfCheckStep[]
}

interface SmokeCheck {
  name: string
  path: string
  validate: (value: unknown) => string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function tail(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= OUTPUT_LIMIT) return trimmed
  return `...[输出过长已截断]...\n${trimmed.slice(-OUTPUT_LIMIT)}`
}

/** 成功的步骤只保留尾部几行：构建日志（如 vite 的 chunk 列表）会淡化关键结论 */
function keepTailLines(text: string, ok: boolean): string {
  if (!ok) return tail(text)
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length <= 8) return tail(text)
  return tail(lines.slice(-8).join('\n'))
}

function relativeDir(root: string, dir: string): string {
  const relative = path.relative(root, dir).replace(/\\/g, '/')
  return relative || '.'
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => {
        if (port) resolve(port)
        else reject(new Error('无法分配本地端口'))
      })
    })
  })
}

function killTree(pid: number | undefined): void {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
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

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    child.once('exit', finish)
    try {
      child.kill()
    } catch {
      finish()
    }
    const timer = setTimeout(() => {
      if (!settled) killTree(child.pid)
      finish()
    }, 2000)
    timer.unref()
  })
}

async function runStep(
  runner: ReturnType<typeof createExecution>['runner'],
  root: string,
  dir: string,
  name: string,
  command: string,
  timeout: number,
  signal?: AbortSignal
): Promise<SelfCheckStep> {
  const started = performance.now()
  const result = await runner.run(command, dir, timeout, signal)
  const ok = result.exit_code === 0 && !result.timed_out && !signal?.aborted
  return {
    name,
    dir: relativeDir(root, dir),
    command,
    ok,
    exit_code: result.exit_code,
    timed_out: result.timed_out,
    duration_ms: Math.trunc(performance.now() - started),
    output: keepTailLines(summarizeOutput(result.stdout, result.stderr).excerpt, ok),
  }
}

async function fetchJson(
  url: string,
  validate: (value: unknown) => string | null
): Promise<{ ok: boolean; detail: string }> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
    const text = await response.text()
    if (response.status !== 200) {
      return { ok: false, detail: `HTTP ${response.status}：${text.slice(0, 200)}` }
    }
    let value: unknown = null
    try {
      value = JSON.parse(text)
    } catch {
      return { ok: false, detail: `响应不是 JSON：${text.slice(0, 200)}` }
    }
    const problem = validate(value)
    return problem ? { ok: false, detail: problem } : { ok: true, detail: 'HTTP 200' }
  } catch (error) {
    const err = error as Error & { cause?: { code?: string; message?: string } }
    let detail: string
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      detail = '请求超时（5s）'
    } else if (err.name === 'TypeError') {
      const code = err.cause?.code ?? err.cause?.message
      detail = code ? `网络错误：${code}` : `网络错误：${err.message}`
    } else {
      detail = `请求异常：${err.message}`
    }
    console.warn(`[selfcheck] 冒烟请求失败：${url}：${detail}`)
    return { ok: false, detail }
  }
}

async function waitHealthy(
  base: string,
  hasExited: () => boolean,
  signal?: AbortSignal
): Promise<{ ok: boolean; timedOut: boolean; reason: string }> {
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (signal?.aborted) return { ok: false, timedOut: false, reason: '已取消' }
    if (hasExited()) return { ok: false, timedOut: false, reason: '影子实例提前退出' }
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) })
      if (response.ok) {
        await response.text().catch(() => '')
        return { ok: true, timedOut: false, reason: '' }
      }
    } catch {
      // 尚未监听或正在初始化，继续等待
    }
    await sleep(300)
  }
  return { ok: false, timedOut: true, reason: `等待 /api/health 就绪超时（${READY_TIMEOUT_MS / 1000}s）` }
}

const SMOKE_CHECKS: SmokeCheck[] = [
  {
    name: '健康检查',
    path: '/api/health',
    validate: (value) =>
      isRecord(value) && value.status === 'ok' ? null : '响应缺少 status=ok',
  },
  {
    name: '项目列表（含内置自身项目）',
    path: '/api/projects',
    validate: (value) =>
      Array.isArray(value) &&
      value.some(
        (item) => isRecord(item) && isRecord(item.source) && item.source.type === 'self'
      )
        ? null
        : '项目列表中没有内置自身项目（source.type=self）',
  },
  {
    name: 'Agent 列表',
    path: '/api/agents',
    validate: (value) => (Array.isArray(value) ? null : '响应不是数组'),
  },
]

/** 单个探针脚本：项目内的相对路径，退出码非 0 即失败。 */
function runProbeCheck(
  root: string,
  backendDir: string,
  distDir: string,
  base: string,
  rawPath: string,
  signal?: AbortSignal
): Promise<SelfCheckStep> {
  const started = performance.now()
  const relative = String(rawPath ?? '').trim().replace(/\\/g, '/')
  const name = `backend.check:${relative || '(空)'}`
  const command = `node ${relative || '(空)'}`
  const failed = (message: string): SelfCheckStep => ({
    name,
    dir: relativeDir(root, backendDir),
    command,
    ok: false,
    exit_code: null,
    timed_out: false,
    duration_ms: Math.trunc(performance.now() - started),
    output: message,
  })

  if (!relative || relative.startsWith('/') || relative.includes('..')) {
    return Promise.resolve(failed('探针脚本必须是项目内的相对路径'))
  }
  const file = path.join(root, relative)
  if (!existsSync(file)) return Promise.resolve(failed(`探针脚本不存在：${relative}`))

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    MD_BASE_URL: base,
    MD_PROJECT_ROOT: root,
    MD_BACKEND_DIR: backendDir,
    MD_DIST_DIR: distDir,
  }

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], {
      cwd: root,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const chunks: string[] = []
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')))
    let timedOut = false
    const finish = (code: number | null, note = ''): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      const ok = code === 0 && !timedOut
      const output = keepTailLines(`${chunks.join('')}${note}`, ok)
      resolve({
        name,
        dir: relativeDir(root, backendDir),
        command,
        ok,
        exit_code: timedOut ? null : code,
        timed_out: timedOut,
        duration_ms: Math.trunc(performance.now() - started),
        output,
      })
    }
    const onAbort = (): void => {
      killTree(child.pid)
    }
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child.pid)
    }, PROBE_TIMEOUT * 1000)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('exit', (code) => finish(code))
    child.on('error', (error) => finish(null, `\n启动探针失败：${error.message}`))
  })
}

/** 在临时数据目录 + 随机端口启动改后的后端并做接口冒烟，健康后额外跑探针脚本。 */
async function runShadowSmoke(
  root: string,
  backendDir: string,
  distDir: string,
  signal?: AbortSignal,
  checks: string[] = []
): Promise<{ step: SelfCheckStep; probes: SelfCheckStep[] }> {
  const started = performance.now()
  const command = 'node .selfcheck-dist/index.js（临时数据目录 + 随机端口的影子实例）'
  const lines: string[] = []
  const logs: string[] = []
  const probes: SelfCheckStep[] = []
  let tempRoot = ''
  let child: ChildProcess | null = null
  let exitCode: number | null = null
  let exited = false
  let ok = false
  let timedOut = false

  const appendLog = (text: string): void => {
    logs.push(text)
    if (logs.length > 400) logs.splice(0, logs.length - 400)
  }

  try {
    if (signal?.aborted) {
      lines.push('[失败] 已取消')
    } else {
      const port = await freePort()
      tempRoot = await mkdtemp(path.join(os.tmpdir(), 'monthdev-selfcheck-'))
      const dataDir = path.join(tempRoot, 'data')
      const workspaceDir = path.join(tempRoot, 'workspace')
      await mkdir(dataDir, { recursive: true })
      await mkdir(workspaceDir, { recursive: true })

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATA_DIR: dataDir,
        // 影子实例的日志写到临时目录，避免混进真实实例的 Backend/logs
        LOG_DIR: path.join(tempRoot, 'logs'),
        WORKSPACE_ROOT: workspaceDir,
        DATABASE_URL: '',
        MONTHDEV_SELF_DEV: '',
        MONTHDEV_ENV_FILE: '',
      }
      child = spawn(process.execPath, [path.join(distDir, 'index.js')], {
        cwd: backendDir,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      child.stdout?.on('data', (chunk: Buffer) => appendLog(chunk.toString('utf8')))
      child.stderr?.on('data', (chunk: Buffer) => appendLog(chunk.toString('utf8')))
      child.on('exit', (code) => {
        exitCode = code
        exited = true
      })
      child.on('error', (error) => {
        appendLog(`启动影子实例失败：${error.message}`)
        exited = true
      })

      const base = `http://127.0.0.1:${port}`
      const ready = await waitHealthy(base, () => exited, signal)
      if (!ready.ok) {
        timedOut = ready.timedOut
        lines.push(`[失败] 影子实例未就绪：${ready.reason}`)
      } else {
        lines.push(`[通过] 影子实例已就绪：${base}`)
        let allOk = true
        for (const check of SMOKE_CHECKS) {
          if (signal?.aborted) {
            allOk = false
            lines.push(`[失败] ${check.name} · 已取消`)
            break
          }
          const result = await fetchJson(`${base}${check.path}`, check.validate)
          if (!result.ok) allOk = false
          lines.push(`[${result.ok ? '通过' : '失败'}] ${check.name} · ${check.path} → ${result.detail}`)
        }
        // 接口冒烟通过后，在同一个影子实例上跑附加探针脚本
        if (allOk && checks.length) {
          for (const item of checks) {
            if (signal?.aborted) break
            const probe = await runProbeCheck(root, backendDir, distDir, base, item, signal)
            probes.push(probe)
            lines.push(
              `[${probe.ok ? '通过' : '失败'}] ${probe.name}${probe.timed_out ? ' · 超时' : ''}`
            )
          }
        }
        ok = allOk
      }
    }
  } catch (error) {
    lines.push(`[失败] 影子实例冒烟异常：${(error as Error).message}`)
  } finally {
    if (child) await stopChild(child)
    if (tempRoot) {
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    }
  }

  if (!ok && logs.length > 0) {
    lines.push('--- 影子实例日志 ---', tail(logs.join('')))
  }

  return {
    step: {
      name: 'backend.smoke',
      dir: relativeDir(root, backendDir),
      command,
      ok,
      exit_code: ok ? 0 : exitCode,
      timed_out: timedOut,
      duration_ms: Math.trunc(performance.now() - started),
      output: tail(lines.join('\n')),
    },
    probes,
  }
}

export async function runSelfCheck(
  root: string,
  options: { scope?: SelfCheckScope; signal?: AbortSignal; checks?: string[] } = {}
): Promise<SelfCheckResult> {
  const scope = options.scope ?? 'all'
  const signal = options.signal
  const checks = (options.checks ?? []).map((item) => String(item ?? '').trim()).filter(Boolean).slice(0, 8)
  const repositoryRoot = path.resolve(root)
  const backendDir = path.join(repositoryRoot, 'Backend')
  const frontendDir = path.join(repositoryRoot, 'MonthDev')
  const distDir = path.join(backendDir, '.selfcheck-dist')
  const { runner } = createExecution()
  const steps: SelfCheckStep[] = []
  // typecheck 只是类型检查快速通道：不构建产物、不启动影子实例
  const typecheckOnly = scope === 'typecheck'
  const checkBackend = scope !== 'frontend' && existsSync(backendDir)

  try {
    if (checkBackend) {
      const typecheck = await runStep(
        runner,
        repositoryRoot,
        backendDir,
        'backend.typecheck',
        'node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit',
        TYPE_CHECK_TIMEOUT,
        signal
      )
      steps.push(typecheck)

      if (!typecheckOnly && typecheck.ok && !signal?.aborted) {
        await rm(distDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        const build = await runStep(
          runner,
          repositoryRoot,
          backendDir,
          'backend.build',
          'node node_modules/typescript/bin/tsc -p tsconfig.json --outDir .selfcheck-dist',
          BUILD_TIMEOUT,
          signal
        )
        steps.push(build)

        if (build.ok && existsSync(path.join(distDir, 'index.js'))) {
          const outcome = await runShadowSmoke(repositoryRoot, backendDir, distDir, signal, checks)
          steps.push(outcome.step)
          steps.push(...outcome.probes)
        }
      }
    }

    const backendOk = steps.every((step) => step.ok)
    const checkFrontend = scope !== 'backend' && existsSync(frontendDir)
    if (checkFrontend && backendOk && !signal?.aborted) {
      // 前端先过一遍 vue-tsc 再做构建：vite build 不做类型检查，未导入的标识符之类
      // 只会在运行时炸掉，整个工作台白屏（组件 setup 抛错），自举时就再也进不去了。
      const typecheck = await runStep(
        runner,
        repositoryRoot,
        frontendDir,
        'frontend.typecheck',
        'node node_modules/vue-tsc/bin/vue-tsc.js -b',
        TYPE_CHECK_TIMEOUT,
        signal
      )
      steps.push(typecheck)
      if (!typecheckOnly && typecheck.ok && !signal?.aborted) {
        steps.push(
          await runStep(
            runner,
            repositoryRoot,
            frontendDir,
            'frontend.build',
            'npm run build',
            FRONTEND_BUILD_TIMEOUT,
            signal
          )
        )
      }
    }
  } finally {
    await rm(distDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }

  return {
    passed: steps.length > 0 && steps.every((step) => step.ok),
    steps,
  }
}
