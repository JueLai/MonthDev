import type { FileNode } from '../types/editor'
import { api } from './client'

export interface DocRepo {
  path: string
  name: string
  kind: 'root' | 'repo' | 'library'
  docs_root: string
  exists: boolean
  /** 旧的 docs/ 目录（相对路径），没有时为空串 */
  legacy_root?: string
  /** 旧目录存在且 md-docs 不存在：可以一键迁移 */
  legacy_movable?: boolean
  missing: string[]
  /** 本地文档库：没有项目/仓库层级，节点直接平铺（文档页专用） */
  flat?: boolean
  nodes: FileNode[]
}

export interface DocsTree {
  repos: DocRepo[]
}

export interface InitDocsResult {
  created: string[]
  existing: string[]
}

export interface CreateLibraryResult {
  path: string
  name: string
  docs_root: string
}

export function fetchDocsTree(projectId: string): Promise<DocsTree> {
  return api.get<DocsTree>(`/projects/${projectId}/docs/tree`)
}

export function initDocs(projectId: string, repo: string): Promise<InitDocsResult> {
  return api.post<InitDocsResult>(`/projects/${projectId}/docs/init`, { repo })
}

export function migrateDocs(projectId: string, repo: string): Promise<{ from: string; to: string }> {
  return api.post<{ from: string; to: string }>(`/projects/${projectId}/docs/migrate`, { repo })
}

export function createDocLibrary(
  projectId: string,
  name: string,
): Promise<CreateLibraryResult> {
  return api.post<CreateLibraryResult>(`/projects/${projectId}/docs/library`, { name })
}

export async function uploadDocAsset(
  projectId: string,
  repo: string,
  file: File,
): Promise<{ path: string }> {
  const form = new FormData()
  form.append('file', file)

  const response = await fetch(
    `/api/projects/${projectId}/docs/assets?repo=${encodeURIComponent(repo)}`,
    { method: 'POST', body: form },
  )

  if (!response.ok) {
    let detail = `上传失败（${response.status}）`
    try {
      const data = await response.json()
      if (typeof data?.detail === 'string') detail = data.detail
    } catch {
      // 响应不是 JSON 时使用默认提示
    }
    throw new Error(detail)
  }

  return response.json() as Promise<{ path: string }>
}

export function rawImageUrl(projectId: string, path: string): string {
  return `/api/projects/${projectId}/raw?path=${encodeURIComponent(path)}`
}
