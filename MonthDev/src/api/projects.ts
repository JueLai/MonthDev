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

export function importLocalProject(path: string): Promise<Project> {
  return api.post<Project>('/projects/import/local', { path })
}

export function importGitProject(url: string, name?: string): Promise<Project> {
  return api.post<Project>('/projects/import/git', { url, name })
}

export function deleteProject(id: string): Promise<void> {
  return api.delete<void>(`/projects/${id}`)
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
