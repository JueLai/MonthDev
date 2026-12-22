import { execFileSync } from 'node:child_process'

import { buildApp } from './app.js'
import { settings } from './config.js'
import { ensureSchema } from './db/bootstrap.js'
import { closeDatabase, describeDatabase } from './db/client.js'
import { shutdown as shutdownApiTests } from './services/apiTests/index.js'
import { ensureSeeded } from './services/agents/registry.js'
import { resumePendingTurn } from './services/agents/chat.js'
import { interruptStreamingMessages } from './services/agents/chatSessions.js'
import { takePendingResumes } from './services/selfRestart.js'
import { failOrphans, listActiveRuns } from './services/agents/store.js'
import { cleanupWorktree } from './services/agents/worktree.js'
import { registerShutdownHandler } from './lib/lifecycle.js'
import { ensureSelfProject, ensureStorage, projectPath } from './services/projects.js'
import { ensureDocsWorkspace } from './services/docsWorkspace.js'
import { shutdownAll, startReaper } from './services/terminal/index.js'
import { ensureDefaultConnection } from './services/workbench/index.js'

// Windows 传统控制台默认 GBK 代码页，切到 UTF-8 避免中文日志乱码
if (process.platform === 'win32') {
  try {
    execFileSync('chcp', ['65001'], { stdio: 'ignore', windowsHide: true })
  } catch {
    // 无控制台或 chcp 不可用时忽略
  }
}

ensureStorage()
ensureSchema()
ensureSeeded()
// 工作区数据库默认连接：指向 MonthDev 自己的 SQLite 数据文件（只播种一次）
ensureDefaultConnection()
// 内置自身项目：克隆仓库后开箱即可在 MonthDev 里开发 MonthDev
ensureSelfProject()
// 文档页的本地文档库：默认介绍文档 + Git 仓库（用于配置远程仓库）
await ensureDocsWorkspace()

const app = await buildApp()
startReaper()
// 服务重启前未结束的运行会被标记为失败，同时清理它们残留的隔离工作区
const orphanRuns = listActiveRuns()
failOrphans()
// 重启前还在流式输出的 AI 对话消息收尾为已中断
interruptStreamingMessages()
// 自举重启前存下的续接消息：重启完成后要接着把被中断的工作干完（多个会话各一条）
const pendingResumes = takePendingResumes()
for (const stale of orphanRuns) {
  try {
    cleanupWorktree(projectPath(stale.projectId), stale.projectId, stale.id)
  } catch {
    // 项目目录不可用时忽略清理
  }
}

async function shutdown(signal: string): Promise<void> {
  const startedAt = Date.now()
  const elapsed = (): number => Date.now() - startedAt
  app.log.info(`收到 ${signal}，正在关闭`)
  // 兜底：优雅关闭若被长连接等内容卡住，也不允许拖住进程（否则自举重启无法生效）
  const watchdog = setTimeout(() => {
    app.log.warn({ elapsed: elapsed() }, '优雅关闭超时，强制退出')
    process.exit(0)
  }, 3000)
  try {
    await shutdownAll()
    app.log.info({ elapsed: elapsed() }, '关闭阶段：终端会话已清理')
    await shutdownApiTests()
    app.log.info({ elapsed: elapsed() }, '关闭阶段：接口测试已停止')
    await app.close()
    app.log.info({ elapsed: elapsed() }, '关闭阶段：HTTP 服务已关闭')
  } catch (error) {
    app.log.warn({ err: error }, `${signal} 关闭过程中出错，继续退出`)
  } finally {
    closeDatabase()
    app.log.info({ elapsed: elapsed() }, '关闭阶段：数据库已关闭')
    clearTimeout(watchdog)
  }
  process.exit(0)
}

registerShutdownHandler(shutdown)
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

try {
  await app.listen({ host: settings.host, port: settings.port })

  const info = describeDatabase()
  app.log.info(
    {
      db: info.path,
      pragmas: info.pragmas,
      tables: info.tables.length,
      projects: info.counts.projects ?? 0,
      workspace: settings.workspaceRoot,
      log: settings.logDir,
    },
    '服务已就绪'
  )

  // 后端已经可用（前端可轮询到新一轮回答），再把续接消息发出去
  for (const record of pendingResumes) {
    try {
      const started = resumePendingTurn(record)
      app.log.info(
        { session: started.session_id, turn: started.turn_id, pending: pendingResumes.length },
        '自举重启完成，已自动续接被中断的会话'
      )
    } catch (error) {
      app.log.warn({ err: error, session: record.session_id }, '自举重启后的自动续接失败')
    }
  }
} catch (error) {
  app.log.error(error)
  closeDatabase()
  process.exit(1)
}
