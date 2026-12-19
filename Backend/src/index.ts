import { execFileSync } from 'node:child_process'

import { buildApp } from './app.js'
import { settings } from './config.js'
import { ensureSchema } from './db/bootstrap.js'
import { closeDatabase, describeDatabase } from './db/client.js'
import { shutdown as shutdownApiTests } from './services/apiTests/index.js'
import { ensureSeeded } from './services/agents/registry.js'
import { failOrphans } from './services/agents/store.js'
import { ensureStorage } from './services/projects.js'
import { shutdownAll, startReaper } from './services/terminal/index.js'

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

const app = await buildApp()
startReaper()
failOrphans()

async function shutdown(signal: string): Promise<void> {
  app.log.info(`收到 ${signal}，正在关闭`)
  try {
    await shutdownAll()
    await shutdownApiTests()
    await app.close()
  } finally {
    closeDatabase()
  }
  process.exit(0)
}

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
    },
    '服务已就绪'
  )
} catch (error) {
  app.log.error(error)
  closeDatabase()
  process.exit(1)
}
