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
