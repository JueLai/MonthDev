import { api } from './client'

export type DbDriver = 'postgres' | 'mysql' | 'sqlite'

export interface DbConnection {
  id: string
  project_id: string
  name: string
  driver: DbDriver
  host: string
  port: number
  database: string
  file_path: string
  username: string
  read_only: boolean
  has_password: boolean
  created_at: string
  updated_at: string
}

export interface ConnectionInput {
  name: string
  driver: DbDriver
  host: string
  port: number
  database: string
  file_path: string
  username: string
  password: string
  read_only: boolean
}

export interface TableInfo {
  schema: string
  name: string
  type: 'table' | 'view'
}

export interface ColumnInfo {
  name: string
  type: string
  nullable: boolean
  default: string | null
  primary: boolean
}

export interface IndexInfo {
  name: string
  unique: boolean
  columns: string[]
}

export type CellValue = string | number | boolean | null

export interface RowsResult {
  columns: string[]
  rows: CellValue[][]
  has_more: boolean
  total: number
}

export interface QueryResult extends RowsResult {
  row_count: number
  affected: number | null
  elapsed_ms: number
}

export interface GraphNode {
  id: string
  label: string
  schema: string
  kind: 'table' | 'view'
  column_count: number
  columns: ColumnInfo[]
  indexes: IndexInfo[]
}

export interface GraphEdge {
  id: string
  source: string
  target: string
  label: string
  columns: { from: string; to: string }[]
}

export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
}

export interface LargestTable {
  name: string
  size_bytes: number
  rows: number
}

export interface DatabaseInfo {
  name: string
  driver: DbDriver
  host: string
  port: number
  file_path: string
  username: string
  read_only: boolean
  created_at: string
  updated_at: string
  database: string
  version: string
  encoding: string | null
  table_count: number
  view_count: number
  index_count: number
  schema_count: number | null
  row_count: number | null
  data_bytes: number | null
  index_bytes: number | null
  total_bytes: number | null
  largest_tables: LargestTable[]
}

export interface ConnectionTest {
  version: string
  elapsed_ms: number
}

function query(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** projectId 为空串时走工作区的独立连接池（/db-connections），不归属任何项目 */
const base = (projectId: string) =>
  projectId ? `/projects/${encodeURIComponent(projectId)}/db-connections` : '/db-connections'

export const fetchConnections = (projectId: string) => api.get<DbConnection[]>(base(projectId))

export const createConnection = (projectId: string, payload: ConnectionInput) =>
  api.post<DbConnection>(base(projectId), payload)

export const updateConnection = (
  projectId: string,
  id: string,
  payload: Partial<ConnectionInput>,
) => api.put<DbConnection>(`${base(projectId)}/${id}`, payload)

export const deleteConnection = (projectId: string, id: string) =>
  api.delete<void>(`${base(projectId)}/${id}`)

export const testConnection = (projectId: string, id: string) =>
  api.post<ConnectionTest>(`${base(projectId)}/${id}/test`)

export const fetchTables = (projectId: string, id: string) =>
  api.get<TableInfo[]>(`${base(projectId)}/${id}/tables`)

export const fetchColumns = (
  projectId: string,
  id: string,
  table: string,
  schema?: string,
) =>
  api.get<ColumnInfo[]>(
    `${base(projectId)}/${id}/tables/${encodeURIComponent(table)}/columns${query({ schema })}`,
  )

export const fetchIndexes = (
  projectId: string,
  id: string,
  table: string,
  schema?: string,
) =>
  api.get<IndexInfo[]>(
    `${base(projectId)}/${id}/tables/${encodeURIComponent(table)}/indexes${query({ schema })}`,
  )

export const fetchTableDdl = (
  projectId: string,
  id: string,
  table: string,
  schema?: string,
) =>
  api.get<{ ddl: string }>(
    `${base(projectId)}/${id}/tables/${encodeURIComponent(table)}/ddl${query({ schema })}`,
  )

export const fetchRows = (
  projectId: string,
  id: string,
  table: string,
  options: { schema?: string; limit?: number; offset?: number; order?: string },
) =>
  api.get<RowsResult>(
    `${base(projectId)}/${id}/tables/${encodeURIComponent(table)}/rows${query(options)}`,
  )

export const runQuery = (projectId: string, id: string, sql: string, limit?: number) =>
  api.post<QueryResult>(`${base(projectId)}/${id}/query`, { sql, limit })

export const fetchSchemaGraph = (projectId: string, id: string) =>
  api.get<GraphData>(`${base(projectId)}/${id}/graph`)

export const fetchDatabaseInfo = (projectId: string, id: string) =>
  api.get<DatabaseInfo>(`${base(projectId)}/${id}/info`)
