/**
 * 项目级治理配置：读写 <project>/.monthdev/agent.json（可提交）与 agent.local.json（含密钥，已 gitignore），
 * 并按「项目覆盖 → 全局层（SQLite）→ 服务端默认」的链路合并出生效的 AI 连接配置。
 *
 * 继承是字段级的：项目文件里缺键 = 继承全局；有值 = 覆盖；null = 显式清空。
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { HttpError } from '../lib/errors.js'
import { git } from '../lib/git.js'
import * as aiModels from './aiModels.js'
import { resolveContextWindowDetail } from './agents/contextCompress.js'
import { projectPath } from './projects.js'

type Dict = Record<string, unknown>

const CONFIG_DIR = '.monthdev'
const CONFIG_FILE = 'agent.json'
const SECRET_FILE = 'agent.local.json'
const GITIGNORE_FILE = '.gitignore'
const CONFIG_VERSION = 1
const MAX_CONFIG_BYTES = 256 * 1024
const MAX_SECRET_BYTES = 64 * 1024

/** 可被项目覆盖的连接字段（与 ai_models 列同名）。 */
export const CONNECTION_FIELDS = [
  'model',
  'base_url',
  'temperature',
  'top_p',
  'max_tokens',
  'context_window',
  'compact_ratio',
  'compact_tokens',
  'thinking',
  'reasoning_effort',
] as const

export type ConnectionField = (typeof CONNECTION_FIELDS)[number]

const TEXT_FIELDS = new Set<string>(['model', 'base_url'])
const ENUM_FIELDS: Record<string, string[]> = {
  thinking: ['', 'enabled', 'disabled'],
  reasoning_effort: ['', 'low', 'medium', 'high', 'max'],
}

/** 数值字段的合法区间，与 aiModels.validateOptions 保持一致。 */
const NUMBER_RANGES: Record<string, { min: number; max: number; int?: boolean }> = {
  temperature: { min: 0, max: 2 },
  top_p: { min: 0, max: 1 },
  max_tokens: { min: 1, max: 200_000, int: true },
  context_window: { min: 1000, max: 2_000_000, int: true },
  compact_ratio: { min: 0.3, max: 0.95 },
  compact_tokens: { min: 1000, max: 2_000_000, int: true },
}

/** 形如 API Key 的字符串：禁止写进可提交的 agent.json */
const API_KEY_PATTERN = /\bsk-[A-Za-z0-9_-]{16,}/
const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,}$/

export interface ProjectOverrides {
  /** 基底连接：引用全局 ai_models.id；空串表示不指定 */
  connection_id: string
  /** 跨机器兜底匹配键：provider 名称 */
  connection_alias: string
  /** 字段级覆盖：缺键 = 继承该连接；null = 显式清空 */
  connection: Record<string, unknown>
}

export interface ProjectConfigState {
  overrides: ProjectOverrides
  /** connection_id → 项目级 api_key（明文，仅存在于 agent.local.json） */
  secrets: Record<string, string>
  warnings: string[]
  /** agent.json 是否存在（不存在 = 全部继承） */
  has_file: boolean
  updated_at: string
}

export interface ResolvedAgentConfig {
  /** 可传给 provider 的运行时配置（含明文 api_key），结构与 aiModels.resolveModel() 一致 */
  model: Dict
  /** 命中的全局连接 id；空串表示来自 .env 兜底或没有任何连接 */
  connection_id: string
  connection_name: string
  /** 每个连接字段的来源：project / global / default */
  sources: Record<string, 'project' | 'global' | 'default'>
  warnings: string[]
}

function configDir(projectId: string): string {
  return path.join(projectPath(projectId), CONFIG_DIR)
}

function configFile(projectId: string): string {
  return path.join(configDir(projectId), CONFIG_FILE)
}

function secretFile(projectId: string): string {
  return path.join(configDir(projectId), SECRET_FILE)
}

function emptyOverrides(): ProjectOverrides {
  return { connection_id: '', connection_alias: '', connection: {} }
}

// ------------------------------------------------------------------ 字段规范化

type Coerced = { ok: true; value: unknown } | { ok: false; reason: string }

/** 把单个覆盖值规范化为可落盘的形式：null 表示显式清空，其余按字段类型校验。 */
function coerceField(key: ConnectionField, value: unknown): Coerced {
  if (value === null) return { ok: true, value: null }
  if (TEXT_FIELDS.has(key)) {
    if (typeof value !== 'string') return { ok: false, reason: `${key} 需为字符串` }
    const text = value.trim()
    if (text.length > 500) return { ok: false, reason: `${key} 过长` }
    if (key === 'model' && !text) return { ok: false, reason: 'model 不能为空串，清空请用 null' }
    if (OPAQUE_TOKEN_PATTERN.test(text)) {
      return { ok: false, reason: `${key} 看起来像密钥，请填到 api_key 字段` }
    }
    return { ok: true, value: text }
  }
  const enums = ENUM_FIELDS[key]
  if (enums) {
    if (typeof value !== 'string') return { ok: false, reason: `${key} 需为字符串` }
    const text = value.trim()
    if (!enums.includes(text)) return { ok: false, reason: `${key} 不支持取值 ${text}` }
    return { ok: true, value: text }
  }
  const range = NUMBER_RANGES[key]
  if (!range) return { ok: false, reason: `不支持的字段 ${key}` }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, reason: `${key} 需为数字` }
  }
  if (range.int && !Number.isInteger(value)) return { ok: false, reason: `${key} 需为整数` }
  if (value < range.min || value > range.max) {
    return { ok: false, reason: `${key} 需在 ${range.min} 到 ${range.max} 之间` }
  }
  return { ok: true, value }
}

/** 解析请求体里的 connection 覆盖：严格模式，非法直接 400。 */
export function normalizeConnectionInput(input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'connection 需为对象')
  }
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input as Dict)) {
    if (!CONNECTION_FIELDS.includes(key as ConnectionField)) {
      throw new HttpError(400, `不支持的连接字段：${key}`)
    }
    const coerced = coerceField(key as ConnectionField, value)
    if (!coerced.ok) throw new HttpError(400, coerced.reason)
    result[key] = coerced.value
  }
  return result
}

// ------------------------------------------------------------------ 读取

function readJson(file: string, maxBytes: number): { data: unknown; error: string; exists: boolean } {
  if (!existsSync(file)) return { data: null, error: '', exists: false }
  try {
    const raw = readFileSync(file, 'utf8')
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
      return { data: null, error: '文件超过大小上限', exists: true }
    }
    return { data: JSON.parse(raw) as unknown, error: '', exists: true }
  } catch (error) {
    return {
      data: null,
      error: error instanceof Error ? error.message : '无法解析',
      exists: true,
    }
  }
}

/** 把磁盘内容解析成覆盖；结构性问题进 warnings（整份忽略），单字段问题只丢该字段。 */
function parseOverrides(data: unknown, warnings: string[]): ProjectOverrides {
  const result = emptyOverrides()
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    warnings.push('agent.json 内容不是对象，已忽略整份项目配置')
    return result
  }
  const raw = data as Dict
  if (raw.connection_id !== undefined) {
    if (typeof raw.connection_id === 'string') result.connection_id = raw.connection_id.trim()
    else warnings.push('agent.json 的 connection_id 不是字符串，已忽略')
  }
  if (raw.connection_alias !== undefined) {
    if (typeof raw.connection_alias === 'string') result.connection_alias = raw.connection_alias.trim()
    else warnings.push('agent.json 的 connection_alias 不是字符串，已忽略')
  }
  const connection = raw.connection
  if (connection === undefined || connection === null) return result
  if (typeof connection !== 'object' || Array.isArray(connection)) {
    warnings.push('agent.json 的 connection 不是对象，已忽略该段')
    return result
  }
  for (const [key, value] of Object.entries(connection as Dict)) {
    if (!CONNECTION_FIELDS.includes(key as ConnectionField)) {
      warnings.push(`agent.json 的 connection.${key} 不是可覆盖字段，已忽略`)
      continue
    }
    const coerced = coerceField(key as ConnectionField, value)
    if (!coerced.ok) {
      warnings.push(`agent.json 的 connection.${key} 无效（${coerced.reason}），已忽略`)
      continue
    }
    result.connection[key] = coerced.value
  }
  return result
}

function parseSecrets(data: unknown, warnings: string[]): Record<string, string> {
  const result: Record<string, string> = {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    warnings.push('agent.local.json 内容不是对象，已忽略')
    return result
  }
  const secrets = (data as Dict).secrets
  if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) return result
  for (const [connectionId, entry] of Object.entries(secrets as Dict)) {
    const apiKey = (entry as Dict | null)?.api_key
    if (typeof apiKey !== 'string' || !apiKey.trim()) continue
    result[connectionId] = apiKey.trim()
  }
  return result
}

/** 读取项目层配置；缺失或损坏时回退为"全部继承"，不抛错。 */
export function readProjectConfig(projectId: string): ProjectConfigState {
  const warnings: string[] = []
  const config = readJson(configFile(projectId), MAX_CONFIG_BYTES)
  let overrides = emptyOverrides()
  let updatedAt = ''
  if (config.error) {
    warnings.push(`agent.json 解析失败（${config.error}），已忽略整份项目配置`)
  } else if (config.exists) {
    overrides = parseOverrides(config.data, warnings)
    try {
      updatedAt = statSync(configFile(projectId)).mtime.toISOString()
    } catch {
      updatedAt = ''
    }
  }
  const secret = readJson(secretFile(projectId), MAX_SECRET_BYTES)
  let secrets: Record<string, string> = {}
  if (secret.error) {
    warnings.push(`agent.local.json 解析失败（${secret.error}），项目级 API Key 未生效`)
  } else if (secret.exists) {
    secrets = parseSecrets(secret.data, warnings)
  }
  return {
    overrides,
    secrets,
    warnings,
    has_file: config.exists,
    updated_at: updatedAt,
  }
}

// ------------------------------------------------------------------ 写入

function ensureDir(projectId: string): void {
  mkdirSync(configDir(projectId), { recursive: true })
}

function readRawConfig(projectId: string): Dict {
  const file = configFile(projectId)
  if (!existsSync(file)) return {}
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as unknown
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Dict
  } catch {
    // 原文件损坏：写入时以新的合法内容覆盖
  }
  return {}
}

function assertNoSecrets(payload: Dict): void {
  const text = JSON.stringify(payload)
  if (API_KEY_PATTERN.test(text)) {
    throw new HttpError(400, '请把 API Key 填到 api_key 字段（保存在已 gitignore 的 agent.local.json），不要写进 agent.json')
  }
}

/** 保存项目覆盖：只替换 connection_id / connection_alias / connection 三处，其余段落原样保留。 */
export function writeProjectConfig(
  projectId: string,
  patch: { connection_id?: string; connection_alias?: string; connection?: unknown }
): ProjectConfigState {
  const raw = readRawConfig(projectId)
  const connectionId = (patch.connection_id ?? '').trim()
  const alias = (patch.connection_alias ?? '').trim()
  const connection = normalizeConnectionInput(patch.connection)

  const next: Dict = { ...raw, version: Number(raw.version) || CONFIG_VERSION }
  if (connectionId) next.connection_id = connectionId
  else delete next.connection_id
  if (alias) next.connection_alias = alias
  else delete next.connection_alias
  if (Object.keys(connection).length > 0) next.connection = connection
  else delete next.connection

  assertNoSecrets({ connection_id: connectionId, connection_alias: alias, connection })

  const meaningful = Object.keys(next).filter((key) => key !== 'version')
  if (meaningful.length === 0) {
    if (existsSync(configFile(projectId))) rmSync(configFile(projectId), { force: true })
    return readProjectConfig(projectId)
  }

  ensureDir(projectId)
  writeFileSync(configFile(projectId), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  return readProjectConfig(projectId)
}

/** 清空本项目全部覆盖（保留 agent.local.json，密钥由单独的接口管理）。 */
export function clearProjectConfig(projectId: string): ProjectConfigState {
  rmSync(configFile(projectId), { force: true })
  return readProjectConfig(projectId)
}

/** 保证 .monthdev/.gitignore 排除 agent.local.json；返回需要提示用户的 warning。 */
async function ensureSecretIgnored(projectId: string): Promise<string[]> {
  const warnings: string[] = []
  ensureDir(projectId)
  const ignoreFile = path.join(configDir(projectId), GITIGNORE_FILE)
  let content = ''
  try {
    if (existsSync(ignoreFile)) content = readFileSync(ignoreFile, 'utf8')
  } catch {
    content = ''
  }
  const lines = content.split(/\r?\n/).map((line) => line.trim())
  const covered = lines.some(
    (line) => line === SECRET_FILE || line === `${CONFIG_DIR}/${SECRET_FILE}` || line === '*'
  )
  if (!covered) {
    const prefix = content && !content.endsWith('\n') ? `${content}\n` : content
    writeFileSync(ignoreFile, `${prefix}${SECRET_FILE}\n`, 'utf8')
  }
  const tracked = await git(projectPath(projectId), [
    'ls-files',
    '--error-unmatch',
    `${CONFIG_DIR}/${SECRET_FILE}`,
  ], { timeoutMs: 10_000 })
  if (tracked.code === 0 && tracked.stdout.trim()) {
    warnings.push(
      `agent.local.json 已被 git 跟踪，请执行 git rm --cached ${CONFIG_DIR}/${SECRET_FILE} 后再提交`
    )
  }
  return warnings
}

/** 设置或清除项目级 api_key；apiKey 为空串表示清除。 */
export async function writeProjectSecret(
  projectId: string,
  connectionId: string,
  apiKey: string
): Promise<{ warnings: string[] }> {
  const id = connectionId.trim()
  if (!id) throw new HttpError(400, '缺少 connection_id')
  const file = secretFile(projectId)
  const raw = (() => {
    if (!existsSync(file)) return {}
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (data && typeof data === 'object' && !Array.isArray(data)) return data as Dict
    } catch {
      // 原文件损坏：直接覆盖
    }
    return {}
  })()

  const secrets: Dict = { ...((raw.secrets as Dict | undefined) ?? {}) }
  const key = apiKey.trim()
  if (key) {
    if (key.length > 500) throw new HttpError(400, 'API Key 过长')
    secrets[id] = { api_key: key }
  } else {
    delete secrets[id]
  }

  if (Object.keys(secrets).length === 0) {
    rmSync(file, { force: true })
    return { warnings: [] }
  }

  ensureDir(projectId)
  writeFileSync(
    file,
    `${JSON.stringify({ ...raw, version: Number(raw.version) || CONFIG_VERSION, secrets }, null, 2)}\n`,
    'utf8'
  )
  return { warnings: await ensureSecretIgnored(projectId) }
}

// ------------------------------------------------------------------ 通用段落读写

const MAX_PATTERNS = 200
const MAX_PATTERN_LENGTH = 200

/** 规范化 glob / 命令模式列表：去空白、去重（忽略大小写）、限长限量。 */
function normalizePatterns(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const pattern = item.trim().replace(/\s+/g, ' ')
    if (!pattern || pattern.length > MAX_PATTERN_LENGTH) continue
    const key = pattern.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(pattern)
    if (result.length >= MAX_PATTERNS) break
  }
  return result
}

function readSection(projectId: string, section: string): Dict | null {
  const raw = readRawConfig(projectId)
  const value = raw[section]
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Dict
}

/** 写入 / 删除 agent.json 的某个段落（value 为 null 表示删除该段）。 */
function writeSection(projectId: string, section: string, value: unknown): void {
  const raw = readRawConfig(projectId)
  const next: Dict = { ...raw, version: Number(raw.version) || CONFIG_VERSION }
  if (value === null || value === undefined) delete next[section]
  else {
    assertNoSecrets({ [section]: value })
    next[section] = value
  }
  const meaningful = Object.keys(next).filter((key) => key !== 'version')
  if (meaningful.length === 0) {
    rmSync(configFile(projectId), { force: true })
    return
  }
  ensureDir(projectId)
  writeFileSync(configFile(projectId), `${JSON.stringify(next, null, 2)}\n`, 'utf8')
}

// ---------------------------------------------------------------- 提示词覆盖

export type ProjectPromptKey = 'chat' | 'terminal'

/** 读取项目级提示词覆盖；未覆盖返回空串（表示继承全局 / 内置默认）。 */
export function readProjectPrompt(projectId: string, rawKey: string): string {
  const section = readSection(projectId, 'prompt')
  if (!section) return ''
  const value = section[String(rawKey ?? '')]
  return typeof value === 'string' ? value : ''
}

export function writeProjectPrompt(projectId: string, rawKey: string, content: string): void {
  const key = String(rawKey ?? '')
  const section = { ...(readSection(projectId, 'prompt') ?? {}) }
  section[key] = content
  writeSection(projectId, 'prompt', section)
}

/** 删除某个提示词的项目覆盖（恢复为继承全局 / 内置默认）。 */
export function clearProjectPrompt(projectId: string, rawKey: string): void {
  const key = String(rawKey ?? '')
  const section = { ...(readSection(projectId, 'prompt') ?? {}) }
  delete section[key]
  writeSection(projectId, 'prompt', Object.keys(section).length > 0 ? section : null)
}

// ---------------------------------------------------------------- Agent 覆盖

/** agents 段：slug → 该 Agent 的项目级字段覆盖（缺键 = 继承全局）。 */
export function readProjectAgents(projectId: string): Record<string, Dict> {
  const section = readSection(projectId, 'agents')
  if (!section) return {}
  const result: Record<string, Dict> = {}
  for (const [slug, value] of Object.entries(section)) {
    if (!slug || !value || typeof value !== 'object' || Array.isArray(value)) continue
    result[slug] = value as Dict
  }
  return result
}

/** 写入某个 Agent 的项目级覆盖；value 为 null 表示删除该 Agent 的整段覆盖。 */
export function writeProjectAgentOverride(
  projectId: string,
  slug: string,
  value: Dict | null
): void {
  const key = String(slug ?? '').trim()
  if (!key) throw new HttpError(400, '缺少 Agent 标识')
  const section = { ...readProjectAgents(projectId) }
  if (value === null) delete section[key]
  else section[key] = value
  writeSection(projectId, 'agents', Object.keys(section).length > 0 ? section : null)
}

/** 删除某个 Agent 的项目级覆盖（恢复为继承全局）。 */
export function clearProjectAgentOverride(projectId: string, slug: string): void {
  writeProjectAgentOverride(projectId, slug, null)
}

// ---------------------------------------------------------------- 命令策略覆盖

export interface ProjectCommandPolicy {
  whitelist: string[]
  blacklist: string[]
  /** 是否叠加全局默认层（缺省 true） */
  inherit_blacklist: boolean
}

/** 读取项目级命令策略；未配置返回 null（表示完全继承全局）。 */
export function readProjectCommandPolicy(projectId: string): ProjectCommandPolicy | null {
  const section = readSection(projectId, 'command_policy')
  if (!section) return null
  return {
    whitelist: normalizePatterns(section.whitelist),
    blacklist: normalizePatterns(section.blacklist),
    inherit_blacklist: section.inherit_blacklist !== false,
  }
}

export function writeProjectCommandPolicy(
  projectId: string,
  input: { whitelist?: unknown; blacklist?: unknown; inherit_blacklist?: unknown }
): ProjectCommandPolicy {
  const value: ProjectCommandPolicy = {
    whitelist: normalizePatterns(input.whitelist),
    blacklist: normalizePatterns(input.blacklist),
    inherit_blacklist: input.inherit_blacklist !== false,
  }
  writeSection(projectId, 'command_policy', value)
  return value
}

/** 删除项目级命令策略（恢复为继承全局）。 */
export function clearProjectCommandPolicy(projectId: string): void {
  writeSection(projectId, 'command_policy', null)
}

// ---------------------------------------------------------------- 文件写入保护覆盖

export interface ProjectFileGuard {
  deny: string[]
  allow: string[]
}

/** 读取项目级文件写入保护；未配置返回 null（表示完全继承全局）。 */
export function readProjectFileGuard(projectId: string): ProjectFileGuard | null {
  const section = readSection(projectId, 'file_guard')
  if (!section) return null
  return {
    deny: normalizePatterns(section.deny),
    allow: normalizePatterns(section.allow),
  }
}

export function writeProjectFileGuard(
  projectId: string,
  input: { deny?: unknown; allow?: unknown }
): ProjectFileGuard {
  const value: ProjectFileGuard = {
    deny: normalizePatterns(input.deny),
    allow: normalizePatterns(input.allow),
  }
  writeSection(projectId, 'file_guard', value)
  return value
}

/** 删除项目级文件写入保护（恢复为继承全局）。 */
export function clearProjectFileGuard(projectId: string): void {
  writeSection(projectId, 'file_guard', null)
}

// ------------------------------------------------------------------ 合并解析

/** 按连接解析链取全局连接：显式 id → provider 名称别名 → 全局默认 → .env 兜底。 */
function resolveBaseConnection(
  overrides: ProjectOverrides,
  modelId: string,
  warnings: string[]
): { model: Dict; connectionId: string; connectionName: string } {
  if (modelId) {
    const explicit = aiModels.resolveModel(modelId)
    if (Object.keys(explicit).length > 0) {
      return {
        model: explicit,
        connectionId: String(explicit.id ?? ''),
        connectionName: String(explicit.name ?? ''),
      }
    }
    // 会话指定的连接已被删除：继续走项目/全局解析链
    warnings.push('会话指定的连接已不存在，已回退到项目默认连接')
  }

  if (overrides.connection_id) {
    const bound = aiModels.resolveModel(overrides.connection_id)
    if (Object.keys(bound).length > 0) {
      return {
        model: bound,
        connectionId: String(bound.id ?? ''),
        connectionName: String(bound.name ?? ''),
      }
    }
    warnings.push(
      `项目绑定的连接 ${overrides.connection_id} 在本机不存在，已尝试按 provider 名称匹配`
    )
  }

  if (overrides.connection_alias) {
    const target = overrides.connection_alias.trim().toLowerCase()
    const matched = aiModels
      .listModels()
      .find((item) => String(item.name ?? '').trim().toLowerCase() === target)
    if (matched) {
      const model = aiModels.resolveModel(String(matched.id))
      warnings.push(`已按 provider 名称「${overrides.connection_alias}」匹配到连接，请确认是否正确`)
      return {
        model,
        connectionId: String(model.id ?? ''),
        connectionName: String(model.name ?? ''),
      }
    }
    warnings.push(`项目指定的连接别名「${overrides.connection_alias}」在本机找不到对应连接`)
  }

  const fallback = aiModels.effectiveModel('')
  return {
    model: fallback,
    connectionId: String(fallback.id ?? ''),
    connectionName: String(fallback.name ?? ''),
  }
}

/** 合并出当前项目生效的连接配置（项目覆盖 → 全局 → 服务端默认）。 */
export function resolveAgentConfig(
  projectId: string,
  options: { modelId?: string } = {}
): ResolvedAgentConfig {
  const state = readProjectConfig(projectId)
  const warnings = [...state.warnings]
  const base = resolveBaseConnection(state.overrides, (options.modelId ?? '').trim(), warnings)
  const model: Dict = { ...base.model }
  const fromEnv = !base.connectionId
  const sources: Record<string, 'project' | 'global' | 'default'> = {}
  for (const field of CONNECTION_FIELDS) {
    sources[field] = fromEnv ? 'default' : 'global'
  }

  for (const field of CONNECTION_FIELDS) {
    if (!(field in state.overrides.connection)) continue
    model[field] = state.overrides.connection[field]
    sources[field] = 'project'
  }

  if (base.connectionId && state.secrets[base.connectionId]) {
    model.api_key = state.secrets[base.connectionId]
    sources.api_key = 'project'
  } else {
    sources.api_key = fromEnv ? 'default' : 'global'
  }

  return {
    model,
    connection_id: base.connectionId,
    connection_name: base.connectionName,
    sources,
    warnings,
  }
}

/** 给界面用的配置详情：生效值（不含明文 api_key）+ 覆盖 + 来源 + warning。 */
export function describeAgentConfig(projectId: string): Dict {
  const state = readProjectConfig(projectId)
  const resolved = resolveAgentConfig(projectId)
  const { api_key: apiKey, ...rest } = resolved.model as {
    api_key?: unknown
    [key: string]: unknown
  }
  const window = resolveContextWindowDetail({
    model: rest.model,
    name: rest.name,
    context_window: rest.context_window,
  })
  const effective: Dict = {
    ...rest,
    has_api_key: Boolean(apiKey || rest.has_api_key),
    effective_context_window: window.tokens,
    context_window_source: window.source,
    context_window_label: window.label,
  }
  const secrets: Record<string, { has_api_key: boolean }> = {}
  for (const [connectionId, value] of Object.entries(state.secrets)) {
    secrets[connectionId] = { has_api_key: Boolean(value) }
  }
  return {
    effective,
    overrides: state.overrides,
    sources: resolved.sources,
    secrets,
    connection_id: resolved.connection_id,
    connection_name: resolved.connection_name,
    has_file: state.has_file,
    updated_at: state.updated_at,
    warnings: resolved.warnings,
  }
}
