import { api, postStream, streamUrl } from './client'
import type { SshAuthType, SshHostInput } from './ssh'

export type TerminalState = 'running' | 'exited'
export type TerminalKind = 'local' | 'ssh' | 'command'
export type TerminalOwner = 'user' | 'agent'

export interface SshTarget {
  name: string
  host: string
  port: number
  username: string
  auth_type: SshAuthType
  key_path: string
  host_id?: string
  remote_dir: string
}

export interface TerminalSession {
  id: string
  project_id: string
  kind: TerminalKind
  owner: TerminalOwner
  /** 创建该终端的 AI 对话会话 ID，仅 Agent 终端有值 */
  agent_session_id?: string
  title: string
  cwd: string
  ssh: SshTarget | null
  state: TerminalState
  exit_code: number | null
  created_at: number
  attached: boolean
  /** AI 正在该终端中执行命令，界面需要锁定输入 */
  agent_busy?: boolean
  has_script?: boolean
}

export interface CreateTerminalInput {
  kind?: TerminalKind
  owner?: TerminalOwner
  cwd?: string
  ssh?: SshHostInput
  script?: string
  title?: string
  cols?: number
  rows?: number
}

export interface TerminalTail {
  lines: string[]
  /** 脚本会话的提示符与命令回显，普通终端为空 */
  command?: string
  state: TerminalState
  exit_code: number | null
}

export interface SshFileEntry {
  name: string
  path: string
  type: 'file' | 'directory'
  size: number
  modified: number | null
}

export interface SshFileList {
  path: string
  entries: SshFileEntry[]
  truncated: boolean
}

export interface TerminalChatStep {
  command: string
  output: string
  error: string
  duration_ms: number
}

export type TerminalChatMode = 'auto' | 'manual'

export interface TerminalChatResult {
  text: string
  reply: string
  steps: TerminalChatStep[]
  commands: string[]
  mode: TerminalChatMode
  status: 'done' | 'error' | 'max_steps' | 'stopped'
  error: string
  /** 本次请求允许的最大步数 */
  max_steps?: number
  tokens_in: number
  tokens_out: number
}

export type TerminalChatEvent =
  /** 命令已写入终端，输出还没回来 */
  | { type: 'step_start'; command: string }
  | { type: 'delta'; text: string }
  | { type: 'step'; step: TerminalChatStep }
  | { type: 'command'; command: string }
  | { type: 'done'; result: TerminalChatResult }
  | { type: 'error'; message: string }

/** projectId 为空表示独立终端（用户主目录），走 /terminal/*；否则走项目终端路由。 */
function terminalBase(projectId: string): string {
  return projectId ? `/projects/${encodeURIComponent(projectId)}/terminal` : '/terminal'
}

export function listTerminalSessions(projectId: string): Promise<TerminalSession[]> {
  return api.get<TerminalSession[]>(`${terminalBase(projectId)}/sessions`)
}

export function createTerminalSession(
  projectId: string,
  input: CreateTerminalInput = {},
): Promise<TerminalSession> {
  return api.post<TerminalSession>(`${terminalBase(projectId)}/sessions`, input)
}

export function closeTerminalSession(projectId: string, sessionId: string): Promise<void> {
  return api.delete<void>(`${terminalBase(projectId)}/sessions/${sessionId}`)
}

export function stopTerminalSession(projectId: string, sessionId: string): Promise<void> {
  return api.post<void>(`${terminalBase(projectId)}/sessions/${sessionId}/stop`)
}

export function fetchTerminalTail(
  projectId: string,
  sessionId: string,
  lines = 100,
): Promise<TerminalTail> {
  return api.get<TerminalTail>(
    `${terminalBase(projectId)}/sessions/${sessionId}/tail?lines=${lines}`,
  )
}

export function listSshFiles(
  projectId: string,
  sessionId: string,
  path = '',
  force = false,
): Promise<SshFileList> {
  const params = new URLSearchParams()
  if (path) params.set('path', path)
  if (force) params.set('refresh', '1')
  const query = params.toString()
  return api.get<SshFileList>(
    `${terminalBase(projectId)}/sessions/${sessionId}/files${query ? `?${query}` : ''}`,
  )
}

export function streamTerminalChat(
  projectId: string,
  sessionId: string,
  message: string,
  mode: TerminalChatMode,
  onEvent: (event: TerminalChatEvent) => void,
  signal?: AbortSignal,
  options: { images?: string[]; modelId?: string } = {},
): Promise<void> {
  return postStream(
    `${terminalBase(projectId)}/sessions/${sessionId}/chat`,
    {
      message,
      mode,
      images: options.images ?? [],
      model_id: options.modelId ?? '',
    },
    (data) => onEvent(data as TerminalChatEvent),
    signal,
  )
}

export interface TerminalCommandResult {
  command: string
  output: string
  /** 命令还在终端里跑（没回到提示符）：超时不再打断，它本来就该继续跑 */
  still_running?: boolean
  /** 常驻命令：写进终端就返回，没等它结束 */
  background?: boolean
}

export function runTerminalCommand(
  projectId: string,
  sessionId: string,
  command: string,
): Promise<TerminalCommandResult> {
  return api.post<TerminalCommandResult>(
    `${terminalBase(projectId)}/sessions/${sessionId}/run`,
    { command, wait_seconds: 5 },
  )
}

export function resetTerminalChat(projectId: string, sessionId: string): Promise<void> {
  return api.delete<void>(`${terminalBase(projectId)}/sessions/${sessionId}/chat`)
}

/** 停止本轮：后端打断推理并向前台进程写 Ctrl+C，终端本身不关。 */
export function stopTerminalChat(projectId: string, sessionId: string): Promise<void> {
  return api.post<void>(`${terminalBase(projectId)}/sessions/${sessionId}/chat/stop`)
}

/** WebSocket 地址，与 HTTP 请求指向同一个后端。 */
export function terminalStreamUrl(projectId: string, sessionId: string): string {
  return streamUrl(`${terminalBase(projectId)}/sessions/${encodeURIComponent(sessionId)}/stream`)
}
