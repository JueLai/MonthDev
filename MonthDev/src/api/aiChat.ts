import { api, postStream } from './client'

export type AiThinkingMode = '' | 'enabled' | 'disabled'
export type AiReasoningEffort = '' | 'high' | 'max'

export interface AiModelOptions {
  temperature: number | null
  top_p: number | null
  max_tokens: number | null
  context_window: number | null
  thinking: AiThinkingMode
  reasoning_effort: AiReasoningEffort
}

export interface AiModelConfig extends AiModelOptions {
  id: string
  name: string
  base_url: string
  model: string
  has_api_key: boolean
  created_at: string
}

export type CreateAiModelInput = Partial<AiModelOptions> & {
  name: string
  base_url: string
  model: string
  api_key: string
}

export type UpdateAiModelInput = Partial<AiModelOptions> & {
  name?: string
  base_url?: string
  model?: string
  api_key?: string
}

export type AiChatMode = 'agent' | 'chat'
export type AiApprovalMode = 'auto' | 'ask'

export interface AiChatHistoryItem {
  role: 'user' | 'assistant'
  content: string
  images?: string[]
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
  images?: string[]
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

export function updateAiModel(modelId: string, input: UpdateAiModelInput): Promise<AiModelConfig> {
  return api.patch<AiModelConfig>(`/ai/models/${encodeURIComponent(modelId)}`, input)
}

export function deleteAiModel(modelId: string): Promise<void> {
  return api.delete<void>(`/ai/models/${encodeURIComponent(modelId)}`)
}

export interface AiModelTestResult {
  ok: boolean
  model: string
  latency_ms: number
}

/** 用最小对话请求测试模型接口是否可用。 */
export function testAiModel(input: {
  base_url?: string
  model?: string
  api_key?: string
  model_id?: string
}): Promise<AiModelTestResult> {
  return api.post<AiModelTestResult>('/ai/models/test', input)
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
