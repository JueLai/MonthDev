/** 代码页 AI 对话的上下文估算、预算计算与分层压缩。 */

import { settings } from '../../config.js'
import { OpenAICompatibleProvider } from './providers.js'
import type { Dict } from './types.js'

export interface HistoryItem {
  seq: number
  role: 'user' | 'assistant'
  content: string
  images: string[]
  /** assistant 消息本轮原样保存的模型消息（含 tool_calls 与 tool 结果），有值时直接回放 */
  rawMessages?: Dict[]
}

export interface ContextBudget {
  windowTokens: number
  triggerTokens: number
  outputReserve: number
  safetyBuffer: number
}

export interface CompactionStats {
  scope: 'history' | 'turn'
  compacted_messages: number
  tokens_before: number
  tokens_after: number
  summary_tokens: number
  summary_seq: number
}

const CJK_RE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/
/** 单张图片按固定 token 估算，避免把 base64 文本按字符展开计数。 */
const IMAGE_TOKEN_ESTIMATE = 1500
/** 历史单条消息进入上下文时的字符上限，与原有规则保持一致。 */
const MAX_HISTORY_MESSAGE_CHARS = 8000
/** 较早工具结果被微压缩后保留的预览 token 数。 */
const COMPACTED_TOOL_PREVIEW_TOKENS = 120
/** 紧急兜底时工具结果保留的预览 token 数。 */
const EMERGENCY_TOOL_PREVIEW_TOKENS = 60
/** 摘要请求超时时间。 */
const SUMMARY_TIMEOUT_MS = 60_000
const SUMMARY_SYSTEM_PROMPT = `你是对话上下文压缩助手。请把“已有摘要”和“新增对话”合并更新为一份新的中文摘要，供 AI 助手在后续对话中继续工作使用。
要求：
1. 只输出摘要正文，不要客套话，也不要“以下是摘要”等前缀。
2. 按以下小节组织，没有内容的小节写“无”：
## 用户目标与约束
## 已确认事实与关键信息
## 涉及文件与改动
## 错误与修复
## 待办与当前进展
3. 保留用户明确提出的要求、偏好、约束和纠正；保留关键路径、函数名、行号、命令与重要结论。
4. 去掉寒暄、重复内容和已失效的中间过程，精简但不要遗漏影响后续工作的信息。
5. 不要编造未出现的信息。`

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

// ------------------------------------------------------------ Token 估算

export function estimateTextTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const char of text) {
    if (CJK_RE.test(char)) cjk += 1
    else other += 1
  }
  return Math.ceil(cjk + other / 3.5)
}

export function estimateContentTokens(content: unknown): number {
  if (typeof content === 'string') return estimateTextTokens(content)
  if (Array.isArray(content)) {
    let total = 0
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      const item = part as Dict
      if (item.type === 'text' && typeof item.text === 'string') {
        total += estimateTextTokens(item.text)
      } else if (item.type === 'image_url') {
        total += IMAGE_TOKEN_ESTIMATE
      } else {
        total += estimateTextTokens(JSON.stringify(item))
      }
    }
    return total
  }
  if (content === null || content === undefined) return 0
  return estimateTextTokens(String(content))
}

export function estimateMessageTokens(message: Dict): number {
  let total = estimateContentTokens(message.content) + 4
  if (Array.isArray(message.tool_calls)) {
    total += estimateTextTokens(JSON.stringify(message.tool_calls))
  }
  return total
}

export function estimateMessagesTokens(messages: Dict[]): number {
  let total = 0
  for (const message of messages) total += estimateMessageTokens(message)
  return total
}

function clipTextToTokens(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return ''
  if (estimateTextTokens(text) <= maxTokens) return text
  let low = 0
  let high = text.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (estimateTextTokens(text.slice(0, mid)) <= maxTokens) low = mid
    else high = mid - 1
  }
  return text.slice(0, low)
}

// ------------------------------------------------------------ 预算

/** 已知模型族的上下文窗口，用于模型未显式配置 context_window 时兜底推断。 */
const KNOWN_MODEL_WINDOWS: Array<{ pattern: RegExp; tokens: number; label: string }> = [
  { pattern: /deepseek/i, tokens: 128_000, label: 'DeepSeek' },
]

export interface ContextWindowDetail {
  tokens: number
  /** model=模型显式配置；inferred=按已知模型族推断；default=服务端默认值 */
  source: 'model' | 'inferred' | 'default'
  /** 推断来源说明，例如 DeepSeek；未推断时为空串 */
  label: string
}

/**
 * 解析有效上下文窗口：模型配置优先，其次按已知模型族推断，最后回退全局默认。
 * 未配置时直接回退默认窗口会让使用率被严重低估，自动压缩也永远不触发。
 */
export function resolveContextWindowDetail(model: Dict): ContextWindowDetail {
  const configured = Number(model.context_window)
  if (Number.isFinite(configured) && configured >= 1000) {
    return { tokens: Math.round(configured), source: 'model', label: '' }
  }
  const name = `${String(model.model ?? '')} ${String(model.name ?? '')}`
  const known = KNOWN_MODEL_WINDOWS.find((item) => item.pattern.test(name))
  if (known) return { tokens: known.tokens, source: 'inferred', label: known.label }
  return { tokens: settings.chatContextWindow, source: 'default', label: '' }
}

/** 解析有效上下文窗口（仅取 token 数）。 */
export function resolveContextWindow(model: Dict): number {
  return resolveContextWindowDetail(model).tokens
}

/** 计算压缩触发阈值：模型绝对阈值优先，其次按窗口比例并扣除输出预留与安全余量。 */
export function resolveBudget(model: Dict): ContextBudget {
  const windowTokens = resolveContextWindow(model)
  const modelMax = Number(model.max_tokens)
  const configuredReserve =
    Number.isFinite(modelMax) && modelMax > 0
      ? Math.round(modelMax)
      : settings.chatContextOutputReserve
  const outputReserve = Math.min(configuredReserve, Math.floor(windowTokens * 0.25))
  const safetyBuffer = Math.min(settings.chatContextSafetyBuffer, Math.floor(windowTokens * 0.1))
  const windowCap = Math.max(1000, windowTokens - outputReserve - safetyBuffer)

  const absolute = Number(model.compact_tokens)
  let triggerTokens: number
  if (Number.isFinite(absolute) && absolute > 0) {
    triggerTokens = Math.min(Math.round(absolute), windowCap)
  } else {
    const configuredRatio = Number(model.compact_ratio)
    const ratio =
      Number.isFinite(configuredRatio) && configuredRatio > 0
        ? clamp(configuredRatio, 0.3, 0.95)
        : settings.chatContextCompactRatio
    triggerTokens = Math.min(Math.floor(windowTokens * ratio), windowCap)
  }

  return {
    windowTokens,
    triggerTokens: Math.max(1000, triggerTokens),
    outputReserve,
    safetyBuffer,
  }
}

// ------------------------------------------------------------ 历史消息转换

/** 构造用户消息内容：无图片时保持纯文本，有图片时使用多模态分段格式。 */
export function createUserContent(text: string, images: string[]): unknown {
  if (images.length === 0) return text
  const parts: Dict[] = []
  if (text) parts.push({ type: 'text', text })
  for (const url of images) parts.push({ type: 'image_url', image_url: { url } })
  return parts
}

function estimateHistoryItemTokens(item: HistoryItem): number {
  if (item.role === 'assistant' && item.rawMessages && item.rawMessages.length > 0) {
    return estimateMessagesTokens(item.rawMessages) + item.images.length * IMAGE_TOKEN_ESTIMATE
  }
  const content =
    item.role === 'user'
      ? (item.content ?? '')
      : (item.content ?? '').slice(0, MAX_HISTORY_MESSAGE_CHARS)
  return estimateTextTokens(content) + item.images.length * IMAGE_TOKEN_ESTIMATE + 4
}

/**
 * 选择历史中保留原图的用户消息。
 * 默认「追加式」：已有图片一律保留，历史只追加不改写，前缀缓存可以持续命中；
 * 只有图片估算 token 超过预算时才批量回收较旧图片（滞回：一次回收到预算的一半，避免每轮都改写）。
 */
function selectKeptImageSeqs(history: HistoryItem[]): Set<number> {
  const kept = new Set<number>()
  const withImages = history.filter((item) => item.role === 'user' && item.images.length > 0)
  if (withImages.length === 0) return kept

  // 记忆下限：最近若干轮用户消息的图片无条件保留
  const floor = new Set<number>()
  let userTurns = 0
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index]
    if (!item || item.role !== 'user') continue
    userTurns += 1
    if (userTurns <= settings.chatContextKeepImageTurns) floor.add(item.seq)
  }

  const totalTokens = withImages.reduce((sum, item) => sum + item.images.length, 0) * IMAGE_TOKEN_ESTIMATE
  const budget = settings.chatContextImageTokenBudget
  const cap = totalTokens <= budget ? totalTokens : Math.floor(budget / 2)

  let acc = 0
  for (let index = withImages.length - 1; index >= 0; index -= 1) {
    const item = withImages[index]
    if (!item) continue
    const cost = item.images.length * IMAGE_TOKEN_ESTIMATE
    if (floor.has(item.seq) || acc + cost <= cap) {
      kept.add(item.seq)
      acc += cost
    }
  }
  return kept
}

/**
 * 历史消息转模型消息：
 * 按 selectKeptImageSeqs 决定哪些图片保留原图，被回收的替换为文字占位；
 * assistant 有原样模型消息时直接回放，用户文本原样保留，其余消息按字符上限截断。
 */
export function historyToMessages(history: HistoryItem[]): Dict[] {
  const keepImages = selectKeptImageSeqs(history)

  const messages: Dict[] = []
  for (const item of history) {
    if (item.role === 'user') {
      // 用户消息按原样发送文本回放，不再截断，避免改写上一轮内容导致前缀缓存失效
      let content = item.content ?? ''
      const images = keepImages.has(item.seq) ? item.images : []
      if (item.images.length > 0 && images.length === 0) {
        content = content
          ? `${content}\n\n[用户发送的图片已省略]`
          : '[用户曾发送图片，历史上下文中已省略]'
      }
      if (!content && images.length === 0) continue
      messages.push({ role: 'user', content: createUserContent(content, images) })
      continue
    }
    // 有原样模型消息时直接回放，避免汇总改写历史导致前缀缓存失效
    if (item.rawMessages && item.rawMessages.length > 0) {
      for (const raw of item.rawMessages) messages.push({ ...raw })
      continue
    }
    const content = (item.content ?? '').slice(0, MAX_HISTORY_MESSAGE_CHARS)
    if (content) messages.push({ role: 'assistant', content })
  }
  return messages
}

export function buildModelMessages(
  systemText: string,
  summary: string,
  historyMessages: Dict[],
  currentContent: unknown
): Dict[] {
  const trimmedSummary = summary.trim()
  const system = trimmedSummary
    ? `${systemText}\n\n【历史会话摘要】\n${trimmedSummary}`
    : systemText
  return [
    { role: 'system', content: system },
    ...historyMessages,
    { role: 'user', content: currentContent },
  ]
}

// ------------------------------------------------------------ 历史压缩（跨轮摘要）

/** 将一条历史转成摘要可读文本；assistant 有原样模型消息时把工具调用与结果也展开。 */
function historyItemText(item: HistoryItem): string {
  if (item.role === 'assistant' && item.rawMessages && item.rawMessages.length > 0) {
    const parts: string[] = []
    for (const message of item.rawMessages) {
      const text = typeof message.content === 'string' ? message.content.trim() : ''
      if (message.role === 'assistant') {
        if (text) parts.push(text)
        const calls = Array.isArray(message.tool_calls) ? (message.tool_calls as Dict[]) : []
        for (const call of calls) {
          const fn = (call?.function ?? {}) as Dict
          const name = String(fn.name ?? '').trim()
          const args = String(fn.arguments ?? '').trim()
          if (name) parts.push(`[调用工具] ${name}(${args.slice(0, 500)})`)
        }
      } else if (message.role === 'tool' && text) {
        parts.push(`[工具结果] ${text.slice(0, 1000)}`)
      }
    }
    return parts.join('\n')
  }
  return (item.content ?? '').trim()
}

function transcriptFromHistory(items: HistoryItem[]): string {
  const lines: string[] = []
  for (const item of items) {
    const label = item.role === 'user' ? '用户' : '助手'
    let text = historyItemText(item)
    if (item.images.length > 0) {
      text = text ? `${text}\n[附带了 ${item.images.length} 张图片]` : `[附带了 ${item.images.length} 张图片]`
    }
    if (!text) continue
    lines.push(`【${label}】\n${text}`)
  }
  return lines.join('\n\n')
}

async function requestSummary(
  model: Dict,
  previousSummary: string,
  transcript: string,
  signal?: AbortSignal
): Promise<string> {
  const provider = new OpenAICompatibleProvider([], {
    ...model,
    temperature: 0.2,
    max_tokens: settings.chatContextSummaryTokens,
  })
  const timeout = AbortSignal.timeout(SUMMARY_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([timeout, signal]) : timeout
  const content = previousSummary.trim()
    ? `已有摘要：\n${previousSummary.trim()}\n\n新增对话：\n${transcript}`
    : `新增对话：\n${transcript}`
  const result = await provider.complete(
    [
      { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
      { role: 'user', content },
    ],
    combined
  )
  const summary = result.content.trim()
  if (!summary) throw new Error('模型返回的摘要为空')
  return summary
}

/** 将待压缩历史分块增量总结，避免摘要请求本身超过模型窗口。 */
async function summarizeInChunks(
  model: Dict,
  budget: ContextBudget,
  previousSummary: string,
  items: HistoryItem[],
  signal?: AbortSignal
): Promise<string> {
  const usable = Math.max(
    4000,
    budget.windowTokens - budget.outputReserve - budget.safetyBuffer
  )
  // 预留一部分空间给已有摘要与提示词
  const inputBudget = Math.max(2000, Math.floor(usable * 0.5))
  const chunkLimit = Math.max(1500, Math.floor(inputBudget * 0.8))

  let current = previousSummary.trim()
  let chunk: HistoryItem[] = []
  let chunkTokens = 0

  const flush = async (): Promise<void> => {
    if (chunk.length === 0) return
    current = await requestSummary(model, current, transcriptFromHistory(chunk), signal)
    chunk = []
    chunkTokens = 0
  }

  for (const item of items) {
    const itemTokens = estimateHistoryItemTokens(item)
    if (itemTokens > chunkLimit) {
      await flush()
      const clipped: HistoryItem = {
        ...item,
        rawMessages: undefined,
        content: `${clipTextToTokens(historyItemText(item), chunkLimit)}\n...[过长内容已截断]`,
      }
      chunk.push(clipped)
      chunkTokens = chunkLimit
      await flush()
      continue
    }
    if (chunkTokens + itemTokens > chunkLimit) await flush()
    chunk.push(item)
    chunkTokens += itemTokens
  }
  await flush()
  return current
}

/** 自动压缩时选择“需要摘要的旧消息”和“保留原文的最近消息”。 */
export function pickCompactionSplit(
  history: HistoryItem[],
  triggerTokens: number
): { toCompact: HistoryItem[]; tail: HistoryItem[] } {
  const keepBudget = Math.max(
    1000,
    Math.floor(triggerTokens * settings.chatContextKeepRecentRatio)
  )
  let cut = history.length
  let keptTokens = 0
  while (cut > 0) {
    const item = history[cut - 1]
    if (!item) break
    const tokens = estimateHistoryItemTokens(item)
    if (history.length - cut >= 1 && keptTokens + tokens > keepBudget) break
    keptTokens += tokens
    cut -= 1
  }
  // 保留区从用户消息开始，避免只保留半轮对话
  while (cut > 0 && history[cut]?.role !== 'user') cut -= 1
  // 整段历史都落在保留区时，至少压缩最近一条用户消息之前的消息
  if (cut === 0) {
    for (let index = history.length - 1; index >= 0; index -= 1) {
      if (history[index]?.role === 'user') {
        cut = index
        break
      }
    }
  }
  if (cut <= 0) return { toCompact: [], tail: history }
  return { toCompact: history.slice(0, cut), tail: history.slice(cut) }
}

export interface HistoryCompactionInput {
  model: Dict
  budget: ContextBudget
  systemText: string
  summary: string
  history: HistoryItem[]
  currentContent: unknown
  mode: 'auto' | 'manual'
  signal?: AbortSignal
}

export interface HistoryCompactionResult {
  summary: string
  summarySeq: number
  remaining: HistoryItem[]
  stats: CompactionStats
}

/** 生成新的历史摘要并返回压缩统计；不直接写库，由调用方持久化。 */
export async function compactHistory(
  input: HistoryCompactionInput
): Promise<HistoryCompactionResult | null> {
  const { history, model, budget, summary } = input
  if (history.length === 0) return null

  let toCompact: HistoryItem[]
  let remaining: HistoryItem[]
  if (input.mode === 'manual') {
    toCompact = history
    remaining = []
  } else {
    const split = pickCompactionSplit(history, budget.triggerTokens)
    toCompact = split.toCompact
    remaining = split.tail
  }
  if (toCompact.length === 0) return null

  const tokensBefore = estimateMessagesTokens(
    buildModelMessages(
      input.systemText,
      summary,
      historyToMessages(history),
      input.currentContent
    )
  )
  const nextSummary = await summarizeInChunks(model, budget, summary, toCompact, input.signal)
  const summarySeq = toCompact[toCompact.length - 1]?.seq ?? 0
  const summaryTokens = estimateTextTokens(nextSummary)
  const tokensAfter = estimateMessagesTokens(
    buildModelMessages(
      input.systemText,
      nextSummary,
      historyToMessages(remaining),
      input.currentContent
    )
  )

  return {
    summary: nextSummary,
    summarySeq,
    remaining,
    stats: {
      scope: 'history',
      compacted_messages: toCompact.length,
      tokens_before: tokensBefore,
      tokens_after: tokensAfter,
      summary_tokens: summaryTokens,
      summary_seq: summarySeq,
    },
  }
}

/** 摘要失败或无法压缩时的确定性兜底：从最旧历史开始裁剪，尽量保留最近对话。 */
export function trimHistoryToFit(
  history: HistoryItem[],
  overheadTokens: number,
  triggerTokens: number
): HistoryItem[] {
  let items = [...history]
  while (items.length > 1) {
    const total = overheadTokens + estimateMessagesTokens(historyToMessages(items))
    if (total <= triggerTokens) break
    items = items.slice(1)
    while (items.length > 1 && items[0]?.role !== 'user') items = items.slice(1)
  }
  return items
}

// ------------------------------------------------------------ 本轮原样消息

/**
 * 清理本轮要原样落库的 assistant/tool 模型消息：
 * 丢弃未配对的 tool 调用与结果，避免下一轮历史出现非法配对破坏请求或前缀缓存。
 */
export function sanitizeTurnMessages(messages: Dict[]): Dict[] {
  const result: Dict[] = []
  let index = 0
  while (index < messages.length) {
    const message = messages[index]
    if (!message) {
      index += 1
      continue
    }
    if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      const toolMessages: Dict[] = []
      let next = index + 1
      while (next < messages.length && messages[next]?.role === 'tool') {
        toolMessages.push(messages[next] as Dict)
        next += 1
      }
      const byId = new Map<string, Dict>()
      for (const tool of toolMessages) {
        const id = String(tool.tool_call_id ?? '')
        if (id && !byId.has(id)) byId.set(id, tool)
      }
      const calls: Dict[] = []
      const matched: Dict[] = []
      for (const call of message.tool_calls as Dict[]) {
        const id = String(call?.id ?? '')
        const tool = id ? byId.get(id) : undefined
        if (!tool) continue
        calls.push(call)
        matched.push(tool)
      }
      const content = typeof message.content === 'string' ? message.content : ''
      if (calls.length > 0) {
        result.push({ ...message, tool_calls: calls })
        for (const tool of matched) result.push({ ...tool })
      } else if (content) {
        result.push({ role: 'assistant', content })
      }
      index = next
      continue
    }
    if (message.role === 'tool') {
      index += 1
      continue
    }
    result.push({ ...message })
    index += 1
  }
  return result
}

// ------------------------------------------------------------ 轮内微压缩与兜底

/** 单条工具结果超限时截断为预览，避免一次工具调用撑爆上下文。 */
export function trimToolResult(
  result: Dict,
  maxTokens = settings.chatContextToolResultTokens
): string {
  const raw = JSON.stringify(result)
  const limit = Math.max(200, maxTokens)
  if (estimateTextTokens(raw) <= limit) return raw
  return JSON.stringify({
    _compacted: true,
    note: '工具结果过长，已截断为预览；如需完整内容请缩小读取范围后重新调用工具',
    preview: clipTextToTokens(raw, Math.max(150, limit - 40)),
  })
}

function compactToolContent(content: string, maxTokens: number): string {
  return JSON.stringify({
    _compacted: true,
    note: '较早的工具结果已压缩，仅保留开头预览；如后续需要请重新调用工具获取',
    preview: clipTextToTokens(content, maxTokens),
  })
}

/** 轮内微压缩：保留最近 N 条完整工具结果，更早的工具结果替换为短预览，返回压缩条数。 */
export function microCompactToolResults(messages: Dict[]): number {
  const toolIndexes: number[] = []
  messages.forEach((message, index) => {
    if (message.role === 'tool') toolIndexes.push(index)
  })
  const keep = Math.max(0, settings.chatContextKeepToolResults)
  const compactIndexes = keep === 0 ? toolIndexes : toolIndexes.slice(0, Math.max(0, toolIndexes.length - keep))
  let compacted = 0
  for (const index of compactIndexes) {
    const message = messages[index]
    if (!message) continue
    const content =
      typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '')
    if (content.includes('较早的工具结果已压缩')) continue
    message.content = compactToolContent(content, COMPACTED_TOOL_PREVIEW_TOKENS)
    compacted += 1
  }
  return compacted
}

/** 丢弃较早的工具调用轮次（成组删除 assistant 与对应 tool 消息），保持工具配对关系完整。 */
export function pruneInTurnHistory(
  messages: Dict[],
  turnStartIndex: number,
  keepRecentSteps = 1
): boolean {
  const groups: Array<{ start: number; end: number }> = []
  let index = turnStartIndex + 1
  while (index < messages.length) {
    const message = messages[index]
    if (message?.role === 'assistant') {
      let end = index + 1
      while (end < messages.length && messages[end]?.role === 'tool') end += 1
      groups.push({ start: index, end })
      index = end
    } else {
      index += 1
    }
  }
  if (groups.length <= keepRecentSteps) return false
  const keepFrom = groups[groups.length - keepRecentSteps]?.start ?? messages.length
  const removeCount = keepFrom - (turnStartIndex + 1)
  if (removeCount <= 0) return false
  messages.splice(turnStartIndex + 1, removeCount)
  return true
}

/**
 * 兜底压缩：工具结果压到最小、丢弃旧工具轮次、裁掉最旧历史并截断剩余历史消息。
 * 返回更新后的当前用户消息下标。
 */
export function emergencyShrinkMessages(messages: Dict[], turnStartIndex: number): number {
  let currentUserIndex = turnStartIndex
  for (const message of messages) {
    if (message.role !== 'tool') continue
    const content =
      typeof message.content === 'string' ? message.content : JSON.stringify(message.content ?? '')
    message.content = compactToolContent(content, EMERGENCY_TOOL_PREVIEW_TOKENS)
  }
  // prune 只影响当前轮之后的工具消息，不影响 currentUserIndex
  pruneInTurnHistory(messages, currentUserIndex, 1)
  // 丢弃过旧历史消息，至少保留最近两条历史消息
  const historyStart = 1
  while (currentUserIndex - historyStart > 2) {
    messages.splice(historyStart, 1)
    currentUserIndex -= 1
  }
  // 截断剩余历史消息，避免超长单条消息继续撑爆
  const historyLimit = 1200
  for (let index = historyStart; index < currentUserIndex; index += 1) {
    const message = messages[index]
    if (!message) continue
    if (message.role === 'system') continue
    if (typeof message.content === 'string') {
      if (estimateTextTokens(message.content) > historyLimit) {
        message.content = `${clipTextToTokens(message.content, historyLimit)}\n...[已截断]`
      }
    } else if (Array.isArray(message.content)) {
      message.content = [{ type: 'text', text: clipTextToTokens(JSON.stringify(message.content), historyLimit) }]
    }
  }
  return currentUserIndex
}

/** 判断模型调用错误是否属于上下文超限，用于触发兜底压缩重试。 */
export function isContextOverflowError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /context[_\s-]?(length|window)|maximum context|too many tokens|prompt is too long|reduce the length|超出.*(上下文|长度)|上下文.*超/i.test(
    message
  )
}
