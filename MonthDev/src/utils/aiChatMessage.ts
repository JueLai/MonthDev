/** 对话消息类型与后端 DTO 的归一化：把落库消息还原成界面可用的消息结构。 */

import type {
  AiChatMessageDto,
  AiChatQuestion,
  AiChatQuestionItem,
  AiChatReference,
  AiChatSkillRef,
  AiToolDetail,
} from '../api/aiChat'
import { resolveApiAsset } from '../api/client'

export interface AiToolApproval {
  id: string
  state: 'pending' | 'approved' | 'rejected' | 'canceled'
}

export type AiChatBlock =
  | { type: 'text'; text: string }
  | { type: 'think'; text: string }
  | {
      type: 'compaction'
      scope: 'history' | 'turn'
      compacted_messages: number
      tokens_before: number
      tokens_after: number
    }
  | {
      type: 'tool'
      id: string
      tool: string
      title: string
      summary: string
      state: 'running' | 'done' | 'error' | 'stopped'
      detail: AiToolDetail | null
      approval: AiToolApproval | null
      /** ask_user 工具的交互问答状态 */
      question: AiChatQuestion | null
    }

export interface AiChatMessage {
  id: string
  /** 后端落库后的真实消息 ID，尚未落库的本地消息为空 */
  serverId?: string
  /** 后端落库后的消息序号（会话内递增），用于判断上下文快照是否已被历史摘要取代 */
  seq?: number
  role: 'user' | 'assistant'
  text: string
  images: string[]
  references: AiChatReference[]
  /** 本轮显式使用的技能 */
  skill?: AiChatSkillRef
  blocks: AiChatBlock[]
  error: string
  streaming: boolean
  /** 本轮使用的模型 ID */
  modelId?: string
  /** 本轮消耗的输入/输出 token 数（多步累加） */
  inputTokens?: number
  outputTokens?: number
  /** 输入 token 中缓存命中/未命中的数量 */
  cacheHitTokens?: number
  cacheMissTokens?: number
  /** 最后一次模型调用时的上下文 token 数 */
  contextTokens?: number
  /** 本轮输入中系统提示词的估算 token 数 */
  contextSystemTokens?: number
  /** 本轮输入中工具调用（含工具定义与结果）的估算 token 数 */
  contextToolTokens?: number
  /** 本轮模型 API 调用累计耗时（毫秒），用于计算吞吐速度 */
  apiDurationMs?: number
  /** 本轮开始时间戳，用于流式过程中计算已耗时 */
  startedAt?: number
  /** 本轮执行总耗时（毫秒），结束后写入 */
  durationMs?: number
}

/** 对话的上下文统计：构成取最后一次模型调用的快照，输入输出为累计消耗 */
export interface AiChatContextTotals {
  /** 系统提示词（含规则、技能与历史摘要） */
  system: number
  /** 工具调用（含工具定义、调用参数与结果） */
  tool: number
  /** 对话内容（用户与助手文本） */
  dialog: number
  /** 当前上下文占用（最后一次模型调用的输入 token 数），用于计算使用率 */
  context: number
  /** 输入总量（累计） */
  input: number
  /** 输出总量（累计） */
  output: number
  /** 总量（累计输入 + 累计输出） */
  total: number
}

function normalizeApproval(raw: unknown): AiToolApproval | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const id = typeof value.id === 'string' ? value.id : ''
  const state = value.state
  if (!id) return null
  if (state !== 'pending' && state !== 'approved' && state !== 'rejected' && state !== 'canceled') {
    return null
  }
  return { id, state }
}

/** 还原 ask_user 工具的问答状态，非法结构返回 null。 */
function normalizeQuestion(raw: unknown): AiChatQuestion | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const id = String(value.id ?? '').trim()
  if (!id) return null
  const state = value.state
  const rawQuestions = Array.isArray(value.questions) ? value.questions : []
  const questions = rawQuestions
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const q = item as Record<string, unknown>
      const question = String(q.question ?? '').trim()
      if (!question) return null
      const rawOptions = Array.isArray(q.options) ? q.options : []
      const options = rawOptions
        .map((option) => {
          if (!option || typeof option !== 'object') return null
          const opt = option as Record<string, unknown>
          const label = String(opt.label ?? '').trim()
          if (!label) return null
          const description = String(opt.description ?? '').trim()
          const recommended = opt.recommended === true
          return {
            label,
            ...(description ? { description } : {}),
            ...(recommended ? { recommended: true } : {}),
          }
        })
        .filter(
          (option): option is { label: string; description?: string; recommended?: boolean } =>
            Boolean(option)
        )
      const header = String(q.header ?? '').trim()
      const rawType = String(q.type ?? '').trim().toLowerCase()
      const type: AiChatQuestionItem['type'] =
        rawType === 'plan'
          ? 'plan'
          : rawType === 'multi' || q.multi_select
            ? 'multi'
            : 'single'
      return {
        question,
        ...(header ? { header } : {}),
        type,
        ...(type === 'multi' ? { multi_select: true } : {}),
        options: type === 'plan' ? [] : options,
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
  if (!questions.length) return null
  const answers = Array.isArray(value.answers)
    ? value.answers.map((item) =>
        Array.isArray(item) ? item.map((entry) => String(entry)) : [],
      )
    : []
  return {
    id,
    state: state === 'answered' || state === 'canceled' ? state : 'pending',
    questions,
    answers,
  }
}

/** 还原后端落库的渲染块 JSON，非法项直接丢弃。 */
function normalizeBlocks(raw: unknown): AiChatBlock[] {
  if (!Array.isArray(raw)) return []
  const result: AiChatBlock[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    if (value.type === 'text' && typeof value.text === 'string') {
      result.push({ type: 'text', text: value.text })
      continue
    }
    if (value.type === 'think' && typeof value.text === 'string') {
      result.push({ type: 'think', text: value.text })
      continue
    }
    if (value.type === 'compaction') {
      result.push({
        type: 'compaction',
        scope: value.scope === 'turn' ? 'turn' : 'history',
        compacted_messages: Number(value.compacted_messages ?? 0) || 0,
        tokens_before: Number(value.tokens_before ?? 0) || 0,
        tokens_after: Number(value.tokens_after ?? 0) || 0,
      })
      continue
    }
    if (value.type !== 'tool') continue
    const state = value.state
    result.push({
      type: 'tool',
      id: String(value.id ?? ''),
      tool: String(value.tool ?? 'read'),
      title: String(value.title ?? ''),
      summary: String(value.summary ?? ''),
      state: state === 'running' || state === 'error' || state === 'stopped' ? state : 'done',
      detail: value.detail && typeof value.detail === 'object' ? (value.detail as AiToolDetail) : null,
      approval: normalizeApproval(value.approval),
      question: normalizeQuestion(value.question),
    })
  }
  return result
}

/** 从用户消息的 blocks 中恢复主动引用的文件与代码选区。 */
function extractReferences(raw: unknown): AiChatReference[] {
  if (!Array.isArray(raw)) return []
  const result: AiChatReference[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const block = item as Record<string, unknown>
    if (block.type !== 'reference' || !block.ref || typeof block.ref !== 'object') continue
    const ref = block.ref as Record<string, unknown>
    const type = ref.type === 'selection' ? 'selection' : ref.type === 'file' ? 'file' : ''
    const path = String(ref.path ?? '').trim()
    if (!type || !path) continue
    result.push({
      type,
      path,
      ...(typeof ref.start_line === 'number' ? { start_line: ref.start_line } : {}),
      ...(typeof ref.end_line === 'number' ? { end_line: ref.end_line } : {}),
      ...(typeof ref.content === 'string' ? { content: ref.content } : {}),
    })
  }
  return result
}

/** 从用户消息的 blocks 中恢复本轮使用的技能。 */
function extractSkill(raw: unknown): AiChatSkillRef | undefined {
  if (!Array.isArray(raw)) return undefined
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const block = item as Record<string, unknown>
    if (block.type !== 'skill') continue
    const id = String(block.id ?? '').trim()
    const name = String(block.name ?? '').trim()
    if (!id || !name) continue
    const slash = String(block.slash ?? '').trim()
    const activeFile = String(block.active_file ?? '').trim()
    return {
      id,
      name,
      ...(slash ? { slash } : {}),
      ...(activeFile ? { active_file: activeFile } : {}),
    }
  }
  return undefined
}

/** 把落库消息转成界面消息；遗留的运行态与待审批状态统一收尾。 */
export function messageFromDto(item: AiChatMessageDto): AiChatMessage {
  const blocks = normalizeBlocks(item.blocks)
  for (const block of blocks) {
    if (block.type !== 'tool') continue
    if (block.state === 'running') block.state = 'stopped'
    if (block.approval?.state === 'pending') block.approval.state = 'canceled'
    if (block.question?.state === 'pending') block.question.state = 'canceled'
  }
  const started = Date.parse(item.created_at)
  const updated = Date.parse(item.updated_at)
  // 还在流的消息 updated_at 是中间落库时间，拿它算耗时会把后到的耗时当成最终值，因此不给耗时
  const durationMs =
    item.status !== 'streaming' && Number.isFinite(started) && Number.isFinite(updated) && updated >= started
      ? updated - started
      : 0
  const skill = extractSkill(item.blocks)
  return {
    id: item.id,
    serverId: item.id,
    ...(item.seq ? { seq: item.seq } : {}),
    role: item.role,
    text: item.role === 'user' ? item.content : '',
    images: (Array.isArray(item.images) ? item.images : [])
      .map((image) => resolveApiAsset(image?.url || ''))
      .filter(Boolean),
    references: extractReferences(item.blocks),
    ...(skill ? { skill } : {}),
    blocks,
    error: item.error || '',
    streaming: false,
    ...(item.model_id ? { modelId: item.model_id } : {}),
    ...(item.role === 'assistant'
      ? {
          inputTokens: item.tokens_in || 0,
          outputTokens: item.tokens_out || 0,
          cacheHitTokens: item.cache_hit_tokens || 0,
          cacheMissTokens: item.cache_miss_tokens || 0,
          contextTokens: item.context_tokens || item.tokens_in || 0,
          contextSystemTokens: item.context_system_tokens || 0,
          contextToolTokens: item.context_tool_tokens || 0,
          apiDurationMs: item.api_duration_ms || 0,
        }
      : {}),
    ...(Number.isFinite(started) ? { startedAt: started } : {}),
    ...(durationMs > 0 ? { durationMs } : {}),
  }
}
