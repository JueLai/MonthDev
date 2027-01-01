import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { eq } from 'drizzle-orm'

import { settings } from '../config.js'
import { db } from '../db/client.js'
import { projects } from '../db/schema.js'
import { defaultBranch, git } from '../lib/git.js'

/** 用户文档库（不随项目切换，在项目工作台的文档 tab 里作为「用户文档」块展示）：固定在数据目录下，独立于任何项目 */
export const DOCS_PROJECT_ID = 'monthdev-docs'
export const DOCS_PROJECT_SOURCE = 'docs'
export const DOCS_PROJECT_NAME = '文档'
export const DEFAULT_DOC_NAME = 'MonthDev.md'

const DEFAULT_DOC = `# MonthDev 简介

MonthDev 是一个把「项目开发 + 文档 + AI 助手」收进同一个工作台的本地开发工具。
这里是你自己的文档库，文件保存在本地，也可以配置远程仓库做同步。

## 能做什么

- **项目**：在本地工作区里创建 / 导入项目，直接在浏览器里编辑代码。
- **文档**：项目工作台「文档」标签里的两块之一——项目文档（当前项目的 md-docs/）与用户文档（这个本地库），配 Markdown 预览与右侧的文档助手「四月」。
- **Agent / 终端 / 数据库 / Gitea**：内置 Agent 运行、终端会话、数据库工坊与 Gitea 浏览。

## 这个文档库的特点

- 只有一份用户文档库，没有预设的分类目录，默认只有这篇介绍文档。
- 文件真实落在本地磁盘的数据目录下，可以直接用任意编辑器打开。
- 需要多端同步时，点「用户文档」块标题右侧的云朵按钮配置一个 Git 地址，即可拉取与推送。

## 开始写文档

1. 左侧目录树的「用户文档」块顶部可以新建文档与文件夹，右键可以重命名、删除。
2. 顶部「预览 / 编辑」切换阅读与写作模式，Ctrl+S 保存。
3. 需要 AI 帮忙时，打开右侧的「AI 助手」，让它帮你补全或改写当前文档。

祝你写得顺手。
`

function nowIso(): string {
  return new Date().toISOString()
}

export function isDocsProject(projectId: string): boolean {
  const row = db
    .select({ sourceType: projects.sourceType })
    .from(projects)
    .where(eq(projects.id, projectId))
    .get()
  return row?.sourceType === DOCS_PROJECT_SOURCE
}

/** 文档库对应的隐藏项目 id；未初始化时返回常量 id。 */
export function docsProjectId(): string {
  const row = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.sourceType, DOCS_PROJECT_SOURCE))
    .get()
  return row?.id ?? DOCS_PROJECT_ID
}

async function ensureMarker(dir: string): Promise<void> {
  const marker = path.join(dir, settings.docLibraryMarker)
  if (statSync(marker, { throwIfNoEntry: false })?.isFile()) return
  // 标记文件让文档库整体成为「文档库」：不再套一层 docs 目录，也没有默认分类目录
  await writeFile(marker, 'MonthDev docs workspace\n', 'utf8')
}

async function ensureDefaultDoc(dir: string): Promise<void> {
  const target = path.join(dir, DEFAULT_DOC_NAME)
  if (statSync(target, { throwIfNoEntry: false })?.isFile()) return
  await writeFile(target, DEFAULT_DOC, 'utf8')
}

/** 首次提交：让仓库有 HEAD 与分支，后续能直接推送。 */
async function ensureInitialCommit(dir: string): Promise<void> {
  const head = await git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'], { timeoutMs: 10_000 })
  if (head.code === 0) return

  await git(dir, ['add', '-A'], { timeoutMs: 30_000 })
  const commit = await git(dir, ['commit', '-m', '初始化文档库'], { timeoutMs: 30_000 })
  if (commit.code === 0) return
  // 本机没配 Git 身份时用占位身份提交，否则新建的文档库永远无法推送
  await git(
    dir,
    ['-c', 'user.name=MonthDev', '-c', 'user.email=monthdev@local', 'commit', '-m', '初始化文档库'],
    { timeoutMs: 30_000 }
  )
}

/** 文档库是本地 Git 仓库，方便设置远程仓库；git 不可用时文档仍可本地使用。 */
async function ensureGitRepo(dir: string): Promise<void> {
  if (statSync(path.join(dir, '.git'), { throwIfNoEntry: false })) {
    await ensureInitialCommit(dir)
    return
  }
  try {
    const branch = await defaultBranch(dir)
    await git(dir, ['init', '-b', branch], { timeoutMs: 30_000 })
    await ensureInitialCommit(dir)
  } catch {
    // 忽略：没有 git 时只是不能配置远程仓库
  }
}

/** 准备本地文档目录：目录本身、默认文档、文档库标记与 Git 仓库。 */
export async function ensureDocsWorkspaceDir(): Promise<string> {
  const dir = settings.docsWorkspaceDir
  await mkdir(dir, { recursive: true })
  await ensureMarker(dir)
  await ensureDefaultDoc(dir)
  await ensureGitRepo(dir)
  return dir
}

function uniqueDocsName(): string {
  const taken = db
    .select({ name: projects.name })
    .from(projects)
    .all()
    .map((row) => row.name.toLowerCase())
  if (!taken.includes(DOCS_PROJECT_NAME.toLowerCase())) return DOCS_PROJECT_NAME
  let index = 2
  while (taken.includes(`${DOCS_PROJECT_NAME} ${index}`.toLowerCase())) index += 1
  return `${DOCS_PROJECT_NAME} ${index}`
}

/**
 * 确保文档页可用的隐藏项目：指向本地文档目录，不出现在项目列表里。
 * 返回该项目 id。
 */
export async function ensureDocsWorkspace(): Promise<string> {
  const dir = await ensureDocsWorkspaceDir()
  const timestamp = nowIso()

  const existing = db
    .select({ id: projects.id, sourceValue: projects.sourceValue })
    .from(projects)
    .where(eq(projects.sourceType, DOCS_PROJECT_SOURCE))
    .get()

  if (existing) {
    if (existing.sourceValue !== dir) {
      db.update(projects)
        .set({ sourceValue: dir, updatedAt: timestamp })
        .where(eq(projects.id, existing.id))
        .run()
    }
    return existing.id
  }

  const idTaken = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, DOCS_PROJECT_ID))
    .get()
  const id = idTaken
    ? `docs-${randomUUID().replace(/-/g, '').slice(0, 8)}`
    : DOCS_PROJECT_ID

  db.insert(projects)
    .values({
      id,
      name: uniqueDocsName(),
      description: '本地文档库（文档页使用）',
      sourceType: DOCS_PROJECT_SOURCE,
      sourceValue: dir,
      language: 'Markdown',
      files: 0,
      logoUrl: '',
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run()

  return id
}
