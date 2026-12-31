import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { WebSocket } from 'ws'
import { z } from 'zod'

import { HttpError } from '../lib/errors.js'
import { beginSse } from '../lib/sse.js'
import { parseBody } from '../lib/validate.js'
import { listDir } from '../services/sshFiles.js'
import * as agent from '../services/terminal/agent.js'
import * as service from '../services/terminal/index.js'
import type { TerminalSession } from '../services/terminal/session.js'

const SshInputSchema = z.object({
  name: z.string().default(''),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65535).default(22),
  username: z.string().default(''),
  auth_type: z.string().default('agent'),
  key_path: z.string().default(''),
  password: z.string().default(''),
  host_id: z.string().default(''),
  remote_dir: z.string().default(''),
})

const CreateSessionSchema = z.object({
  kind: z.enum(['local', 'ssh']).default('local'),
  owner: z.enum(['user', 'agent']).default('user'),
  cwd: z.string().default(''),
  ssh: SshInputSchema.nullable().optional(),
  script: z.string().max(200_000).default(''),
  title: z.string().max(120).default(''),
  cols: z.number().int().min(20).max(500).default(100),
  rows: z.number().int().min(5).max(200).default(24),
})

const ChatSchema = z.object({
  message: z.string().max(20_000).default(''),
  mode: z.enum(['auto', 'manual']).default('auto'),
  /** 图片 data URL 列表，与代码页对话保持一致 */
  images: z.array(z.string()).max(6).default([]),
  model_id: z.string().default(''),
})

const RunCommandSchema = z.object({
  command: z.string().min(1).max(4_000),
  wait_seconds: z.number().int().min(1).max(30).default(5),
  /** 命令最长等待（秒）：到点只是不再等（不写 Ctrl+C），缺省取 AGENT_COMMAND_TIMEOUT */
  max_wait_seconds: z.number().int().min(1).max(600).optional(),
  /** 常驻/长跑命令：写进终端就返回，不等它退出 */
  background: z.boolean().optional(),
})

/** 取作用域：项目终端取路由里的 projectId，独立终端为空串。 */
function scopeOf(request: FastifyRequest): { projectId: string; sessionId: string } {
  const params = request.params as { projectId?: string; sessionId?: string }
  return { projectId: params.projectId ?? '', sessionId: params.sessionId ?? '' }
}

export async function terminalRoutes(app: FastifyInstance): Promise<void> {
  // 同一套处理逻辑注册两次：/terminal/* 独立终端（用户主目录），/projects/:projectId/terminal/* 项目终端
  for (const prefix of ['/terminal', '/projects/:projectId/terminal']) {
    app.get(`${prefix}/sessions`, async (request) => {
      return service.listSessions(scopeOf(request).projectId)
    })

    app.post(`${prefix}/sessions`, async (request, reply) => {
      const body = parseBody(CreateSessionSchema, request.body ?? {})
      const session = await service.createSession({
        projectId: scopeOf(request).projectId,
        rows: body.rows,
        cols: body.cols,
        cwd: body.cwd,
        kind: body.kind,
        ssh: body.ssh ?? null,
        script: body.script,
        title: body.title,
        owner: body.owner,
      })
      return reply.code(201).send(session.toDict())
    })

    app.delete(`${prefix}/sessions/:sessionId`, async (request, reply) => {
      const { projectId, sessionId } = scopeOf(request)
      service.closeSession(projectId, sessionId)
      return reply.code(204).send()
    })

    app.post(`${prefix}/sessions/:sessionId/stop`, async (request, reply) => {
      const { projectId, sessionId } = scopeOf(request)
      service.stopSession(projectId, sessionId)
      return reply.code(204).send()
    })

    app.get(`${prefix}/sessions/:sessionId/tail`, async (request) => {
      const { projectId, sessionId } = scopeOf(request)
      const { lines } = request.query as { lines?: string }
      const count = Number(lines ?? 100)
      return service.tailSession(projectId, sessionId, Number.isFinite(count) ? count : 100)
    })

    app.get(`${prefix}/sessions/:sessionId/files`, async (request) => {
      const { projectId, sessionId } = scopeOf(request)
      const { path: remotePath, refresh } = request.query as {
        path?: string
        refresh?: string
      }

      const session = service.findSession(projectId, sessionId)
      if (!session) throw new HttpError(404, '终端会话不存在')
      if (session.kind !== 'ssh') throw new HttpError(400, '该终端不是 SSH 会话')

      return listDir(session, remotePath ?? '', refresh === '1' || refresh === 'true')
    })

    app.get(`${prefix}/sessions/:sessionId/stream`, { websocket: true }, (socket, request) => {
      const { projectId, sessionId } = scopeOf(request)
      attachStream(socket, service.findSession(projectId, sessionId))
    })

    // ---------------------------------------------------------- AI 助手
    app.post(`${prefix}/sessions/:sessionId/chat`, async (request, reply) => {
      const { projectId, sessionId } = scopeOf(request)
      const session = service.requireSession(projectId, sessionId)
      const body = parseBody(ChatSchema, request.body ?? {})

      // 校验在写出 SSE 头之前完成，失败时仍返回普通 JSON 错误
      const controller = new AbortController()
      const frames = agent.startStream(
        session,
        body.message,
        body.mode,
        body.images,
        body.model_id,
        controller.signal
      )

      beginSse(reply, controller)
      const raw = reply.raw
      try {
        for await (const frame of frames) {
          if (raw.writableEnded) break
          raw.write(frame)
        }
      } catch (error) {
        request.log.error(error)
      } finally {
        if (!raw.writableEnded) raw.end()
      }
    })

    app.post(`${prefix}/sessions/:sessionId/run`, async (request) => {
      const { projectId, sessionId } = scopeOf(request)
      const session = service.requireSession(projectId, sessionId)
      const body = parseBody(RunCommandSchema, request.body ?? {})
      return agent.runOnce(
        session,
        body.command,
        body.wait_seconds,
        body.max_wait_seconds,
        body.background === true
      )
    })

    // 「停止」只打断本轮对话与前台进程（abort 推理 + 向 PTY 写 Ctrl+C），终端本身保留
    app.post(`${prefix}/sessions/:sessionId/chat/stop`, async (request, reply) => {
      const { projectId, sessionId } = scopeOf(request)
      service.requireSession(projectId, sessionId)
      agent.abort(sessionId)
      service.interruptSession(projectId, sessionId)
      return reply.code(204).send()
    })

    app.delete(`${prefix}/sessions/:sessionId/chat`, async (request, reply) => {
      const { projectId, sessionId } = scopeOf(request)
      service.requireSession(projectId, sessionId)
      agent.reset(sessionId)
      return reply.code(204).send()
    })
  }
}

/** 把 PTY 会话接到 WebSocket 上，项目终端与独立终端共用。 */
function attachStream(socket: WebSocket, session: TerminalSession | null): void {
  if (!session) {
    socket.close(4404, 'session not found')
    return
  }
  if (session.busy) {
    socket.close(4409, 'session busy')
    return
  }

  const onData = (chunk: string): void => {
    if (socket.readyState === socket.OPEN) socket.send(Buffer.from(chunk, 'utf8'))
  }
  const onExit = (code: number | null): void => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'exit', code }))
      socket.close(1000, 'session exited')
    }
  }

  const sendBusy = (busy: boolean): void => {
    if (socket.readyState === socket.OPEN) {
      socket.send(JSON.stringify({ type: 'lock', locked: busy }))
    }
  }
  const unsubscribeBusy = session.subscribeBusy(sendBusy)
  const replay = session.subscribe(onData, onExit)
  if (replay) socket.send(Buffer.from(replay, 'utf8'))
  if (session.agentBusy) sendBusy(true)

  if (session.state !== 'running') {
    socket.send(JSON.stringify({ type: 'exit', code: session.exitCode }))
    session.unsubscribe(onData, onExit)
    unsubscribeBusy()
    socket.close(1000, 'session exited')
    return
  }

  socket.on('message', (raw: Buffer, isBinary: boolean) => {
    if (isBinary) {
      session.writeUser(raw.toString('utf8'))
      return
    }

    let payload: { type?: string; data?: string; rows?: number; cols?: number }
    try {
      payload = JSON.parse(raw.toString('utf8'))
    } catch {
      return
    }

    if (payload.type === 'input' && typeof payload.data === 'string' && payload.data) {
      session.writeUser(payload.data)
    } else if (payload.type === 'resize') {
      session.resize(Number(payload.rows ?? 24), Number(payload.cols ?? 80))
    }
  })

  socket.on('close', () => {
    session.unsubscribe(onData, onExit)
    unsubscribeBusy()
  })
}
