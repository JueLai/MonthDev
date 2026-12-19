import { Client } from 'pg'

import {
  WorkbenchError,
  clampLimit,
  finalizeGraph,
  isReadStatement,
  quoteIdent,
  serializeRow,
  type ConnectionRecord,
} from './base.js'

const SYSTEM_SCHEMAS = ['pg_catalog', 'information_schema']
const TIMEOUT_MS = 15000

function friendlyConnectError(error: Error, record: ConnectionRecord): string {
  const text = error.message ?? String(error)
  const lowered = text.toLowerCase()
  const target = `${record.host || '127.0.0.1'}:${record.port || 5432}/${record.database}`

  if (lowered.includes('password') || lowered.includes('authentication')) {
    const user = record.username || '系统默认用户'
    return `连接失败：用户 ${user} 认证失败，请检查用户名和密码`
  }
  if (lowered.includes('database') && lowered.includes('does not exist')) {
    return `连接失败：数据库 ${record.database} 不存在`
  }
  if (lowered.includes('econnrefused') || lowered.includes('could not connect')) {
    return `连接失败：无法连接到 ${target}，请确认数据库服务已启动`
  }
  if (lowered.includes('timeout')) {
    return `连接失败：连接 ${target} 超时`
  }
  return `连接失败：${text}`
}

async function connect(record: ConnectionRecord): Promise<Client> {
  const options = [`-c statement_timeout=${TIMEOUT_MS}`]
  if (record.read_only) options.push('-c default_transaction_read_only=on')

  const client = new Client({
    host: record.host || '127.0.0.1',
    port: record.port || 5432,
    database: record.database,
    user: record.username || undefined,
    password: record.password || undefined,
    connectionTimeoutMillis: 5000,
    options: options.join(' '),
  })

  try {
    await client.connect()
  } catch (error) {
    throw new WorkbenchError(friendlyConnectError(error as Error, record))
  }

  // 服务端消息默认跟随服务器语言（中文环境会乱码），统一切到英文
  try {
    await client.query("set lc_messages = 'C'")
  } catch {
    /* 忽略 */
  }
  return client
}

async function run(
  record: ConnectionRecord,
  sql: string,
  params: unknown[] = []
): Promise<{ columns: string[]; rows: unknown[][] }> {
  const client = await connect(record)
  try {
    // rowMode: 'array' 必须开启：同名列（如两个 relname）在对象模式下会互相覆盖
    const result = await client.query({ text: sql, values: params, rowMode: 'array' })
    const columns = result.fields.map((field) => field.name)
    return { columns, rows: result.rows as unknown[][] }
  } catch (error) {
    if (error instanceof WorkbenchError) throw error
    throw new WorkbenchError(`执行失败：${(error as Error).message}`)
  } finally {
    await client.end().catch(() => undefined)
  }
}

export async function test(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const started = Date.now()
  const { rows } = await run(record, 'select version()')
  return { version: rows[0]?.[0], elapsed_ms: Date.now() - started }
}

export async function info(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const base = await run(
    record,
    `select current_database(), pg_database_size(current_database()), version(),
            pg_encoding_to_char(encoding)
     from pg_database
     where datname = current_database()`
  )
  const [database, totalBytes, version, encoding] = base.rows[0] ?? []

  const counts = await run(
    record,
    `select count(*) filter (where table_type = 'BASE TABLE'),
            count(*) filter (where table_type = 'VIEW')
     from information_schema.tables
     where table_schema not in ('pg_catalog', 'information_schema')`
  )
  const [tableCount, viewCount] = counts.rows[0] ?? []

  const indexCount = await run(
    record,
    `select count(*) from pg_indexes
     where schemaname not in ('pg_catalog', 'information_schema')`
  )

  const schemaCount = await run(
    record,
    `select count(*) from information_schema.schemata
     where schema_name not in ('pg_catalog', 'information_schema')
       and schema_name not like 'pg\\_toast%'
       and schema_name not like 'pg\\_temp%'`
  )

  const sizes = await run(
    record,
    `select coalesce(sum(pg_table_size(c.oid)), 0),
            coalesce(sum(pg_indexes_size(c.oid)), 0)
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p', 'm')
       and n.nspname not in ('pg_catalog', 'information_schema')`
  )
  const [dataBytes, indexBytes] = sizes.rows[0] ?? []

  const rowCount = await run(
    record,
    'select coalesce(sum(n_live_tup), 0) from pg_stat_user_tables'
  )

  const largest = await run(
    record,
    `select schemaname, relname, pg_total_relation_size(relid), n_live_tup
     from pg_stat_user_tables
     order by pg_total_relation_size(relid) desc
     limit 5`
  )

  return {
    database,
    version,
    encoding,
    table_count: Number(tableCount ?? 0),
    view_count: Number(viewCount ?? 0),
    index_count: Number(indexCount.rows[0]?.[0] ?? 0),
    schema_count: Number(schemaCount.rows[0]?.[0] ?? 0),
    row_count: Number(rowCount.rows[0]?.[0] ?? 0),
    data_bytes: Number(dataBytes ?? 0),
    index_bytes: Number(indexBytes ?? 0),
    total_bytes: Number(totalBytes ?? 0),
    largest_tables: largest.rows.map((row) => ({
      name: `${row[0]}.${row[1]}`,
      size_bytes: Number(row[2] ?? 0),
      rows: Number(row[3] ?? 0),
    })),
  }
}

export async function tables(record: ConnectionRecord): Promise<Array<Record<string, unknown>>> {
  const { rows } = await run(
    record,
    `select table_schema, table_name, table_type
     from information_schema.tables
     where table_schema not in ('pg_catalog', 'information_schema')
     order by table_schema, table_name`
  )
  return rows.map((row) => ({
    schema: row[0],
    name: row[1],
    type: row[2] === 'VIEW' ? 'view' : 'table',
  }))
}

export async function columns(
  record: ConnectionRecord,
  schema: string,
  table: string
): Promise<Array<Record<string, unknown>>> {
  const { rows } = await run(
    record,
    `select c.column_name, c.data_type, c.is_nullable, c.column_default,
            (pk.column_name is not null) as is_primary
     from information_schema.columns c
     left join (
       select kcu.column_name
       from information_schema.table_constraints tc
       join information_schema.key_column_usage kcu
         on tc.constraint_name = kcu.constraint_name
        and tc.table_schema = kcu.table_schema
       where tc.constraint_type = 'PRIMARY KEY'
         and tc.table_schema = $1
         and tc.table_name = $2
     ) pk on pk.column_name = c.column_name
     where c.table_schema = $3 and c.table_name = $4
     order by c.ordinal_position`,
    [schema, table, schema, table]
  )

  return rows.map((row) => ({
    name: row[0],
    type: row[1],
    nullable: row[2] === 'YES',
    default: row[3],
    primary: Boolean(row[4]),
  }))
}

export async function indexes(
  record: ConnectionRecord,
  schema: string,
  table: string
): Promise<Array<Record<string, unknown>>> {
  const { rows } = await run(
    record,
    `select i.relname, ix.indisunique, array_agg(a.attname::text order by k.ord)
     from pg_class t
     join pg_namespace ns on ns.oid = t.relnamespace
     join pg_index ix on ix.indrelid = t.oid
     join pg_class i on i.oid = ix.indexrelid
     join unnest(ix.indkey) with ordinality as k(attnum, ord) on true
     join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
     where ns.nspname = $1 and t.relname = $2
     group by i.relname, ix.indisunique
     order by i.relname`,
    [schema, table]
  )

  return rows.map((row) => ({
    name: row[0],
    unique: Boolean(row[1]),
    columns: row[2] as string[],
  }))
}

export async function ddl(
  record: ConnectionRecord,
  schema: string,
  table: string
): Promise<string> {
  const kindRows = await run(
    record,
    `select c.relkind
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relname = $2`,
    [schema, table]
  )
  if (kindRows.rows.length === 0) throw new WorkbenchError('表不存在')

  if (kindRows.rows[0]?.[0] === 'v') {
    const view = await run(
      record,
      `select pg_get_viewdef(c.oid, true)
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = $1 and c.relname = $2`,
      [schema, table]
    )
    const definition = String(view.rows[0]?.[0] ?? '').trim().replace(/;$/, '')
    return `CREATE OR REPLACE VIEW ${quoteIdent(schema)}.${quoteIdent(table)} AS\n${definition};`
  }

  const columnRows = await run(
    record,
    `select a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull,
            pg_get_expr(d.adbin, d.adrelid)
     from pg_attribute a
     left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     join pg_class c on c.oid = a.attrelid
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped
     order by a.attnum`,
    [schema, table]
  )

  const constraintRows = await run(
    record,
    `select con.conname, pg_get_constraintdef(con.oid)
     from pg_constraint con
     join pg_class c on c.oid = con.conrelid
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relname = $2
       and con.contype in ('p', 'u', 'f', 'c')
     order by con.contype, con.conname`,
    [schema, table]
  )

  const indexRows = await run(
    record,
    'select indexname, indexdef from pg_indexes where schemaname = $1 and tablename = $2',
    [schema, table]
  )

  const lines: string[] = []
  for (const row of columnRows.rows) {
    const [name, dataType, notNull, defaultValue] = row
    let line = `  ${quoteIdent(String(name))} ${dataType}`
    if (notNull) line += ' NOT NULL'
    if (defaultValue) line += ` DEFAULT ${defaultValue}`
    lines.push(line)
  }
  for (const row of constraintRows.rows) {
    lines.push(`  CONSTRAINT ${quoteIdent(String(row[0]))} ${row[1]}`)
  }

  let statement = `CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(table)} (\n${lines.join(',\n')}\n);`

  const constraintNames = new Set(constraintRows.rows.map((row) => String(row[0])))
  const extra = indexRows.rows
    .filter((row) => !constraintNames.has(String(row[0])))
    .map((row) => `${row[1]};`)
  if (extra.length) statement += `\n\n${extra.join('\n')}`

  return statement
}

export async function rows(
  record: ConnectionRecord,
  schema: string,
  table: string,
  limit: number | null | undefined,
  offset: number,
  order: string | null | undefined
): Promise<Record<string, unknown>> {
  const size = clampLimit(limit, 100)
  let sql = `select * from ${quoteIdent(schema)}.${quoteIdent(table)}`
  if (order) sql += ` order by ${quoteIdent(order)}`
  sql += ' limit $1 offset $2'
  const countSql = `select count(*) from ${quoteIdent(schema)}.${quoteIdent(table)}`

  const client = await connect(record)
  try {
    const result = await client.query({
      text: sql,
      values: [size + 1, Math.max(offset, 0)],
      rowMode: 'array',
    })
    const names = result.fields.map((field) => field.name)
    const data = result.rows as unknown[][]
    const total = await client.query(countSql)

    return {
      columns: names,
      rows: data.slice(0, size).map(serializeRow),
      has_more: data.length > size,
      total: Number(total.rows[0]?.count ?? 0),
    }
  } catch (error) {
    throw new WorkbenchError(`查询失败：${(error as Error).message}`)
  } finally {
    await client.end().catch(() => undefined)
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
  const client = await connect(record)
  try {
    const result = await client.query({ text: sql, rowMode: 'array' })
    if (!result.fields.length) {
      return {
        columns: [],
        rows: [],
        row_count: 0,
        affected: result.rowCount,
        has_more: false,
        elapsed_ms: Date.now() - started,
      }
    }

    const names = result.fields.map((field) => field.name)
    const data = result.rows as unknown[][]
    const page = data.slice(0, size)

    return {
      columns: names,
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
    await client.end().catch(() => undefined)
  }
}

export async function graph(record: ConnectionRecord): Promise<Record<string, unknown>> {
  const tableRows = await run(
    record,
    `select t.table_schema, t.table_name, t.table_type
     from information_schema.tables t
     where t.table_schema not in ('pg_catalog', 'information_schema')
     order by t.table_schema, t.table_name`
  )

  const columnRows = await run(
    record,
    `select c.table_schema, c.table_name, c.column_name, c.data_type,
            c.is_nullable, c.column_default,
            (pk.column_name is not null) as is_primary
     from information_schema.columns c
     left join (
       select kcu.table_schema, kcu.table_name, kcu.column_name
       from information_schema.table_constraints tc
       join information_schema.key_column_usage kcu
         on tc.constraint_name = kcu.constraint_name
        and tc.table_schema = kcu.table_schema
       where tc.constraint_type = 'PRIMARY KEY'
     ) pk on pk.table_schema = c.table_schema
         and pk.table_name = c.table_name
         and pk.column_name = c.column_name
     where c.table_schema not in ('pg_catalog', 'information_schema')
     order by c.table_schema, c.table_name, c.ordinal_position`
  )

  const indexRows = await run(
    record,
    `select ns.nspname, t.relname, i.relname, ix.indisunique,
            array_agg(a.attname::text order by k.ord)
     from pg_class t
     join pg_namespace ns on ns.oid = t.relnamespace
     join pg_index ix on ix.indrelid = t.oid
     join pg_class i on i.oid = ix.indexrelid
     join unnest(ix.indkey) with ordinality as k(attnum, ord) on true
     join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
     where ns.nspname not in ('pg_catalog', 'information_schema')
     group by ns.nspname, t.relname, i.relname, ix.indisunique`
  )

  const fkRows = await run(
    record,
    `select ns.nspname, t.relname, con.conname, fns.nspname, ft.relname,
            array_agg(a.attname::text order by k.ord), array_agg(fa.attname::text order by k.ord)
     from pg_constraint con
     join pg_class t on t.oid = con.conrelid
     join pg_namespace ns on ns.oid = t.relnamespace
     join pg_class ft on ft.oid = con.confrelid
     join pg_namespace fns on fns.oid = ft.relnamespace
     join unnest(con.conkey) with ordinality as k(attnum, ord) on true
     join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
     join unnest(con.confkey) with ordinality as fk(attnum, ord) on fk.ord = k.ord
     join pg_attribute fa on fa.attrelid = ft.oid and fa.attnum = fk.attnum
     where con.contype = 'f'
       and ns.nspname not in ('pg_catalog', 'information_schema')
     group by ns.nspname, t.relname, con.conname, fns.nspname, ft.relname`
  )

  const indexesByTable = new Map<string, Array<Record<string, unknown>>>()
  for (const row of indexRows.rows) {
    const key = `${row[0]}.${row[1]}`
    const list = indexesByTable.get(key) ?? []
    list.push({ name: row[2], unique: Boolean(row[3]), columns: row[4] as string[] })
    indexesByTable.set(key, list)
  }

  const columnsByTable = new Map<string, Array<Record<string, unknown>>>()
  for (const row of columnRows.rows) {
    const key = `${row[0]}.${row[1]}`
    const list = columnsByTable.get(key) ?? []
    list.push({
      name: row[2],
      type: row[3],
      nullable: row[4] === 'YES',
      default: row[5],
      primary: Boolean(row[6]),
    })
    columnsByTable.set(key, list)
  }

  const nodes = tableRows.rows.map((row) => {
    const key = `${row[0]}.${row[1]}`
    const cols = columnsByTable.get(key) ?? []
    return {
      id: key,
      label: String(row[1]),
      schema: String(row[0]),
      kind: row[2] === 'VIEW' ? 'view' : 'table',
      column_count: cols.length,
      columns: cols,
      indexes: indexesByTable.get(key) ?? [],
    }
  })

  const edges = fkRows.rows.map((row) => {
    const source = (row[5] as string[]) ?? []
    const target = (row[6] as string[]) ?? []
    return {
      id: `${row[0]}.${row[1]}.${row[2]}`,
      source: `${row[0]}.${row[1]}`,
      target: `${row[3]}.${row[4]}`,
      label: String(row[2]),
      columns: source.map((from, index) => ({ from, to: target[index] ?? '' })),
    }
  })

  return finalizeGraph(nodes, edges)
}

export { SYSTEM_SCHEMAS }
