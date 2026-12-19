import type { FileNode } from '../types/editor'
import { api } from './client'

export interface FileContent {
  path: string
  content: string
}

export function fetchTree(projectId: string): Promise<FileNode[]> {
  return api.get<FileNode[]>(`/projects/${projectId}/tree`)
}

export function readFile(projectId: string, path: string): Promise<FileContent> {
  return api.get<FileContent>(`/projects/${projectId}/file?path=${encodeURIComponent(path)}`)
}

export function writeFile(projectId: string, path: string, content: string): Promise<{ path: string }> {
  return api.put<{ path: string }>(`/projects/${projectId}/file`, { path, content })
}

export function createEntry(
  projectId: string,
  parent: string,
  name: string,
  type: 'file' | 'directory',
): Promise<{ path: string; type: string }> {
  return api.post<{ path: string; type: string }>(`/projects/${projectId}/entry`, {
    parent,
    name,
    type,
  })
}

export function renameEntry(
  projectId: string,
  path: string,
  name: string,
): Promise<{ path: string }> {
  return api.patch<{ path: string }>(`/projects/${projectId}/entry`, { path, name })
}

export function deleteEntry(projectId: string, path: string): Promise<void> {
  return api.delete<void>(`/projects/${projectId}/entry?path=${encodeURIComponent(path)}`)
}

export function transferEntry(
  projectId: string,
  source: string,
  target: string,
  mode: 'copy' | 'move',
): Promise<{ path: string }> {
  return api.post<{ path: string }>(`/projects/${projectId}/transfer`, {
    source,
    target,
    mode,
  })
}

/** 在系统文件管理器中定位项目内的文件或目录。 */
export function revealInExplorer(projectId: string, path: string): Promise<{ ok: boolean }> {
  return api.post<{ ok: boolean }>(`/projects/${encodeURIComponent(projectId)}/reveal`, {
    path,
  })
}

/** 项目内静态文件的浏览器预览地址，用于在浏览器中打开 HTML。 */
export function previewUrl(projectId: string, path: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/')
  return `/api/projects/${encodeURIComponent(projectId)}/preview/${encoded}`
}
