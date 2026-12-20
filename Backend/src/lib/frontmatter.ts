/** 受限 YAML frontmatter 解析：技能与规则文件共用。 */

export function parseScalar(raw: string): unknown {
  const value = raw.trim()
  if (!value) return ''
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1)
  }
  if (value === 'true') return true
  if (value === 'false') return false
  return value
}

/** 解析受限的 YAML frontmatter：标量、行内数组与块数组。 */
export function parseFrontmatter(text: string): { meta: Record<string, unknown>; body: string } {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { meta: {}, body: normalized.trim() }
  const lines = normalized.split('\n')
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if ((lines[index] ?? '').trim() === '---') {
      end = index
      break
    }
  }
  if (end === -1) return { meta: {}, body: normalized.trim() }

  const meta: Record<string, unknown> = {}
  let currentKey = ''
  for (let index = 1; index < end; index += 1) {
    const line = (lines[index] ?? '').trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('- ') && currentKey) {
      const list = Array.isArray(meta[currentKey]) ? (meta[currentKey] as unknown[]) : []
      list.push(parseScalar(line.slice(2)))
      meta[currentKey] = list
      continue
    }
    const separator = line.indexOf(':')
    if (separator <= 0) {
      currentKey = ''
      continue
    }
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    currentKey = key
    if (!value) {
      meta[key] = []
      continue
    }
    if (value.startsWith('[') && value.endsWith(']')) {
      const inner = value.slice(1, -1).trim()
      meta[key] = inner
        ? inner.split(',').map((item) => parseScalar(item))
        : []
      continue
    }
    meta[key] = parseScalar(value)
  }

  return { meta, body: lines.slice(end + 1).join('\n').trim() }
}

export function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean)
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

export function flagValue(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    return !['false', '0', 'no', 'off'].includes(value.trim().toLowerCase())
  }
  return true
}
