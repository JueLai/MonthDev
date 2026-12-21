/** AI 模型接入配置：保存 OpenAI 兼容接口的 base_url / model / api_key 与生成参数。 */

import { randomUUID } from 'node:crypto'

import { asc, eq } from 'drizzle-orm'

import { settings } from '../config.js'
import { db } from '../db/client.js'
import { aiModels } from '../db/schema.js'
import { HttpError } from '../lib/errors.js'
import { decryptSecret, encryptSecret } from '../lib/fernet.js'
import { resolveContextWindowDetail } from './agents/contextCompress.js'

type Row = typeof aiModels.$inferSelect
type Dict = Record<string, unknown>

/** DeepSeek 等兼容接口的常用生成参数。 */
export interface ModelOptions {
  temperature?: number | null
  top_p?: number | null
  max_tokens?: number | null
  context_window?: number | null
  /** 自动压缩触发比例（占上下文窗口，0.3 ~ 0.95） */
  compact_ratio?: number | null
  /** 自动压缩触发的绝对 token 上限，填写后优先于比例 */
  compact_tokens?: number | null
  thinking?: string
  reasoning_effort?: string
}

export interface ModelPatch extends ModelOptions {
  name?: string
  base_url?: string
  model?: string
  api_key?: string
}

const THINKING_VALUES = new Set(['', 'enabled', 'disabled'])
const EFFORT_VALUES = new Set(['', 'low', 'medium', 'high', 'max'])

function nowIso(): string {
  return new Date().toISOString()
}

function toDict(row: Row, apiKey?: string): Dict {
  const window = resolveContextWindowDetail({
    model: row.model,
    name: row.name,
    context_window: row.contextWindow,
  })
  const data: Dict = {
    id: row.id,
    name: row.name,
    base_url: row.baseUrl || '',
    model: row.model,
    has_api_key: Boolean(row.apiKey),
    temperature: row.temperature ?? null,
    top_p: row.topP ?? null,
    max_tokens: row.maxTokens ?? null,
    context_window: row.contextWindow ?? null,
    compact_ratio: row.compactRatio ?? null,
    compact_tokens: row.compactTokens ?? null,
    /** 实际生效的上下文窗口：模型未配置时按已知模型族推断，最后回退服务端默认值 */
    effective_context_window: window.tokens,
    /** 生效窗口的来源：model / inferred / default */
    context_window_source: window.source,
    /** 推断来源说明，如 DeepSeek；非推断时为空串 */
    context_window_label: window.label,
    thinking: row.thinking || '',
    reasoning_effort: row.reasoningEffort || '',
    /** 1 = 启用；停用的连接不出现在模型选择器 */
    enabled: row.enabled !== 0,
    /** 1 = 全局默认连接（未指定连接时的兜底） */
    is_default: row.isDefault === 1,
    /** 接口方言，默认 openai */
    kind: row.kind || 'openai',
    last_checked_at: row.lastCheckedAt || '',
    last_check_error: row.lastCheckError || '',
    created_at: row.createdAt,
  }
  if (apiKey !== undefined) data.api_key = apiKey
  return data
}

function numberOrNull(value: number | null | undefined, fallback: number | null): number | null {
  if (value === undefined) return fallback
  if (value === null) return null
  return Number.isFinite(value) ? value : fallback
}

function intOrNull(value: number | null | undefined, fallback: number | null): number | null {
  if (value === undefined) return fallback
  if (value === null) return null
  return Number.isFinite(value) ? Math.round(value) : fallback
}

function normalizeThinking(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback
  return THINKING_VALUES.has(value) ? value : fallback
}

function normalizeEffort(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback
  return EFFORT_VALUES.has(value) ? value : fallback
}

/** 校验生成参数范围，越界直接 400。 */
function validateOptions(options: ModelOptions): void {
  const {
    temperature,
    top_p: topP,
    max_tokens: maxTokens,
    context_window: contextWindow,
    compact_ratio: compactRatio,
    compact_tokens: compactTokens,
  } = options
  if (temperature !== undefined && temperature !== null && (temperature < 0 || temperature > 2)) {
    throw new HttpError(400, '温度需在 0 到 2 之间')
  }
  if (topP !== undefined && topP !== null && (topP < 0 || topP > 1)) {
    throw new HttpError(400, 'top_p 需在 0 到 1 之间')
  }
  if (maxTokens !== undefined && maxTokens !== null && (maxTokens < 1 || maxTokens > 200_000)) {
    throw new HttpError(400, '最大输出 token 需在 1 到 200000 之间')
  }
  if (
    contextWindow !== undefined &&
    contextWindow !== null &&
    (contextWindow < 1000 || contextWindow > 2_000_000)
  ) {
    throw new HttpError(400, '上下文长度需在 1000 到 2000000 之间')
  }
  if (compactRatio !== undefined && compactRatio !== null && (compactRatio < 0.3 || compactRatio > 0.95)) {
    throw new HttpError(400, '压缩阈值比例需在 30% 到 95% 之间')
  }
  if (
    compactTokens !== undefined &&
    compactTokens !== null &&
    (compactTokens < 1000 || compactTokens > 2_000_000)
  ) {
    throw new HttpError(400, '压缩阈值上限需在 1000 到 2000000 之间')
  }
  if (options.thinking !== undefined && !THINKING_VALUES.has(options.thinking)) {
    throw new HttpError(400, '不支持的思考模式')
  }
  if (options.reasoning_effort !== undefined && !EFFORT_VALUES.has(options.reasoning_effort)) {
    throw new HttpError(400, '不支持的推理强度')
  }
}

export function listModels(): Dict[] {
  return db.select().from(aiModels).orderBy(asc(aiModels.createdAt)).all().map((row) => toDict(row))
}

export function createModel(
  name: string,
  baseUrl: string,
  model: string,
  apiKey: string,
  options: ModelOptions = {}
): Dict {
  const trimmedName = (name ?? '').trim()
  const trimmedModel = (model ?? '').trim()
  if (!trimmedName) throw new HttpError(400, '请填写模型名称')
  if (!trimmedModel) throw new HttpError(400, '请填写模型 ID')
  validateOptions(options)

  const timestamp = nowIso()
  // 第一条连接、或当前没有任何默认连接时，新连接直接成为全局默认
  const isDefault = db.select().from(aiModels).all().some((item) => item.isDefault === 1) ? 0 : 1
  const row: Row = {
    id: randomUUID().replace(/-/g, ''),
    name: trimmedName,
    baseUrl: (baseUrl ?? '').trim(),
    model: trimmedModel,
    apiKey: encryptSecret((apiKey ?? '').trim()),
    temperature: numberOrNull(options.temperature, null),
    topP: numberOrNull(options.top_p, null),
    maxTokens: intOrNull(options.max_tokens, null),
    contextWindow: intOrNull(options.context_window, null),
    compactRatio: numberOrNull(options.compact_ratio, null),
    compactTokens: intOrNull(options.compact_tokens, null),
    thinking: normalizeThinking(options.thinking, ''),
    reasoningEffort: normalizeEffort(options.reasoning_effort, ''),
    enabled: 1,
    isDefault,
    kind: 'openai',
    lastCheckedAt: '',
    lastCheckError: '',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(aiModels).values(row).run()
  return toDict(row)
}

/** 更新模型配置：api_key 留空表示保持原值不变。 */
export function updateModel(modelId: string, patch: ModelPatch): Dict {
  const row = db.select().from(aiModels).where(eq(aiModels.id, modelId)).get()
  if (!row) throw new HttpError(404, '模型不存在')
  validateOptions(patch)

  const next: Row = { ...row, updatedAt: nowIso() }

  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new HttpError(400, '请填写模型名称')
    next.name = name
  }
  if (patch.base_url !== undefined) next.baseUrl = patch.base_url.trim()
  if (patch.model !== undefined) {
    const model = patch.model.trim()
    if (!model) throw new HttpError(400, '请填写模型 ID')
    next.model = model
  }
  if (patch.api_key !== undefined) {
    const apiKey = patch.api_key.trim()
    if (apiKey) next.apiKey = encryptSecret(apiKey)
  }

  next.temperature = numberOrNull(patch.temperature, row.temperature ?? null)
  next.topP = numberOrNull(patch.top_p, row.topP ?? null)
  next.maxTokens = intOrNull(patch.max_tokens, row.maxTokens ?? null)
  next.contextWindow = intOrNull(patch.context_window, row.contextWindow ?? null)
  next.compactRatio = numberOrNull(patch.compact_ratio, row.compactRatio ?? null)
  next.compactTokens = intOrNull(patch.compact_tokens, row.compactTokens ?? null)
  next.thinking = normalizeThinking(patch.thinking, row.thinking || '')
  next.reasoningEffort = normalizeEffort(patch.reasoning_effort, row.reasoningEffort || '')

  db.update(aiModels).set(next).where(eq(aiModels.id, modelId)).run()
  return toDict(next)
}

export function deleteModel(modelId: string): void {
  const row = db.select().from(aiModels).where(eq(aiModels.id, modelId)).get()
  if (!row) throw new HttpError(404, '模型不存在')
  db.delete(aiModels).where(eq(aiModels.id, modelId)).run()
  if (row.isDefault === 1) ensureDefaultModel(row.id)
}

/** 把全局默认让给最早创建的启用连接（没有启用连接时保持无默认）。 */
function ensureDefaultModel(excludeId: string): void {
  const candidates = db.select().from(aiModels).orderBy(asc(aiModels.createdAt)).all()
  const next = candidates.find((item) => item.id !== excludeId && item.enabled !== 0)
  if (next) db.update(aiModels).set({ isDefault: 1 }).where(eq(aiModels.id, next.id)).run()
}

/** 设为全局默认连接：同一时间只有一条 is_default = 1。 */
export function setDefaultModel(modelId: string): Dict {
  const row = db.select().from(aiModels).where(eq(aiModels.id, modelId)).get()
  if (!row) throw new HttpError(404, '模型不存在')
  if (row.enabled === 0) throw new HttpError(400, '已停用的连接不能设为默认')
  const timestamp = nowIso()
  db.update(aiModels).set({ isDefault: 0 }).run()
  db.update(aiModels).set({ isDefault: 1, updatedAt: timestamp })
    .where(eq(aiModels.id, modelId))
    .run()
  return toDict({ ...row, isDefault: 1, updatedAt: timestamp })
}

/** 启用 / 停用连接；停用当前的默认连接时，默认自动让给其他启用连接。 */
export function setModelEnabled(modelId: string, enabled: boolean): Dict {
  const row = db.select().from(aiModels).where(eq(aiModels.id, modelId)).get()
  if (!row) throw new HttpError(404, '模型不存在')
  const next: Row = {
    ...row,
    enabled: enabled ? 1 : 0,
    updatedAt: nowIso(),
  }
  db.update(aiModels).set({ enabled: next.enabled, updatedAt: next.updatedAt })
    .where(eq(aiModels.id, modelId))
    .run()
  if (!enabled && row.isDefault === 1) {
    next.isDefault = 0
    db.update(aiModels).set({ isDefault: 0 }).where(eq(aiModels.id, modelId)).run()
    ensureDefaultModel(modelId)
  }
  return toDict(next)
}

/** 记录最近一次连通性测试结果；error 为空串表示测试通过。 */
export function recordModelCheck(modelId: string, error: string): void {
  db.update(aiModels)
    .set({ lastCheckedAt: nowIso(), lastCheckError: error.slice(0, 500) })
    .where(eq(aiModels.id, modelId))
    .run()
}

function toRuntimeConfig(row: Row): Dict {
  return {
    id: row.id,
    name: row.name,
    base_url: row.baseUrl || '',
    model: row.model,
    api_key: decryptSecret(row.apiKey),
    temperature: row.temperature,
    top_p: row.topP,
    max_tokens: row.maxTokens,
    context_window: row.contextWindow,
    compact_ratio: row.compactRatio,
    compact_tokens: row.compactTokens,
    thinking: row.thinking || '',
    reasoning_effort: row.reasoningEffort || '',
  }
}

/** 按 ID 取模型配置；未指定时按“默认连接 → 最早创建的启用连接 → 最早创建”兑底；返回空对象表示没有配置。 */
export function resolveModel(modelId = ''): Dict {
  if (modelId) {
    const row = db.select().from(aiModels).where(eq(aiModels.id, modelId)).get()
    return row ? toRuntimeConfig(row) : {}
  }
  const rows = db.select().from(aiModels).orderBy(asc(aiModels.createdAt)).all()
  const row =
    rows.find((item) => item.isDefault === 1 && item.enabled !== 0) ??
    rows.find((item) => item.enabled !== 0) ??
    rows[0]
  if (!row) return {}
  return toRuntimeConfig(row)
}

/** 用最小的一次对话请求验证 Base URL / 模型 ID / API Key 是否可用；编辑已有模型时可复用已保存的 Key。 */
export async function testConnection(input: {
  baseUrl: string
  model: string
  apiKey: string
  modelId?: string
}): Promise<Dict> {
  let baseRow: Row | undefined
  if (input.modelId) {
    baseRow = db.select().from(aiModels).where(eq(aiModels.id, input.modelId)).get()
  }
  const model = (input.model.trim() || baseRow?.model || '').trim()
  if (!model) throw new HttpError(400, '请填写模型 ID')

  const base = (
    input.baseUrl.trim() ||
    baseRow?.baseUrl.trim() ||
    settings.agentBaseUrl.trim() ||
    'https://api.openai.com/v1'
  ).replace(/\/+$/, '')
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
  const apiKey =
    input.apiKey.trim() ||
    (baseRow ? decryptSecret(baseRow.apiKey) : '') ||
    settings.agentApiKey.trim()

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  const started = Date.now()
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        stream: false,
      }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (error) {
    const failure = error as Error
    if (failure.name === 'TimeoutError' || failure.name === 'AbortError') {
      throw new HttpError(504, '连接超时，请检查 Base URL 或网络')
    }
    throw new HttpError(502, `连接失败：${failure.message}`)
  }

  if (!response.ok) {
    const raw = (await response.text()).slice(0, 400)
    let detail = raw
    try {
      const data = JSON.parse(raw) as Dict
      const nested = data.error as Dict | undefined
      detail = String(nested?.message ?? data.message ?? raw)
    } catch {
      // 非 JSON 错误直接使用原始文本
    }
    throw new HttpError(502, `连接失败（${response.status}）：${detail || '服务返回错误'}`)
  }

  try {
    await response.json()
  } catch {
    throw new HttpError(502, '连接失败：服务返回内容不是合法 JSON')
  }

  return { ok: true, model, latency_ms: Date.now() - started }
}

/** 优先使用界面接入的模型，其次回退到 .env 中的默认模型。 */
export function effectiveModel(modelId = ''): Dict {
  const model = resolveModel(modelId)
  if (Object.keys(model).length > 0) return model
  if (!modelId && settings.agentModel) {
    return {
      id: '',
      name: '默认模型',
      base_url: settings.agentBaseUrl,
      model: settings.agentModel,
      api_key: settings.agentApiKey,
      temperature: settings.agentTemperature,
      top_p: null,
      max_tokens: null,
      context_window: null,
      compact_ratio: null,
      compact_tokens: null,
      thinking: '',
      reasoning_effort: '',
    }
  }
  return {}
}
