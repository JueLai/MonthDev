import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import Fastify, { type FastifyInstance } from 'fastify'

import { settings } from './config.js'
import { HttpError } from './lib/errors.js'
import { createLogStream } from './lib/logFile.js'
import { agentRoutes } from './routes/agents.js'
import { agentRunRoutes } from './routes/agentRuns.js'
import { aiChatRoutes } from './routes/aiChat.js'
import { apiTestRoutes } from './routes/apiTests.js'
import { databaseRoutes } from './routes/database.js'
import { docRoutes } from './routes/docs.js'
import { docsWorkspaceRoutes } from './routes/docsWorkspace.js'
import { fileRoutes } from './routes/files.js'
import { giteaRoutes } from './routes/gitea.js'
import { gitRoutes } from './routes/git.js'
import { navRoutes } from './routes/nav.js'
import { projectAgentConfigRoutes } from './routes/projectAgentConfig.js'
import { projectGovernanceRoutes } from './routes/projectGovernance.js'
import { projectPanelRoutes } from './routes/projectPanel.js'
import { projectRoutes } from './routes/projects.js'
import { selfRoutes } from './routes/self.js'
import { settingsRoutes } from './routes/settings.js'
import { sshHostRoutes } from './routes/sshHosts.js'
import { terminalRoutes } from './routes/terminal.js'

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: settings.debug ? 'debug' : 'info',
      // 控制台照旧输出，同时落盘到 settings.logDir，便于事后排查（超限自动轮转）
      stream: createLogStream({ dir: settings.logDir }),
    },
    // 写文件接口的请求体包含整段文件内容，默认 1MB 不够
    bodyLimit: Math.max(settings.maxFileSize * 4, 16 * 1024 * 1024),
    // 关闭时直接断开所有连接：文件树监听等 SSE 长连接会让 app.close() 一直等待，
    // 导致自举重启时后端进程退不掉
    forceCloseConnections: true,
  })

  await app.register(cors, {
    origin: settings.corsOrigins,
    credentials: true,
  })

  await app.register(multipart, {
    limits: { fileSize: settings.maxAssetSize + 1, files: 1 },
  })

  // WebSocket 插件必须在注册 websocket 路由之前
  await app.register(websocket)

  // 与 FastAPI 保持一致：业务错误返回 { detail }
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ detail: error.message })
    }
    const failure = error as { statusCode?: number; message?: string }
    if (failure.statusCode && failure.statusCode >= 400 && failure.statusCode < 500) {
      return reply.code(failure.statusCode).send({ detail: failure.message ?? '请求无效' })
    }
    request.log.error(error)
    return reply.code(500).send({ detail: '服务器内部错误' })
  })

  app.get('/', async () => ({
    service: settings.appName,
    version: settings.appVersion,
    health: '/api/health',
  }))

  app.get('/api/health', async () => ({
    status: 'ok',
    name: settings.appName,
    version: settings.appVersion,
  }))

  await app.register(projectRoutes, { prefix: '/api' })
  await app.register(projectPanelRoutes, { prefix: '/api' })
  await app.register(fileRoutes, { prefix: '/api' })
  await app.register(docRoutes, { prefix: '/api' })
  await app.register(docsWorkspaceRoutes, { prefix: '/api' })
  await app.register(gitRoutes, { prefix: '/api' })
  await app.register(giteaRoutes, { prefix: '/api' })
  await app.register(sshHostRoutes, { prefix: '/api' })
  await app.register(terminalRoutes, { prefix: '/api' })
  await app.register(databaseRoutes, { prefix: '/api' })
  await app.register(apiTestRoutes, { prefix: '/api' })
  await app.register(aiChatRoutes, { prefix: '/api' })
  await app.register(agentRoutes, { prefix: '/api' })
  await app.register(agentRunRoutes, { prefix: '/api' })
  await app.register(settingsRoutes, { prefix: '/api' })
  await app.register(navRoutes, { prefix: '/api' })
  await app.register(projectAgentConfigRoutes, { prefix: '/api' })
  await app.register(projectGovernanceRoutes, { prefix: '/api' })
  await app.register(selfRoutes, { prefix: '/api' })

  return app
}
