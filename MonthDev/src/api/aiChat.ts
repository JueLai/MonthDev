import { api, getStream, postStream, type SseOptions } from './client'

/**
 * 回答流的空闲超时：后端每 5 秒发一次心跳注释帧，连续 12 秒收不到任何字节就说明
 * 连接已经断了（例如后端重启时被代理挂住），主动断开交给上层重连续接，避免界面一直卡在“思考中”。
 */
const TURN_IDLE_TIMEOUT: SseOptions = { idleTimeoutMs: 12_000 }

export type AiThinkingMode = '' | 'enabled' | 'disabled'
export type AiReasoningEffort = '' | 'low' | 'medium' | 'high' | 'max'

export interface AiModelOptions {
  temperature: number | null
  top_p: number | null
  max_tokens: number | null
  context_window: number | null
  /** 自动压缩触发比例（占上下文窗口，0.3 ~ 0.95） */
  compact_ratio: number | null
  /** 自动压缩触发的绝对 token 上限，填写后优先于比例 */
  compact_tokens: number | null
  thinking: AiThinkingMode
  reasoning_effort: AiReasoningEffort
}

export interface AiModelConfig extends AiModelOptions {
  id: string
  name: string
  base_url: string
  model: string
  has_api_key: boolean
  /** 实际生效的上下文窗口（模型未配置时按已知模型族推断，最后回退服务端默认值） */
  effective_context_window?: number
  /** 生效窗口的来源：model=模型配置 / inferred=按模型族推断 / default=服务端默认 */
  context_window_source?: 'model' | 'inferred' | 'default'
  /** 推断来源说明，例如 DeepSeek；非推断时为空串 */
  context_window_label?: string
  /** 是否启用；停用的连接不出现在模型选择器 */
  enabled?: boolean
  /** 是否为全局默认连接 */
  is_default?: boolean
  /** 接口方言，默认 openai */
  kind?: string
  /** 最近一次连通性测试时间与失败原因 */
  last_checked_at?: string
  last_check_error?: string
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
/** 对话归属：code = 代码页（July），docs = 文档页（四月），apitest = 接口测试页（八月） */
export type AiChatScope = 'code' | 'docs' | 'apitest'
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
  scope: AiChatScope
  title: string
  model_id: string
  mode: AiChatMode
  approval_mode: AiApprovalMode
  tokens_in: number
  tokens_out: number
  pinned: boolean
  context_summary_seq: number
  context_summary_tokens: number
  context_compressed_at: string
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
  /** 本轮输入中系统提示词的估算 token 数 */
  context_system_tokens: number
  /** 本轮输入中工具调用（含工具定义与结果）的估算 token 数 */
  context_tool_tokens: number
  /** 本轮模型 API 调用累计耗时（毫秒） */
  api_duration_ms: number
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
  scope?: AiChatScope
}

export interface AiDiffLine {
  type: 'add' | 'remove' | 'context'
  text: string
}

export interface AiChatQuestionOption {
  label: string
  description?: string
  /** 单选题的推荐选项：后端固定排在第一位，界面在标签后追加“（推荐）” */
  recommended?: boolean
}

export type AiChatQuestionType = 'single' | 'multi' | 'plan'

export interface AiChatQuestionItem {
  question: string
  header?: string
  /** single 单选 / multi 多选 / plan 规划自由文本 */
  type?: AiChatQuestionType
  multi_select?: boolean
  options: AiChatQuestionOption[]
}

export interface AiChatQuestion {
  id: string
  state: 'pending' | 'answered' | 'canceled'
  questions: AiChatQuestionItem[]
  /** 与 questions 按下标对齐，每项为用户选择的标签或自定义文本 */
  answers: string[][]
}

export interface AiToolDetail {
  path?: string
  /** open_file：要定位到的行号（从 1 开始） */
  startLine?: number
  endLine?: number
  command?: string
  cwd?: string
  output?: string[]
  exitCode?: number | null
  diff?: AiDiffLine[]
  additions?: number
  deletions?: number
  /** Agent 终端工具关联的终端会话 ID */
  terminalId?: string
  /** web_search：结构化搜索结果，渲染成可点击的链接列表 */
  webResults?: AiWebSearchResult[]
}

/** web_search 的一条结果 */
export interface AiWebSearchResult {
  title: string
  url: string
  snippet?: string
  /** 发布时间（YYYY-MM-DD），抽不到时不给 */
  publishedAt?: string
  /** 命中该结果的搜索引擎（bing / so） */
  engines?: string[]
}

export type AiChatEvent =
  | { type: 'session'; session_id: string }
  | { type: 'turn'; user_message_id: string; assistant_message_id: string }
  | { type: 'delta'; text: string }
  | { type: 'think_delta'; text: string }
  | {
      type: 'context'
      context_tokens: number
      context_system_tokens: number
      context_tool_tokens: number
    }
  | {
      type: 'tool_start'
      id: string
      tool: string
      title: string
      summary: string
      /** 命令类工具在执行时就带上 command 等信息，卡片不用等结束就能展开 */
      detail?: AiToolDetail | null
    }
  | {
      type: 'tool_end'
      id: string
      /** 工具名（如 open_file），分类在 tool 字段里 */
      name?: string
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
      type: 'question_required'
      question_id: string
      id: string
      tool: string
      title: string
      summary: string
      questions: AiChatQuestionItem[]
    }
  | {
      type: 'question_result'
      question_id: string
      answers: string[][]
      canceled: boolean
    }
  | {
      type: 'context_compacted'
      scope: 'history' | 'turn'
      compacted_messages: number
      tokens_before: number
      tokens_after: number
      summary_tokens: number
      summary_seq: number
    }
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
      context_system_tokens?: number
      context_tool_tokens?: number
      /** 本轮模型 API 调用累计耗时（毫秒） */
      api_duration_ms?: number
      /** 本轮从开始到结束的总耗时（毫秒） */
      duration_ms?: number
      model_id?: string
    }
  | { type: 'error'; message: string }

/** 用户主动引用的文件或编辑器代码选区 */
export interface AiChatReference {
  type: 'file' | 'selection'
  path: string
  start_line?: number
  end_line?: number
  content?: string
}

export interface AiChatSkill {
  id: string
  name: string
  description: string
  slash: string
  mode: AiChatMode
  tools: string[]
  context: string[]
  source: 'builtin' | 'project'
  /** 能不能用 /slash 调用（false = 不进斜杠菜单，只能按 skill_id 指定） */
  user_invocable: boolean
  /** 是否列入系统提示词里的「可用技能」目录 */
  model_invocable: boolean
}

/** 对话面板的内置指令：宿主自己执行的固定动作，不请求模型 */
export interface AiChatCommand {
  id: string
  name: string
  /** 输入框里的斜杠指令名，不含前导 / */
  slash: string
  description: string
}

/** 消息上记录的本轮所用技能 */
export interface AiChatSkillRef {
  id: string
  name: string
  slash?: string
  active_file?: string
}

export interface AiChatRequest {
  message: string
  images?: string[]
  references?: AiChatReference[]
  mode: AiChatMode
  approval_mode: AiApprovalMode
  model_id: string
  session_id: string
  /** 对话归属：文档页传 docs、接口测试页传 apitest，新建会话时生效 */
  scope?: AiChatScope
  skill_id?: string
  active_file?: string
  /** 编辑某条历史用户消息时携带其 ID，后端会先截断该消息及其后的对话 */
  edit_message_id?: string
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

/** 设为全局默认连接 */
export function setDefaultAiModel(modelId: string): Promise<AiModelConfig> {
  return api.post<AiModelConfig>(`/ai/models/${encodeURIComponent(modelId)}/default`, {})
}

/** 启用 / 停用连接 */
export function setAiModelEnabled(modelId: string, enabled: boolean): Promise<AiModelConfig> {
  return api.put<AiModelConfig>(`/ai/models/${encodeURIComponent(modelId)}/enabled`, { enabled })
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

/** 获取项目可用技能（内置 + 项目级 `.monthdev/skills`） */
export function listAiChatSkills(projectId: string): Promise<AiChatSkill[]> {
  return api.get<AiChatSkill[]>(`/projects/${encodeURIComponent(projectId)}/skills`)
}

/** 获取对话面板的内置指令（执行器在前端，注册表在后端） */
export function listAiChatCommands(): Promise<AiChatCommand[]> {
  return api.get<AiChatCommand[]>('/chat/commands')
}

export function listAiChatSessions(
  projectId: string,
  scope: AiChatScope = 'code',
): Promise<AiChatSession[]> {
  const query = scope === 'code' ? '' : `?scope=${scope}`
  return api.get<AiChatSession[]>(
    `/projects/${encodeURIComponent(projectId)}/chat/sessions${query}`,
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

export function setAiChatSessionPinned(
  sessionId: string,
  pinned: boolean,
): Promise<AiChatSession> {
  return api.patch<AiChatSession>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/pinned`,
    { pinned },
  )
}

export function deleteAiChatSession(sessionId: string): Promise<void> {
  return api.delete<void>(`/chat/sessions/${encodeURIComponent(sessionId)}`)
}

/** 输入框草稿：文本、引用、技能与图片附件 */
export interface AiChatDraft {
  content: string
  references: AiChatReference[]
  skill: AiChatSkillRef | null
  /** data URL 列表，与输入框里的附件结构一致 */
  images: string[]
  updated_at: string
}

export interface SaveAiChatDraftInput {
  /** 空串表示未落库的新对话 */
  session_id: string
  /** 草稿归属：文档页传 docs、接口测试页传 apitest，未落库新对话的草稿分开存 */
  scope?: AiChatScope
  content: string
  references: AiChatReference[]
  skill: AiChatSkillRef | null
  /** 不传表示图片未变，服务端保留原有附件 */
  images?: string[]
}

/** 读取某个会话的输入框草稿；没有保存过时返回空草稿。 */
export function getAiChatDraft(
  projectId: string,
  sessionId = '',
  scope: AiChatScope = 'code',
): Promise<AiChatDraft> {
  const params = new URLSearchParams()
  if (sessionId) params.set('session_id', sessionId)
  if (scope !== 'code') params.set('scope', scope)
  const query = params.toString()
  return api.get<AiChatDraft>(
    `/projects/${encodeURIComponent(projectId)}/chat/draft${query ? `?${query}` : ''}`,
  )
}

/** 保存输入框草稿；内容、引用、技能与图片都为空时服务端会自动清空。 */
export function saveAiChatDraft(
  projectId: string,
  input: SaveAiChatDraftInput,
): Promise<AiChatDraft> {
  return api.put<AiChatDraft>(`/projects/${encodeURIComponent(projectId)}/chat/draft`, input)
}

/** 清空某个会话的输入框草稿（含图片附件）。 */
export function clearAiChatDraft(
  projectId: string,
  sessionId = '',
  scope: AiChatScope = 'code',
): Promise<void> {
  const params = new URLSearchParams()
  if (sessionId) params.set('session_id', sessionId)
  if (scope !== 'code') params.set('scope', scope)
  const query = params.toString()
  return api.delete<void>(
    `/projects/${encodeURIComponent(projectId)}/chat/draft${query ? `?${query}` : ''}`,
  )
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

export interface AiChatCompactResult {
  compacted: boolean
  compacted_messages: number
  tokens_before: number
  tokens_after: number
  summary_tokens: number
  summary_seq: number
}

/** 手动压缩会话上下文：将历史消息合并成摘要，后续对话从摘要继续。 */
export function compactAiChatSession(
  sessionId: string,
  input: { model_id?: string } = {},
): Promise<AiChatCompactResult> {
  return api.post<AiChatCompactResult>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/compact`,
    input,
  )
}

export interface AiChatRewindPreview {
  removed_messages: number
  files: string[]
}

export interface AiChatRewindResult {
  removed_messages: number
  restored_files: string[]
  failed_files: Array<{ path: string; error: string }>
}

/** 预览回退到某条用户消息之前会删除的消息数与涉及文件 */
export function previewAiChatRewind(
  sessionId: string,
  messageId: string,
): Promise<AiChatRewindPreview> {
  return api.get<AiChatRewindPreview>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/rewind-preview?message_id=${encodeURIComponent(messageId)}`,
  )
}

/** 回退到某条用户消息之前：按需恢复文件并删除该消息及其后的对话 */
export function rewindAiChatSession(
  sessionId: string,
  input: { message_id: string; restore_code?: boolean },
): Promise<AiChatRewindResult> {
  return api.post<AiChatRewindResult>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/rewind`,
    input,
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
    TURN_IDLE_TIMEOUT,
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
    TURN_IDLE_TIMEOUT,
  )
}

/** 会话当前是否有正在进行的回答，供前端判断是否续接；last_message_id 用于发现本地落后。 */
export interface AiChatLiveTurn {
  active: boolean
  turn_id: string
  user_message_id: string
  assistant_message_id: string
  last_message_id?: string
  /** 数据库最后一条消息的状态：streaming / done / stopped / error */
  last_message_status?: string
}

export function getLiveAiChatTurn(sessionId: string): Promise<AiChatLiveTurn> {
  return api.get<AiChatLiveTurn>(`/chat/sessions/${encodeURIComponent(sessionId)}/live`)
}

/** 续接一轮仍在进行的回答：服务端从头发送全部事件，再实时跟随到结束。 */
export function streamAiChatTurn(
  turnId: string,
  onEvent: (event: AiChatEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  return getStream(
    `/chat/turns/${encodeURIComponent(turnId)}/stream`,
    (data) => onEvent(data as AiChatEvent),
    signal,
    TURN_IDLE_TIMEOUT,
  )
}

/** 主动停止会话当前正在进行的回答（由后端中断，不依赖断开连接）。 */
export function stopAiChatTurn(sessionId: string): Promise<void> {
  return api.post<void>(`/chat/sessions/${encodeURIComponent(sessionId)}/stop`, {})
}

/** 运行中切换本轮审批方式：等待审批时也能改成自动审批，后续工具调用立即生效。 */
export function setAiTurnApprovalMode(
  sessionId: string,
  approvalMode: 'auto' | 'ask'
): Promise<{ approval_mode: 'auto' | 'ask' }> {
  return api.post<{ approval_mode: 'auto' | 'ask' }>(
    `/chat/sessions/${encodeURIComponent(sessionId)}/approval-mode`,
    { approval_mode: approvalMode }
  )
}

export function resolveAiApproval(approvalId: string, approved: boolean): Promise<void> {
  return api.post<void>(`/chat/approvals/${encodeURIComponent(approvalId)}`, { approved })
}

export function resolveAiQuestion(
  questionId: string,
  answers: string[][],
  canceled = false,
): Promise<void> {
  return api.post<void>(`/chat/questions/${encodeURIComponent(questionId)}`, {
    answers,
    canceled,
  })
}
