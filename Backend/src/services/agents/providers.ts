/** OpenAI 兼容的模型调用：chat completions + tool calling。 */

import { settings } from '../../config.js'
import { AgentConfigError, type Dict, type ProviderResult, type ToolCall } from './types.js'

const DEFAULT_TIMEOUT_MS = 180_000

function endpoint(baseUrl: string): string {
  const base = (baseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '')
  if (base.endsWith('/chat/completions')) return base
  return `${base}/chat/completions`
}

function contentText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    let result = ''
    for (const item of value) {
      if (item && typeof item === 'object' && typeof (item as Dict).text === 'string') {
        result += (item as Dict).text as string
      }
    }
    return result
  }
  return String(value)
}

interface UsageSummary {
  input: number
  output: number
  cacheHit: number
  cacheMiss: number
}

/** 解析 OpenAI 兼容 usage，兼容 DeepSeek 的缓存命中/未命中字段。 */
function parseUsage(raw: unknown): UsageSummary {
  const usage = (raw && typeof raw === 'object' ? raw : {}) as Dict
  const input = Number(usage.prompt_tokens ?? 0) || 0
  const output = Number(usage.completion_tokens ?? 0) || 0
  const details = (usage.prompt_tokens_details ?? {}) as Dict
  const hit = Number(usage.prompt_cache_hit_tokens ?? details.cached_tokens ?? 0) || 0
  const miss =
    usage.prompt_cache_miss_tokens !== undefined
      ? Number(usage.prompt_cache_miss_tokens) || 0
      : Math.max(0, input - hit)
  return { input, output, cacheHit: hit, cacheMiss: miss }
}

interface ParsedCall {
  index: number
  id: string
  name: string
  argumentsText: string
  arguments: Dict
  error: string | null
}

function finalizeCalls(
  entries: Array<{ index: number; id: string; name: string; arguments: string }>
): { calls: ToolCall[]; raw: Dict[] } {
  const calls: ToolCall[] = []
  const raw: Dict[] = []

  for (const entry of [...entries].sort((left, right) => left.index - right.index)) {
    const rawArgs = entry.arguments
    let parsed: Dict = {}
    let error: string | null = null
    const argumentsText = rawArgs || '{}'
    try {
      const value = JSON.parse(argumentsText)
      parsed = value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {}
    } catch {
      parsed = {}
      error = '工具参数不是合法 JSON'
    }
    const callId = entry.id || `call_${entry.index}`
    calls.push({ id: callId, name: entry.name, arguments: parsed, error })
    raw.push({
      id: callId,
      type: 'function',
      function: { name: entry.name, arguments: argumentsText },
    })
  }
  return { calls, raw }
}

export class OpenAICompatibleProvider {
  private readonly tools: Dict[]
  private readonly config: Dict

  constructor(tools: Dict[], config: Dict | null = null) {
    this.tools = tools
    this.config = config ?? {}
  }

  private get baseUrl(): string {
    return String(this.config.base_url || settings.agentBaseUrl || '')
  }

  private get model(): string {
    return String(this.config.model || settings.agentModel || '')
  }

  private get apiKey(): string {
    return String(this.config.api_key || settings.agentApiKey || '')
  }

  private payload(messages: Dict[], stream = false): Dict {
    if (!this.model) throw new AgentConfigError('未配置 Agent 模型，请在模型菜单中接入模型')
    if (!this.apiKey) throw new AgentConfigError('未配置 Agent API Key，请在模型菜单中接入模型')

    const payload: Dict = {
      model: this.model,
      messages,
      temperature: this.config.temperature ?? settings.agentTemperature,
    }
    if (stream) {
      payload.stream = true
      // 流式响应需显式要求返回 usage，用于统计 token、缓存命中与费用
      payload.stream_options = { include_usage: true }
    }
    if (this.tools.length > 0) {
      payload.tools = this.tools
      payload.tool_choice = 'auto'
    }
    const topP = this.config.top_p
    if (typeof topP === 'number' && topP >= 0 && topP <= 1) payload.top_p = topP
    const maxTokens = this.config.max_tokens
    if (typeof maxTokens === 'number' && maxTokens > 0) payload.max_tokens = maxTokens
    const thinking = String(this.config.thinking ?? '')
    if (thinking === 'enabled' || thinking === 'disabled') {
      payload.thinking = { type: thinking }
    }
    const effort = String(this.config.reasoning_effort ?? '')
    if (effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'max') {
      payload.reasoning_effort = effort
    }
    return payload
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
    }
  }

  private async post(messages: Dict[], stream: boolean, signal?: AbortSignal): Promise<Response> {
    const payload = this.payload(messages, stream)
    const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
    const combined = signal ? AbortSignal.any([timeout, signal]) : timeout
    try {
      return await fetch(endpoint(this.baseUrl), {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(payload),
        signal: combined,
      })
    } catch (error) {
      if (signal?.aborted) throw new Error('对话已停止')
      throw new Error(`模型请求失败：${(error as Error).message}`)
    }
  }

  /** 一次性调用，返回完整结果。 */
  async complete(messages: Dict[], signal?: AbortSignal): Promise<ProviderResult> {
    const startedAt = Date.now()
    const response = await this.post(messages, false, signal)

    if (response.status >= 400) {
      const detail = (await response.text()).slice(0, 600)
      throw new Error(`模型调用失败（${response.status}）：${detail}`)
    }

    let data: Dict
    let message: Dict
    try {
      data = (await response.json()) as Dict
      const choices = data.choices as Dict[]
      message = (choices?.[0]?.message ?? {}) as Dict
      if (!choices?.[0]) throw new Error('empty choices')
    } catch {
      throw new Error('模型返回格式不正确')
    }

    const content = contentText(message.content)
    const reasoning = contentText(message.reasoning_content ?? message.reasoning)

    const entries: ParsedCall[] = []
    const rawCalls = Array.isArray(message.tool_calls) ? (message.tool_calls as Dict[]) : []
    rawCalls.forEach((raw, index) => {
      if (!raw || typeof raw !== 'object') return
      const fn = (raw.function ?? {}) as Dict
      const rawArgs = fn.arguments
      let args: Dict = {}
      let error: string | null = null
      if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
        args = rawArgs as Dict
      } else {
        try {
          const value = JSON.parse(String(rawArgs ?? '{}'))
          args = value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {}
        } catch {
          args = {}
          error = '工具参数不是合法 JSON'
        }
      }
      entries.push({
        index,
        id: String(raw.id ?? '') || `call_${index}`,
        name: String(fn.name ?? ''),
        argumentsText: '',
        arguments: args,
        error,
      })
    })

    const usage = parseUsage(data.usage)
    const rawMessage: Dict = { role: 'assistant', content: content || null }
    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      rawMessage.tool_calls = message.tool_calls
    }

    return {
      content,
      reasoning,
      tool_calls: entries.map((entry) => ({
        id: entry.id,
        name: entry.name,
        arguments: entry.arguments,
        error: entry.error,
      })),
      raw_message: rawMessage,
      input_tokens: usage.input,
      output_tokens: usage.output,
      cache_hit_tokens: usage.cacheHit,
      cache_miss_tokens: usage.cacheMiss,
      duration_ms: Math.max(0, Date.now() - startedAt),
    }
  }

  /** 以 SSE 流式调用模型，逐段回调 content，最终返回完整结果。 */
  async streamComplete(
    messages: Dict[],
    onDelta?: ((text: string) => void) | null,
    signal?: AbortSignal,
    onReasoningDelta?: ((text: string) => void) | null
  ): Promise<ProviderResult> {
    const startedAt = Date.now()
    const response = await this.post(messages, true, signal)

    if (response.status >= 400) {
      const detail = (await response.text()).slice(0, 600)
      throw new Error(`模型调用失败（${response.status}）：${detail}`)
    }
    if (!response.body) throw new Error('模型请求失败：响应为空')

    const contentParts: string[] = []
    const reasoningParts: string[] = []
    let usageRaw: unknown = null
    const calls = new Map<number, { id: string; name: string; arguments: string }>()

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let done = false

    const handleLine = (rawLine: string): void => {
      const line = rawLine.trim()
      if (!line || !line.startsWith('data:')) return
      const raw = line.slice(5).trim()
      if (raw === '[DONE]') {
        done = true
        return
      }

      let chunk: Dict
      try {
        chunk = JSON.parse(raw) as Dict
      } catch {
        return
      }

      if (chunk.error && typeof chunk.error === 'object') {
        const message = (chunk.error as Dict).message ?? '模型返回错误'
        throw new Error(String(message))
      }

      // usage 通常在最后一个 choices 为空的 chunk 中返回
      if (chunk.usage && typeof chunk.usage === 'object') usageRaw = chunk.usage

      const choices = Array.isArray(chunk.choices) ? (chunk.choices as Dict[]) : []
      if (choices.length === 0) return
      const delta = (choices[0]?.delta ?? {}) as Dict

      const text = contentText(delta.content)
      if (text) {
        contentParts.push(text)
        onDelta?.(text)
      }
      const reasoning = contentText(delta.reasoning_content ?? delta.reasoning)
      if (reasoning) {
        reasoningParts.push(reasoning)
        onReasoningDelta?.(reasoning)
      }

      const deltaCalls = Array.isArray(delta.tool_calls) ? (delta.tool_calls as Dict[]) : []
      deltaCalls.forEach((rawCall, position) => {
        if (!rawCall || typeof rawCall !== 'object') return
        const index = typeof rawCall.index === 'number' ? rawCall.index : position
        let entry = calls.get(index)
        if (!entry) {
          entry = { id: '', name: '', arguments: '' }
          calls.set(index, entry)
        }
        if (rawCall.id) entry.id = String(rawCall.id)
        const fn = (rawCall.function ?? {}) as Dict
        if (fn.name) entry.name = String(fn.name)
        const args = fn.arguments
        if (typeof args === 'string') entry.arguments += args
        else if (args && typeof args === 'object') entry.arguments += JSON.stringify(args)
      })
    }

    try {
      while (!done) {
        if (signal?.aborted) throw new Error('对话已停止')
        const { value, done: streamDone } = await reader.read()
        if (signal?.aborted) throw new Error('对话已停止')
        if (streamDone) break
        buffer += decoder.decode(value, { stream: true })
        let index = buffer.indexOf('\n')
        while (index >= 0) {
          const line = buffer.slice(0, index)
          buffer = buffer.slice(index + 1)
          handleLine(line)
          if (done) break
          index = buffer.indexOf('\n')
        }
      }
      if (!done && buffer) handleLine(buffer)
    } catch (error) {
      if (error instanceof AgentConfigError) throw error
      if (signal?.aborted) throw new Error('对话已停止')
      throw new Error(`模型请求失败：${(error as Error).message}`)
    } finally {
      reader.releaseLock()
    }

    const entries = [...calls.entries()].map(([index, entry]) => ({ index, ...entry }))
    const { calls: toolCalls, raw } = finalizeCalls(entries)

    const content = contentParts.join('')
    const rawMessage: Dict = { role: 'assistant', content: content || null }
    if (raw.length > 0) rawMessage.tool_calls = raw
    const usage = parseUsage(usageRaw)

    return {
      content,
      reasoning: reasoningParts.join(''),
      tool_calls: toolCalls,
      raw_message: rawMessage,
      input_tokens: usage.input,
      output_tokens: usage.output,
      cache_hit_tokens: usage.cacheHit,
      cache_miss_tokens: usage.cacheMiss,
      duration_ms: Math.max(0, Date.now() - startedAt),
    }
  }
}
