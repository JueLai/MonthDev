import type { FastifyInstance } from 'fastify'

import { settings } from '../config.js'
import { DEFAULT_DOC_NAME, ensureDocsWorkspace } from '../services/docsWorkspace.js'

export async function docsWorkspaceRoutes(app: FastifyInstance): Promise<void> {
  /** 用户文档库信息：隐藏项目 id、本地目录与默认文档名（文档 tab 的「用户文档」块用） */
  app.get('/docs-workspace', async () => {
    const projectId = await ensureDocsWorkspace()
    return {
      project_id: projectId,
      path: settings.docsWorkspaceDir,
      default_doc: DEFAULT_DOC_NAME,
    }
  })
}
