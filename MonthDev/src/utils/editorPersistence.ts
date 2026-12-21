/** 编辑器本地持久化与树辅助：展开状态、标签页恢复、删除跳过窗口等纯逻辑。 */

import { CONTROL_PANEL_NAME, CONTROL_PANEL_PATH, type FileNode, type OpenTab } from '../types/editor'

export const EXPANDED_STATE_PREFIX = 'monthdev:tree-expanded:'
/** 文档页的展开状态单独存一份，和代码页互不影响 */
export const DOCS_EXPANDED_STATE_PREFIX = 'monthdev:docs-expanded:'
export const TABS_STATE_PREFIX = 'monthdev:editor-tabs:'
const DELETE_SKIP_KEY = 'monthdev:tree-delete-skip-until'
const DELETE_SKIP_WINDOW = 2 * 60 * 60 * 1000

export function collectDirectoryPaths(nodes: FileNode[], paths = new Set<string>()) {
  nodes.forEach((node) => {
    if (node.type === 'directory') {
      paths.add(node.path)
      if (node.children) collectDirectoryPaths(node.children, paths)
    }
  })
  return paths
}

export function controlPanelTab(): OpenTab {
  return { path: CONTROL_PANEL_PATH, name: CONTROL_PANEL_NAME, dirty: false, fixed: true }
}

export function baseName(path: string) {
  const index = path.lastIndexOf('/')
  return index === -1 ? path : path.slice(index + 1)
}

export interface PersistedTabsState {
  tabs: Array<{ path: string; name: string }>
  activePath: string | null
}

export function readTabsState(projectId: string): PersistedTabsState | null {
  try {
    const raw = localStorage.getItem(`${TABS_STATE_PREFIX}${projectId}`)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const value = parsed as Record<string, unknown>
    const tabs: Array<{ path: string; name: string }> = []
    if (Array.isArray(value.tabs)) {
      for (const item of value.tabs) {
        if (!item || typeof item !== 'object') continue
        const entry = item as Record<string, unknown>
        const path = typeof entry.path === 'string' ? entry.path.trim() : ''
        if (!path || path === CONTROL_PANEL_PATH) continue
        const name = typeof entry.name === 'string' && entry.name ? entry.name : baseName(path)
        tabs.push({ path, name })
      }
    }
    const activePath =
      typeof value.activePath === 'string' && value.activePath ? value.activePath : null
    return { tabs, activePath }
  } catch {
    return null
  }
}

export function readDeleteSkipUntil(): number {
  try {
    return Number(localStorage.getItem(DELETE_SKIP_KEY)) || 0
  } catch {
    return 0
  }
}

export function rememberDeleteSkip() {
  try {
    localStorage.setItem(DELETE_SKIP_KEY, String(Date.now() + DELETE_SKIP_WINDOW))
  } catch {
    // 本地存储不可用时只在当前这次跳过
  }
}

function readPathList(key: string): string[] | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch {
    return null
  }
}

export function readExpandedState(projectId: string): string[] {
  return readPathList(`${EXPANDED_STATE_PREFIX}${projectId}`) ?? []
}

/** 文档树的展开状态；null 表示从未保存过（此时按默认全展开） */
export function readDocsExpandedState(projectId: string): string[] | null {
  return readPathList(`${DOCS_EXPANDED_STATE_PREFIX}${projectId}`)
}
