import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os, { tmpdir } from 'node:os'
import path from 'node:path'

import { HttpError } from '../../lib/errors.js'
import { sshExecutable } from '../../lib/ssh.js'
import { getProject, projectPath } from '../projects.js'
import { normalize, resolvePassword, type NormalizedHost } from '../sshHosts.js'
import { closeSession as closeSshFiles, warmUp as warmUpSshFiles } from '../sshFiles.js'
import * as agent from './agent.js'
import {
  AGENT_EXITED_RETENTION,
  EXITED_RETENTION,
  IDLE_TIMEOUT,
  MAX_SESSIONS_PER_PROJECT,
  MAX_TAIL_LINES,
  REAP_INTERVAL,
  TerminalSession,
  isAwaitingInput,
  interrupt,
  resolveCwd,
  type SshTarget,
} from './session.js'

const sessions = new Map<string, TerminalSession>()
const scriptDirs = new Set<string>()

function quoteShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function sshCommand(target: NormalizedHost): string[] {
  const argv = [sshExecutable(), '-tt', '-p', String(target.port)]

  if (target.auth_type === 'key' && target.key_path) {
    argv.push('-i', target.key_path, '-o', 'IdentitiesOnly=yes')
  } else if (target.auth_type === 'password') {
    argv.push('-o', 'PreferredAuthentications=password,keyboard-interactive')
  }

  argv.push(target.username ? `${target.username}@${target.host}` : target.host)

  if (target.remote_dir) {
    argv.push(`cd ${quoteShell(target.remote_dir)} && exec $SHELL -l`)
  }
  return argv
}

/** PowerShell 需要 UTF-8 BOM 才能正确识别脚本编码。 */
async function writeScript(script: string): Promise<string> {
  const workdir = await mkdtemp(path.join(tmpdir(), 'monthdev-script-'))
  const file = path.join(workdir, 'run.ps1')
  await writeFile(file, `\uFEFF${script}`, 'utf8')
  scriptDirs.add(workdir)
  return file
}

function checkCapacity(projectId: string): void {
  const running = [...sessions.values()].filter(
    (session) => session.projectId === projectId && session.state === 'running'
  )
  if (running.length >= MAX_SESSIONS_PER_PROJECT) {
    throw new HttpError(400, `同一项目最多同时打开 ${MAX_SESSIONS_PER_PROJECT} 个终端`)
  }
}

export interface CreateSessionInput {
  projectId: string
  rows: number
  cols: number
  cwd?: string
  kind?: 'local' | 'ssh'
  ssh?: {
    name?: string
    host: string
    port?: number
    username?: string
    auth_type?: string
    key_path?: string
    password?: string
    host_id?: string
    remote_dir?: string
  } | null
  script?: string
  title?: string
  owner?: 'user' | 'agent'
  agentSessionId?: string
}

export async function createSession(input: CreateSessionInput): Promise<TerminalSession> {
  // projectId 为空表示独立终端：不隶属项目，工作目录固定为用户主目录
  const standalone = !input.projectId
  const project = standalone ? null : getProject(input.projectId)
  checkCapacity(input.projectId)

  const scriptText = input.script ?? ''
  const kind = input.kind ?? 'local'

  if (scriptText.trim() && kind === 'ssh') {
    throw new HttpError(400, 'SSH 会话不支持脚本执行')
  }

  let session: TerminalSession
  let extraDir = ''

  if (kind === 'ssh') {
    if (!input.ssh) throw new HttpError(400, '请填写 SSH 连接信息')

    const target = normalize(
      input.ssh.name ?? '',
      input.ssh.host,
      Number(input.ssh.port ?? 22),
      input.ssh.username ?? '',
      input.ssh.auth_type ?? 'agent',
      input.ssh.key_path ?? '',
      input.ssh.remote_dir ?? ''
    )

    const hostId = (input.ssh.host_id ?? '').trim()
    const password = resolvePassword(hostId, input.ssh.password ?? '')

    const sshTarget: SshTarget = hostId ? { ...target, host_id: hostId } : { ...target }

    session = new TerminalSession({
      projectId: input.projectId,
      cwd: standalone ? os.homedir() : projectPath(input.projectId),
      title: target.name,
      kind: 'ssh',
      remoteDir: target.remote_dir,
      sshArgs: sshCommand(target),
      sshTarget,
      sshPassword: password,
      owner: input.owner,
      agentSessionId: input.agentSessionId,
    })
  } else {
    const targetPath = standalone ? os.homedir() : resolveCwd(input.projectId, input.cwd ?? '')
    const scriptPath = scriptText.trim() ? await writeScript(scriptText) : ''
    if (scriptPath) extraDir = path.dirname(scriptPath)

    let title = (input.title ?? '').trim()
    if (!title) {
      if (scriptPath) title = '脚本'
      else if (!project) title = '终端'
      else if (targetPath === projectPath(input.projectId)) title = project.name
      else title = path.basename(targetPath)
    }

    session = new TerminalSession({
      projectId: input.projectId,
      cwd: targetPath,
      title,
      scriptPath,
      scriptText,
      owner: input.owner,
      agentSessionId: input.agentSessionId,
    })
  }

  try {
    session.start(input.rows, input.cols)
  } catch (error) {
    session.terminate()
    if (extraDir) await rm(extraDir, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }

  sessions.set(session.id, session)
  if (session.kind === 'ssh') warmUpSshFiles(session)
  return session
}

/** 一次性命令的只读终端条目：同一项目最多保留这么多条，超出后回收最早的。 */
export const MAX_COMMAND_SESSIONS = 4

export interface CommandSessionInput {
  projectId: string
  /** 命令实际执行的绝对目录 */
  cwd: string
  command: string
  /** 触发这次命令的 Agent 运行 ID */
  runId?: string
}

/** 把一次性命令登记成只读终端条目：不挂 PTY，输出由调用方通过 appendOutput 写入。 */
export function createCommandSession(input: CommandSessionInput): TerminalSession {
  const existing = [...sessions.values()].filter(
    (session) => session.projectId === input.projectId && session.kind === 'command'
  )
  while (existing.length >= MAX_COMMAND_SESSIONS) {
    const oldest = existing.shift()
    if (!oldest) break
    sessions.delete(oldest.id)
    oldest.terminate()
  }

  const session = new TerminalSession({
    projectId: input.projectId,
    cwd: input.cwd,
    title: `$ ${input.command}`.slice(0, 80),
    kind: 'command',
    owner: 'agent',
    agentSessionId: input.runId,
  })
  sessions.set(session.id, session)
  return session
}

export function listSessions(projectId: string): Array<Record<string, unknown>> {
  if (projectId) getProject(projectId)
  return [...sessions.values()]
    .filter((session) => session.projectId === projectId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((session) => session.toDict())
}

export function findSession(projectId: string, sessionId: string): TerminalSession | null {
  const session = sessions.get(sessionId)
  if (!session || session.projectId !== projectId) return null
  return session
}

export function requireSession(projectId: string, sessionId: string): TerminalSession {
  const session = findSession(projectId, sessionId)
  if (!session) throw new HttpError(404, '终端会话不存在')
  return session
}

export function closeSession(projectId: string, sessionId: string): void {
  const session = findSession(projectId, sessionId)
  if (!session) throw new HttpError(404, '终端会话不存在')
  sessions.delete(sessionId)
  session.terminate()
  closeSshFiles(sessionId)
  agent.forget(sessionId)
}

export function stopSession(projectId: string, sessionId: string): void {
  requireSession(projectId, sessionId).terminate()
}

/**
 * 停止当前前台进程：向 PTY 写 Ctrl+C，不关闭终端（Shell 保留）。
 * Shell 已经回到提示符时不写，否则提示符上会多一个 ^C。
 */
export function interruptSession(projectId: string, sessionId: string): void {
  const session = requireSession(projectId, sessionId)
  if (session.state !== 'running' || !isAwaitingInput(session)) return
  interrupt(session)
}

/**
 * 某个对话会话当前名下的 Agent 终端 id 集合。
 * 轮次开始时拍一份快照，收尾时拿它对比就能知道「本轮新建了哪些」。
 */
export function agentSessionIds(projectId: string, agentSessionId: string): Set<string> {
  return new Set(
    [...sessions.values()]
      .filter(
        (session) =>
          session.projectId === projectId &&
          session.owner === 'agent' &&
          session.agentSessionId === agentSessionId
      )
      .map((session) => session.id)
  )
}

/**
 * 轮次收尾：关掉本轮新建的 Agent 终端，避免标签一路堆积。
 * 保留例外（不由本函数处理）：
 * - 本轮之前就存在的终端（上一轮留下的常驻服务）；
 * - 用户已接管、亲自输入过的终端；
 * - 进程正停在交互提示上等待输入（等用户或下一轮回答）；
 * kind='command' 的只读命令条目（run_command 的输出缓冲，不挂 PTY）不在此列：
 * 它只为本轮服务，输出在对话历史里已经有了，回合结束就一并回收。
 */
export function closeTurnAgentSessions(
  projectId: string,
  agentSessionId: string,
  before: Set<string>
): string[] {
  const closed: string[] = []
  for (const session of [...sessions.values()]) {
    if (session.projectId !== projectId) continue
    if (session.owner !== 'agent' || session.agentSessionId !== agentSessionId) continue
    // 只读命令条目不留：本轮/上一轮遗留的都清掉，不然终端面板永远是 4 个 `$ 命令` 标签
    if (session.kind === 'command') {
      disposeSession(session)
      closed.push(session.id)
      continue
    }
    if (before.has(session.id)) continue
    if (session.touchedByUser) continue
    if (isAwaitingInput(session)) continue
    disposeSession(session)
    closed.push(session.id)
  }
  return closed
}

/** 对话会话被删除时，关掉它名下的全部 Agent 终端（不再区分是否被接管）。 */
export function closeAgentSessionsOf(agentSessionId: string): string[] {
  const closed: string[] = []
  for (const session of [...sessions.values()]) {
    if (session.owner !== 'agent' || session.agentSessionId !== agentSessionId) continue
    disposeSession(session)
    closed.push(session.id)
  }
  return closed
}

/** 从登记表里摘掉并终止会话，顺手清掉它外挂的 SSH 文件与 Agent 占用状态。 */
function disposeSession(session: TerminalSession): void {
  sessions.delete(session.id)
  session.terminate()
  closeSshFiles(session.id)
  agent.forget(session.id)
}

export function tailSession(
  projectId: string,
  sessionId: string,
  lines: number
): Record<string, unknown> {
  const session = requireSession(projectId, sessionId)
  return session.recentText(Math.max(1, Math.min(lines, MAX_TAIL_LINES)))
}

export function reap(): void {
  const now = Date.now()
  const expired: TerminalSession[] = []

  for (const [sessionId, session] of [...sessions.entries()]) {
    // 运行中的 Agent 终端由 AI 自主决定何时关闭，不做空闲自动回收
    if (session.owner === 'agent' && session.state === 'running') continue
    let idle = false
    if (session.state === 'running') {
      if (session.hasScript) continue
      idle = !session.attached && session.detachedAt > 0 && now - session.detachedAt > IDLE_TIMEOUT
    } else {
      const retention = session.owner === 'agent' ? AGENT_EXITED_RETENTION : EXITED_RETENTION
      idle = now - session.detachedAt > retention
    }
    if (idle) {
      sessions.delete(sessionId)
      expired.push(session)
    }
  }

  for (const session of expired) {
    session.terminate()
    closeSshFiles(session.id)
    agent.forget(session.id)
  }
}

let reaperTimer: NodeJS.Timeout | null = null

export function startReaper(): void {
  if (reaperTimer) return
  reaperTimer = setInterval(reap, REAP_INTERVAL)
  reaperTimer.unref()
}

export function stopReaper(): void {
  if (!reaperTimer) return
  clearInterval(reaperTimer)
  reaperTimer = null
}

export async function shutdownAll(): Promise<void> {
  stopReaper()
  const all = [...sessions.values()]
  sessions.clear()
  // 并行异步终止：不阻塞事件循环，避免自举重启期间被单个卡住的 taskkill 拖住
  await Promise.all(
    all.map(async (session) => {
      await session.terminateAsync()
      closeSshFiles(session.id)
      agent.forget(session.id)
    })
  )
  for (const dir of scriptDirs) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
  scriptDirs.clear()
}
