/** 接口测试集合的本地文件存储：项目内 .monthdev/api-tests/*.json。 */

import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { HttpError } from '../../lib/errors.js'
import { projectPath } from '../projects.js'

const ROOT_DIR = '.monthdev'
const COLLECTION_DIR = 'api-tests'
const INVALID_CHARS = '<>:"\\|?*'
const MAX_NAME = 80

type Dict = Record<string, unknown>

function isPlainObject(value: unknown): value is Dict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value)
}

function toInt(value: unknown, fallback: number): number {
  if (!value) return fallback
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : fallback
  const raw = String(value).trim()
  return /^[+-]?\d+$/.test(raw) ? Number.parseInt(raw, 10) : fallback
}

function mapStrings(source: unknown): Record<string, string> {
  const result: Record<string, string> = {}
  if (!isPlainObject(source)) return result
  for (const [key, value] of Object.entries(source)) {
    result[String(key)] = text(value)
  }
  return result
}

function directory(projectId: string): string {
  const dir = path.join(projectPath(projectId), ROOT_DIR, COLLECTION_DIR)
  mkdirSync(dir, { recursive: true })
  return dir
}

export function safeName(raw: string): string {
  let name = text(raw).trim()
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new HttpError(400, '集合名称无效')
  }
  for (const char of INVALID_CHARS) name = name.split(char).join('-')
  name = name.replace(/^[ .]+/, '').replace(/[ .]+$/, '')
  if (!name) throw new HttpError(400, '集合名称无效')
  return name.slice(0, MAX_NAME)
}

function collectionPath(projectId: string, name: string): string {
  return path.join(directory(projectId), `${safeName(name)}.json`)
}

interface CollectionMeta {
  name: string
  request_count: number
  updated_at: string
}

function readMeta(file: string, mtimeMs: number): CollectionMeta | null {
  let data: unknown
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!isPlainObject(data)) return null
  const requests = Array.isArray(data.requests) ? data.requests : []
  return {
    name: text(data.name) || path.basename(file, '.json'),
    request_count: requests.length,
    updated_at: new Date(mtimeMs).toISOString(),
  }
}

function listCollectionFiles(projectId: string): Array<{ file: string; mtimeMs: number }> {
  const dir = directory(projectId)
  const files: Array<{ file: string; mtimeMs: number }> = []
  for (const entry of readdirSync(dir)) {
    // 与 Python pathlib.Path.glob("*.json") 一致：隐藏文件同样匹配
    if (!entry.endsWith('.json')) continue
    const file = path.join(dir, entry)
    const info = statSync(file, { throwIfNoEntry: false })
    if (!info?.isFile()) continue
    files.push({ file, mtimeMs: info.mtimeMs })
  }
  files.sort((left, right) => right.mtimeMs - left.mtimeMs)
  return files
}

export function listCollections(projectId: string): CollectionMeta[] {
  const items: CollectionMeta[] = []
  for (const { file, mtimeMs } of listCollectionFiles(projectId)) {
    const meta = readMeta(file, mtimeMs)
    if (meta) items.push(meta)
  }
  return items
}

function defaultRequest(name: string, protocol: string): Dict {
  const base: Dict = {
    id: randomUUID().replace(/-/g, ''),
    name,
    protocol,
    path: '',
    headers: {},
    query: {},
  }
  if (protocol === 'ws') {
    return {
      ...base,
      steps: [
        { type: 'send', text: '' },
        { type: 'expect', timeout: 3000, json: '$.type', op: 'eq', value: '' },
      ],
      max_duration: 300000,
    }
  }
  if (protocol === 'sse') {
    return {
      ...base,
      steps: [{ type: 'expect', timeout: 5000, data_contains: '' }],
      max_duration: 30000,
    }
  }
  return {
    ...base,
    method: 'GET',
    body: { type: 'none', content: '' },
    assertions: [{ type: 'status', op: 'eq', value: 200 }],
    timeout: 30,
  }
}

function defaultCollection(name: string): Dict {
  return {
    version: 1,
    name,
    variables: { baseUrl: 'http://127.0.0.1:8000' },
    secrets: [],
    auth: { type: 'none' },
    setup: null,
    requests: [defaultRequest('新建请求', 'http')],
  }
}

/** 测试样例（保存的请求体）：只留名称、类型与内容，便于反复套用 */
function normalizeExamples(raw: unknown): Dict[] {
  const list = Array.isArray(raw) ? raw : []
  const result: Dict[] = []
  for (const entry of list) {
    if (!isPlainObject(entry)) continue
    const name = text(entry.name).trim() || `样例 ${result.length + 1}`
    result.push({
      id: text(entry.id) || randomUUID().replace(/-/g, ''),
      name: name.slice(0, 80),
      type: entry.type === 'raw' ? 'raw' : 'json',
      content: text(entry.content),
    })
    if (result.length >= 20) break
  }
  return result
}

function normalizeRequest(raw: Dict): Dict {
  const protocolRaw = raw.protocol
  const protocol =
    protocolRaw === 'http' || protocolRaw === 'ws' || protocolRaw === 'sse'
      ? protocolRaw
      : 'http'

  const request: Dict = { ...raw }
  request.id = text(request.id) || randomUUID().replace(/-/g, '')
  request.name = text(request.name) || '未命名请求'
  request.protocol = protocol
  request.path = text(request.path)
  request.headers = mapStrings(request.headers)
  request.query = mapStrings(request.query)

  if (protocol === 'http') {
    request.method = (text(request.method) || 'GET').toUpperCase()
    const body = isPlainObject(request.body) ? request.body : {}
    const bodyType = body.type
    request.body = {
      type: bodyType === 'none' || bodyType === 'json' || bodyType === 'raw' ? bodyType : 'none',
      content: text(body.content),
    }
    request.assertions = (Array.isArray(request.assertions) ? request.assertions : []).filter(
      (entry) => isPlainObject(entry)
    )
    request.examples = normalizeExamples(request.examples)
    delete request.steps
    delete request.max_duration
    request.timeout = toInt(request.timeout, 30)
  } else {
    request.steps = (Array.isArray(request.steps) ? request.steps : []).filter((entry) =>
      isPlainObject(entry)
    )
    request.max_duration = toInt(request.max_duration, 30000)
    if (protocol === 'ws') request.subprotocol = text(request.subprotocol)
    else delete request.subprotocol
    delete request.method
    delete request.body
    delete request.assertions
    delete request.examples
    delete request.timeout
  }

  const auth = request.auth
  if (Object.prototype.hasOwnProperty.call(request, 'auth') && auth !== null && !isPlainObject(auth)) {
    delete request.auth
  }
  return request
}

export function normalizeRequestPayload(raw: Dict): Dict {
  return normalizeRequest(raw)
}

function normalizeCollection(data: unknown, name: string): Dict {
  const collection: Dict = isPlainObject(data) ? { ...data } : {}
  collection.version = 1
  collection.name = text(collection.name) || name
  collection.variables = mapStrings(collection.variables)
  const secrets = Array.isArray(collection.secrets) ? collection.secrets : []
  collection.secrets = secrets.map((entry) => text(entry)).filter((entry) => entry.trim() !== '')
  collection.auth = isPlainObject(collection.auth) ? collection.auth : { type: 'none' }
  collection.verify_tls = Object.prototype.hasOwnProperty.call(collection, 'verify_tls')
    ? Boolean(collection.verify_tls)
    : true
  collection.setup = isPlainObject(collection.setup) ? collection.setup : null
  const requests = Array.isArray(collection.requests) ? collection.requests : []
  collection.requests = requests.filter((entry) => isPlainObject(entry)).map((entry) => normalizeRequest(entry as Dict))
  delete collection.secret_names
  return collection
}

export function readCollection(projectId: string, name: string): Dict {
  const file = collectionPath(projectId, name)
  if (!existsSync(file)) throw new HttpError(404, '接口集合不存在')
  let data: unknown
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new HttpError(500, '集合文件无法解析')
  }
  if (!isPlainObject(data)) throw new HttpError(500, '集合文件格式错误')
  return normalizeCollection(data, name)
}

export function writeCollection(projectId: string, name: string, data: unknown): Dict {
  const collection = normalizeCollection(data, name)
  collection.name = safeName(collection.name as string)
  const dir = directory(projectId)
  const file = path.join(dir, `${collection.name as string}.json`)
  const temp = path.join(dir, `.${collection.name as string}.tmp`)
  try {
    writeFileSync(temp, JSON.stringify(collection, null, 2), 'utf8')
    renameSync(temp, file)
  } catch (error) {
    throw new HttpError(500, `保存集合失败：${(error as Error).message}`)
  }
  return collection
}

export function createCollection(projectId: string, name: string): Dict {
  const base = safeName(name || '未命名集合')
  const taken = new Set(listCollections(projectId).map((entry) => entry.name.toLowerCase()))
  let candidate = base
  let index = 2
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${base} ${index}`
    index += 1
  }
  return writeCollection(projectId, candidate, defaultCollection(candidate))
}

export function deleteCollection(projectId: string, name: string): void {
  const file = collectionPath(projectId, name)
  if (!existsSync(file)) throw new HttpError(404, '接口集合不存在')
  try {
    unlinkSync(file)
  } catch (error) {
    throw new HttpError(500, `删除集合失败：${(error as Error).message}`)
  }
}

export function renameCollection(projectId: string, name: string, newName: string): Dict {
  const oldPath = collectionPath(projectId, name)
  if (!existsSync(oldPath)) throw new HttpError(404, '接口集合不存在')
  const targetName = safeName(newName)
  if (targetName === safeName(name)) {
    const collection = readCollection(projectId, name)
    collection.name = targetName
    return writeCollection(projectId, targetName, collection)
  }
  if (existsSync(collectionPath(projectId, targetName))) {
    throw new HttpError(409, '集合名称已存在')
  }
  const collection = readCollection(projectId, name)
  collection.name = targetName
  const written = writeCollection(projectId, targetName, collection)
  try {
    unlinkSync(oldPath)
  } catch {
    // 旧文件删不掉不影响结果
  }
  return written
}
