export interface FileNode {
  name: string
  path: string
  type: 'file' | 'directory'
  kind?: 'doc' | 'image' | 'directory' | 'repo'
  count?: number
  children?: FileNode[]
  repoPath?: string
  docsRoot?: string
  library?: boolean
  missing?: string[]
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
