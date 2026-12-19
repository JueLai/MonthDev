import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile as writeTextFile } from 'node:fs/promises'
import path from 'node:path'

import { settings } from '../config.js'
import { HttpError } from '../lib/errors.js'
import { relativeTo, validateName } from '../lib/paths.js'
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

export async function buildDocsTree(projectId: string): Promise<{ repos: unknown[] }> {
  const project = getProject(projectId)
  const root = projectPath(projectId)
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

    repos.push({
      path: repoPath,
      name: repoPath ? path.basename(dir) : project.name,
      kind,
      docs_root: relativeTo(root, target),
      exists: statSync(target, { throwIfNoEntry: false })?.isDirectory() ?? false,
      missing: missingCategories(target),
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
