/**
 * 「八月（测试）」Agent 的接口测试工具：直接读写项目的接口集合（.monthdev/api-tests），
 * 并能发送单个请求、运行整个集合拿到断言结果。
 */

import { randomUUID } from 'node:crypto'

import { HttpError } from '../../lib/errors.js'
import * as httpRunner from '../apiTests/httpRunner.js'
import * as secrets from '../apiTests/secrets.js'
import * as storage from '../apiTests/storage.js'
import { TOOL_META } from './toolDefs.js'
import { ToolError } from './toolError.js'
import { toolOutcome, type Dict, type ToolOutcome } from './types.js'

/** 只用得到这几项上下文：项目 id 决定集合存到哪里。 */
export interface ApiTestToolContext {
  project_id: string
}

const API_TEST_TOOLS = new Set([
  'apitest_list_collections',
  'apitest_get_collection',
  'apitest_create_collection',
  'apitest_save_collection',
  'apitest_save_request',
  'apitest_delete_request',
  'apitest_send_request',
  'apitest_run_collection',
])

/** 返回体截断长度：够模型判断内容，又不至于撑爆上下文。 */
const BODY_LIMIT = 4000
const MAX_REQUESTS_SHOWN = 40

function isApiTestTool(name: string): boolean {
  return API_TEST_TOOLS.has(name)
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function requireName(args: Dict, key: string): string {
  const value = text(args[key]).trim()
  if (!value) throw new ToolError(`${key} 不能为空`)
  return value
}

function stringMap(raw: unknown): Record<string, string> {
  const result: Record<string, string> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result
  for (const [key, value] of Object.entries(raw as Dict)) {
    if (!key.trim()) continue
    result[key.trim()] = text(value)
  }
  return result
}

/** 样例只给名字与类型，内容要看请用 apitest_get_collection 或 apitest_send_request 的 example 参数 */
function exampleSummary(request: Dict): Dict[] {
  const list = Array.isArray(request.examples) ? (request.examples as Dict[]) : []
  return list.map((item) => ({
    id: text(item.id),
    name: text(item.name),
    type: item.type === 'raw' ? 'raw' : 'json',
  }))
}

/** 集合的概要视图：列表与结果里用，避免把整份请求体塞回给模型。 */
function collectionSummary(collection: Dict): Dict {
  const requests = Array.isArray(collection.requests) ? (collection.requests as Dict[]) : []
  return {
    name: text(collection.name),
    variables: collection.variables ?? {},
    verify_tls: collection.verify_tls !== false,
    auth: collection.auth ?? { type: 'none' },
    setup: collection.setup ? { has_setup: true } : null,
    request_count: requests.length,
    requests: requests.slice(0, MAX_REQUESTS_SHOWN).map((item) => ({
      id: text(item.id),
      name: text(item.name),
      protocol: text(item.protocol) || 'http',
      method: text(item.method),
      path: text(item.path),
      assertions: Array.isArray(item.assertions) ? item.assertions.length : 0,
      // 已保存的测试样例（只给名字，让模型知道有哪些可用）
      ...(exampleSummary(item).length ? { examples: exampleSummary(item) } : {}),
    })),
    ...(requests.length > MAX_REQUESTS_SHOWN ? { truncated: true } : {}),
  }
}

/** 单个请求的详情：把请求体与断言的完整内容给模型看。 */
function requestDetail(collection: Dict, request: Dict): Dict {
  return {
    collection: text(collection.name),
    request,
  }
}

function clipBody(raw: unknown): string {
  const value = text(raw)
  if (value.length <= BODY_LIMIT) return value
  return `${value.slice(0, BODY_LIMIT)}…（已截断，共 ${value.length} 字符）`
}

/** 把 sendRequest / runCollection 的结果裁成适合模型阅读的形状。 */
function responseSummary(result: Dict): Dict {
  const assertions = (result.assertions ?? {}) as Dict
  const items = Array.isArray(assertions.items) ? (assertions.items as Dict[]) : []
  const headers = (result.headers ?? {}) as Dict
  return {
    request_id: text(result.request_id),
    name: text(result.name),
    method: text(result.method),
    url: text(result.url),
    status: result.status ?? 0,
    ok: result.ok === true,
    skipped: result.skipped === true,
    elapsed_ms: result.elapsed_ms ?? 0,
    size: result.size ?? 0,
    error: text(result.error) || undefined,
    assertions: {
      ok: assertions.ok === true,
      items: items.map((item) => ({
        label: text(item.label),
        ok: item.ok === true,
        expected: text(item.expected),
        actual: text(item.actual),
      })),
    },
    headers: Object.fromEntries(
      Object.entries(headers).map(([key, value]) => [key, clipBody(value)])
    ),
    body: clipBody(result.body),
  }
}

interface AssertionLine {
  label: string
  ok: boolean
  expected: string
  actual: string
}

function firstLines(lines: string[]): string {
  return lines.slice(0, 12).join('，')
}

async function runList(ctx: ApiTestToolContext): Promise<{ result: Dict; lines: string[] }> {
  const list = storage.listCollections(ctx.project_id)
  const lines = list.map(
    (item) => `${item.name}（${item.request_count} 个请求${item.updated_at ? `，更新于 ${item.updated_at}` : ''}）`
  )
  return { result: { collections: list }, lines: lines.length ? lines : ['还没有接口集合'] }
}

export async function runApiTestTool(
  name: string,
  args: Dict,
  ctx: ApiTestToolContext
): Promise<ToolOutcome | null> {
  if (!isApiTestTool(name)) return null
  const [tool, title] = TOOL_META[name] ?? ['apitest', name]

  try {
    if (name === 'apitest_list_collections') {
      const { result, lines } = await runList(ctx)
      return toolOutcome({
        result,
        tool,
        title,
        summary: `${lines.length} 个集合`,
        detail: { output: lines },
      })
    }

    if (name === 'apitest_get_collection') {
      const collection = requireName(args, 'collection')
      const data = storage.readCollection(ctx.project_id, collection)
      const summary = collectionSummary(data)
      const requests = Array.isArray(data.requests) ? (data.requests as Dict[]) : []
      return toolOutcome({
        result: { ...summary, requests_detail: requests.slice(0, MAX_REQUESTS_SHOWN) },
        tool,
        title,
        summary: `${collection} · ${requests.length} 个请求`,
        detail: { output: [`${collection}：${requests.length} 个请求`] },
      })
    }

    if (name === 'apitest_create_collection') {
      const wanted = requireName(args, 'name')
      const created = storage.createCollection(ctx.project_id, wanted)
      const summary = collectionSummary(created)
      return toolOutcome({
        result: summary,
        tool,
        title,
        summary: `已创建集合 ${text(created.name)}`,
        detail: { output: [`新建集合：${text(created.name)}（含 1 个新建请求）`] },
      })
    }

    if (name === 'apitest_save_collection') {
      const collection = requireName(args, 'collection')
      const data = storage.readCollection(ctx.project_id, collection)
      const changed: string[] = []
      if (args.variables !== undefined) {
        data.variables = stringMap(args.variables)
        changed.push('variables')
      }
      if (args.auth !== undefined) {
        data.auth = args.auth && typeof args.auth === 'object' ? (args.auth as Dict) : { type: 'none' }
        changed.push('auth')
      }
      if (args.verify_tls !== undefined) {
        data.verify_tls = args.verify_tls !== false
        changed.push('verify_tls')
      }
      if (args.setup !== undefined) {
        data.setup = args.setup && typeof args.setup === 'object' ? (args.setup as Dict) : null
        changed.push('setup')
      }
      const nextName = text(args.name).trim()
      let targetName = collection
      if (nextName && nextName !== collection) {
        const renamed = storage.renameCollection(ctx.project_id, collection, nextName)
        // 密钥按集合名分作用域：改名不跟着搬会把已保存的密钥变成孤儿
        secrets.renameScope(
          ctx.project_id,
          secrets.scope(collection),
          secrets.scope(text(renamed.name))
        )
        targetName = text(renamed.name)
        changed.push('name')
      }
      // 待写入的数据是改名之前读的，name 要跟着改成新名字，否则会写回旧文件
      data.name = targetName
      const written = storage.writeCollection(ctx.project_id, targetName, data)
      return toolOutcome({
        result: collectionSummary(written),
        tool,
        title,
        summary: changed.length
          ? `已更新 ${text(written.name)}：${changed.join('、')}`
          : `未改动 ${text(written.name)}`,
        detail: { output: [`更新字段：${changed.length ? changed.join('、') : '无'}`] },
      })
    }

    if (name === 'apitest_save_request') {
      const collection = requireName(args, 'collection')
      const data = storage.readCollection(ctx.project_id, collection)
      const requests = Array.isArray(data.requests) ? (data.requests as Dict[]) : []
      const requestId = text(args.request_id).trim()
      const existingIndex = requestId
        ? requests.findIndex((item) => text(item.id) === requestId)
        : -1
      if (requestId && existingIndex < 0) {
        throw new ToolError(`集合「${collection}」里没有 id 为 ${requestId} 的请求`)
      }
      const patch: Dict = {}
      for (const key of [
        'name',
        'protocol',
        'method',
        'path',
        'headers',
        'query',
        'body',
        'examples',
        'auth',
        'assertions',
        'steps',
        'subprotocol',
        'max_duration',
        'timeout',
      ]) {
        if (args[key] !== undefined) patch[key] = args[key]
      }
      const base =
        existingIndex >= 0
          ? { ...requests[existingIndex], ...patch }
          : {
              id: randomUUID().replace(/-/g, ''),
              name: '新建请求',
              protocol: 'http',
              path: '',
              headers: {},
              query: {},
              ...patch,
            }
      const normalized = storage.normalizeRequestPayload(base)
      if (existingIndex >= 0) requests[existingIndex] = normalized
      else requests.push(normalized)
      data.requests = requests
      storage.writeCollection(ctx.project_id, collection, data)
      const index = existingIndex >= 0 ? existingIndex : requests.length - 1
      return toolOutcome({
        result: {
          ...requestDetail(data, normalized),
          index,
          created: existingIndex < 0,
          request_count: requests.length,
        },
        tool,
        title,
        summary: `${existingIndex < 0 ? '新增' : '更新'}请求 ${text(normalized.name)}`,
        detail: {
          output: [
            `${existingIndex < 0 ? '新增' : '更新'}请求：${text(normalized.name)}（id=${text(normalized.id)}）`,
          ],
        },
      })
    }

    if (name === 'apitest_delete_request') {
      const collection = requireName(args, 'collection')
      const requestId = requireName(args, 'request_id')
      const data = storage.readCollection(ctx.project_id, collection)
      const requests = Array.isArray(data.requests) ? (data.requests as Dict[]) : []
      const next = requests.filter((item) => text(item.id) !== requestId)
      if (next.length === requests.length) {
        throw new ToolError(`集合「${collection}」里没有 id 为 ${requestId} 的请求`)
      }
      data.requests = next
      storage.writeCollection(ctx.project_id, collection, data)
      return toolOutcome({
        result: { collection, deleted: requestId, request_count: next.length },
        tool,
        title,
        summary: `已删除请求 ${requestId}`,
        detail: { output: [`删除请求 ${requestId}，剩余 ${next.length} 个`] },
      })
    }

    if (name === 'apitest_send_request') {
      const collection = requireName(args, 'collection')
      const requestId = requireName(args, 'request_id')
      const data = storage.readCollection(ctx.project_id, collection)
      const requests = Array.isArray(data.requests) ? (data.requests as Dict[]) : []
      const request = requests.find((item) => text(item.id) === requestId)
      if (!request) throw new ToolError(`集合「${collection}」里没有 id 为 ${requestId} 的请求`)
      if (text(request.protocol) !== 'http') {
        throw new ToolError('apitest_send_request 只支持 HTTP 请求；WS / SSE 请在测试页的会话面板里连接')
      }
      // 指定 example 时用该样例的请求体发（不改动磁盘上的请求本体）
      const exampleKey = text(args.example).trim()
      let sendable: Dict = request
      if (exampleKey) {
        const list = Array.isArray(request.examples) ? (request.examples as Dict[]) : []
        const example = list.find(
          (item) => text(item.name) === exampleKey || text(item.id) === exampleKey
        )
        if (!example) {
          const names = list.map((item) => text(item.name)).filter(Boolean).join('、')
          throw new ToolError(
            `请求「${text(request.name)}」没有名为 ${exampleKey} 的测试样例${
              names ? `（已有：${names}）` : '（还没有任何样例）'
            }`
          )
        }
        sendable = {
          ...request,
          body: {
            type: example.type === 'raw' ? 'raw' : 'json',
            content: text(example.content),
          },
        }
      }
      const variables = args.variables === undefined ? null : stringMap(args.variables)
      const result = await httpRunner.sendRequest(ctx.project_id, collection, sendable, variables)
      const summary = responseSummary(result)
      if (exampleKey) {
        summary.example = exampleKey
        summary.request_body = clipBody((sendable.body as Dict | undefined)?.content ?? '')
      }
      const assertItems = (summary.assertions as { items?: AssertionLine[] })?.items ?? []
      const lines = [
        `${text(summary.method)} ${text(summary.url)} → ${summary.status || 'ERR'}${
          summary.error ? ` （${text(summary.error)}）` : ''
        }${exampleKey ? ` · 样例 ${exampleKey}` : ''}`,
        ...assertItems.map(
          (item) => `${item.ok ? '✓' : '✗'} ${item.label}：${item.actual}`
        ),
      ]
      return toolOutcome({
        result: summary,
        tool,
        title,
        summary: `${summary.status || 'ERR'} · ${summary.elapsed_ms} ms`,
        detail: { output: lines },
        state: summary.ok ? 'done' : 'error',
      })
    }

    if (name === 'apitest_run_collection') {
      const collection = requireName(args, 'collection')
      const record = await httpRunner.runCollection(ctx.project_id, collection)
      const summary = (record.summary ?? {}) as Dict
      const results = Array.isArray(record.results) ? (record.results as Dict[]) : []
      const lines = results.map((item) => {
        if (item.skipped) return `- ${text(item.name)}：跳过（${text(item.error)}）`
        const failed = ((item.assertions ?? {}) as Dict).items
        const misses = (Array.isArray(failed) ? (failed as Dict[]) : [])
          .filter((entry) => entry.ok !== true)
          .map((entry) => `${text(entry.label)} 期望 ${text(entry.expected)} 实际 ${text(entry.actual)}`)
        return `${item.ok ? '✓' : '✗'} ${text(item.name)} ${item.status ?? 'ERR'} · ${
          item.elapsed_ms ?? 0
        } ms${misses.length ? `（${firstLines(misses)}）` : ''}`
      })
      return toolOutcome({
        result: {
          run_id: text(record.id),
          collection,
          summary,
          setup: record.setup ? responseSummary(record.setup as Dict) : null,
          results: results.map((item) => responseSummary(item)),
        },
        tool,
        title,
        summary: `${summary.passed ?? 0}/${summary.total ?? 0} 通过`,
        detail: { output: lines.length ? lines : ['集合里还没有请求'] },
        state: Number(summary.failed ?? 0) > 0 ? 'error' : 'done',
      })
    }

    return null
  } catch (error) {
    const message =
      error instanceof ToolError || error instanceof HttpError
        ? error.message
        : `执行失败：${(error as Error).message}`
    return toolOutcome({
      result: { error: message },
      tool,
      title,
      summary: message,
      detail: { output: [message] },
      state: 'error',
    })
  }
}
