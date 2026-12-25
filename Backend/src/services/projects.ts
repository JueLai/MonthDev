import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { cp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { desc, eq } from 'drizzle-orm'

import { settings } from '../config.js'
import { copyFilter } from '../lib/copyFilter.js'
import { db } from '../db/client.js'
import { aiChatSessions, dbConnections, projects } from '../db/schema.js'
import { HttpError } from '../lib/errors.js'
import { git } from '../lib/git.js'
import { guessMimeType } from '../lib/mime.js'
import { sanitizeName } from '../lib/paths.js'
import { DOCS_PROJECT_SOURCE } from './docsWorkspace.js'
import {
  findInstanceByRemote,
  removeRepoAvatar,
  repoAvatar,
  updateRepoAvatar,
} from './gitea/index.js'
import { removeProjectDraftImages } from './agents/chatDrafts.js'

/** 内置自举项目：直接指向当前运行的 MonthDev 仓库根目录 */
export const SELF_PROJECT_ID = 'monthdev-self'
export const SELF_PROJECT_SOURCE = 'self'
/** 自身项目顶层需要忽略的本地目录：其他项目、运行时数据与本地配置不属于 MonthDev 仓库内容 */
export const SELF_IGNORED_DIRS = ['WorkSpace', 'data', 'Env', '.selfcheck-dist', '.trae', '.screenshots']

export const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  vue: 'Vue',
  py: 'Python',
  java: 'Java',
  go: 'Go',
  rs: 'Rust',
  kt: 'Kotlin',
  c: 'C',
  h: 'C',
  cpp: 'C++',
  cc: 'C++',
  cs: 'C#',
  php: 'PHP',
  rb: 'Ruby',
  css: 'CSS',
  scss: 'SCSS',
  less: 'LESS',
  html: 'HTML',
  md: 'Markdown',
  json: 'JSON',
  sql: 'SQL',
  sh: 'Shell',
  yml: 'YAML',
  yaml: 'YAML',
}

export interface ProjectDto {
  id: string
  name: string
  description: string
  source: { type: string; value: string }
  language: string
  files: number
  logo_url: string
  created_at: string
  updated_at: string
}

type ProjectRow = typeof projects.$inferSelect

function toDict(row: ProjectRow): ProjectDto {
  // 内置自身项目默认使用 MonthDev 自己的 Logo，上传自定义 Logo 后以自定义为准
  const selfLogo = row.sourceType === SELF_PROJECT_SOURCE && !row.logoUrl ? '/favicon.svg' : row.logoUrl
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    source: { type: row.sourceType, value: row.sourceValue },
    language: row.language,
    files: row.files,
    logo_url: selfLogo,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function findRow(projectId: string): ProjectRow {
  const row = db.select().from(projects).where(eq(projects.id, projectId)).get()
  if (!row) throw new HttpError(404, '项目不存在')
  return row
}

export function ensureStorage(): void {
  mkdirSync(settings.workspaceRoot, { recursive: true })
  mkdirSync(settings.dataDir, { recursive: true })
}

export function loadProjects(): ProjectDto[] {
  ensureSelfProject()
  // 文档页的隐藏文档库不出现在项目列表里
  return db
    .select()
    .from(projects)
    .orderBy(desc(projects.createdAt))
    .all()
    .filter((row) => row.sourceType !== DOCS_PROJECT_SOURCE)
    .map(toDict)
}

export function getProject(projectId: string): ProjectDto {
  return toDict(findRow(projectId))
}

export function isSelfProject(projectId: string): boolean {
  const row = db
    .select({ sourceType: projects.sourceType })
    .from(projects)
    .where(eq(projects.id, projectId))
    .get()
  return row?.sourceType === SELF_PROJECT_SOURCE
}

/** 内置自身项目 id；正常情况下固定为 SELF_PROJECT_ID。 */
export function selfProjectId(): string {
  const row = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.sourceType, SELF_PROJECT_SOURCE))
    .get()
  return row?.id ?? SELF_PROJECT_ID
}

/** 首次启动自动注册当前仓库为内置项目，开箱即可自举开发。 */
export function ensureSelfProject(): void {
  const existing = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.sourceType, SELF_PROJECT_SOURCE))
    .get()
  if (existing) return
  if (!statSync(settings.repoRoot, { throwIfNoEntry: false })?.isDirectory()) return

  const timestamp = nowIso()
  const row: ProjectRow = {
    id: SELF_PROJECT_ID,
    name: uniqueName('MonthDev'),
    description: 'MonthDev 自身源码仓库（内置自举项目）',
    sourceType: SELF_PROJECT_SOURCE,
    sourceValue: settings.repoRoot,
    language: 'TypeScript',
    files: 0,
    logoUrl: '',
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(projects).values(row).run()
  // 首次统计放到后台执行，不阻塞服务启动
  void refreshProject(row.id).catch(() => {})
}

export function projectPath(projectId: string): string {
  const row = findRow(projectId)
  const root =
    row.sourceType === SELF_PROJECT_SOURCE
      ? settings.repoRoot
      : row.sourceType === DOCS_PROJECT_SOURCE
        ? settings.docsWorkspaceDir
        : path.resolve(settings.workspaceRoot, row.name)
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new HttpError(404, '项目目录不存在')
  }
  return root
}

function uniqueName(base: string): string {
  const taken = new Set(
    db
      .select({ name: projects.name })
      .from(projects)
      .all()
      .map((row) => row.name.toLowerCase())
  )
  let candidate = base
  let index = 2
  while (taken.has(candidate.toLowerCase()) || existsSync(path.join(settings.workspaceRoot, candidate))) {
    candidate = `${base}-${index}`
    index += 1
  }
  return candidate
}

export async function scanStats(
  root: string,
  extraIgnored: string[] = []
): Promise<{ language: string; files: number }> {
  const counts = new Map<string, number>()
  const ignored = new Set([...settings.ignoredDirs, ...extraIgnored])
  let files = 0

  async function walk(dir: string): Promise<void> {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (ignored.has(entry.name)) continue
        await walk(path.join(dir, entry.name))
      } else if (entry.isFile()) {
        files += 1
        const extension = path.extname(entry.name).toLowerCase().replace(/^\./, '')
        const language = EXTENSION_LANGUAGES[extension]
        if (language) counts.set(language, (counts.get(language) ?? 0) + 1)
      }
    }
  }

  await walk(root)

  if (counts.size === 0) return { language: 'Text', files }

  let best = 'Text'
  let bestCount = -1
  for (const [language, count] of counts) {
    if (count > bestCount) {
      best = language
      bestCount = count
    }
  }
  return { language: best, files }
}

export async function refreshProject(projectId: string): Promise<ProjectDto> {
  const row = findRow(projectId)
  const self = row.sourceType === SELF_PROJECT_SOURCE
  const root = self
    ? settings.repoRoot
    : row.sourceType === DOCS_PROJECT_SOURCE
      ? settings.docsWorkspaceDir
      : path.join(settings.workspaceRoot, row.name)

  let language = row.language
  let files = row.files
  if (statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    const stats = await scanStats(root, self ? SELF_IGNORED_DIRS : [])
    language = stats.language
    files = stats.files
  }

  const updatedAt = nowIso()
  db.update(projects)
    .set({ language, files, updatedAt })
    .where(eq(projects.id, projectId))
    .run()

  return toDict({ ...row, language, files, updatedAt })
}

async function register(
  name: string,
  sourceType: string,
  sourceValue: string,
  logoUrl = ''
): Promise<ProjectDto> {
  const stats = await scanStats(path.join(settings.workspaceRoot, name))
  const timestamp = nowIso()
  const row: ProjectRow = {
    id: randomUUID().replace(/-/g, ''),
    name,
    description: '',
    sourceType,
    sourceValue,
    language: stats.language,
    files: stats.files,
    logoUrl,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(projects).values(row).run()
  return toDict(row)
}

export async function createEmpty(rawName: string): Promise<ProjectDto> {
  const name = uniqueName(sanitizeName(rawName))
  const destination = path.join(settings.workspaceRoot, name)

  try {
    await mkdir(destination, { recursive: true })
  } catch (error) {
    throw new HttpError(500, `创建目录失败：${(error as Error).message}`)
  }

  return register(name, 'empty', '')
}

export interface LocalImportProbe {
  /** 解析后的绝对路径 */
  path: string
  /** 目录是否存在（用户还在输入时不提示） */
  exists: boolean
  /** 目录自身带 .git（仓库目录，或 submodule / worktree 的 .git 文件） */
  has_git: boolean
  /** 仓库当前分支，非仓库或探测失败时为空串 */
  branch: string
  /** 不能导入的原因，可导入时为空串 */
  blocked: string
}

/** 展开 ~ 并转绝对路径。 */
function resolveLocalPath(rawSource: string): string {
  return path.resolve(rawSource.replace(/^~(?=$|[\\/])/, process.env.USERPROFILE ?? '~'))
}

/** 解析并校验本地导入路径：存在、是目录、不包含工作区也不在工作区内。 */
function resolveLocalSource(rawSource: string): string {
  const origin = resolveLocalPath(rawSource)
  const stats = statSync(origin, { throwIfNoEntry: false })

  if (!stats) throw new HttpError(400, '路径不存在')
  if (!stats.isDirectory()) throw new HttpError(400, '请提供目录路径')

  const root = path.resolve(settings.workspaceRoot)
  if (origin === root || root.startsWith(origin + path.sep)) {
    throw new HttpError(400, '不能导入包含工作区目录的上级路径')
  }
  if (origin.startsWith(root + path.sep)) {
    throw new HttpError(400, '不能导入工作区目录内的路径')
  }

  return origin
}

/**
 * 探测本地路径：是否存在、是否带自己的 .git、当前分支、能否导入。
 * 用户在弹窗里填路径时调用，再由用户决定要不要把 .git 一并拷过来。
 */
export async function probeLocalImport(rawSource: string): Promise<LocalImportProbe> {
  const origin = resolveLocalPath(rawSource)
  const stats = statSync(origin, { throwIfNoEntry: false })
  if (!stats?.isDirectory()) {
    return { path: origin, exists: false, has_git: false, branch: '', blocked: '' }
  }

  let blocked = ''
  try {
    resolveLocalSource(rawSource)
  } catch (error) {
    blocked = (error as Error).message
  }

  const hasGit = existsSync(path.join(origin, '.git'))
  let branch = ''
  if (hasGit) {
    const head = await git(origin, ['symbolic-ref', '--short', '-q', 'HEAD'], { timeoutMs: 10_000 })
    branch = head.code === 0 ? head.stdout.trim() : ''
  }

  return { path: origin, exists: true, has_git: hasGit, branch, blocked }
}

export async function importLocal(
  rawSource: string,
  options: { keepGit?: boolean } = {}
): Promise<ProjectDto> {
  const resolved = resolveLocalSource(rawSource)

  const name = uniqueName(sanitizeName(path.basename(resolved)))
  const root = path.resolve(settings.workspaceRoot)
  const destination = path.join(root, name)

  try {
    await cp(resolved, destination, {
      recursive: true,
      // 是否保留 .git 交给用户决定，默认保留
      filter: copyFilter(resolved, { keepGit: options.keepGit }),
    })
  } catch (error) {
    await rm(destination, { recursive: true, force: true })
    throw new HttpError(500, `复制失败：${(error as Error).message}`)
  }

  return register(name, 'local', resolved)
}

/** Gitea 来源的仓库：导入时把所属组织 / 用户头像带成项目 Logo。 */
async function resolveRemoteLogo(remote: string): Promise<string> {
  try {
    const match = findInstanceByRemote(remote)
    if (!match) return ''
    return await repoAvatar(match.instanceId, match.owner, match.repo)
  } catch {
    return ''
  }
}

export interface GitImportOptions {
  /** 只拉取指定分支 */
  branch?: string
  /** 追加给 git 的 -c 配置，例如 Gitea 的鉴权头 */
  config?: string[]
}

export async function importGit(
  rawUrl: string,
  rawName?: string | null,
  options: GitImportOptions = {}
): Promise<ProjectDto> {
  const url = rawUrl.trim()
  if (!/^(https?:\/\/|ssh:\/\/|git:\/\/|git@)/.test(url)) {
    throw new HttpError(400, '仅支持 http(s)、ssh 或 git@ 形式的仓库地址')
  }

  const branch = options.branch?.trim() ?? ''
  const branchArgs = branch ? ['--branch', branch, '--single-branch'] : []
  const configArgs = (options.config ?? []).flatMap((item) => ['-c', item])

  let repoName = rawName?.trim() || url.replace(/\/+$/, '').split('/').pop() || 'repo'
  if (repoName.endsWith('.git')) repoName = repoName.slice(0, -4)

  const name = uniqueName(sanitizeName(repoName))
  const destination = path.join(settings.workspaceRoot, name)

  const depthArgs = settings.gitCloneDepth > 0 ? ['--depth', String(settings.gitCloneDepth)] : []

  let lastError = 'git clone 失败'
  for (let attempt = 0; attempt < Math.max(1, settings.gitCloneRetries); attempt += 1) {
    await rm(destination, { recursive: true, force: true })

    const result = await git(
      settings.workspaceRoot,
      [...configArgs, 'clone', ...depthArgs, ...branchArgs, url, destination],
      { timeoutMs: settings.gitCloneTimeout * 1000 }
    )

    if (result.timedOut) {
      lastError = 'git clone 超时，请检查网络或仓库大小'
      await rm(destination, { recursive: true, force: true })
      continue
    }

    if (result.code === 0) {
      return register(name, 'git', url, await resolveRemoteLogo(url))
    }

    const output = (result.stderr || result.stdout || lastError)
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
    lastError = output.at(-1) ?? 'git clone 失败'
  }

  await rm(destination, { recursive: true, force: true })
  throw new HttpError(502, `git clone 失败：${lastError}`)
}

export interface ProjectUpdate {
  name?: string
  description?: string
}

/** 项目名同时是工作区目录名，改名时目录一并迁移。 */
export async function updateProject(
  projectId: string,
  input: ProjectUpdate
): Promise<ProjectDto> {
  const row = findRow(projectId)
  const patch: { name?: string; description?: string; updatedAt: string } = {
    updatedAt: nowIso(),
  }

  if (input.description !== undefined) {
    patch.description = input.description.trim()
  }

  if (input.name !== undefined) {
    const name = sanitizeName(input.name)
    if (name !== row.name) {
      if (row.sourceType === SELF_PROJECT_SOURCE) {
        throw new HttpError(400, '内置自身项目不支持重命名')
      }
      if (row.sourceType === DOCS_PROJECT_SOURCE) {
        throw new HttpError(400, '文档库不支持重命名')
      }
      // 只改大小写时目标目录就是当前目录，跳过同名目录判断
      const caseOnly = name.toLowerCase() === row.name.toLowerCase()
      const taken = db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .all()
        .some((item) => item.id !== projectId && item.name.toLowerCase() === name.toLowerCase())
      if (taken) throw new HttpError(400, '项目名已存在')
      if (!caseOnly && existsSync(path.join(settings.workspaceRoot, name))) {
        throw new HttpError(400, '工作区里已有同名目录')
      }

      const source = path.join(settings.workspaceRoot, row.name)
      if (statSync(source, { throwIfNoEntry: false })?.isDirectory()) {
        try {
          await rename(source, path.join(settings.workspaceRoot, name))
        } catch (error) {
          throw new HttpError(500, `重命名项目目录失败：${(error as Error).message}`)
        }
      }
      patch.name = name
    }
  }

  if (patch.name === undefined && patch.description === undefined) return toDict(row)

  db.update(projects).set(patch).where(eq(projects.id, projectId)).run()
  return toDict({ ...row, ...patch })
}

export async function deleteProject(projectId: string, deleteFiles = true): Promise<void> {
  const row = findRow(projectId)
  if (row.sourceType === SELF_PROJECT_SOURCE) {
    throw new HttpError(400, '内置自身项目不能删除')
  }
  if (row.sourceType === DOCS_PROJECT_SOURCE) {
    throw new HttpError(400, '文档库不能删除')
  }
  const chatSessionIds = db
    .select({ id: aiChatSessions.id })
    .from(aiChatSessions)
    .where(eq(aiChatSessions.projectId, projectId))
    .all()

  // 先删项目目录再删库：目录被占用（Windows EBUSY）时记录还在，用户可以关掉占用的终端/程序后重试，
  // 或者改选「移除项目但保留文件」，而不是项目从列表里消失、文件却留在磁盘上
  if (deleteFiles) {
    await removeProjectDir(row.name)
  }

  db.delete(projects).where(eq(projects.id, projectId)).run()
  // 项目的数据库连接存在建表里，不随项目目录删除，这里手动清掉
  db.delete(dbConnections).where(eq(dbConnections.projectId, projectId)).run()
  await rm(logoDir(projectId), { recursive: true, force: true })
  for (const session of chatSessionIds) {
    await rm(path.join(settings.chatAttachmentDir, session.id), { recursive: true, force: true })
  }
  removeProjectDraftImages(projectId)
}

/** 删除工作区里的项目目录；失败时不吞错，交给上层提示用户，库记录保持不动。 */
async function removeProjectDir(name: string): Promise<void> {
  const dir = path.join(settings.workspaceRoot, name)
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? ''
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      throw new HttpError(
        409,
        `项目目录正被其它程序占用，先关掉占用它的终端或编辑器后重试；也可以改选「移除项目但保留文件」。占用路径：${dir}`,
      )
    }
    throw new HttpError(500, `删除项目目录失败（${code || 'unknown'}）：${dir}`)
  }
}

// ------------------------------------------------------------ 项目 Logo

function logoDir(projectId: string): string {
  return path.join(settings.logoDir, projectId)
}

function logoApiPath(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/logo`
}

async function setLogoUrl(projectId: string, logoUrl: string): Promise<ProjectDto> {
  const row = findRow(projectId)
  const updatedAt = nowIso()
  db.update(projects).set({ logoUrl, updatedAt }).where(eq(projects.id, projectId)).run()
  return toDict({ ...row, logoUrl, updatedAt })
}

/** Logo 顺带同步到 Gitea 仓库头像；data 为空表示移除头像。 */
async function syncRepoAvatar(projectId: string, data: Buffer | null): Promise<void> {
  const row = findRow(projectId)
  if (row.sourceType !== 'git') return
  const match = findInstanceByRemote(row.sourceValue)
  if (!match) return

  try {
    if (data) await updateRepoAvatar(match.instanceId, match.owner, match.repo, data)
    else await removeRepoAvatar(match.instanceId, match.owner, match.repo)
  } catch {
    // Gitea 侧同步失败不影响本地保存结果
  }
}

/** 上传的 Logo 落到 data 目录，由后端统一提供访问，避免依赖外部地址。 */
export async function saveLogo(
  projectId: string,
  filename: string,
  data: Buffer
): Promise<ProjectDto> {
  const extension = path.extname(filename).toLowerCase()
  if (!settings.imageExtensions.includes(extension)) {
    throw new HttpError(415, '仅支持 PNG、JPEG、GIF、WebP 图片')
  }
  if (!data.length) throw new HttpError(400, '图片内容为空')
  if (data.length > settings.maxAssetSize) {
    throw new HttpError(413, `图片超过 ${Math.floor(settings.maxAssetSize / (1024 * 1024))} MB`)
  }

  const dir = logoDir(projectId)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, `logo${extension}`), data)
  await syncRepoAvatar(projectId, data)

  return setLogoUrl(projectId, `${logoApiPath(projectId)}?v=${Date.now()}`)
}

/** 读取已上传的 Logo 文件；没有上传过时返回 404。 */
export async function readLogo(
  projectId: string
): Promise<{ target: string; mediaType: string }> {
  findRow(projectId)

  const dir = logoDir(projectId)
  const files = await readdir(dir).catch(() => [] as string[])
  const name = files.find((item) =>
    settings.imageExtensions.includes(path.extname(item).toLowerCase())
  )
  if (!name) throw new HttpError(404, '该项目还没有上传 Logo')

  const target = path.join(dir, name)
  if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
    throw new HttpError(404, '该项目还没有上传 Logo')
  }
  return { target, mediaType: guessMimeType(target) }
}

export async function clearLogo(projectId: string): Promise<ProjectDto> {
  await rm(logoDir(projectId), { recursive: true, force: true })
  await syncRepoAvatar(projectId, null)
  return setLogoUrl(projectId, '')
}
