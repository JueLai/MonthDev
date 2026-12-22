#!/usr/bin/env node
/**
 * MonthDev 自举监督进程：
 * - 构建并启动后端（Backend/dist），不启用 watch，避免 AI 修改源码时中断当前对话
 * - 后端通过 IPC 请求重启时，先 typecheck（通过则重新 build），再重启后端
 *
 * 用法：node scripts/self-dev.mjs（或双击仓库根目录 start-self.bat）
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const backendDir = path.join(root, 'Backend')
const distEntry = path.join(backendDir, 'dist', 'index.js')
const isWindows = process.platform === 'win32'
/** 后端收到重启请求后最多等它多久自行退出，超时直接强杀，避免重启卡住。 */
const EXIT_GRACE_MS = 8_000

function runNpmScript(script) {
  const command = isWindows ? 'npm.cmd' : 'npm'
  const result = spawnSync(command, ['run', script], {
    cwd: backendDir,
    stdio: 'inherit',
    shell: isWindows,
  })
  return result.status === 0
}

/** typecheck 通过后才 build，避免用带错误的构建产物覆盖可用的 dist。 */
function rebuild() {
  if (!runNpmScript('typecheck')) return false
  return runNpmScript('build')
}

let child = null
let stopping = false
let restartRequested = false
let killTimer = null

function launch() {
  if (!existsSync(distEntry)) {
    console.error('[self-dev] 未找到 Backend/dist/index.js，后端构建产物缺失')
    process.exit(1)
  }
  const startedAt = Date.now()
  const current = spawn(process.execPath, [distEntry], {
    cwd: backendDir,
    env: { ...process.env, MONTHDEV_SELF_DEV: '1' },
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  })
  child = current
  current.on('message', (message) => {
    if (message && typeof message === 'object' && message.type === 'restart') {
      restartRequested = true
      console.log('\n[self-dev] 已收到重启请求，正在等待后端退出…')
      // 后端迟迟不退出（关闭卡住）时直接强杀，保证重启总能继续
      if (!killTimer) {
        killTimer = setTimeout(() => {
          killTimer = null
          if (child !== current) return
          console.warn('[self-dev] 后端超过 8 秒未退出，强制结束进程')
          try {
            current.kill()
          } catch {
            // 进程可能已退出
          }
        }, EXIT_GRACE_MS)
      }
    }
  })
  current.on('exit', (code, signal) => {
    if (child === current) child = null
    if (killTimer) {
      clearTimeout(killTimer)
      killTimer = null
    }
    if (stopping) {
      process.exit(0)
    }
    if (restartRequested) {
      restartRequested = false
      console.log(`[self-dev] 后端已退出（${Date.now() - startedAt} ms），重新检查并构建后端…`)
      if (!rebuild()) {
        console.warn('[self-dev] 构建未通过，继续使用上一次的构建产物')
      }
      console.log('[self-dev] 正在重启后端…\n')
      launch()
      return
    }
    console.log(
      `\n[self-dev] 后端已退出（code=${code ?? 'null'}${signal ? `, signal=${signal}` : ''}）`
    )
    process.exit(code ?? 1)
  })
}

function shutdown() {
  stopping = true
  if (child) {
    try {
      child.kill()
    } catch {
      // 进程可能已退出
    }
    return
  }
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

console.log('[self-dev] 首次检查并构建后端…')
if (!rebuild()) {
  console.error('[self-dev] 后端构建失败，已退出')
  process.exit(1)
}
console.log('[self-dev] 启动后端（自举模式：不启用 watch，修改后端源码不会自动重启）\n')
launch()
