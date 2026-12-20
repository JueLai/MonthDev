/** Gitea 服务公共类型与分页/并发辅助。 */

export type Dict = Record<string, unknown>

export interface ListQuery {
  page?: number
  pageSize?: number
  q?: string
  state?: string
  ref?: string
}

export interface PageResult {
  items: Dict[]
  total: number
}

export function paging(query: ListQuery): { page: number; limit: number } {
  const page = Math.max(1, Number(query.page ?? 1) || 1)
  const limit = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20))
  return { page, limit }
}

/** Gitea 有些接口返回数组，有些返回 { data: [...] }，统一取数组。 */
export function asArray(payload: unknown): Dict[] {
  if (Array.isArray(payload)) return payload as Dict[]
  if (payload && typeof payload === 'object') {
    const data = (payload as Dict).data
    if (Array.isArray(data)) return data as Dict[]
  }
  return []
}

export function toPage(items: Dict[], total: number | null, page: number, limit: number): PageResult {
  return { items, total: total ?? (page - 1) * limit + items.length }
}

/** 并发上限映射，避免一次请求把 Gitea 打满。 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const result: R[] = new Array(items.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      const item = items[index]
      if (item === undefined) return
      result[index] = await fn(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return result
}

/** 路径里的每段单独编码，避免分支/目录中的斜杠被当成路由分隔符。 */
export function encodePath(path: string): string {
  return path
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}
