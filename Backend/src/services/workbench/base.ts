/** 工作台数据库适配器的公共工具：值序列化、标识符引用、只读语句判定。 */

export const MAX_CELL_CHARS = 100_000
export const MAX_GRAPH_TABLES = 120

const READ_KEYWORDS = new Set([
  'select',
  'with',
  'show',
  'describe',
  'desc',
  'explain',
  'values',
  'table',
  'pragma',
])

const WRITE_PATTERN =
  /\b(insert|update|delete|merge|create|alter|drop|truncate|grant|revoke|vacuum|reindex|copy|call|replace|rename|attach|detach|comment)\b/i

export class WorkbenchError extends Error {
  readonly status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'WorkbenchError'
    this.status = status
  }
}

function stripNoise(sql: string): string {
  let text = sql.replace(/\/\*[\s\S]*?\*\//g, ' ')
  text = text.replace(/--[^\n]*/g, ' ')
  text = text.replace(/'(?:[^']|'')*'/g, "''")
  text = text.replace(/"(?:[^"]|"")*"/g, '""')
  return text.replace(/`(?:[^`]|``)*`/g, '``')
}

/** 只读连接下放行的语句判定，与 Python 侧 is_read_statement 等价。 */
export function isReadStatement(sql: string): boolean {
  const text = stripNoise(sql)
  const statements = text
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
  if (statements.length === 0) return false

  for (const statement of statements) {
    const keyword = statement.replace(/^[(\s]+/, '').split(/\s+/)[0]?.toLowerCase() ?? ''
    if (!READ_KEYWORDS.has(keyword)) return false
    if ((keyword === 'select' || keyword === 'with') && WRITE_PATTERN.test(statement)) {
      return false
    }
  }
  return true
}

export function quoteIdent(name: string, char = '"'): string {
  return char + name.split(char).join(char + char) + char
}

export function serialize(value: unknown): unknown {
  if (value === null || value === undefined) return null

  const type = typeof value
  if (type === 'boolean' || type === 'number') return value
  if (type === 'bigint') return value.toString()
  if (type === 'string') {
    const text = value as string
    return text.length <= MAX_CELL_CHARS ? text : `${text.slice(0, MAX_CELL_CHARS)}…`
  }

  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    const raw = Buffer.from(value)
    const text = raw.toString('utf8')
    // 含替换字符说明不是合法 UTF-8，退回十六进制
    const decoded = text.includes('\ufffd') ? raw.toString('hex') : text
    return decoded.length <= MAX_CELL_CHARS ? decoded : `${decoded.slice(0, MAX_CELL_CHARS)}…`
  }

  if (value instanceof Date) return value.toISOString()

  if (type === 'object') {
    try {
      const text = JSON.stringify(value)
      return text.length <= MAX_CELL_CHARS ? text : `${text.slice(0, MAX_CELL_CHARS)}…`
    } catch {
      return serialize(String(value))
    }
  }

  return serialize(String(value))
}

export function serializeRow(row: unknown[]): unknown[] {
  return row.map(serialize)
}

export function clampLimit(value: number | null | undefined, fallback: number, max = 1000): number {
  if (!value || value <= 0) return fallback
  return Math.min(value, max)
}

interface GraphNode {
  id: string
  [key: string]: unknown
}

interface GraphEdge {
  source: string
  target: string
  [key: string]: unknown
}

/** 限制节点数量，并丢弃指向未展示表的边。 */
export function finalizeGraph(
  nodes: GraphNode[],
  edges: GraphEdge[]
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const limited = nodes.slice(0, MAX_GRAPH_TABLES)
  const ids = new Set(limited.map((node) => node.id))
  return {
    nodes: limited,
    edges: edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  }
}

export interface ConnectionRecord {
  id: string
  driver: string
  host: string
  port: number
  database: string
  file_path: string
  username: string
  password: string
  read_only: boolean
}
