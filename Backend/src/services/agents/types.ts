/** Agent 运行时内部类型。 */

export type Dict = Record<string, unknown>

/** 模型或运行时配置缺失。 */
export class AgentConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AgentConfigError'
  }
}

export interface ToolCall {
  id: string
  name: string
  arguments: Dict
  error: string | null
}

export interface ProviderResult {
  content: string
  reasoning: string
  tool_calls: ToolCall[]
  raw_message: Dict
  input_tokens: number
  output_tokens: number
  /** 输入 token 中命中上下文缓存的部分 */
  cache_hit_tokens: number
  /** 输入 token 中未命中缓存的部分 */
  cache_miss_tokens: number
  /** 本次模型 API 调用耗时（毫秒），用于计算 tokens 吞吐速度 */
  duration_ms: number
}

export interface ToolOutcome {
  result: Dict
  tool: string
  title: string
  summary: string
  detail: Dict
  state: string
  finished: boolean
  finish_summary: string
  verification: string
  next_steps: string
  open_questions: string[]
  progress: number | null
  acceptance: Array<Dict> | null
}

export function toolOutcome(init: Partial<ToolOutcome> & { result: Dict; tool: string; title: string; summary: string }): ToolOutcome {
  return {
    detail: {},
    state: 'done',
    finished: false,
    finish_summary: '',
    verification: '',
    next_steps: '',
    open_questions: [],
    progress: null,
    acceptance: null,
    ...init,
  }
}
