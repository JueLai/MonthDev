import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir, rename, rm, writeFile as writeTextFile } from 'node:fs/promises'
import path from 'node:path'

import { settings } from '../config.js'
import { HttpError } from '../lib/errors.js'
import { relativeTo, validateName } from '../lib/paths.js'
import { DOCS_PROJECT_SOURCE } from './docsWorkspace.js'
import { resolvePath } from './files.js'
import { getProject, projectPath, refreshProject } from './projects.js'
import { initRepoAt, repoDir, scanRepos } from './repos.js'

const IMAGE_MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

export interface DocNode {
  name: string
  path: string
  type: 'file' | 'directory'
  kind: 'doc' | 'image' | 'directory'
  count?: number
  children?: DocNode[]
}

function isLibrary(dir: string): boolean {
  return statSync(path.join(dir, settings.docLibraryMarker), { throwIfNoEntry: false })?.isFile() ?? false
}

function docsRoot(projectId: string, repo = ''): string {
  const dir = repoDir(projectId, repo)
  return isLibrary(dir) ? dir : path.join(dir, settings.docRoot)
}

function missingCategories(root: string): string[] {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    return [...settings.docDefaultCategories]
  }
  return settings.docDefaultCategories.filter(
    (name) => !statSync(path.join(root, name), { throwIfNoEntry: false })?.isDirectory()
  )
}

function sortKey(node: DocNode, depth: number): [number, string] {
  const lowered = node.name.toLowerCase()
  if (node.type === 'file') return [3, lowered]
  if (node.name === settings.docAssetsDir) return [2, lowered]
  if (depth === 0 && settings.docDefaultCategories.includes(node.name)) {
    return [0, String(settings.docDefaultCategories.indexOf(node.name)).padStart(2, '0')]
  }
  return [1, lowered]
}

function compareKey(a: [number, string], b: [number, string]): number {
  if (a[0] !== b[0]) return a[0] - b[0]
  return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0
}

async function buildNodes(
  current: string,
  projectRoot: string,
  budget: { count: number },
  depth: number
): Promise<{ nodes: DocNode[]; docs: number; images: number }> {
  if (depth >= settings.maxTreeDepth) return { nodes: [], docs: 0, images: 0 }

  let entries
  try {
    entries = await readdir(current, { withFileTypes: true })
  } catch {
    return { nodes: [], docs: 0, images: 0 }
  }

  entries.sort((a, b) => {
    const left = a.name.toLowerCase()
    const right = b.name.toLowerCase()
    return left < right ? -1 : left > right ? 1 : 0
  })

  const nodes: DocNode[] = []
  let docs = 0
  let images = 0

  for (const entry of entries) {
    if (budget.count >= settings.maxTreeNodes) break
    if (entry.isSymbolicLink()) continue

    if (entry.isDirectory()) {
      if (settings.ignoredDirs.includes(entry.name)) continue
      budget.count += 1
      const sub = await buildNodes(path.join(current, entry.name), projectRoot, budget, depth + 1)
      docs += sub.docs
      images += sub.images
      const count = entry.name === settings.docAssetsDir ? sub.images : sub.docs
      nodes.push({
        name: entry.name,
        path: relativeTo(projectRoot, path.join(current, entry.name)),
        type: 'directory',
        kind: 'directory',
        count,
        children: sub.nodes,
      })
    } else if (entry.isFile()) {
      const extension = path.extname(entry.name).toLowerCase()
      let kind: 'doc' | 'image'
      if (settings.docExtensions.includes(extension)) {
        kind = 'doc'
        docs += 1
      } else if (settings.imageExtensions.includes(extension)) {
        kind = 'image'
        images += 1
      } else {
        continue
      }

      budget.count += 1
      nodes.push({
        name: entry.name,
        path: relativeTo(projectRoot, path.join(current, entry.name)),
        type: 'file',
        kind,
      })
    }
  }

  nodes.sort((a, b) => compareKey(sortKey(a, depth), sortKey(b, depth)))
  return { nodes, docs, images }
}

/** README 文件名（大小写不敏感）：只认带文档扩展名的写法，以及无扩展名的 README */
const README_NAME_RE = /^readme(\.(md|markdown|txt|rst))?$/i

/** 目录下已有的 README 文件名；没有时返回 null。 */
async function findReadme(dir: string): Promise<string | null> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    const hit = entries.find((entry) => entry.isFile() && README_NAME_RE.test(entry.name))
    if (hit) return hit.name
  } catch {
    // 目录不可读时视为没有 README
  }
  return null
}

/** 目录下已有的 README 文件名；没有时回退到 README.md，供 Agent 新建。 */
async function readmeName(dir: string): Promise<string> {
  return (await findReadme(dir)) ?? 'README.md'
}

/**
 * 文档页 Agent 的可写路径：项目文档根目录（默认 docs）、各个文档库，
 * 以及项目根与各仓库根下的 README（README 也由文档页维护）。
 * 返回相对项目根的正斜杠路径；空串表示整个项目根（项目根本身就是文档库）。
 */
export async function writeRoots(projectId: string): Promise<string[]> {
  const root = projectPath(projectId)
  const scanned = await scanRepos(projectId)
  const paths = ['', ...scanned.filter(Boolean)]
  const result: string[] = []
  const add = (item: string): void => {
    if (item && !result.includes(item)) result.push(item)
  }
  for (const repoPath of paths) {
    const dir = repoDir(projectId, repoPath)
    const library = isLibrary(dir)
    const target = library ? dir : path.join(dir, settings.docRoot)
    const relative = relativeTo(root, target)
    // 项目根本身就是文档库：整个项目都可写
    if (!relative) return ['']
    add(relative)
    // 文档库整个目录都可写，不再单独列 README
    if (library) continue
    add(relativeTo(root, path.join(dir, await readmeName(dir))))
  }
  return result.length ? result : [settings.docRoot]
}

export async function buildDocsTree(projectId: string): Promise<{ repos: unknown[] }> {
  const project = getProject(projectId)
  const root = projectPath(projectId)
  // 文档页的本地文档库：没有分类目录概念，文件树直接平铺根目录下的内容
  const flat = project.source.type === DOCS_PROJECT_SOURCE
  const scanned = await scanRepos(projectId)
  const paths = ['', ...scanned.filter(Boolean)]

  const budget = { count: 0 }
  const repos: Array<Record<string, unknown>> = []

  for (const repoPath of paths) {
    const dir = repoPath ? path.join(root, repoPath) : root
    const library = isLibrary(dir)
    const target = library ? dir : path.join(dir, settings.docRoot)
    const nodes = statSync(target, { throwIfNoEntry: false })?.isDirectory()
      ? (await buildNodes(target, root, budget, 0)).nodes
      : []

    const kind = !repoPath ? 'root' : library ? 'library' : 'repo'

    // 仓库根的 README 也在文档页维护：挂到仓库节点最前面，没有时不占位
    const readme = library ? null : await findReadme(dir)
    if (readme) {
      nodes.unshift({
        name: readme,
        path: relativeTo(root, path.join(dir, readme)),
        type: 'file',
        kind: 'doc',
      })
    }

    // 旧目录（docs/）：仅在 md-docs 不存在时提供「迁移到 md-docs」入口，不自动改用户文件
    const legacyTarget = path.join(dir, settings.legacyDocRoot)
    const hasDocsRoot = statSync(target, { throwIfNoEntry: false })?.isDirectory() ?? false
    const hasLegacy =
      !library &&
      settings.legacyDocRoot !== settings.docRoot &&
      (statSync(legacyTarget, { throwIfNoEntry: false })?.isDirectory() ?? false)

    repos.push({
      path: repoPath,
      name: repoPath ? path.basename(dir) : project.name,
      kind,
      docs_root: relativeTo(root, target),
      exists: hasDocsRoot,
      legacy_root: hasLegacy ? relativeTo(root, legacyTarget) : '',
      legacy_movable: hasLegacy && !hasDocsRoot,
      missing: flat ? [] : missingCategories(target),
      flat,
      nodes,
    })
  }

  repos.sort((a, b) => {
    const rank = (item: Record<string, unknown>): number =>
      item.kind === 'library' ? 0 : item.path === '' ? 1 : 2
    const diff = rank(a) - rank(b)
    if (diff !== 0) return diff
    const left = String(a.path)
    const right = String(b.path)
    return left < right ? -1 : left > right ? 1 : 0
  })

  return { repos }
}

export async function initDocs(
  projectId: string,
  repo = ''
): Promise<{ created: string[]; existing: string[] }> {
  const root = projectPath(projectId)
  const target = docsRoot(projectId, repo)
  const targetStat = statSync(target, { throwIfNoEntry: false })

  if (targetStat && !targetStat.isDirectory()) {
    throw new HttpError(400, '文档路径已被同名文件占用')
  }

  const created: string[] = []
  const existing: string[] = []

  if (!targetStat) {
    await mkdir(target, { recursive: true })
    created.push(relativeTo(root, target))
  }

  for (const name of settings.docDefaultCategories) {
    const category = path.join(target, name)
    const info = statSync(category, { throwIfNoEntry: false })
    if (info) {
      if (!info.isDirectory()) throw new HttpError(409, `${name} 已被同名文件占用`)
      existing.push(name)
      continue
    }
    await mkdir(category)
    await writeTextFile(path.join(category, '.gitkeep'), '')
    created.push(name)
  }

  if (created.length) await refreshProject(projectId)

  return { created, existing }
}

export async function createLibrary(
  projectId: string,
  rawName: string
): Promise<{ path: string; name: string; docs_root: string }> {
  const name = validateName(rawName)
  const root = projectPath(projectId)
  const target = path.join(root, name)

  if (existsSync(target)) throw new HttpError(409, '同名文件或文件夹已存在')

  try {
    await mkdir(target)
    await initRepoAt(projectId, name)
    await writeTextFile(path.join(target, settings.docLibraryMarker), 'MonthDev docs library\n', 'utf8')
    for (const category of settings.docDefaultCategories) {
      await mkdir(path.join(target, category))
      await writeTextFile(path.join(target, category, '.gitkeep'), '')
    }
  } catch (error) {
    await rm(target, { recursive: true, force: true })
    throw error
  }

  await refreshProject(projectId)
  return { path: name, name, docs_root: name }
}

/**
 * 把旧的 docs/ 目录改名为 md-docs/：仅在 md-docs 不存在、旧目录存在时执行，否则 409。
 * 不自动迁移，由用户在文档树里点「迁移」触发。
 */
export async function migrateDocs(
  projectId: string,
  repo = ''
): Promise<{ from: string; to: string }> {
  const root = projectPath(projectId)
  const dir = repoDir(projectId, repo)
  if (isLibrary(dir)) throw new HttpError(400, '文档库不需要迁移目录')

  const from = path.join(dir, settings.legacyDocRoot)
  const to = path.join(dir, settings.docRoot)
  if (statSync(to, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(409, `${settings.docRoot}/ 已存在，无需迁移`)
  }
  if (!statSync(from, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(404, `${settings.legacyDocRoot}/ 目录不存在`)
  }

  await rename(from, to)
  await refreshProject(projectId)
  return { from: relativeTo(root, from), to: relativeTo(root, to) }
}

function timestampName(extension: string): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `${stamp}-${randomUUID().replace(/-/g, '').slice(0, 6)}${extension}`
}

export async function saveAsset(
  projectId: string,
  repo: string,
  filename: string,
  data: Buffer
): Promise<{ path: string }> {
  const extension = path.extname(filename).toLowerCase()
  if (!settings.imageExtensions.includes(extension)) {
    throw new HttpError(415, '仅支持 PNG、JPEG、GIF、WebP 图片')
  }
  if (data.length === 0) throw new HttpError(400, '图片内容为空')
  if (data.length > settings.maxAssetSize) {
    throw new HttpError(413, `图片超过 ${Math.floor(settings.maxAssetSize / (1024 * 1024))} MB`)
  }

  const root = projectPath(projectId)
  const assets = path.join(docsRoot(projectId, repo), settings.docAssetsDir)
  await mkdir(assets, { recursive: true })

  const target = path.join(assets, timestampName(extension))
  await writeTextFile(target, data)
  await refreshProject(projectId)

  return { path: relativeTo(root, target) }
}

export function readRaw(projectId: string, relative: string): { target: string; mediaType: string } {
  const target = resolvePath(projectId, relative)
  const info = statSync(target, { throwIfNoEntry: false })

  if (!info?.isFile()) throw new HttpError(404, '文件不存在')

  const mediaType = IMAGE_MEDIA_TYPES[path.extname(target).toLowerCase()]
  if (!mediaType) throw new HttpError(415, '仅支持图片预览')
  if (info.size > settings.maxAssetSize) throw new HttpError(413, '图片过大，暂不支持预览')

  return { target, mediaType }
}
