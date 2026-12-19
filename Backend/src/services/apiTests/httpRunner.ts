/** HTTP 接口测试执行：单请求、集合运行、前置登录与断言。 */

import http from 'node:http'
import https from 'node:https'

import { settings } from '../../config.js'
import { getProject } from '../projects.js'
import * as assertions from './assertions.js'
import * as auth from './auth.js'
import * as builder from './builder.js'
import { CookieJar, request as httpRequest } from './httpClient.js'
import * as runs from './runs.js'
import * as secrets from './secrets.js'
import * as storage from './storage.js'
import * as variables from './variables.js'

type Dict = Record<string, unknown>
type StringMap = Record<string, string>

export interface DebugClient {
  jar: CookieJar
  verify: boolean
  httpAgent: http.Agent
  httpsAgent: https.Agent
}

function createClient(verify: boolean): DebugClient {
  return {
    jar: new CookieJar(),
    verify,
    httpAgent: new http.Agent({ keepAlive: true }),
    httpsAgent: new https.Agent({ keepAlive: true, rejectUnauthorized: verify }),
  }
}

function destroyClient(client: DebugClient): void {
  client.httpAgent.destroy()
  client.httpsAgent.destroy()
}

const SENSITIVE_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-api-key',
])
const SENSITIVE_QUERY = ['token', 'access_token', 'api_key', 'apikey', 'key', 'secret', 'password']

const _debugClients = new Map<string, DebugClient>()

function mask(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value)
  if (text.length <= 8) return '••••'
  return `${text.slice(0, 6)}…${text.slice(-4)}`
}

function maskHeaders(headers: StringMap): StringMap {
  const result: StringMap = {}
  for (const [key, value] of Object.entries(headers)) {
    result[key] = SENSITIVE_HEADERS.has(key.toLowerCase()) ? mask(value) : value
  }
  return result
}

function maskUrl(url: string): string {
  const pattern = new RegExp(
    `([?&](?:${SENSITIVE_QUERY.join('|')})=)([^&#]*)`,
    'gi'
  )
  // 注意：Python 侧 group(1) 已包含 '='，拼接时又补了一个，故此处保留同样的 "=="
  return url.replace(pattern, (_whole, prefix: string, value: string) => `${prefix}=${mask(value)}`)
}

function debugClientKey(projectId: string, verify: boolean): string {
  return `${projectId}:${verify ? '1' : '0'}`
}

function debugClient(projectId: string, verify: boolean): DebugClient {
  const key = debugClientKey(projectId, verify)
  let client = _debugClients.get(key)
  if (!client) {
    client = createClient(verify)
    _debugClients.set(key, client)
  }
  return client
}

function decodeBody(data: Buffer, contentType: string | undefined): string {
  let charset = 'utf-8'
  const match = /charset=([^;]+)/i.exec(contentType ?? '')
  if (match?.[1]) charset = match[1].trim().replace(/^["']|["']$/g, '')
  try {
    return new TextDecoder(charset).decode(data)
  } catch {
    return new TextDecoder('utf-8').decode(data)
  }
}

function parseJson(text: string): unknown {
  if (!text.trim()) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function execute(
  client: DebugClient,
  request: Dict,
  collection: Dict,
  runtime: StringMap
): Promise<Dict> {
  const baseUrl = runtime.baseUrl ?? ''
  const headers = builder.buildHeaders(request.headers as Dict, runtime)
  const query = builder.buildQuery(request.query as Dict, runtime)
  auth.apply(headers, query, auth.effectiveAuth(collection, request), runtime)

  const url = builder.buildUrl(baseUrl, String(request.path ?? ''), runtime, query)
  const { content, headers: extraHeaders } = builder.buildBody(request.body as Dict, runtime)
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (!Object.keys(headers).some((existing) => existing.toLowerCase() === key.toLowerCase())) {
      headers[key] = value
    }
  }

  const method = String(request.method ?? 'GET').toUpperCase()
  const timeout = Number(request.timeout || settings.apiTestTimeout) || settings.apiTestTimeout
  const started = performance.now()

  const result: Dict = {
    request_id: request.id ?? '',
    name: request.name ?? '',
    protocol: 'http',
    method,
    url: maskUrl(url),
    status: 0,
    elapsed_ms: 0,
    size: 0,
    truncated: false,
    headers: {},
    body: '',
    json: null,
    assertions: { ok: true, items: [] },
    error: null,
  }

  let rawHeaders: StringMap = {}
  try {
    const response = await httpRequest(url, {
      method,
      headers,
      body: content,
      verifyTls: client.verify,
      timeoutSeconds: timeout,
      maxBytes: settings.apiTestMaxResponse,
      cookieJar: client.jar,
      httpAgent: client.httpAgent,
      httpsAgent: client.httpsAgent,
    })

    rawHeaders = response.headers
    const text = decodeBody(response.body, response.headers['content-type'])
    result.status = response.status
    result._headers = rawHeaders
    result.headers = maskHeaders(rawHeaders)
    result.truncated = response.truncated
    result.size = response.body.length
    result.body = text
    result.json = parseJson(text)
  } catch (error) {
    result.error = (error as Error).message
    result.ok = false
    result.elapsed_ms = Math.trunc(performance.now() - started)
    result.assertions = { ok: false, items: [] }
    return result
  }

  result.elapsed_ms = Math.trunc(performance.now() - started)
  const checked = assertions.evaluateHttp(request.assertions, {
    status: Number(result.status),
    headers: rawHeaders,
    bodyText: String(result.body),
    json: result.json,
    elapsedMs: Number(result.elapsed_ms),
    variables: runtime,
  })
  result.assertions = checked
  result.ok = checked.ok
  return result
}

function runtimeVariables(
  projectId: string,
  collection: Dict,
  extra?: StringMap | null
): StringMap {
  const secretMap = secrets.load(projectId, secrets.scope(String(collection.name)))
  return variables.build(collection, secretMap, extra)
}

/** 执行登录前置，返回随之产生的 Cookie，供 WS/SSE 复用。 */
export async function prepare(collection: Dict, runtime: StringMap): Promise<StringMap> {
  const setup = (collection.setup ?? null) as Dict | null
  if (!setup?.request) return {}

  const client = createClient(Boolean(collection.verify_tls ?? true))
  try {
    await runSetup(client, collection, runtime)
    return client.jar.toObject()
  } finally {
    destroyClient(client)
  }
}

export async function sendRequest(
  projectId: string,
  collectionName: string,
  request: Dict,
  extraVariables?: StringMap | null
): Promise<Dict> {
  getProject(projectId)
  const collection = storage.readCollection(projectId, collectionName)
  const runtime = runtimeVariables(projectId, collection, extraVariables)
  const client = debugClient(projectId, Boolean(collection.verify_tls ?? true))

  if ((collection.setup as Dict | null)?.request) {
    await runSetup(client, collection, runtime)
  }

  const result = await execute(
    client,
    storage.normalizeRequestPayload(request),
    collection,
    runtime
  )
  delete result._headers
  return result
}

async function runSetup(
  client: DebugClient,
  collection: Dict,
  runtime: StringMap
): Promise<Dict | null> {
  const setup = (collection.setup ?? null) as Dict | null
  const request = setup?.request
  if (request === null || request === undefined || typeof request !== 'object' || Array.isArray(request)) {
    return null
  }

  const normalized = storage.normalizeRequestPayload({
    ...(request as Dict),
    protocol: 'http',
    name: '登录前置',
  })
  const result = await execute(client, normalized, { auth: { type: 'none' } }, runtime)
  if (!result.error) {
    auth.extract(
      (setup?.extract ?? null) as Dict,
      result.json,
      (result._headers ?? {}) as StringMap,
      client.jar.toObject(),
      runtime
    )
  }
  delete result._headers
  return result
}

export async function runCollection(
  projectId: string,
  collectionName: string,
  extraVariables?: StringMap | null
): Promise<Dict> {
  getProject(projectId)
  const collection = storage.readCollection(projectId, collectionName)
  const runtime = runtimeVariables(projectId, collection, extraVariables)
  const client = createClient(Boolean(collection.verify_tls ?? true))

  const started = performance.now()
  const results: Dict[] = []

  const setupResult = await runSetup(client, collection, runtime)

  const requests = Array.isArray(collection.requests) ? collection.requests : []
  for (const raw of requests) {
    const request = raw as Dict
    if (request.protocol !== 'http') {
      results.push({
        request_id: request.id ?? '',
        name: request.name ?? '',
        protocol: request.protocol ?? 'http',
        skipped: true,
        error: '集合运行暂只支持 HTTP',
        ok: false,
      })
      continue
    }
    results.push(await execute(client, request, collection, runtime))
  }

  destroyClient(client)

  for (const item of results) {
    delete item._headers
    delete item.body
    delete item.json
  }
  if (setupResult) {
    delete setupResult.body
    delete setupResult.json
  }

  const passed = results.filter((item) => !item.skipped && item.ok).length
  const failed = results.filter((item) => !item.skipped && !item.ok).length
  const skipped = results.filter((item) => item.skipped).length

  const record: Dict = {
    id: '',
    created_at: '',
    collection: collectionName,
    summary: {
      total: results.length,
      passed,
      failed,
      skipped,
      duration_ms: Math.trunc(performance.now() - started),
    },
    setup: setupResult,
    results,
  }
  return runs.save(projectId, record)
}

export function clearSession(projectId: string): void {
  for (const key of [..._debugClients.keys()]) {
    if (!key.startsWith(`${projectId}:`)) continue
    const client = _debugClients.get(key)
    _debugClients.delete(key)
    if (client) destroyClient(client)
  }
}

export function shutdown(): void {
  for (const client of _debugClients.values()) destroyClient(client)
  _debugClients.clear()
}
