export function dirname(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? '' : path.slice(0, index)
}

export function basename(path: string): string {
  const index = path.lastIndexOf('/')
  return index === -1 ? path : path.slice(index + 1)
}

export function relativePath(fromDir: string, target: string): string {
  const from = fromDir.split('/').filter(Boolean)
  const to = target.split('/').filter(Boolean)

  let shared = 0
  while (shared < from.length && shared < to.length && from[shared] === to[shared]) {
    shared += 1
  }

  const parts: string[] = []
  for (let index = shared; index < from.length; index += 1) parts.push('..')
  parts.push(...to.slice(shared))
  return parts.join('/')
}

/**
 * 把文档里的相对链接（如 ./guide.md、../docs/api.md、/docs/readme.md）
 * 解析成相对项目根的路径。base 为当前文件路径，绝对路径直接从项目根算。
 */
export function resolvePath(base: string, target: string): string {
  const value = target.trim().replace(/\\/g, '/')
  if (!value) return ''
  const absolute = value.startsWith('/')
  const segments = absolute ? [] : dirname(base).split('/').filter(Boolean)
  for (const part of value.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }
  return segments.join('/')
}
