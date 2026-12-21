export interface ApiError extends Error {
  status: number
}

/**
 * 后端地址：默认走 Vite 代理的 /api（双跑期由 VITE_PROXY_TARGET 决定指向 Python 还是 Node）。
 * 需要跨域直连时设置 VITE_API_BASE=http://127.0.0.1:8100/api。
 */
const RAW_BASE = (import.meta.env.VITE_API_BASE ?? '').trim()
export const API_BASE = (RAW_BASE || '/api').replace(/\/+$/, '')

/** 与 API_BASE 指向同一后端的 WebSocket 基地址。 */
export function streamBase(): string {
  if (/^https?:\/\//i.test(API_BASE)) return API_BASE.replace(/^http/i, 'ws')
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'
  return `${protocol}://${window.location.host}${API_BASE}`
}

export function streamUrl(path: string): string {
  return `${streamBase()}${path}`
}

function buildError(message: string, status: number): ApiError {
  const error = new Error(message) as ApiError
  error.status = status
  return error
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isForm = options.body instanceof FormData
  // 没有请求体时不能带 application/json，否则后端会报空 body 解析错误
  const hasBody = options.body !== undefined && options.body !== null
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(hasBody && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  })

  if (!response.ok) {
    let detail = `请求失败（${response.status}）`
    try {
      const data = await response.json()
      if (typeof data?.detail === 'string') detail = data.detail
      else if (Array.isArray(data?.detail) && data.detail[0]?.msg) detail = data.detail[0].msg
    } catch {
      // 响应不是 JSON 时使用默认提示
    }
    throw buildError(detail, response.status)
  }

  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  upload: <T>(path: string, body: FormData) => request<T>(path, { method: 'POST', body }),
}

/** 后端返回的 /api/... 资源地址按当前 API_BASE 解析，外部地址原样返回。 */
export function resolveApiAsset(url: string): string {
  if (!/^\/api\//i.test(url)) return url
  return `${API_BASE}${url.slice(4)}`
}

export interface SseOptions {
  /**
   * 空闲超时（毫秒）：这么久没有收到任何字节（含服务端心跳注释帧）就认为连接已断。
   * 后端进程被重启时，代理可能既不关连接也不再送数据，光等流自然结束会一直挂住。
   */
  idleTimeoutMs?: number
}

/** 读一块数据；超过空闲时限就主动取消读取并抛错，交给调用方重连。 */
function readWithIdle(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleMs: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  return new Promise((resolve, reject) => {
    let timedOut = false
    const timer = window.setTimeout(() => {
      timedOut = true
      void reader.cancel().catch(() => undefined)
      reject(new Error('连接已中断，正在重试'))
    }, idleMs)
    reader.read().then(
      (result) => {
        window.clearTimeout(timer)
        if (!timedOut) resolve(result)
      },
      (error) => {
        window.clearTimeout(timer)
        if (!timedOut) reject(error)
      },
    )
  })
}

async function readSse(
  response: Response,
  onEvent: (data: unknown) => void,
  options: SseOptions = {},
): Promise<void> {
  if (!response.ok) {
    let detail = `请求失败（${response.status}）`
    try {
      const data = await response.json()
      if (typeof data?.detail === 'string') detail = data.detail
      else if (Array.isArray(data?.detail) && data.detail[0]?.msg) detail = data.detail[0].msg
    } catch {
      // 响应不是 JSON 时使用默认提示
    }
    throw buildError(detail, response.status)
  }
  if (!response.body) throw buildError('流式响应不可用', response.status)

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const idleMs = options.idleTimeoutMs ?? 0

  while (true) {
    const { value, done } = idleMs > 0 ? await readWithIdle(reader, idleMs) : await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let index = buffer.indexOf('\n\n')
    while (index >= 0) {
      const block = buffer.slice(0, index)
      buffer = buffer.slice(index + 2)
      for (const line of block.split('\n')) {
        if (!line.startsWith('data:')) continue
        const raw = line.slice(5).trim()
        if (!raw) continue
        try {
          onEvent(JSON.parse(raw))
        } catch {
          // 忽略无法解析的事件
        }
      }
      index = buffer.indexOf('\n\n')
    }
  }
}

/** POST 并按 SSE（data: 行）逐条回调服务端事件。 */
export async function postStream(
  path: string,
  body: unknown,
  onEvent: (data: unknown) => void,
  signal?: AbortSignal,
  options: SseOptions = {},
): Promise<void> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal,
  })
  await readSse(response, onEvent, options)
}

/** GET 并按 SSE（data: 行）逐条回调服务端事件。 */
export async function getStream(
  path: string,
  onEvent: (data: unknown) => void,
  signal?: AbortSignal,
  options: SseOptions = {},
): Promise<void> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'GET',
    headers: { Accept: 'text/event-stream' },
    signal,
  })
  await readSse(response, onEvent, options)
}

export function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message
  return '请求失败，请稍后重试'
}
