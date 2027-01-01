export interface FileNode {
  name: string
  path: string
  type: 'file' | 'directory'
  kind?: 'doc' | 'image' | 'directory' | 'repo'
  count?: number
  children?: FileNode[]
  /** 目录的子条目还没列全：展开时按 path 单独拉一次（节点预算截断或还没展到） */
  lazy?: boolean
  repoPath?: string
  docsRoot?: string
  library?: boolean
  missing?: string[]
  /** 旧的 docs/ 目录（相对路径），没有时为空 */
  legacyRoot?: string
  /** 旧目录存在且 md-docs 不存在：可以一键迁移 */
  legacyMovable?: boolean
}

/** 控制面板是代码页的固定标签，始终位于最左侧且不可关闭。 */
export const CONTROL_PANEL_PATH = '__control-panel__'
export const CONTROL_PANEL_NAME = '控制面板'

export interface OpenTab {
  path: string
  name: string
  dirty: boolean
  fixed?: boolean
}
