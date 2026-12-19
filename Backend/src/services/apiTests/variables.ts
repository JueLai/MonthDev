/** 变量替换：{{name}} 形式的模板渲染，支持递归结构。 */

// Python 侧为 \{\{\s*([\w.\-]+)\s*\}\}，\w 含 Unicode
const PATTERN = /\{\{\s*([\p{L}\p{N}_.\-]+)\s*\}\}/gu

export function renderText(value: unknown, variables: Record<string, string>): string {
  const text = value === null || value === undefined ? '' : String(value)
  return text.replace(PATTERN, (whole, key: string) => variables[key] ?? whole)
}

export function render(value: unknown, variables: Record<string, string>): unknown {
  if (typeof value === 'string') return renderText(value, variables)
  if (Array.isArray(value)) return value.map((item) => render(item, variables))
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = render(item, variables)
    }
    return result
  }
  return value
}

/** 运行时变量优先级：本次运行覆盖 > 密钥 > 集合普通变量。 */
export function build(
  collection: Record<string, unknown>,
  secretMap: Record<string, string>,
  extra?: Record<string, string> | null
): Record<string, string> {
  const merged: Record<string, string> = {}
  const variables = (collection.variables ?? {}) as Record<string, unknown>
  for (const [key, value] of Object.entries(variables)) {
    merged[String(key)] = value === null || value === undefined ? '' : String(value)
  }
  for (const [key, value] of Object.entries(secretMap ?? {})) {
    merged[String(key)] = value
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    merged[String(key)] = value === null || value === undefined ? '' : String(value)
  }
  return merged
}
