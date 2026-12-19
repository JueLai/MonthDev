/** WS / SSE 会话注册表：创建、附着、回放事件、关闭。 */

import { randomUUID } from 'node:crypto'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import * as auth from './auth.js'
import * as builder from './builder.js'
import * as httpRunner from './httpRunner.js'
import { AsyncQueue } from '../../lib/asyncQueue.js'
import * as secrets from './secrets.js'
import * as sse from './sse.js'
import * as storage from './storage.js'
import * as variables from './variables.js'
import * as ws from './ws.js'

type Dict = Record<string, unknown>
type StringMap = Record<string, string>

export const MAX_TEXT = 64 * 1024
const MAX_EVENTS = 500
export const EVENT_QUEUE_SIZE = 256

const _sessions = new Map<string, Session>()

function truncate(text: unknown): string {
  const value = text === null || text === undefined ? '' : String(text)
  if (value.length <= MAX_TEXT) return value
  return `${value.slice(0, MAX_TEXT)}\n…（已截断）`
}

export interface SessionEvent {
  seq: number
  ts: number
  kind: string
  direction: string
  text: string
  [key: string]: unknown
}

export interface SessionInit {
  projectId: string
  protocol: string
  title: string
  collection: string
  variables: StringMap
  steps: Dict[]
}

export class Session {
  readonly id: string
  readonly projectId: string
  readonly protocol: string
  readonly title: string
  readonly collection: string
  readonly variables: StringMap
  readonly steps: Dict[]
  state = 'running'
  readonly createdAt = Date.now() / 1000
  seq = 0
  events: SessionEvent[] = []
  queue: AsyncQueue<SessionEvent> | null = null
  attached = false
  readonly outbox = new AsyncQueue<string | null>()
  readonly abort = new AbortController()
  task: Promise<void> | null = null

  constructor(init: SessionInit) {
    this.id = randomUUID().replace(/-/g, '')
    this.projectId = init.projectId
    this.protocol = init.protocol
    this.title = init.title
    this.collection = init.collection
    this.variables = init.variables
    this.steps = init.steps
  }

  emit(kind: string, direction = 'system', text: unknown = '', extra: Dict = {}): void {
    this.seq += 1
    const event: SessionEvent = {
      seq: this.seq,
      ts: Date.now(),
      kind,
      direction,
      text: truncate(text),
      ...extra,
    }
    this.events.push(event)
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS)
    this.queue?.push(event)
  }

  toDict(): Dict {
    return {
      id: this.id,
      project_id: this.projectId,
      protocol: this.protocol,
      title: this.title,
      collection: this.collection,
      state: this.state,
      created_at: this.createdAt,
      attached: this.attached,
      events: this.events.length,
    }
  }
}

function prune(): void {
  const now = Date.now() / 1000
  for (const [id, session] of [..._sessions.entries()]) {
    if (session.state === 'running') continue
    if (now - session.createdAt > 1800) _sessions.delete(id)
  }
}

function checkCapacity(projectId: string): void {
  const running = [..._sessions.values()].filter(
    (session) => session.projectId === projectId && session.state === 'running'
  ).length
  if (running >= settings.apiTestMaxSessions) {
    throw new HttpError(
      400,
      `同一项目最多同时打开 ${settings.apiTestMaxSessions} 个会话`
    )
  }
}

function acceptHeader(headers: StringMap): void {
  if (!Object.keys(headers).some((key) => key.toLowerCase() === 'accept')) {
    headers.Accept = 'text/event-stream'
  }
}

function durationOf(raw: unknown, fallback: number): number {
  const value = Number(raw ?? 0)
  const parsed = Number.isFinite(value) && value !== 0 ? Math.trunc(value) : fallback
  return Math.min(parsed, settings.apiTestSessionMax * 1000)
}

export async function create(
  projectId: string,
  collectionName: string,
  request: Dict
): Promise<Dict> {
  const protocol = request.protocol
  if (protocol !== 'ws' && protocol !== 'sse') {
    throw new HttpError(400, '仅支持 WebSocket 或 SSE 会话')
  }

  const collection = storage.readCollection(projectId, collectionName)
  const secretMap = secrets.load(projectId, secrets.scope(String(collection.name)))
  const runtime = variables.build(collection, secretMap)
  const cookies = await httpRunner.prepare(collection, runtime)

  const baseUrl = runtime.baseUrl ?? ''
  const headers = builder.buildHeaders(request.headers as Dict, runtime)
  const query = builder.buildQuery(request.query as Dict, runtime)
  auth.apply(headers, query, auth.effectiveAuth(collection, request), runtime)
  if (
    Object.keys(cookies).length > 0 &&
    !Object.keys(headers).some((key) => key.toLowerCase() === 'cookie')
  ) {
    headers.Cookie = Object.entries(cookies)
      .map(([key, value]) => `${key}=${value}`)
      .join('; ')
  }

  const rawSteps = Array.isArray(request.steps) ? request.steps : []
  const steps = (variables.render(rawSteps, runtime) as unknown[]).filter(
    (entry): entry is Dict => entry !== null && typeof entry === 'object' && !Array.isArray(entry)
  )
  const duration = durationOf(
    request.max_duration,
    protocol === 'ws' ? 300000 : 30000
  )

  let url: string
  if (protocol === 'ws') {
    url = builder.buildWsUrl(baseUrl, String(request.path ?? ''), runtime, query)
  } else {
    url = builder.buildUrl(baseUrl, String(request.path ?? ''), runtime, query)
    acceptHeader(headers)
  }

  prune()
  checkCapacity(projectId)

  const session = new Session({
    projectId,
    protocol,
    title: String(request.name ?? '') || '会话',
    collection: String(collection.name),
    variables: runtime,
    steps,
  })

  const task =
    protocol === 'ws'
      ? ws.run(session, url, headers, steps, duration, String(request.subprotocol ?? ''))
      : sse.run(session, url, headers, steps, duration)
  session.task = task.catch(() => undefined)

  _sessions.set(session.id, session)
  return session.toDict()
}

export function listSessions(projectId: string): Dict[] {
  return [..._sessions.values()]
    .filter((session) => session.projectId === projectId)
    .sort((left, right) => right.createdAt - left.createdAt)
    .map((session) => session.toDict())
}

export function find(projectId: string, sessionId: string): Session | null {
  const session = _sessions.get(sessionId)
  if (!session || session.projectId !== projectId) return null
  return session
}

export function attach(
  session: Session,
  queue: AsyncQueue<SessionEvent>
): { replay: SessionEvent[]; closed: boolean } {
  if (session.state === 'running' && session.attached) {
    throw new HttpError(409, '该会话已被其他窗口占用')
  }
  const replay = [...session.events]
  if (session.state !== 'running') return { replay, closed: true }
  session.attached = true
  session.queue = queue
  return { replay, closed: false }
}

export function detach(session: Session): void {
  session.attached = false
  session.queue = null
}

export async function close(projectId: string, sessionId: string): Promise<void> {
  const session = find(projectId, sessionId)
  if (!session) throw new HttpError(404, '会话不存在')

  session.outbox.push(null)
  session.abort.abort()
  if (session.task) await session.task
  session.state = 'closed'
}

export async function shutdownAll(): Promise<void> {
  const tasks: Array<Promise<void>> = []
  for (const session of _sessions.values()) {
    session.abort.abort()
    if (session.task) tasks.push(session.task)
  }
  await Promise.all(tasks)
  _sessions.clear()
}
