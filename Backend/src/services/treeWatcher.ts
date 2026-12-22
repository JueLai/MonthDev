/**
 * 监听项目目录变化（结构 + 文件内容），供前端轮询增量变化。
 *
 * 用轮询而不是 SSE 长连接：浏览器对同一个源只有 6 条 HTTP/1.1 连接，
 * 每个页签再挂一条永久 SSE 就会把连接池占满，刷新页面时所有请求都要排队。
 */

import { statSync, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'

import { settings } from '../config.js'
import { isSelfProject, projectPath, SELF_IGNORED_DIRS } from './projects.js'

const DEBOUNCE_MS = 300
/** 单次通知里最多携带的内容变化路径数，超出后只保留结构变化语义 */
const MAX_CONTENT_PATHS = 50
/** 保留的变更批次数量：客户端游标落后太多时让它整树刷新 */
const MAX_BATCHES = 50
/** 多久没有轮询就释放目录监听（不会再有人要这些变化了） */
const POLL_IDLE_MS = 60_000

export interface TreeChangeBatch {
  /** 递增的变化版本号，客户端按它取增量 */
  version: number
  /** 结构变化（新增 / 删除 / 重命名 / 目录变化），需要刷新文件树 */
  structure: boolean
  /** 内容变化的文件相对路径（POSIX 分隔符），供前端重载已打开的内容 */
  paths: string[]
}

export interface TreePollResult {
  version: number
  /** 客户端游标已失效（服务端重启或落后太多），需要整树刷新 */
  reset: boolean
  changes: TreeChangeBatch[]
}

interface ProjectWatch {
  watchers: FSWatcher[]
  timer: NodeJS.Timeout | null
  /** 待合并的变化 */
  pending: { structure: boolean; paths: string[] }
  version: number
  /** 最近的变更批次，按版本升序 */
  batches: TreeChangeBatch[]
  /** 已丢弃过旧批次：此版本之前的增量不可用 */
  droppedBefore: number
  idleTimer: NodeJS.Timeout | null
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
  if (entry.timer) return
  entry.timer = setTimeout(() => {
    entry.timer = null
    const { structure: changed, paths } = entry.pending
    entry.pending = { structure: false, paths: [] }
    if (!changed && !paths.length) return
    entry.version += 1
    entry.batches.push({
      version: entry.version,
      structure: changed,
      paths: paths.slice(0, MAX_CONTENT_PATHS),
    })
    // 只保留最近若干批：更早的增量让客户端整树刷新
    while (entry.batches.length > MAX_BATCHES) {
      const oldest = entry.batches.shift()
      if (oldest) entry.droppedBefore = oldest.version
    }
  }, DEBOUNCE_MS)
}

function closeWatchers(projectId: string, entry: ProjectWatch): void {
  if (entry.timer) {
    clearTimeout(entry.timer)
    entry.timer = null
  }
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer)
    entry.idleTimer = null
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
  if (watches.get(projectId) === entry) watches.delete(projectId)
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
      // 项目目录被删除或改名时释放监听，下一次轮询会按新目录重建（版本号归零，客户端整树刷新）
      closeWatchers(projectId, entry)
    })
    entry.watchers.push(watcher)
  } catch (error) {
    console.warn('[treeWatcher] 无法监听项目目录:', error)
  }
}

function ensureWatch(projectId: string): ProjectWatch {
  let entry = watches.get(projectId)
  if (!entry) {
    entry = {
      watchers: [],
      timer: null,
      pending: { structure: false, paths: [] },
      version: 0,
      batches: [],
      droppedBefore: 0,
      idleTimer: null,
    }
    watches.set(projectId, entry)
    openWatchers(projectId, projectPath(projectId), entry)
  }
  if (entry.idleTimer) clearTimeout(entry.idleTimer)
  const current = entry
  entry.idleTimer = setTimeout(() => closeWatchers(projectId, current), POLL_IDLE_MS)
  entry.idleTimer.unref?.()
  return entry
}

/**
 * 取目录变化增量：since 是客户端上次拿到的版本号，空 / 0 表示首次拉取。
 * 返回版本号复位、服务端重启或增量被丢弃时 reset 为 true，调用方应整树刷新。
 */
export function pollTreeChanges(projectId: string, since = 0): TreePollResult {
  const entry = ensureWatch(projectId)
  const cursor = Number.isFinite(since) ? Math.max(0, Math.trunc(since)) : 0
  // 版本号回退：服务端被重启或监听重建过，增量不可信
  if (cursor > entry.version) {
    return { version: entry.version, reset: true, changes: [] }
  }
  if (cursor < entry.droppedBefore) {
    // 丢过批次：清掉残留增量，让客户端整树刷新后从当前版本继续
    entry.batches = []
    return { version: entry.version, reset: true, changes: [] }
  }
  return {
    version: entry.version,
    reset: false,
    changes: entry.batches.filter((batch) => batch.version > cursor),
  }
}
