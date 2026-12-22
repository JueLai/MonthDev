import type { AgentColor } from '../api/agents'

export type RegionColor =
  | 'blue'
  | 'green'
  | 'amber'
  | 'purple'
  | 'rose'
  | 'teal'
  | 'slate'

export interface RegionPoint {
  x: number
  y: number
}

export interface RegionNodeData {
  kind: 'region'
  label: string
  color: RegionColor
  points: RegionPoint[]
  /** 上级区域 id，用于区域嵌套 */
  parentId?: string
}

export interface ScriptNodeData {
  kind: 'script'
  title: string
  description?: string
  script: string
  cwd: string
}

export interface TerminalNodeData {
  kind: 'terminal'
  title: string
  lines: number
  /** 节点宽度（px），未设置时使用默认值 */
  width?: number
  /** 节点高度（px），未设置时使用默认值 */
  height?: number
}

export interface TextNodeData {
  kind: 'text'
  text: string
}

export type TaskStatus = 'todo' | 'doing' | 'review' | 'done' | 'blocked'
export type TaskPriority = 'high' | 'medium' | 'low'

export interface TaskGraphNodeData {
  kind: 'mission' | 'task'
  title: string
  status?: TaskStatus
  priority?: TaskPriority
  agent?: string
  meta?: string
  progress?: number
  terminal?: boolean
}

/** Agent 节点：可接收任务并执行 */
export interface AgentNodeData {
  kind: 'agent'
  name: string
  role: string
  color: AgentColor
}

export interface AgentPulseEdgeData {
  kind: 'agent-pulse'
  /** 沿用来源 Agent 的颜色 */
  color?: AgentColor
}

export const EMPTY_AGENT_NODE_DATA: AgentNodeData = {
  kind: 'agent',
  name: 'dev-agent',
  role: '开发',
  color: 'blue',
}

export type ScriptRunState = 'idle' | 'starting' | 'running' | 'exited' | 'error'

export interface ScriptRuntime {
  sessionId: string
  state: ScriptRunState
  exitCode: number | null
  error?: string
}

export interface TerminalScriptLink {
  connected: boolean
  sessionId: string
  state: ScriptRunState
  error?: string
}
