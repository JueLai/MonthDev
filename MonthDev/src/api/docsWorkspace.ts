import { api } from './client'

export interface DocsWorkspaceInfo {
  /** 文档库对应的隐藏项目 id（复用于文件、文档、Git 等接口） */
  project_id: string
  /** 本地文档目录的绝对路径 */
  path: string
  /** 默认介绍文档的文件名 */
  default_doc: string
}

export function fetchDocsWorkspace(): Promise<DocsWorkspaceInfo> {
  return api.get<DocsWorkspaceInfo>('/docs-workspace')
}
