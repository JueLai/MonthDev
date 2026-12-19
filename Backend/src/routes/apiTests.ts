import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import * as httpRunner from '../services/apiTests/httpRunner.js'
import { AsyncQueue } from '../lib/asyncQueue.js'
import * as runs from '../services/apiTests/runs.js'
import * as secrets from '../services/apiTests/secrets.js'
import * as sessions from '../services/apiTests/sessions.js'
import type { SessionEvent } from '../services/apiTests/sessions.js'
import * as storage from '../services/apiTests/storage.js'

const NameSchema = z.object({ name: z.string().default('') })
const RenameSchema = z.object({ name: z.string() })

const VariablesSchema = z.record(z.string(), z.unknown()).nullable().optional()

const SecretSchema = z.object({
  values: z.record(z.string(), z.unknown()).default({}),
})

const SendSchema = z.object({
  collection: z.string(),
  request: z.record(z.string(), z.unknown()),
  variables: VariablesSchema,
})

const RunSchema = z.object({ variables: VariablesSchema })

const SessionSchema = z.object({
  collection: z.string(),
  request: z.record(z.string(), z.unknown()),
})

const CollectionSchema = z.record(z.string(), z.unknown())

function toVariables(raw: Record<string, unknown> | null | undefined): Record<string, string> | null {
  if (!raw) return null
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    result[key] = value === null || value === undefined ? '' : String(value)
  }
  return result
}

export async function apiTestRoutes(app: FastifyInstance): Promise<void> {
  // ------------------------------------------------------------ 集合
  app.get('/projects/:projectId/api-tests/collections', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return storage.listCollections(projectId)
  })

  app.post('/projects/:projectId/api-tests/collections', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(NameSchema, request.body ?? {})
    return reply.code(201).send(storage.createCollection(projectId, body.name))
  })

  app.get('/projects/:projectId/api-tests/collections/:name', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const data = storage.readCollection(projectId, name)
    data.secret_names = secrets.listNames(projectId, secrets.scope(String(data.name)))
    return data
  })

  app.put('/projects/:projectId/api-tests/collections/:name', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const body = parseBody(CollectionSchema, request.body ?? {})
    return storage.writeCollection(projectId, name, body)
  })

  app.delete('/projects/:projectId/api-tests/collections/:name', async (request, reply) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    storage.deleteCollection(projectId, name)
    return reply.code(204).send()
  })

  app.post('/projects/:projectId/api-tests/collections/:name/rename', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const body = parseBody(RenameSchema, request.body ?? {})

    const previous = storage.readCollection(projectId, name)
    const written = storage.renameCollection(projectId, name, body.name)
    secrets.renameScope(
      projectId,
      secrets.scope(String(previous.name)),
      secrets.scope(String(written.name))
    )
    return written
  })

  // ------------------------------------------------------------ 密钥
  app.get('/projects/:projectId/api-tests/collections/:name/secrets', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const collection = storage.readCollection(projectId, name)
    return { names: secrets.listNames(projectId, secrets.scope(String(collection.name))) }
  })

  app.put('/projects/:projectId/api-tests/collections/:name/secrets', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const body = parseBody(SecretSchema, request.body ?? {})
    const collection = storage.readCollection(projectId, name)
    const names = secrets.save(
      projectId,
      secrets.scope(String(collection.name)),
      body.values
    )
    return { names }
  })

  // ------------------------------------------------------------ 执行
  app.post('/projects/:projectId/api-tests/request', async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(SendSchema, request.body ?? {})
    return httpRunner.sendRequest(
      projectId,
      body.collection,
      body.request,
      toVariables(body.variables)
    )
  })

  app.post('/projects/:projectId/api-tests/collections/:name/run', async (request) => {
    const { projectId, name } = request.params as { projectId: string; name: string }
    const body = parseBody(RunSchema, request.body ?? {})
    return httpRunner.runCollection(projectId, name, toVariables(body.variables))
  })

  app.get('/projects/:projectId/api-tests/runs', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return runs.listRuns(projectId)
  })

  app.delete('/projects/:projectId/api-tests/session', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    httpRunner.clearSession(projectId)
    return reply.code(204).send()
  })

  // ------------------------------------------------------------ 会话
  app.post('/projects/:projectId/api-tests/sessions', async (request, reply) => {
    const { projectId } = request.params as { projectId: string }
    const body = parseBody(SessionSchema, request.body ?? {})
    const session = await sessions.create(projectId, body.collection, body.request)
    return reply.code(201).send(session)
  })

  app.get('/projects/:projectId/api-tests/sessions', async (request) => {
    const { projectId } = request.params as { projectId: string }
    return sessions.listSessions(projectId)
  })

  app.delete('/projects/:projectId/api-tests/sessions/:sessionId', async (request, reply) => {
    const { projectId, sessionId } = request.params as { projectId: string; sessionId: string }
    await sessions.close(projectId, sessionId)
    return reply.code(204).send()
  })

  app.get(
    '/projects/:projectId/api-tests/sessions/:sessionId/stream',
    { websocket: true },
    (socket, request) => {
      const { projectId, sessionId } = request.params as {
        projectId: string
        sessionId: string
      }

      const session = sessions.find(projectId, sessionId)
      if (!session) {
        socket.close(4404, 'session not found')
        return
      }

      const queue = new AsyncQueue<SessionEvent>(sessions.EVENT_QUEUE_SIZE)
      let replay: SessionEvent[]
      let closed: boolean
      try {
        ;({ replay, closed } = sessions.attach(session, queue))
      } catch {
        socket.close(4409, 'session busy')
        return
      }

      const send = (event: SessionEvent): void => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event))
      }

      for (const event of replay) send(event)
      if (closed) {
        sessions.detach(session)
        socket.close(1000, 'session closed')
        return
      }

      let stopped = false
      const pump = (async (): Promise<void> => {
        while (!stopped) {
          const event = await queue.take()
          if (stopped) return
          send(event)
          if (event.kind === 'close') return
        }
      })()

      pump
        .catch(() => undefined)
        .finally(() => {
          if (stopped) return
          stopped = true
          sessions.detach(session)
          if (socket.readyState === socket.OPEN) socket.close(1000, 'session closed')
        })

      socket.on('message', (raw: Buffer) => {
        let payload: { type?: string; data?: unknown }
        try {
          payload = JSON.parse(
            typeof raw === 'string' ? raw : raw.toString('utf8')
          ) as { type?: string; data?: unknown }
        } catch {
          return
        }

        if (!sessions.find(projectId, sessionId)) return

        if (payload.type === 'send') {
          if (typeof payload.data === 'string' && payload.data) session.outbox.push(payload.data)
        } else if (payload.type === 'close') {
          void sessions.close(projectId, sessionId).finally(() => {
            if (stopped) return
            stopped = true
            sessions.detach(session)
            if (socket.readyState === socket.OPEN) socket.close(1000, 'session closed')
          })
        }
      })

      socket.on('close', () => {
        stopped = true
        sessions.detach(session)
      })
    }
  )
}
