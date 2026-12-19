import type { FastifyInstance } from 'fastify'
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

export async function workbenchRoutes(app: FastifyInstance): Promise<void> {
  app.get('/workbench/connections', async () => service.listConnections())

  app.post('/workbench/connections', async (request, reply) => {
    const body = parseBody(ConnectionPayloadSchema, request.body ?? {})
    return reply.code(201).send(service.createConnection(body as Record<string, unknown>))
  })

  app.put('/workbench/connections/:connId', async (request) => {
    const { connId } = request.params as { connId: string }
    const body = parseBody(ConnectionUpdateSchema, request.body ?? {})
    return service.updateConnection(connId, body as Record<string, unknown>)
  })

  app.delete('/workbench/connections/:connId', async (request, reply) => {
    const { connId } = request.params as { connId: string }
    service.deleteConnection(connId)
    return reply.code(204).send()
  })

  app.post('/workbench/connections/:connId/test', async (request) => {
    const { connId } = request.params as { connId: string }
    return service.testConnection(connId)
  })

  app.get('/workbench/connections/:connId/info', async (request) => {
    const { connId } = request.params as { connId: string }
    return service.connectionInfo(connId)
  })

  app.get('/workbench/connections/:connId/tables', async (request) => {
    const { connId } = request.params as { connId: string }
    return service.listTables(connId)
  })

  app.get('/workbench/connections/:connId/tables/:table/columns', async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableColumns(connId, table, query.schema ?? null)
  })

  app.get('/workbench/connections/:connId/tables/:table/indexes', async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableIndexes(connId, table, query.schema ?? null)
  })

  app.get('/workbench/connections/:connId/tables/:table/ddl', async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableDdl(connId, table, query.schema ?? null)
  })

  app.get('/workbench/connections/:connId/tables/:table/rows', async (request) => {
    const { connId, table } = request.params as { connId: string; table: string }
    const query = request.query as TableQuery
    return service.tableRows(
      connId,
      table,
      query.schema ?? null,
      toNumber(query.limit) ?? null,
      toNumber(query.offset) ?? 0,
      query.order ?? null
    )
  })

  app.post('/workbench/connections/:connId/query', async (request) => {
    const { connId } = request.params as { connId: string }
    const body = parseBody(QueryPayloadSchema, request.body ?? {})
    return service.runQuery(connId, body.sql, body.limit ?? null)
  })

  app.get('/workbench/connections/:connId/graph', async (request) => {
    const { connId } = request.params as { connId: string }
    return service.schemaGraph(connId)
  })
}
