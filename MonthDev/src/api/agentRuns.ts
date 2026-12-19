import { api, getStream } from './client'

export type AgentRunStatus = 'queued' | 'running' | 'done' | 'error' | 'stopped'

export interface AgentRun {
  id: string
  project_id: string
  task_id: string
  agent_name: string
  agent_role: string
  agent_color: string
  status: AgentRunStatus
  task_title: string
  model: string
  tokens_in: number
  tokens_out: number
  error: string
  created_by: string
  created_at: string
  updated_at: string
  ended_at: string
}

export interface RunWorktreeInfo {
  branch: string
  exists: boolean
}

export interface RunStep {
  seq: number
  type: string
  payload: Record<string, unknown>
  created_at: string
}

export interface AgentRunDetail {
  run: AgentRun
  steps: RunStep[]
  worktree: RunWorktreeInfo
}

export interface AgentRunEvent {
  seq: number
  type: string
  run_id: string
  ts: string
  data: Record<string, unknown>
}

export interface RunDiff {
  branch: string
  exists: boolean
  files: string[]
  diff: string
}

export interface StartRunInput {
  task_id: string
  agent_id: string
  task?: Record<string, unknown>
}

function base(projectId: string): string {
  return `/projects/${encodeURIComponent(projectId)}/agent-runs`
}

export function startAgentRun(projectId: string, input: StartRunInput): Promise<AgentRun> {
  return api.post<AgentRun>(base(projectId), input)
}

export function listAgentRuns(projectId: string, taskId?: string): Promise<AgentRun[]> {
  const query = taskId ? `?task_id=${encodeURIComponent(taskId)}&limit=1` : ''
  return api.get<AgentRun[]>(`${base(projectId)}${query}`)
}

export function getAgentRun(projectId: string, runId: string): Promise<AgentRunDetail> {
  return api.get<AgentRunDetail>(`${base(projectId)}/${encodeURIComponent(runId)}`)
}

export function stopAgentRun(projectId: string, runId: string): Promise<void> {
  return api.post<void>(`${base(projectId)}/${encodeURIComponent(runId)}/stop`)
}

export function mergeAgentRun(
  projectId: string,
  runId: string,
): Promise<{ merged: boolean; files: string[] }> {
  return api.post<{ merged: boolean; files: string[] }>(
    `${base(projectId)}/${encodeURIComponent(runId)}/merge`,
  )
}

export function discardAgentRun(projectId: string, runId: string): Promise<void> {
  return api.post<void>(`${base(projectId)}/${encodeURIComponent(runId)}/discard`)
}

export function fetchAgentRunDiff(projectId: string, runId: string): Promise<RunDiff> {
  return api.get<RunDiff>(`${base(projectId)}/${encodeURIComponent(runId)}/diff`)
}

export function streamAgentRun(
  projectId: string,
  runId: string,
  onEvent: (event: AgentRunEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return getStream(
    `${base(projectId)}/${encodeURIComponent(runId)}/events`,
    (data) => onEvent(data as AgentRunEvent),
    signal,
  )
}
