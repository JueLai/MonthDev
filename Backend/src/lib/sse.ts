/** SSE 响应：与 FastAPI StreamingResponse 的头部保持一致。 */

import type { FastifyReply } from 'fastify'

/**
 * 写出 SSE 头并返回中断控制器。
 *
 * 注意：不能用 request.raw 的 'close' 判断客户端断开——它在请求体读完时就会触发，
 * 会把刚建立的流立刻中断；这里监听响应流的 close 并用 writableEnded 区分正常收尾。
 */
export function beginSse(
  reply: FastifyReply,
  controller: AbortController = new AbortController()
): AbortController {
  reply.hijack()
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  reply.raw.on('close', () => {
    if (!reply.raw.writableEnded) controller.abort()
  })
  return controller
}
