import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { parseBody } from '../lib/validate.js'
import * as service from '../services/workbench/index.js'

const ConnectionPayloadSchema = z.object({
  name: z.string().min(1),
  driver: z.string().min(1),
  host: z.string().default(''),
  port: z.number().int().default(0),
  database: z.string().default(''),
  file_path: z.string().default(''),
  username: z.string().default(''),
  password: z.string().default(''),
  read_only: z.boolean().default(true),
})

const ConnectionUpdateSchema = z.object({
  name: z.string().nullable().optional(),
  driver: z.string().nullable().optional(),
  host: z.string().nullable().optional(),
  port: z.number().int().nullable().optional(),
  database: z.string().nullable().optional(),
  file_path: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
  password: z.string().nullable().optional(),
  read_only: z.boolean().nullable().optional(),
})

const QueryPayloadSchema = z.object({
  sql: z.string().min(1),
  limit: z.number().int().nullable().optional(),
})

interface TableQuery {
  schema?: string
  limit?: string
  offset?: string
  order?: string
}

function toNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 作用域解析：独立连接池返回空串，项目连接返回项目 id。 */
type ScopeOf = (request: FastifyRequest) => string

function registerConnectionRoutes(
  app: FastifyInstance,
  base: string,
  scopeOf: ScopeOf
): void {
  app.get(base, async (request) => service.listConnections(scopeOf(request)))

  app.post(base, async (request, reply) => {
    const body = parseBody(ConnectionPayloadSchema, request.body ?? {})
    return reply
      .code(201)
      .send(service.createConnection(scopeOf(request), body as Record<string, unknown>))
  })

  app.put(`${base}/:connId`, async (request) => {
    const { connId } = request.params as { connId: string }
    const body = parseBody(ConnectionUpdateSchema, request.body ?? {})
    return service.updateConnection(scopeOf(request), connId, body as Record<string, unknown>)
  })

  app.delete(`${base}/:connId`, async (request, reply) => {
    const { connId } = request.params as { connId: string }
    service.deleteConnection(scopeOf(request), connId)
    return reply.code(204).send()
  })

  app.post(`${base}/:connId/test`, async (request) => {
    const { connId } = request.params as { connId: string }
    return service.testConnection(scopeOf(request), connId)
  })

  app.get(`${base}/:connId/info`, async (request) => {
    const { connId } = request.params as { connId: string }
    return service.connectionInfo(scopeOf(request), connId)
  })

  app.get(`${base}/:connId/tables`, async (request) => {
    const { connId } = request.params as { connId: string }
    return service.listTables(scopeOf(request), connId)
  })

  app.get(`${base}/:connId/tables/:table/columns`, async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableColumns(scopeOf(request), connId, table, query.schema ?? null)
  })

  app.get(`${base}/:connId/tables/:table/indexes`, async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableIndexes(scopeOf(request), connId, table, query.schema ?? null)
  })

  app.get(`${base}/:connId/tables/:table/ddl`, async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableDdl(scopeOf(request), connId, table, query.schema ?? null)
  })

  app.get(`${base}/:connId/tables/:table/rows`, async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableRows(
      scopeOf(request),
      connId,
      table,
      query.schema ?? null,
      toNumber(query.limit) ?? null,
      toNumber(query.offset) ?? 0,
      query.order ?? null
    )
  })

  app.post(`${base}/:connId/query`, async (request) => {
    const { connId } = request.params as { connId: string }
    const body = parseBody(QueryPayloadSchema, request.body ?? {})
    return service.runQuery(scopeOf(request), connId, body.sql, body.limit ?? null)
  })

  app.get(`${base}/:connId/graph`, async (request) => {
    const { connId } = request.params as { connId: string }
    return service.schemaGraph(scopeOf(request), connId)
  })
}

/**
 * 数据库连接存后端 SQLite，分两种作用域：
 * - /db-connections：工作区的独立连接池，不归属任何项目；
 * - /projects/:projectId/db-connections：归属于某个项目，项目之间互不可见。
 */
export async function databaseRoutes(app: FastifyInstance): Promise<void> {
  registerConnectionRoutes(app, '/db-connections', () => '')
  registerConnectionRoutes(
    app,
    '/projects/:projectId/db-connections',
    (request) => (request.params as { projectId: string }).projectId
  )
}
