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
export type AiChatMessageStatus = 'streaming' | 'done' | 'error' | 'stopped'

export interface AiChatAttachment {
  id: string
  name: string
  mime: string
  size: number
  url: string
}

export interface AiChatSession {
  id: string
  project_id: string
  title: string
  model_id: string
  mode: AiChatMode
  approval_mode: AiApprovalMode
  tokens_in: number
  tokens_out: number
  created_at: string
  updated_at: string
}

export interface AiChatMessageDto {
  id: string
  session_id: string
  seq: number
  role: 'user' | 'assistant'
  content: string
  images: AiChatAttachment[]
  blocks: unknown[]
  status: AiChatMessageStatus
  error: string
  model_id: string
  tokens_in: number
  tokens_out: number
  cache_hit_tokens: number
  cache_miss_tokens: number
  context_tokens: number
  created_at: string
  updated_at: string
}

export interface AiChatSessionDetail extends AiChatSession {
  messages: AiChatMessageDto[]
}

export interface CreateAiChatSessionInput {
  title?: string
  model_id?: string
  mode?: AiChatMode
  approval_mode?: AiApprovalMode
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
  | { type: 'session'; session_id: string }
  | { type: 'delta'; text: string }
  | { type: 'think_delta'; text: string }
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
      cache_hit_tokens?: number
      cache_miss_tokens?: number
      context_tokens?: number
      model_id?: string
    }
  | { type: 'error'; message: string }

export interface AiChatRequest {
  message: string
  images?: string[]
  mode: AiChatMode
  approval_mode: AiApprovalMode
  model_id: string
  session_id: string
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

export function listAiChatSessions(projectId: string): Promise<AiChatSession[]> {
  return api.get<AiChatSession[]>(
    `/projects/${encodeURIComponent(projectId)}/chat/sessions`,
  )
}

export function createAiChatSession(
  projectId: string,
  input: CreateAiChatSessionInput = {},
): Promise<AiChatSession> {
  return api.post<AiChatSession>(
    `/projects/${encodeURIComponent(projectId)}/chat/sessions`,
    input,
  )
}

export function getAiChatSession(sessionId: string): Promise<AiChatSessionDetail> {
  return api.get<AiChatSessionDetail>(
    `/chat/sessions/${encodeURIComponent(sessionId)}`,
  )
}

export function renameAiChatSession(sessionId: string, title: string): Promise<AiChatSession> {
  return api.patch<AiChatSession>(
    `/chat/sessions/${encodeURIComponent(sessionId)}`,
    { title },
  )
}

export function deleteAiChatSession(sessionId: string): Promise<void> {
  return api.delete<void>(`/chat/sessions/${encodeURIComponent(sessionId)}`)
}

export function forkAiChatSession(
  sessionId: string,
  messageId?: string,
): Promise<AiChatSession> {
  return api.post<AiChatSession>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/fork`,
    messageId ? { message_id: messageId } : {},
  )
}

export interface AiChatRetryRequest {
  session_id: string
  message_id: string
  model_id: string
  mode: AiChatMode
  approval_mode: AiApprovalMode
}

export function retryAiChat(
  projectId: string,
  payload: AiChatRetryRequest,
  onEvent: (event: AiChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return postStream(
    `/projects/${encodeURIComponent(projectId)}/chat/retry`,
    payload,
    (data) => onEvent(data as AiChatEvent),
    signal,
  )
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
