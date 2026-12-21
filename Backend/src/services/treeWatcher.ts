/** 监听项目目录变化（结构 + 文件内容），同一项目下的多个订阅者共享一组文件系统监听。 */

import { statSync, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

import { settings } from '../config.js'
import { isSelfProject, projectPath, SELF_IGNORED_DIRS } from './projects.js'

const DEBOUNCE_MS = 300
/** 单次通知里最多携带的内容变化路径数，超出后只保留结构变化语义 */
const MAX_CONTENT_PATHS = 50

export interface TreeChange {
  /** 结构变化（新增 / 删除 / 重命名 / 目录变化），需要刷新文件树 */
  structure: boolean
  /** 内容变化的文件相对路径（POSIX 分隔符），供前端重载已打开的内容 */
  paths: string[]
}

type TreeChangeListener = (change: TreeChange) => void

interface ProjectWatch {
  listeners: Set<TreeChangeListener>
  watchers: FSWatcher[]
  timer: NodeJS.Timeout | null
  pending: TreeChange
}

const watches = new Map<string, ProjectWatch>()

/** 忽略不进入文件树的目录与文件，避免依赖安装、日志写入等触发刷新。 */
function isIgnored(relative: string, self = false): boolean {
  if (!relative) return false
  const segments = relative.split(/[\\/]/).filter(Boolean)
  const top = segments[0]
  if (self && top && SELF_IGNORED_DIRS.includes(top)) return true
  if (segments.some((segment) => settings.ignoredDirs.includes(segment))) return true
  const extension = path.extname(relative).toLowerCase()
  return extension === '.pyc' || extension === '.log'
}

/** 已存在文件的内容变更不影响树结构，但需要让前端重载内容。 */
function isContentOnlyChange(root: string, relative: string, eventType: string): boolean {
  if (eventType !== 'change') return false
  const target = path.join(root, relative)
  return statSync(target, { throwIfNoEntry: false })?.isFile() ?? false
}

/** Windows 下 fs.watch 回传反斜杠路径，统一成前端使用的 POSIX 形式。 */
function normalizeRelative(relative: string): string {
  return relative.split(path.sep).join('/').replace(/^\/+/, '')
}

function recordChange(entry: ProjectWatch, structure: boolean, relative = ''): void {
  if (structure) entry.pending.structure = true
  else if (relative && !entry.pending.paths.includes(relative)) {
    entry.pending.paths.push(relative)
    if (entry.pending.paths.length > MAX_CONTENT_PATHS) entry.pending.structure = true
  }
  notifyLater(entry)
}

function notifyLater(entry: ProjectWatch): void {
  if (entry.timer) return
  entry.timer = setTimeout(() => {
    entry.timer = null
    if (!entry.pending.structure && !entry.pending.paths.length) return
    const change: TreeChange = {
      structure: entry.pending.structure,
      paths: entry.pending.paths.slice(0, MAX_CONTENT_PATHS),
    }
    entry.pending = { structure: false, paths: [] }
    for (const listener of entry.listeners) listener(change)
  }, DEBOUNCE_MS)
}

function closeWatchers(entry: ProjectWatch): void {
  if (entry.timer) {
    clearTimeout(entry.timer)
    entry.timer = null
  }
  entry.pending = { structure: false, paths: [] }
  for (const watcher of entry.watchers) {
    try {
      watcher.close()
    } catch {
      // 监听已失效时忽略
    }
  }
  entry.watchers = []
}

function openWatchers(projectId: string, root: string, entry: ProjectWatch): void {
  const self = isSelfProject(projectId)
  try {
    const watcher = watch(root, { recursive: true }, (eventType, filename) => {
      const raw = filename?.toString() ?? ''
      if (!raw || isIgnored(raw, self)) return
      const relative = normalizeRelative(raw)
      if (isContentOnlyChange(root, raw, eventType)) {
        recordChange(entry, false, relative)
        return
      }
      recordChange(entry, true)
    })
    watcher.on('error', () => {
      // 项目目录被删除或改名时释放共享监听，下一次订阅会按新目录重建
      closeWatchers(entry)
      if (watches.get(projectId) === entry) watches.delete(projectId)
    })
    entry.watchers.push(watcher)
  } catch (error) {
    console.warn('[treeWatcher] 无法监听项目目录:', error)
  }
}

/**
 * 订阅项目文件树的结构变化，返回取消订阅函数。
 * 同一项目只保留一个目录监听，连续变化会在防抖后合并通知。
 */
export function subscribeTreeChanges(projectId: string, listener: TreeChangeListener): () => void {
  let entry = watches.get(projectId)
  if (!entry) {
    const root = projectPath(projectId)
    entry = {
      listeners: new Set(),
      watchers: [],
      timer: null,
      pending: { structure: false, paths: [] },
    }
    openWatchers(projectId, root, entry)
    watches.set(projectId, entry)
  }
  const current = entry
  current.listeners.add(listener)

  return () => {
    current.listeners.delete(listener)
    if (current.listeners.size > 0) return
    closeWatchers(current)
    if (watches.get(projectId) === current) watches.delete(projectId)
  }
}
