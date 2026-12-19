import { api } from './client'

export type TaskStatus = 'todo' | 'doing' | 'done'
export type TaskPriority = 'high' | 'medium' | 'low'

export interface ProjectTask {
  id: string
  project_id: string
  title: string
  description: string
  status: TaskStatus
  priority: TaskPriority
  source: 'manual' | 'ai'
  created_at: string
  updated_at: string
}

export interface TaskInput {
  title: string
  description?: string
  status?: TaskStatus
  priority?: TaskPriority
}

export interface ProjectScript {
  id: string
  name: string
  kind: 'file' | 'custom'
  command: string
  file: string
  detail: string
}

export interface ProjectScriptList {
  scripts: ProjectScript[]
  config_file: string
  config_exists: boolean
}

export interface LanguageStat {
  language: string
  files: number
  bytes: number
  lines: number
}

export interface ProjectStats {
  total_bytes: number
  total_files: number
  code_files: number
  code_bytes: number
  code_lines: number
  languages: LanguageStat[]
  excluded: string[]
  config_file: string
  config_exists: boolean
  truncated: boolean
  scanned_at: string
  duration_ms: number
}

function base(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}`
}

export function listProjectTasks(projectId: string): Promise<ProjectTask[]> {
  return api.get<ProjectTask[]>(`${base(projectId)}/tasks`)
}

export function createProjectTask(projectId: string, input: TaskInput): Promise<ProjectTask> {
  return api.post<ProjectTask>(`${base(projectId)}/tasks`, input)
}

export function updateProjectTask(
  projectId: string,
  taskId: string,
  patch: Partial<TaskInput>,
): Promise<ProjectTask> {
  return api.patch<ProjectTask>(
    `${base(projectId)}/tasks/${encodeURIComponent(taskId)}`,
    patch,
  )
}

export function deleteProjectTask(projectId: string, taskId: string): Promise<void> {
  return api.delete<void>(`${base(projectId)}/tasks/${encodeURIComponent(taskId)}`)
}

export function generateProjectTasks(
  projectId: string,
  goal: string,
  modelId = '',
): Promise<ProjectTask[]> {
  return api.post<ProjectTask[]>(`${base(projectId)}/tasks/generate`, {
    goal,
    model_id: modelId,
  })
}

export function fetchProjectScripts(projectId: string): Promise<ProjectScriptList> {
  return api.get<ProjectScriptList>(`${base(projectId)}/scripts`)
}

export interface ProjectScriptInput {
  name: string
  kind: 'file' | 'custom'
  path: string
  command: string
}

export function createProjectScript(
  projectId: string,
  input: ProjectScriptInput,
): Promise<ProjectScriptList> {
  return api.post<ProjectScriptList>(`${base(projectId)}/scripts`, input)
}

export function updateProjectScript(
  projectId: string,
  scriptId: string,
  input: ProjectScriptInput,
): Promise<ProjectScriptList> {
  return api.patch<ProjectScriptList>(
    `${base(projectId)}/scripts/${encodeURIComponent(scriptId)}`,
    input,
  )
}

export function deleteProjectScript(
  projectId: string,
  scriptId: string,
): Promise<ProjectScriptList> {
  return api.delete<ProjectScriptList>(
    `${base(projectId)}/scripts/${encodeURIComponent(scriptId)}`,
  )
}

export function fetchProjectStats(projectId: string, refresh = false): Promise<ProjectStats> {
  return api.get<ProjectStats>(`${base(projectId)}/stats${refresh ? '?refresh=1' : ''}`)
}

export function createStatsConfig(projectId: string): Promise<{ path: string; created: boolean }> {
  return api.post<{ path: string; created: boolean }>(`${base(projectId)}/stats/config`)
}
