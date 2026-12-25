import type { FileNode } from '../types/editor'
import { api } from './client'

export interface TreeChangeBatch {
  version: number
  /** 结构变化（新增 / 删除 / 重命名 / 目录变化），需要刷新文件树 */
  structure: boolean
  /** 磁盘文件内容变化（不影响目录结构），paths 为相对项目根的 POSIX 路径 */
  paths: string[]
}

export interface TreeChanges {
  version: number
  /** 增量已失效（后端重启或落后太多），需要整树刷新 */
  reset: boolean
  changes: TreeChangeBatch[]
}

export interface FileContent {
  path: string
  content: string
  has_bom: boolean
}

export function fetchTree(projectId: string): Promise<FileNode[]> {
  return api.get<FileNode[]>(`/projects/${projectId}/tree`)
}

/** 列一个目录的直接子条目：整树的节点预算被截断时，展开该目录再按需加载一层。 */
export function fetchTreeDir(projectId: string, path: string): Promise<FileNode[]> {
  return api.get<FileNode[]>(
    `/projects/${encodeURIComponent(projectId)}/tree?path=${encodeURIComponent(path)}`,
  )
}

/**
 * 取项目目录变化增量：since 为上次拿到的版本号（0 表示首次）。
 * 用短请求轮询而不是 SSE，避免每个页签常驻一条长连接。
 */
export function pollTreeChanges(projectId: string, since: number): Promise<TreeChanges> {
  return api.get<TreeChanges>(
    `/projects/${encodeURIComponent(projectId)}/tree/changes?since=${since}`,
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
