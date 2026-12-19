/** 极简 JSONPath：支持 $.a.b[0]['c'] 这类常用取值，不引入额外依赖。 */

export const MISSING = Symbol('missing')

export type JsonToken = string | number

// Python 侧正则为 \.([A-Za-z_][\w-]*)|\[(\d+)\]|\[['"]([^'"]+)['"]\]，\w 含 Unicode
const TOKEN = /\.([A-Za-z_][\p{L}\p{N}_-]*)|\[(\d+)\]|\[['"]([^'"]+)['"]\]/uy

export function parse(path: string): JsonToken[] {
  let text = (path ?? '').trim()
  if (text.startsWith('$')) {
    text = text.slice(1)
  } else if (text && !text.startsWith('.') && !text.startsWith('[')) {
    text = `.${text}`
  }

  const tokens: JsonToken[] = []
  let position = 0
  while (position < text.length) {
    TOKEN.lastIndex = position
    const match = TOKEN.exec(text)
    if (match === null) throw new Error(`不支持的 JSONPath：${path}`)
    if (match[1] !== undefined) tokens.push(match[1])
    else if (match[2] !== undefined) tokens.push(Number(match[2]))
    else tokens.push(match[3] as string)
    position = TOKEN.lastIndex
  }
  return tokens
}

/** 取不到时返回 MISSING，而不是抛异常，方便断言区分 null 与不存在。 */
export function get(data: unknown, path: string): unknown {
  let tokens: JsonToken[]
  try {
    tokens = parse(path)
  } catch {
    return MISSING
  }

  let current: unknown = data
  for (const token of tokens) {
    if (typeof token === 'number') {
      if (!Array.isArray(current) || token < 0 || token >= current.length) return MISSING
      current = current[token]
    } else {
      if (current === null || typeof current !== 'object' || Array.isArray(current)) return MISSING
      if (!Object.prototype.hasOwnProperty.call(current, token)) return MISSING
      current = (current as Record<string, unknown>)[token]
    }
  }
  return current
}
