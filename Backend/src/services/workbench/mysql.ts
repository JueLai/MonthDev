import mysql from 'mysql2/promise'
import type { Connection, FieldPacket, RowDataPacket } from 'mysql2/promise'

import {
  WorkbenchError,
  clampLimit,
  finalizeGraph,
  isReadStatement,
  quoteIdent,
  serializeRow,
  type ConnectionRecord,
} from './base.js'

const TIMEOUT_MS = 15000

async function connect(record: ConnectionRecord): Promise<Connection> {
  let conn: Connection
  try {
    conn = await mysql.createConnection({
      host: record.host || '127.0.0.1',
      port: record.port || 3306,
      user: record.username || undefined,
      password: record.password || '',
      database: record.database,
      connectTimeout: 5000,
      charset: 'utf8mb4',
    })
  } catch (error) {
    throw new WorkbenchError(`连接失败：${(error as Error).message}`)
  }

  try {
    if (record.read_only) await conn.query('SET SESSION TRANSACTION READ ONLY')
    await conn.query(`SET SESSION MAX_EXECUTION_TIME=${TIMEOUT_MS}`)
  } catch {
    // MariaDB 等不支持 MAX_EXECUTION_TIME，忽略
  }
  return conn
}

function toMatrix(rows: unknown, fields: FieldPacket[] | undefined): {
  columns: string[]
  data: unknown[][]
} {
  const columns = (fields ?? []).map((field) => field.name)
  if (!Array.isArray(rows) || columns.length === 0) return { columns: [], data: [] }

  const data = (rows as RowDataPacket[]).map((row) => columns.map((column) => row[column]))
  return { columns, data }
}

async function run(
  record: ConnectionRecord,
  sql: string,
  params: unknown[] = []
): Promise<{ columns: string[]; data: unknown[][] }> {
  const conn = await connect(record)
  try {
    const [rows, fields] = await conn.query(sql, params)
    return toMatrix(rows, fields as FieldPacket[] | undefined)
  } catch (error) {
    throw new WorkbenchError(`执行失败：${(error as Error).message}`)
  } finally {
    await conn.end().catch(() => undefined)
  }
}

export async function test(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const started = Date.now()
  const { data } = await run(record, 'select version()')
  return { version: `MySQL ${data[0]?.[0]}`, elapsed_ms: Date.now() - started }
}

export async function info(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const database = record.database
  const version = await run(record, 'select version()')

  const totals = await run(
    record,
    `select coalesce(sum(data_length), 0), coalesce(sum(index_length), 0),
            coalesce(sum(table_rows), 0), count(*)
     from information_schema.tables
     where table_schema = ? and table_type = 'BASE TABLE'`,
    [database]
  )
  const [dataBytes, indexBytes, tableRows, tableCount] = totals.data[0] ?? []

  const views = await run(
    record,
    `select count(*) from information_schema.tables
     where table_schema = ? and table_type = 'VIEW'`,
    [database]
  )

  const indexes = await run(
    record,
    `select count(distinct table_name, index_name)
     from information_schema.statistics
     where table_schema = ?`,
    [database]
  )

  const charset = await run(
    record,
    `select default_character_set_name, default_collation_name
     from information_schema.schemata
     where schema_name = ?`,
    [database]
  )

  const largest = await run(
    record,
    `select table_name, data_length + index_length, table_rows
     from information_schema.tables
     where table_schema = ? and table_type = 'BASE TABLE'
     order by data_length + index_length desc
     limit 5`,
    [database]
  )

  return {
    database,
    version: `MySQL ${version.data[0]?.[0]}`,
    encoding: charset.data[0]
      ? `${charset.data[0][0]} / ${charset.data[0][1]}`
      : null,
    table_count: Number(tableCount ?? 0),
    view_count: Number(views.data[0]?.[0] ?? 0),
    index_count: Number(indexes.data[0]?.[0] ?? 0),
    schema_count: null,
    row_count: Number(tableRows ?? 0),
    data_bytes: Number(dataBytes ?? 0),
    index_bytes: Number(indexBytes ?? 0),
    total_bytes: Number(dataBytes ?? 0) + Number(indexBytes ?? 0),
    largest_tables: largest.data.map((row) => ({
      name: row[0],
      size_bytes: Number(row[1] ?? 0),
      rows: Number(row[2] ?? 0),
    })),
  }
}

export async function tables(record: ConnectionRecord): Promise<Array<Record<string, unknown>>> {
  const { data } = await run(
    record,
    `select table_name, table_type from information_schema.tables
     where table_schema = ?
     order by table_name`,
    [record.database]
  )

  return data.map((row) => ({
    schema: record.database,
    name: row[0],
    type: row[1] === 'VIEW' ? 'view' : 'table',
  }))
}

export async function columns(
  record: ConnectionRecord,
  _schema: string,
  table: string
): Promise<Array<Record<string, unknown>>> {
  const { data } = await run(
    record,
    `select column_name, column_type, is_nullable, column_default, column_key
     from information_schema.columns
     where table_schema = ? and table_name = ?
     order by ordinal_position`,
    [record.database, table]
  )

  return data.map((row) => ({
    name: row[0],
    type: row[1],
    nullable: row[2] === 'YES',
    default: row[3],
    primary: row[4] === 'PRI',
  }))
}

export async function indexes(
  record: ConnectionRecord,
  _schema: string,
  table: string
): Promise<Array<Record<string, unknown>>> {
  const { data } = await run(
    record,
    `select index_name, non_unique, column_name
     from information_schema.statistics
     where table_schema = ? and table_name = ?
     order by index_name, seq_in_index`,
    [record.database, table]
  )

  const grouped = new Map<string, { name: string; unique: boolean; columns: string[] }>()
  for (const row of data) {
    const name = String(row[0])
    const entry = grouped.get(name) ?? {
      name,
      unique: !Number(row[1]),
      columns: [],
    }
    entry.columns.push(String(row[2]))
    grouped.set(name, entry)
  }
  return [...grouped.values()]
}

export async function ddl(
  record: ConnectionRecord,
  _schema: string,
  table: string
): Promise<string> {
  const { data } = await run(record, `show create table ${quoteIdent(table, '`')}`)
  if (!data[0] || data[0].length < 2) throw new WorkbenchError('没有该表的建表语句')
  return `${String(data[0][1]).replace(/;$/, '')};`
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
  let sql = `select * from ${quoteIdent(table, '`')}`
  if (order) sql += ` order by ${quoteIdent(order, '`')}`
  sql += ' limit ? offset ?'
  const countSql = `select count(*) from ${quoteIdent(table, '`')}`

  const conn = await connect(record)
  try {
    const [rowsResult, fields] = await conn.query(sql, [size + 1, Math.max(offset, 0)])
    const { columns, data } = toMatrix(rowsResult, fields as FieldPacket[] | undefined)
    const [countResult] = await conn.query(countSql)
    const total = Array.isArray(countResult)
      ? Number((countResult[0] as RowDataPacket)?.count ?? 0)
      : Number((countResult as { affectedRows?: number })?.affectedRows ?? 0)

    return {
      columns,
      rows: data.slice(0, size).map(serializeRow),
      has_more: data.length > size,
      total,
    }
  } catch (error) {
    throw new WorkbenchError(`查询失败：${(error as Error).message}`)
  } finally {
    await conn.end().catch(() => undefined)
  }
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
  const conn = await connect(record)
  try {
    const [rowsResult, fields] = await conn.query(sql)
    const { columns, data } = toMatrix(rowsResult, fields as FieldPacket[] | undefined)

    if (columns.length === 0) {
      return {
        columns: [],
        rows: [],
        row_count: 0,
        affected: Number((rowsResult as { affectedRows?: number })?.affectedRows ?? 0),
        has_more: false,
        elapsed_ms: Date.now() - started,
      }
    }

    const page = data.slice(0, size)
    return {
      columns,
      rows: page.map(serializeRow),
      row_count: page.length,
      affected: null,
      has_more: data.length > size,
      elapsed_ms: Date.now() - started,
    }
  } catch (error) {
    if (error instanceof WorkbenchError) throw error
    throw new WorkbenchError(`执行失败：${(error as Error).message}`)
  } finally {
    await conn.end().catch(() => undefined)
  }
}

export async function graph(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const database = record.database

  const tableRows = await run(
    record,
    `select table_name, table_type from information_schema.tables
     where table_schema = ? order by table_name`,
    [database]
  )

  const columnRows = await run(
    record,
    `select table_name, column_name, column_type, is_nullable, column_default, column_key
     from information_schema.columns
     where table_schema = ? order by table_name, ordinal_position`,
    [database]
  )

  const indexRows = await run(
    record,
    `select table_name, index_name, non_unique, column_name
     from information_schema.statistics
     where table_schema = ? order by table_name, index_name, seq_in_index`,
    [database]
  )

  const fkRows = await run(
    record,
    `select table_name, constraint_name, column_name, referenced_table_name, referenced_column_name
     from information_schema.key_column_usage
     where table_schema = ? and referenced_table_name is not null
     order by table_name, constraint_name, ordinal_position`,
    [database]
  )

  const indexesByTable = new Map<string, Map<string, { name: string; unique: boolean; columns: string[] }>>()
  for (const row of indexRows.data) {
    const table = String(row[0])
    const name = String(row[1])
    const tableMap = indexesByTable.get(table) ?? new Map()
    const entry = tableMap.get(name) ?? { name, unique: !Number(row[2]), columns: [] }
    entry.columns.push(String(row[3]))
    tableMap.set(name, entry)
    indexesByTable.set(table, tableMap)
  }

  const columnsByTable = new Map<string, Array<Record<string, unknown>>>()
  for (const row of columnRows.data) {
    const table = String(row[0])
    const list = columnsByTable.get(table) ?? []
    list.push({
      name: row[1],
      type: row[2],
      nullable: row[3] === 'YES',
      default: row[4],
      primary: row[5] === 'PRI',
    })
    columnsByTable.set(table, list)
  }

  const nodes = tableRows.data.map((row) => {
    const table = String(row[0])
    const cols = columnsByTable.get(table) ?? []
    return {
      id: `${database}.${table}`,
      label: table,
      schema: database,
      kind: row[1] === 'VIEW' ? 'view' : 'table',
      column_count: cols.length,
      columns: cols,
      indexes: [...(indexesByTable.get(table)?.values() ?? [])],
    }
  })

  const grouped = new Map<string, Record<string, unknown>>()
  for (const row of fkRows.data) {
    const key = `${row[0]}.${row[1]}`
    const entry = grouped.get(key) ?? {
      id: `${database}.${row[0]}.${row[1]}`,
      source: `${database}.${row[0]}`,
      target: `${database}.${row[3]}`,
      label: String(row[1]),
      columns: [],
    }
    ;(entry.columns as Array<Record<string, string>>).push({
      from: String(row[2]),
      to: String(row[4]),
    })
    grouped.set(key, entry)
  }

  return finalizeGraph(
    nodes,
    [...grouped.values()] as Array<{ id: string; source: string; target: string }>
  )
}
