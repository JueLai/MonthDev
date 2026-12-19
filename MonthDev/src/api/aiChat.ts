import { api, postStream } from './client'

export interface AiModelConfig {
  id: string
  name: string
  base_url: string
  model: string
  has_api_key: boolean
  created_at: string
}

export interface CreateAiModelInput {
  name: string
  base_url: string
  model: string
  api_key: string
}

export type AiChatMode = 'agent' | 'chat'
export type AiApprovalMode = 'auto' | 'ask'

export interface AiChatHistoryItem {
  role: 'user' | 'assistant'
  content: string
}

export interface AiDiffLine {
  type: 'add' | 'remove' | 'context'
  text: string
}

export interface AiToolDetail {
  path?: string
  command?: string
  cwd?: string
  output?: string[]
  exitCode?: number | null
  diff?: AiDiffLine[]
  additions?: number
  deletions?: number
}

export type AiChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_start'; id: string; tool: string; title: string; summary: string }
  | {
      type: 'tool_end'
      id: string
      tool: string
      title: string
      summary: string
      state: 'done' | 'error'
      detail: AiToolDetail | null
    }
  | {
      type: 'approval_required'
      approval_id: string
      id: string
      tool: string
      title: string
      summary: string
      detail: AiToolDetail | null
    }
  | { type: 'approval_result'; approval_id: string; approved: boolean }
  | {
      type: 'done'
      status: 'done' | 'error' | 'stopped'
      text: string
      error: string
      tokens_in: number
      tokens_out: number
    }
  | { type: 'error'; message: string }

export interface AiChatRequest {
  message: string
  mode: AiChatMode
  approval_mode: AiApprovalMode
  model_id: string
  chat_id: string
  history: AiChatHistoryItem[]
}

export function listAiModels(): Promise<AiModelConfig[]> {
  return api.get<AiModelConfig[]>('/ai/models')
}

export function createAiModel(input: CreateAiModelInput): Promise<AiModelConfig> {
  return api.post<AiModelConfig>('/ai/models', input)
}

export function deleteAiModel(modelId: string): Promise<void> {
  return api.delete<void>(`/ai/models/${encodeURIComponent(modelId)}`)
}

export function streamAiChat(
  projectId: string,
  payload: AiChatRequest,
  onEvent: (event: AiChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return postStream(
    `/projects/${encodeURIComponent(projectId)}/chat/stream`,
    payload,
    (data) => onEvent(data as AiChatEvent),
    signal,
  )
}

export function resolveAiApproval(approvalId: string, approved: boolean): Promise<void> {
  return api.post<void>(`/chat/approvals/${encodeURIComponent(approvalId)}`, { approved })
}
