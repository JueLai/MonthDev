import { api } from './client'
import type { Project } from './types'

export function fetchProjects(): Promise<Project[]> {
  return api.get<Project[]>('/projects')
}

export function fetchProject(id: string): Promise<Project> {
  return api.get<Project>(`/projects/${id}`)
}

export function createProject(name: string): Promise<Project> {
  return api.post<Project>('/projects', { name })
}

export interface LocalImportProbe {
  path: string
  exists: boolean
  has_git: boolean
  branch: string
  blocked: string
}

/** 探测本地目录：是否存在、是否带自己的 .git、不可导入的原因。 */
export function probeLocalProject(path: string): Promise<LocalImportProbe> {
  return api.post<LocalImportProbe>('/projects/import/local/probe', { path })
}

export function importLocalProject(path: string, keepGit = true): Promise<Project> {
  return api.post<Project>('/projects/import/local', { path, keep_git: keepGit })
}

export function importGitProject(url: string, name?: string): Promise<Project> {
  return api.post<Project>('/projects/import/git', { url, name })
}

/** 删除项目；deleteFiles=false 时只移除记录，工作区里的目录与文件保留。 */
export function deleteProject(id: string, deleteFiles = true): Promise<void> {
  const suffix = deleteFiles ? '' : '?delete_files=false'
  return api.delete<void>(`/projects/${id}${suffix}`)
}

export interface ProjectUpdate {
  name?: string
  description?: string
}

export function updateProject(id: string, input: ProjectUpdate): Promise<Project> {
  return api.patch<Project>(`/projects/${id}`, input)
}

export function uploadProjectLogo(id: string, file: File): Promise<Project> {
  const body = new FormData()
  body.append('file', file, file.name)
  return api.upload<Project>(`/projects/${id}/logo`, body)
}

export function removeProjectLogo(id: string): Promise<Project> {
  return api.delete<Project>(`/projects/${id}/logo`)
}
