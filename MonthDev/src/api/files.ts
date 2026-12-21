import type { FileNode } from '../types/editor'
import { api, getStream } from './client'

export type TreeWatchEvent =
  | { type: 'connected' }
  | { type: 'tree-changed' }
  /** 磁盘文件内容变化（不影响目录结构），paths 为相对项目根的 POSIX 路径 */
  | { type: 'files-changed'; paths: string[] }

export interface FileContent {
  path: string
  content: string
  has_bom: boolean
}

export function fetchTree(projectId: string): Promise<FileNode[]> {
  return api.get<FileNode[]>(`/projects/${projectId}/tree`)
}

/** 订阅项目目录结构变化（SSE 长连接），流结束时由调用方负责重连。 */
export function watchTree(
  projectId: string,
  onEvent: (event: TreeWatchEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return getStream(
    `/projects/${encodeURIComponent(projectId)}/tree/watch`,
    (data) => {
      if (!data || typeof data !== 'object') return
      const type = (data as { type?: unknown }).type
      if (type === 'connected' || type === 'tree-changed') {
        onEvent({ type })
        return
      }
      if (type === 'files-changed') {
        const paths = (data as { paths?: unknown }).paths
        if (!Array.isArray(paths)) return
        const list = paths.filter((item): item is string => typeof item === 'string')
        if (list.length) onEvent({ type, paths: list })
      }
    },
    signal,
  )
}

export function readFile(projectId: string, path: string): Promise<FileContent> {
  return api.get<FileContent>(`/projects/${projectId}/file?path=${encodeURIComponent(path)}`)
}

export function writeFile(projectId: string, path: string, content: string): Promise<{ path: string }> {
  return api.put<{ path: string }>(`/projects/${projectId}/file`, { path, content })
}

export interface UploadResult {
  /** 实际落盘的相对路径 */
  path: string
  /** 实际文件名（同名时自动加序号） */
  name: string
  /** 是否因同名被重命名 */
  renamed: boolean
}

/**
 * 把本地文件上传到项目内指定目录（dir 为空表示项目根）。
 * 后端直接写入工作目录，等同于把文件复制进去。
 */
export function uploadFile(
  projectId: string,
  dir: string,
  file: File,
): Promise<UploadResult> {
  const form = new FormData()
  form.append('file', file, file.name)
  return api.upload<UploadResult>(
    `/projects/${projectId}/upload?dir=${encodeURIComponent(dir)}`,
    form,
  )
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
