import { randomUUID } from 'node:crypto'

import { and, desc, eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { dbConnections, projects } from '../../db/schema.js'
import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import { decryptSecret, encryptSecret } from '../../lib/fernet.js'
import { getSettingRow, setSetting } from '../settings/store.js'
import { WorkbenchError, type ConnectionRecord } from './base.js'
import * as mysqlDriver from './mysql.js'
import * as postgresDriver from './postgres.js'
import * as sqliteDriver from './sqlite.js'

const DRIVERS = new Set(['postgres', 'sqlite', 'mysql'])
const DEFAULT_PORTS: Record<string, number> = { postgres: 5432, mysql: 3306 }
/** 默认连接只播种一次：用户删掉后不再自己长回来 */
const SEEDED_KEY = 'db_connections.default_seeded'
const DEFAULT_CONNECTION_NAME = 'MonthDev 本地数据'

type Row = typeof dbConnections.$inferSelect

interface Adapter {
  test(record: ConnectionRecord): Promise<Record<string, unknown>>
  info(record: ConnectionRecord): Promise<Record<string, unknown>>
  tables(record: ConnectionRecord): Promise<Array<Record<string, unknown>>>
  columns(
    record: ConnectionRecord,
    schema: string,
    table: string
  ): Promise<Array<Record<string, unknown>>>
  indexes(
    record: ConnectionRecord,
    schema: string,
    table: string
  ): Promise<Array<Record<string, unknown>>>
  ddl(record: ConnectionRecord, schema: string, table: string): Promise<string>
  rows(
    record: ConnectionRecord,
    schema: string,
    table: string,
    limit: number | null | undefined,
    offset: number,
    order: string | null | undefined
  ): Promise<Record<string, unknown>>
  query(
    record: ConnectionRecord,
    sql: string,
    limit: number | null | undefined
  ): Promise<Record<string, unknown>>
  graph(record: ConnectionRecord): Promise<Record<string, unknown>>
}

function adapterFor(driver: string): Adapter {
  if (driver === 'postgres') return postgresDriver as Adapter
  if (driver === 'mysql') return mysqlDriver as Adapter
  if (driver === 'sqlite') return sqliteDriver as Adapter
  throw new HttpError(400, '不支持的数据库类型')
}

function nowIso(): string {
  return new Date().toISOString()
}

function mask(row: Row): Record<string, unknown> {
  return {
    id: row.id,
    project_id: row.projectId,
    name: row.name,
    driver: row.driver,
    host: row.host,
    port: row.port,
    database: row.database,
    file_path: row.filePath,
    username: row.username,
    read_only: row.readOnly,
    has_password: Boolean(row.password),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

function toRecord(row: Row): ConnectionRecord {
  let password = ''
  try {
    password = decryptSecret(row.password)
  } catch {
    password = ''
  }
  return {
    id: row.id,
    driver: row.driver,
    host: row.host,
    port: row.port,
    database: row.database,
    file_path: row.filePath,
    username: row.username,
    password,
    read_only: row.readOnly,
  }
}

/**
 * 连接作用域：projectId 为空串表示工作区的独立连接池（不归属任何项目，想连什么连什么）；
 * 非空时必须是已存在的项目，各项目的连接互不可见。
 */
function assertScope(projectId: string): void {
  if (!projectId) return
  const row = db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get()
  if (!row) throw new HttpError(404, '项目不存在')
}

/** 连接按作用域隔离：不属于该作用域的一律当作不存在。 */
function loadRow(projectId: string, connId: string): Row {
  const row = db
    .select()
    .from(dbConnections)
    .where(and(eq(dbConnections.id, connId), eq(dbConnections.projectId, projectId)))
    .get()
  if (!row) throw new HttpError(404, '数据库连接不存在')
  return row
}

interface NormalizeInput {
  name?: string | null
  driver?: string | null
  host?: string | null
  port?: number | null
  database?: string | null
  file_path?: string | null
  username?: string | null
  read_only?: boolean | null
}

interface NormalizedConnection {
  name: string
  driver: string
  host: string
  port: number
  database: string
  file_path: string
  username: string
  read_only: boolean
}

function normalize(input: NormalizeInput): NormalizedConnection {
  const driver = (input.driver ?? '').trim()
  if (!DRIVERS.has(driver)) throw new HttpError(400, '不支持的数据库类型')

  const name = (input.name ?? '').trim()
  const host = (input.host ?? '').trim()
  const database = (input.database ?? '').trim()
  const filePath = (input.file_path ?? '').trim()
  const username = (input.username ?? '').trim()

  if (!name) throw new HttpError(400, '请填写连接名称')

  let port = Number(input.port ?? 0)

  if (driver === 'sqlite') {
    if (!filePath) throw new HttpError(400, '请填写 SQLite 文件路径')
  } else {
    if (!database) throw new HttpError(400, '只能连接具体数据库，请填写数据库名')
    if (!host) {
      // host 缺省补 127.0.0.1
    }
    if (!port) port = DEFAULT_PORTS[driver] ?? 0
  }

  return {
    name,
    driver,
    host: host || (driver === 'sqlite' ? '' : '127.0.0.1'),
    port,
    database,
    file_path: filePath,
    username,
    read_only: input.read_only ?? true,
  }
}

export function listConnections(projectId: string): Array<Record<string, unknown>> {
  assertScope(projectId)
  return db
    .select()
    .from(dbConnections)
    .where(eq(dbConnections.projectId, projectId))
    .orderBy(desc(dbConnections.createdAt))
    .all()
    .map(mask)
}

export function createConnection(
  projectId: string,
  payload: Record<string, unknown>
): Record<string, unknown> {
  assertScope(projectId)
  const values = normalize(payload as NormalizeInput)
  const timestamp = nowIso()

  const existing = db
    .select({ id: dbConnections.id })
    .from(dbConnections)
    .where(and(eq(dbConnections.projectId, projectId), eq(dbConnections.name, values.name)))
    .get()
  if (existing) throw new HttpError(409, '连接名称已存在')

  const row: Row = {
    id: randomUUID().replace(/-/g, ''),
    projectId,
    name: values.name,
    driver: values.driver,
    host: values.host,
    port: values.port,
    database: values.database,
    filePath: values.file_path,
    username: values.username,
    password: encryptSecret(String(payload.password ?? '')),
    readOnly: Boolean(values.read_only),
    createdAt: timestamp,
    updatedAt: timestamp,
  }

  db.insert(dbConnections).values(row).run()
  return mask(row)
}

export function updateConnection(
  projectId: string,
  connId: string,
  payload: Record<string, unknown>
): Record<string, unknown> {
  const existing = loadRow(projectId, connId)
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(payload, key)

  const merged = normalize({
    name: has('name') ? (payload.name as string) : existing.name,
    driver: has('driver') ? (payload.driver as string) : existing.driver,
    host: has('host') ? (payload.host as string) : existing.host,
    port: has('port') ? (payload.port as number) : existing.port,
    database: has('database') ? (payload.database as string) : existing.database,
    file_path: has('file_path') ? (payload.file_path as string) : existing.filePath,
    username: has('username') ? (payload.username as string) : existing.username,
    read_only: has('read_only') ? (payload.read_only as boolean) : existing.readOnly,
  })

  const duplicate = db
    .select({ id: dbConnections.id })
    .from(dbConnections)
    .where(and(eq(dbConnections.projectId, projectId), eq(dbConnections.name, merged.name)))
    .get()
  if (duplicate && duplicate.id !== connId) throw new HttpError(409, '连接名称已存在')

  const updated: Row = {
    ...existing,
    name: merged.name,
    driver: merged.driver,
    host: merged.host,
    port: merged.port,
    database: merged.database,
    filePath: merged.file_path,
    username: merged.username,
    readOnly: Boolean(merged.read_only),
    password: has('password') ? encryptSecret(String(payload.password ?? '')) : existing.password,
    updatedAt: nowIso(),
  }

  db.update(dbConnections).set(updated).where(eq(dbConnections.id, connId)).run()
  return mask(updated)
}

export function deleteConnection(projectId: string, connId: string): void {
  loadRow(projectId, connId)
  db.delete(dbConnections).where(eq(dbConnections.id, connId)).run()
}

async function call(
  projectId: string,
  connId: string,
  method: keyof Adapter,
  ...args: unknown[]
): Promise<unknown> {
  const record = toRecord(loadRow(projectId, connId))
  const adapter = adapterFor(record.driver)

  try {
    const fn = adapter[method] as (...params: unknown[]) => Promise<unknown>
    return await fn.call(adapter, record, ...args)
  } catch (error) {
    if (error instanceof WorkbenchError) throw new HttpError(error.status, error.message)
    if (error instanceof HttpError) throw error
    throw new HttpError(400, `数据库操作失败：${(error as Error).message}`)
  }
}

function schemaFor(record: ConnectionRecord, schema?: string | null): string {
  if (schema) return schema
  if (record.driver === 'sqlite') return 'main'
  if (record.driver === 'postgres') return 'public'
  return record.database
}

export async function testConnection(
  projectId: string,
  connId: string
): Promise<Record<string, unknown>> {
  return (await call(projectId, connId, 'test')) as Record<string, unknown>
}

export async function connectionInfo(
  projectId: string,
  connId: string
): Promise<Record<string, unknown>> {
  const row = loadRow(projectId, connId)
  const meta = {
    name: row.name,
    driver: row.driver,
    host: row.host,
    port: row.port,
    file_path: row.filePath,
    username: row.username,
    read_only: row.readOnly,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
  const details = (await call(projectId, connId, 'info')) as Record<string, unknown>
  return { ...meta, ...details }
}

export async function listTables(projectId: string, connId: string): Promise<unknown> {
  return call(projectId, connId, 'tables')
}

export async function tableColumns(
  projectId: string,
  connId: string,
  table: string,
  schema?: string | null
): Promise<unknown> {
  const record = toRecord(loadRow(projectId, connId))
  return call(projectId, connId, 'columns', schemaFor(record, schema), table)
}

export async function tableIndexes(
  projectId: string,
  connId: string,
  table: string,
  schema?: string | null
): Promise<unknown> {
  const record = toRecord(loadRow(projectId, connId))
  return call(projectId, connId, 'indexes', schemaFor(record, schema), table)
}

export async function tableDdl(
  projectId: string,
  connId: string,
  table: string,
  schema?: string | null
): Promise<{ ddl: string }> {
  const record = toRecord(loadRow(projectId, connId))
  const ddl = (await call(projectId, connId, 'ddl', schemaFor(record, schema), table)) as string
  return { ddl }
}

export async function tableRows(
  projectId: string,
  connId: string,
  table: string,
  schema?: string | null,
  limit?: number | null,
  offset = 0,
  order?: string | null
): Promise<Record<string, unknown>> {
  const record = toRecord(loadRow(projectId, connId))
  return (await call(
    projectId,
    connId,
    'rows',
    schemaFor(record, schema),
    table,
    limit,
    offset,
    order
  )) as Record<string, unknown>
}

export async function runQuery(
  projectId: string,
  connId: string,
  sql: string,
  limit?: number | null
): Promise<Record<string, unknown>> {
  return (await call(projectId, connId, 'query', sql, limit)) as Record<string, unknown>
}

export async function schemaGraph(
  projectId: string,
  connId: string
): Promise<Record<string, unknown>> {
  return (await call(projectId, connId, 'graph')) as Record<string, unknown>
}

/**
 * 工作区的独立连接池默认带一条连接，指向 MonthDev 自己的 SQLite 数据文件（只读）。
 * 只在首次启动时播种一次：用户删掉后不会在下次启动自己长回来。
 */
export function ensureDefaultConnection(): void {
  if (getSettingRow(SEEDED_KEY)) return

  const existing = db
    .select({ id: dbConnections.id })
    .from(dbConnections)
    .where(and(eq(dbConnections.projectId, ''), eq(dbConnections.name, DEFAULT_CONNECTION_NAME)))
    .get()

  if (!existing) {
    const timestamp = nowIso()
    db.insert(dbConnections)
      .values({
        id: randomUUID().replace(/-/g, ''),
        projectId: '',
        name: DEFAULT_CONNECTION_NAME,
        driver: 'sqlite',
        host: '',
        port: 0,
        database: '',
        filePath: settings.dbPath,
        username: '',
        password: encryptSecret(''),
        readOnly: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run()
  }

  setSetting(SEEDED_KEY, nowIso())
}
