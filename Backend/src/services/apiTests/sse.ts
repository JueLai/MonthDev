/** SSE 会话执行：流式读取事件、逐条断言、空闲超时。 */

import http from 'node:http'
import https from 'node:https'
import readline from 'node:readline'

import * as assertions from './assertions.js'
import type { Session } from './sessions.js'

type Dict = Record<string, unknown>

interface SseBuffers {
  event: string
  data: string[]
  id: string
  retry: string
}

interface SseEvent {
  event: string
  data: string
  id: string
  retry: string
}

function takeEvent(buffers: SseBuffers): SseEvent | null {
  if (buffers.data.length === 0 && !buffers.event) return null
  const event: SseEvent = {
    event: buffers.event || 'message',
    data: buffers.data.join('\n'),
    id: buffers.id,
    retry: buffers.retry,
  }
  buffers.event = ''
  buffers.data = []
  buffers.id = ''
  buffers.retry = ''
  return event
}

function openStream(
  url: string,
  headers: Record<string, string>
): Promise<{ request: http.ClientRequest; response: http.IncomingMessage }> {
  return new Promise((resolve, reject) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      reject(new Error(`无效的请求地址：${url}`))
      return
    }

    const isHttps = parsed.protocol === 'https:'
    const request = (isHttps ? https : http).request(
      parsed,
      { method: 'GET', headers, rejectUnauthorized: true },
      (response) => {
        clearTimeout(connectTimer)
        resolve({ request, response })
      }
    )

    const connectTimer = setTimeout(() => {
      request.destroy(new Error('连接超时'))
    }, 10_000)

    request.on('error', (error: Error) => {
      clearTimeout(connectTimer)
      reject(error)
    })
    request.end()
  })
}

export async function run(
  session: Session,
  url: string,
  headers: Record<string, string>,
  steps: Dict[],
  maxDurationMs: number
): Promise<void> {
  const pending = steps.filter((step) => step.type === 'expect')
  let reason = ''
  let idleTimedOut = false
  let sessionTimedOut = false

  let request: http.ClientRequest | null = null
  let response: http.IncomingMessage | null = null
  let lines: readline.Interface | null = null
  let idleTimer: NodeJS.Timeout | null = null
  let durationTimer: NodeJS.Timeout | null = null

  const abortStream = (): void => {
    response?.destroy()
    request?.destroy()
  }

  const onAbort = (): void => abortStream()
  session.abort.signal.addEventListener('abort', onAbort)

  try {
    const opened = await openStream(url, headers)
    request = opened.request
    response = opened.response

    session.emit('open', 'system', `${response.statusCode} ${url}`)
    if ((response.statusCode ?? 0) >= 400) {
      session.emit('error', 'system', `HTTP ${response.statusCode}`)
      return
    }

    durationTimer = setTimeout(() => {
      sessionTimedOut = true
      abortStream()
    }, Math.max(1000, maxDurationMs))

    lines = readline.createInterface({ input: response, crlfDelay: Infinity })
    const iterator = lines[Symbol.asyncIterator]()
    const buffers: SseBuffers = { event: '', data: [], id: '', retry: '' }

    const resetIdle = (): void => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => {
        idleTimedOut = true
        abortStream()
      }, 10_000)
    }

    while (true) {
      resetIdle()

      let line: string | null
      try {
        const next = await iterator.next()
        line = next.done ? null : next.value
      } catch {
        line = null
      }

      if (line === null) {
        if (sessionTimedOut) reason = '会话超时'
        else if (idleTimedOut) reason = '空闲超时'
        else if (session.abort.signal.aborted) reason = ''
        else reason = '服务端结束推送'
        return
      }

      if (line === '') {
        const event = takeEvent(buffers)
        if (event === null) continue

        session.emit('message', 'in', event.data, {
          size: Buffer.byteLength(event.data, 'utf8'),
          event: event.event,
          event_id: event.id,
        })

        const step = pending[0]
        if (!step) continue

        const item = assertions.evaluateExpect(step, {
          text: event.data,
          eventName: event.event,
          variables: session.variables,
        })
        if (!item.ok) continue

        session.emit('assert', 'system', item.label, {
          ok: true,
          expected: item.expected,
          actual: item.actual,
        })
        pending.shift()
        if (pending.length === 0) {
          reason = '断言全部通过'
          return
        }
        continue
      }

      if (line.startsWith(':')) continue
      if (line.startsWith('event:')) buffers.event = line.slice(6).trim()
      else if (line.startsWith('data:')) buffers.data.push(line.slice(5).replace(/^\s+/, ''))
      else if (line.startsWith('id:')) buffers.id = line.slice(3).trim()
      else if (line.startsWith('retry:')) buffers.retry = line.slice(6).trim()
    }
  } catch (error) {
    if (sessionTimedOut) reason = '会话超时'
    else session.emit('error', 'system', (error as Error).message)
  } finally {
    session.abort.signal.removeEventListener('abort', onAbort)
    if (idleTimer) clearTimeout(idleTimer)
    if (durationTimer) clearTimeout(durationTimer)
    lines?.close()
    abortStream()

    for (const step of pending) {
      const label = assertions.evaluateExpect(step, {
        text: '',
        eventName: '',
        variables: session.variables,
      }).label
      session.emit('assert', 'system', `${label}（未收到）`, { ok: false })
    }
    session.state = 'closed'
    session.emit('close', 'system', reason)
  }
}
