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

export type PlanStatus = 'todo' | 'doing' | 'review' | 'done' | 'blocked'
export type PlanPriority = 'high' | 'medium' | 'low'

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

export interface PlanAcceptanceItem {
  text: string
  done: boolean
}

/** 完成任务的 Agent 快照，用于断开连线后仍保留归属 */
export interface PlanCompletedAgent {
  name: string
  role: string
  color: AgentColor
}

/** 任务卡：面向前端展示，同时以稳定字段供 AI 消费 */
export interface TaskPlanNodeData {
  kind: 'plan'
  title: string
  /** 一句话说明要达成什么 */
  goal: string
  status: PlanStatus
  priority: PlanPriority
  /** 负责人，人或 agent */
  owner: string
  /** 截止日期，ISO 或自由文本 */
  due: string
  branch: string
  /** 为什么做，关联需求/问题 */
  background: string
  /** 可验证的完成条件 */
  acceptance: PlanAcceptanceItem[]
  /** 允许改动的模块/文件 */
  scope: string[]
  /** 明确不做什么，避免 AI 越界 */
  outOfScope: string
  /** 技术栈、规范、兼容性等约束 */
  constraints: string
  /** 前置任务、接口、外部依赖 */
  dependencies: string[]
  /** 如何验证，命令或检查项 */
  verification: string
  /** 风险与待确认问题 */
  notes: string
  /** 执行进度 0-100，用于任务卡水位 */
  progress?: number
  /** 完成该任务的 Agent */
  completedBy?: PlanCompletedAgent[]
}

export type AgentColor = 'blue' | 'green' | 'amber' | 'purple' | 'rose' | 'teal'

/** Agent 节点：可接收任务卡并执行 */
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

export const EMPTY_PLAN_NODE_DATA: TaskPlanNodeData = {
  kind: 'plan',
  title: '新任务卡',
  goal: '',
  status: 'todo',
  priority: 'medium',
  owner: '',
  due: '',
  branch: '',
  background: '',
  acceptance: [],
  scope: [],
  outOfScope: '',
  constraints: '',
  dependencies: [],
  verification: '',
  notes: '',
  progress: 0,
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
