import { statSync } from 'node:fs'
import path from 'node:path'

import Database from 'better-sqlite3'

import {
  WorkbenchError,
  clampLimit,
  finalizeGraph,
  isReadStatement,
  quoteIdent,
  serializeRow,
  type ConnectionRecord,
} from './base.js'

function open(record: ConnectionRecord): Database.Database {
  const expanded = (record.file_path ?? '').replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? '~')
  const target = path.resolve(expanded)
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
    throw new WorkbenchError('SQLite 文件不存在')
  }

  try {
    return new Database(target, {
      readonly: record.read_only,
      fileMustExist: true,
      timeout: 5000,
    })
  } catch (error) {
    throw new WorkbenchError(`连接失败：${(error as Error).message}`)
  }
}

function withConnection<T>(record: ConnectionRecord, task: (db: Database.Database) => T): T {
  const db = open(record)
  try {
    return task(db)
  } finally {
    db.close()
  }
}

function runAll(record: ConnectionRecord, sql: string, params: unknown[] = []): Array<Record<string, unknown>> {
  return withConnection(record, (db) => {
    try {
      return db.prepare(sql).all(...params) as Array<Record<string, unknown>>
    } catch (error) {
      throw new WorkbenchError(`执行失败：${(error as Error).message}`)
    }
  })
}

export async function test(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const started = Date.now()
  const rows = runAll(record, 'select sqlite_version() as version')
  return { version: `SQLite ${rows[0]?.version}`, elapsed_ms: Date.now() - started }
}

export async function info(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const version = runAll(record, 'select sqlite_version() as version')[0]?.version
  const pageCount = runAll(record, 'pragma page_count')[0]?.page_count as number
  const pageSize = runAll(record, 'pragma page_size')[0]?.page_size as number

  const tableCount = runAll(
    record,
    "select count(*) as total from sqlite_master where type = 'table' and name not like 'sqlite_%'"
  )[0]?.total
  const viewCount = runAll(record, "select count(*) as total from sqlite_master where type = 'view'")[0]
    ?.total
  const indexCount = runAll(
    record,
    "select count(*) as total from sqlite_master where type = 'index' and name not like 'sqlite_%'"
  )[0]?.total

  const expanded = (record.file_path ?? '').replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? '~')
  const target = path.resolve(expanded)
  const stat = statSync(target, { throwIfNoEntry: false })
  const totalBytes = stat?.isFile()
    ? stat.size
    : Number(pageCount ?? 0) * Number(pageSize ?? 0)

  return {
    database: path.basename(target),
    version: `SQLite ${version}`,
    encoding: null,
    table_count: Number(tableCount ?? 0),
    view_count: Number(viewCount ?? 0),
    index_count: Number(indexCount ?? 0),
    schema_count: null,
    row_count: null,
    data_bytes: null,
    index_bytes: null,
    total_bytes: Number(totalBytes),
    largest_tables: [],
  }
}

export async function tables(record: ConnectionRecord): Promise<Array<Record<string, unknown>>> {
  const rows = runAll(
    record,
    `select name, type from sqlite_master
     where type in ('table', 'view') and name not like 'sqlite_%'
     order by name`
  )

  return rows.map((row) => ({
    schema: 'main',
    name: row.name,
    type: row.type === 'view' ? 'view' : 'table',
  }))
}

export async function columns(
  record: ConnectionRecord,
  _schema: string,
  table: string
): Promise<Array<Record<string, unknown>>> {
  const rows = runAll(record, `pragma table_info(${quoteIdent(table)})`)

  return rows.map((row) => ({
    name: row.name,
    type: row.type ?? '',
    nullable: !row.notnull,
    default: row.dflt_value,
    primary: Boolean(row.pk),
  }))
}

export async function indexes(
  record: ConnectionRecord,
  _schema: string,
  table: string
): Promise<Array<Record<string, unknown>>> {
  const result: Array<Record<string, unknown>> = []
  for (const entry of runAll(record, `pragma index_list(${quoteIdent(table)})`)) {
    const name = String(entry.name)
    const columns = runAll(record, `pragma index_info(${quoteIdent(name)})`)
      .map((info) => info.name)
      .filter((value) => value !== null && value !== undefined)
    result.push({ name, unique: Boolean(entry.unique), columns })
  }
  return result
}

export async function ddl(
  record: ConnectionRecord,
  _schema: string,
  table: string
): Promise<string> {
  const rows = runAll(
    record,
    "select sql from sqlite_master where type in ('table', 'view') and name = ?",
    [table]
  )
  const sql = rows[0]?.sql
  if (!sql) throw new WorkbenchError('没有该表的建表语句')
  return `${String(sql).trim().replace(/;$/, '')};`
}

export async function rows(
  record: ConnectionRecord,
  _schema: string,
  table: string,
  limit: number | null | undefined,
  offset: number,
  order: string | null | undefined
): Promise<Record<string, unknown>> {
  const size = clampLimit(limit, 100)
  let sql = `select * from ${quoteIdent(table)}`
  if (order) sql += ` order by ${quoteIdent(order)}`
  sql += ' limit ? offset ?'
  const countSql = `select count(*) as total from ${quoteIdent(table)}`

  return withConnection(record, (db) => {
    try {
      const statement = db.prepare(sql)
      const data = statement.all(size + 1, Math.max(offset, 0)) as Array<Record<string, unknown>>
      const columns = statement.columns().map((column) => column.name)
      const total = (db.prepare(countSql).get() as { total: number } | undefined)?.total ?? 0

      const matrix = data
        .slice(0, size)
        .map((row) => columns.map((column) => serializeRow([row[column]])[0]))

      return {
        columns,
        rows: matrix,
        has_more: data.length > size,
        total: Number(total),
      }
    } catch (error) {
      throw new WorkbenchError(`查询失败：${(error as Error).message}`)
    }
  })
}

export async function query(
  record: ConnectionRecord,
  sql: string,
  limit: number | null | undefined
): Promise<Record<string, unknown>> {
  const size = clampLimit(limit, 200)
  if (record.read_only && !isReadStatement(sql)) {
    throw new WorkbenchError('当前连接为只读，仅允许查询语句（SELECT / SHOW / EXPLAIN 等）')
  }

  const started = Date.now()
  return withConnection(record, (db) => {
    try {
      const statement = db.prepare(sql)
      if (!statement.reader) {
        const info = statement.run()
        return {
          columns: [],
          rows: [],
          row_count: 0,
          affected: info.changes,
          has_more: false,
          elapsed_ms: Date.now() - started,
        }
      }

      const columns = statement.columns().map((column) => column.name)
      const data = statement.all() as Array<Record<string, unknown>>
      const page = data.slice(0, size)
      const matrix = page.map((row) =>
        columns.map((column) => serializeRow([row[column]])[0])
      )

      return {
        columns,
        rows: matrix,
        row_count: matrix.length,
        affected: null,
        has_more: data.length > size,
        elapsed_ms: Date.now() - started,
      }
    } catch (error) {
      if (error instanceof WorkbenchError) throw error
      throw new WorkbenchError(`执行失败：${(error as Error).message}`)
    }
  })
}

export async function graph(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const nodes: Array<Record<string, unknown>> = []
  const edges: Array<Record<string, unknown>> = []

  for (const item of await tables(record)) {
    const table = String(item.name)
    const cols = await columns(record, 'main', table)
    nodes.push({
      id: table,
      label: table,
      schema: 'main',
      kind: item.type,
      column_count: cols.length,
      columns: cols,
      indexes: await indexes(record, 'main', table),
    })

    const grouped = new Map<string, { id: string; table: string; columns: Array<Record<string, string>> }>()
    for (const row of runAll(record, `pragma foreign_key_list(${quoteIdent(table)})`)) {
      const key = String(row.id)
      const entry = grouped.get(key) ?? {
        id: key,
        table: String(row.table),
        columns: [],
      }
      entry.columns.push({ from: String(row.from), to: String(row.to) })
      grouped.set(key, entry)
    }

    for (const entry of grouped.values()) {
      edges.push({
        id: `${table}.${entry.id}`,
        source: table,
        target: entry.table,
        label: `${table}_fk_${entry.id}`,
        columns: entry.columns,
      })
    }
  }

  return finalizeGraph(
    nodes as Array<{ id: string }>,
    edges as Array<{ id: string; source: string; target: string }>
  )
}
