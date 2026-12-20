/** 监听项目目录结构变化，同一项目下的多个订阅者共享一组文件系统监听。 */

import { statSync, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

import { settings } from '../config.js'
import { isSelfProject, projectPath, SELF_IGNORED_DIRS } from './projects.js'

const DEBOUNCE_MS = 300

interface ProjectWatch {
  listeners: Set<() => void>
  watchers: FSWatcher[]
  timer: NodeJS.Timeout | null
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

/** 文件内容变更不影响树结构，直接跳过；目录或已删除路径仍需通知。 */
function isContentOnlyChange(root: string, relative: string, eventType: string): boolean {
  if (eventType !== 'change') return false
  const target = path.join(root, relative)
  return statSync(target, { throwIfNoEntry: false })?.isFile() ?? false
}

function notifyLater(entry: ProjectWatch): void {
  if (entry.timer) return
  entry.timer = setTimeout(() => {
    entry.timer = null
    for (const listener of entry.listeners) listener()
  }, DEBOUNCE_MS)
}

function closeWatchers(entry: ProjectWatch): void {
  if (entry.timer) {
    clearTimeout(entry.timer)
    entry.timer = null
  }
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
      const relative = filename?.toString() ?? ''
      if (!relative || isIgnored(relative, self)) return
      if (isContentOnlyChange(root, relative, eventType)) return
      notifyLater(entry)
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
export function subscribeTreeChanges(projectId: string, listener: () => void): () => void {
  let entry = watches.get(projectId)
  if (!entry) {
    const root = projectPath(projectId)
    entry = { listeners: new Set(), watchers: [], timer: null }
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
