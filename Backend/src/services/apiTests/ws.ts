/** WebSocket 会话执行：读消息、跑步骤、推送时间线事件。 */

import WebSocket, { type RawData } from 'ws'

import * as assertions from './assertions.js'
import { AsyncQueue, TIMEOUT } from '../../lib/asyncQueue.js'
import type { Session } from './sessions.js'

type Dict = Record<string, unknown>

const MAX_MESSAGE = 2 * 1024 * 1024
const INBOX_LIMIT = 500

function toText(data: RawData): string {
  if (typeof data === 'string') return data
  const buffer = Array.isArray(data)
    ? Buffer.concat(data)
    : Buffer.isBuffer(data)
      ? data
      : Buffer.from(data)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return `<二进制 ${buffer.length} 字节>`
  }
}

function byteSize(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

function waitOpen(socket: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve())
    socket.once('error', (error: Error) => reject(error))
  })
}

async function runSteps(
  session: Session,
  socket: WebSocket,
  inbox: AsyncQueue<string | null>,
  steps: Dict[]
): Promise<boolean> {
  for (const step of steps) {
    const kind = step.type

    if (kind === 'send') {
      const text = String(step.text ?? '')
      try {
        socket.send(text)
      } catch (error) {
        session.emit('error', 'system', (error as Error).message)
        return false
      }
      session.emit('message', 'out', text, { size: byteSize(text) })
      continue
    }

    if (kind !== 'expect') continue

    const timeoutMs = Number(step.timeout || 3000) || 3000
    const deadline = Date.now() + timeoutMs

    while (true) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        session.emit('assert', 'system', '等待消息超时', { ok: false })
        return false
      }

      const message = await inbox.takeWithTimeout(remaining)
      if (message === TIMEOUT) {
        session.emit('assert', 'system', '等待消息超时', { ok: false })
        return false
      }
      if (message === null) {
        session.emit('assert', 'system', '连接已关闭', { ok: false })
        return false
      }

      const item = assertions.evaluateExpect(step, {
        text: message,
        eventName: 'message',
        variables: session.variables,
      })
      if (!item.ok) continue

      session.emit('assert', 'system', item.label, {
        ok: true,
        expected: item.expected,
        actual: item.actual,
      })
      break
    }
  }
  return true
}

async function pump(session: Session, socket: WebSocket): Promise<void> {
  while (true) {
    const text = await session.outbox.take()
    if (text === null) return
    if (socket.readyState !== WebSocket.OPEN) return
    socket.send(text)
    session.emit('message', 'out', text, { size: byteSize(text) })
  }
}

export async function run(
  session: Session,
  url: string,
  headers: Record<string, string>,
  steps: Dict[],
  maxDurationMs: number,
  subprotocol = ''
): Promise<void> {
  const inbox = new AsyncQueue<string | null>()
  let socket: WebSocket | null = null
  let timedOut = false
  let timer: NodeJS.Timeout | null = null
  let ping: NodeJS.Timeout | null = null

  const onAbort = (): void => {
    try {
      socket?.terminate()
    } catch {
      // 连接已断开
    }
  }
  session.abort.signal.addEventListener('abort', onAbort)

  try {
    socket = new WebSocket(url, subprotocol ? [subprotocol] : [], {
      headers,
      handshakeTimeout: 10_000,
      maxPayload: MAX_MESSAGE,
    })

    socket.on('message', (data: RawData) => {
      const text = toText(data)
      session.emit('message', 'in', text, { size: byteSize(text) })
      if (inbox.size < INBOX_LIMIT) inbox.push(text)
    })
    socket.on('error', (error: Error) => {
      session.emit('error', 'system', error.message)
    })
    socket.on('close', () => {
      if (inbox.size < INBOX_LIMIT) inbox.push(null)
      session.outbox.push(null)
    })

    await waitOpen(socket)
    session.emit('open', 'system', url)

    // 与 Python 侧 ping_interval=20 对齐，保持长连接
    ping = setInterval(() => {
      try {
        socket?.ping()
      } catch {
        // 连接已断开
      }
    }, 20_000)

    timer = setTimeout(() => {
      timedOut = true
      try {
        socket?.terminate()
      } catch {
        // 连接已断开
      }
    }, Math.max(1000, maxDurationMs))

    const proceed = await runSteps(session, socket, inbox, steps)
    if (proceed && !timedOut && !session.abort.signal.aborted) {
      await pump(session, socket)
    }
    if (timedOut) session.emit('close', 'system', '会话超时')
  } catch (error) {
    session.emit('error', 'system', (error as Error).message)
  } finally {
    session.abort.signal.removeEventListener('abort', onAbort)
    if (timer) clearTimeout(timer)
    if (ping) clearInterval(ping)
    try {
      socket?.terminate()
    } catch {
      // 连接已断开
    }
    session.state = 'closed'
    session.emit('close', 'system', '')
  }
}
