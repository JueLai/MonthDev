import { api, streamUrl } from './client'

export type Protocol = 'http' | 'ws' | 'sse'
export type AuthType = 'inherit' | 'none' | 'basic' | 'bearer' | 'apiKey'

export interface AuthConfig {
  type: AuthType
  username?: string
  password?: string
  token?: string
  name?: string
  value?: string
  in?: 'header' | 'query'
}

export interface BodyConfig {
  type: 'none' | 'json' | 'raw'
  content: string
}

/** 测试样例：保存一份常用请求体，避免每次重新写 */
export interface ApiExample {
  id: string
  name: string
  type: 'json' | 'raw'
  content: string
}

export type CompareOp = 'eq' | 'ne' | 'exists' | 'contains' | 'gt' | 'lt'

export interface Assertion {
  type: 'status' | 'json' | 'body' | 'header' | 'time'
  op?: CompareOp
  path?: string
  name?: string
  value?: string | number
}

export interface Step {
  type: 'send' | 'expect'
  text?: string
  timeout?: number
  event?: string
  json?: string
  op?: CompareOp
  value?: string | number
  data_contains?: string
}

export interface ApiRequest {
  id: string
  name: string
  protocol: Protocol
  method?: string
  path: string
  headers: Record<string, string>
  query: Record<string, string>
  body?: BodyConfig
  auth?: AuthConfig | null
  assertions?: Assertion[]
  steps?: Step[]
  /** 请求体的测试样例（仅 HTTP 请求） */
  examples?: ApiExample[]
  subprotocol?: string
  max_duration?: number
  timeout?: number
}

export interface ExtractRule {
  from: 'json' | 'header' | 'cookie'
  path?: string
  name?: string
}

export interface SetupConfig {
  request: Partial<ApiRequest>
  extract: Record<string, string | ExtractRule>
}

export interface ApiCollection {
  version: number
  name: string
  variables: Record<string, string>
  secrets: string[]
  secret_names?: string[]
  verify_tls: boolean
  auth: AuthConfig
  setup: SetupConfig | null
  requests: ApiRequest[]
}

export interface CollectionMeta {
  name: string
  request_count: number
  updated_at: string
}

export interface AssertionResult {
  type: string
  label: string
  ok: boolean
  expected: string
  actual: string
}

export interface HttpResponse {
  request_id: string
  name: string
  protocol: string
  method: string
  url: string
  status: number
  elapsed_ms: number
  size: number
  truncated: boolean
  headers: Record<string, string>
  body: string
  json: unknown
  assertions: { ok: boolean; items: AssertionResult[] }
  error?: string | null
  ok?: boolean
  skipped?: boolean
}

export interface RunSummary {
  total: number
  passed: number
  failed: number
  skipped: number
  duration_ms: number
}

export interface RunRecord {
  id: string
  created_at: string
  collection: string
  summary: RunSummary
  setup: HttpResponse | null
  results: HttpResponse[]
}

export interface SessionEvent {
  seq: number
  ts: number
  kind: 'open' | 'message' | 'error' | 'close' | 'assert' | string
  direction: 'in' | 'out' | 'system'
  text: string
  size?: number
  ok?: boolean
  label?: string
  expected?: string
  actual?: string
  event?: string
  event_id?: string
}

export interface SessionInfo {
  id: string
  project_id: string
  protocol: Protocol
  title: string
  collection: string
  state: string
  created_at: number
  attached: boolean
  events: number
}

const base = (projectId: string) => `/projects/${projectId}/api-tests`
const encode = encodeURIComponent

export const fetchCollections = (projectId: string) =>
  api.get<CollectionMeta[]>(`${base(projectId)}/collections`)

export const createCollection = (projectId: string, name: string) =>
  api.post<ApiCollection>(`${base(projectId)}/collections`, { name })

export const fetchCollection = (projectId: string, name: string) =>
  api.get<ApiCollection>(`${base(projectId)}/collections/${encode(name)}`)

export const saveCollection = (projectId: string, name: string, data: ApiCollection) =>
  api.put<ApiCollection>(`${base(projectId)}/collections/${encode(name)}`, data)

export const renameCollection = (projectId: string, name: string, next: string) =>
  api.post<ApiCollection>(`${base(projectId)}/collections/${encode(name)}/rename`, {
    name: next,
  })

export const deleteCollection = (projectId: string, name: string) =>
  api.delete<void>(`${base(projectId)}/collections/${encode(name)}`)

export const fetchSecretNames = (projectId: string, name: string) =>
  api.get<{ names: string[] }>(`${base(projectId)}/collections/${encode(name)}/secrets`)

export const saveSecrets = (projectId: string, name: string, values: Record<string, string>) =>
  api.put<{ names: string[] }>(`${base(projectId)}/collections/${encode(name)}/secrets`, {
    values,
  })

export const sendRequest = (
  projectId: string,
  collection: string,
  request: ApiRequest,
) => api.post<HttpResponse>(`${base(projectId)}/request`, { collection, request })

export const runCollection = (projectId: string, name: string) =>
  api.post<RunRecord>(`${base(projectId)}/collections/${encode(name)}/run`, {})

export const fetchRuns = (projectId: string) => api.get<RunRecord[]>(`${base(projectId)}/runs`)

export const clearHttpSession = (projectId: string) =>
  api.delete<void>(`${base(projectId)}/session`)

export const createSession = (
  projectId: string,
  collection: string,
  request: ApiRequest,
) => api.post<SessionInfo>(`${base(projectId)}/sessions`, { collection, request })

export const fetchSessions = (projectId: string) =>
  api.get<SessionInfo[]>(`${base(projectId)}/sessions`)

export const closeSession = (projectId: string, sessionId: string) =>
  api.delete<void>(`${base(projectId)}/sessions/${sessionId}`)

/** 会话实时事件，与 HTTP 请求指向同一个后端。 */
export function sessionStreamUrl(projectId: string, sessionId: string): string {
  return streamUrl(`${base(projectId)}/sessions/${encode(sessionId)}/stream`)
}

export function newRequest(protocol: Protocol): ApiRequest {
  const id = crypto.randomUUID()
  if (protocol === 'ws') {
    return {
      id,
      name: '新建会话',
      protocol,
      path: '',
      headers: {},
      query: {},
      steps: [
        { type: 'send', text: '' },
        { type: 'expect', timeout: 3000, json: '$.type', op: 'eq', value: '' },
      ],
      subprotocol: '',
      max_duration: 300000,
    }
  }
  if (protocol === 'sse') {
    return {
      id,
      name: '新建事件流',
      protocol,
      path: '',
      headers: {},
      query: {},
      steps: [{ type: 'expect', timeout: 5000, data_contains: '' }],
      max_duration: 30000,
    }
  }
  return {
    id,
    name: '新建请求',
    protocol,
    method: 'GET',
    path: '',
    headers: {},
    query: {},
    body: { type: 'none', content: '' },
    assertions: [{ type: 'status', op: 'eq', value: 200 }],
    examples: [],
    timeout: 30,
  }
}

/** 新建一个测试样例（请求体样例） */
export function newExample(name: string, type: 'json' | 'raw', content: string): ApiExample {
  return { id: crypto.randomUUID(), name, type, content }
}
