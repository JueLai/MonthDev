/**
 * 自举模式下的后端自重启：通知监督进程重建并拉起进程，
 * 并把「重启完成后要自动发出的续接消息」落库——重启会杀掉内存里正在跑的轮次，
 * 只有落库的数据能带着它跨过进程重启。
 *
 * 多个会话（多个 July 面板 / 终端）可能先后请求重启：
 * - 续接请求按会话分别落库，互不覆盖；重启完成后逐个续上；
 * - 重启会打断所有正在跑的 Agent（包括发起方自己那一轮），因此一律先排队，
 *   等当前所有回答/终端 AI/任务 Agent 都结束后再真正重启，
 *   否则刚写到一半的回答会被重启杀掉，落库只剩半截消息。
 */

import { requestShutdown } from '../lib/lifecycle.js'
import { listActiveRuns } from './agents/store.js'
import { listActiveTurns } from './agents/turnStream.js'
import { listBusySessions as listBusyTerminalSessions } from './terminal/agent.js'
import { deleteSetting, getSetting, setSetting } from './settings/store.js'

/** 续接请求在 app_settings 中的键（列表：多个会话各一条）。 */
const RESUME_KEY = 'self.restart_resumes'
/** 旧版只存一条续接请求的键，仅用于升级时把它带出来。 */
const LEGACY_RESUME_KEY = 'self.restart_resume'
/** 续接请求的有效期：超过这个时间的记录视为陈旧残留，直接丢弃。 */
const RESUME_TTL_MS = 10 * 60_000
/** 排队等其它 Agent 结束时的轮询间隔。 */
const DEFER_POLL_MS = 2_000
/** 排队期间刷新续接请求时间戳的间隔，避免长时间等待后记录过期。 */
const DEFER_TOUCH_MS = 30_000
/** 排队等待的上限：其它 Agent 一直不结束（例如卡在等用户审批）时，到点仍然重启。 */
const DEFER_MAX_WAIT_MS = 5 * 60_000

/** 只有经 scripts/self-dev.mjs 监督启动时，才允许后端自请重启。 */
export function isSupervisedSelfDev(): boolean {
  return Boolean(process.send) && process.env.MONTHDEV_SELF_DEV === '1'
}

export interface PendingResume {
  project_id: string
  session_id: string
  /** 重启完成后自动作为用户消息发送的内容 */
  message: string
  /** 重启那一轮的对话参数（模式、模型、审批模式、技能等），用于复现同样的上下文 */
  payload: Record<string, string>
  created_at: number
}

function parseResumeList(raw: string | null): PendingResume[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const result: PendingResume[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const record = item as PendingResume
      if (!record.project_id || !record.session_id || !record.message) continue
      result.push(record)
    }
    return result
  } catch {
    return []
  }
}

/** 记录“重启完成后自动续接”的请求：多个会话各存一条，同一会话只保留最新一条。 */
export function savePendingResume(record: Omit<PendingResume, 'created_at'>): void {
  const list = parseResumeList(getSetting(RESUME_KEY))
  const next = list.filter((item) => item.session_id !== record.session_id)
  next.push({ ...record, created_at: Date.now() })
  setSetting(RESUME_KEY, JSON.stringify(next))
}

/** 取出全部续接请求（取出即删除，避免重复触发）；过期记录直接丢弃。 */
export function takePendingResumes(): PendingResume[] {
  const list = parseResumeList(getSetting(RESUME_KEY))
  // 旧版只存一条记录：升级前排队的重启也一并带出来
  const legacyRaw = getSetting(LEGACY_RESUME_KEY)
  const legacy = legacyRaw ? parseResumeList(`[${legacyRaw}]`) : []
  deleteSetting(RESUME_KEY)
  deleteSetting(LEGACY_RESUME_KEY)
  const merged = [...list]
  for (const item of legacy) {
    if (!merged.some((exists) => exists.session_id === item.session_id)) merged.push(item)
  }
  const now = Date.now()
  return merged.filter((record) => now - Number(record.created_at ?? 0) <= RESUME_TTL_MS)
}

/** 刷新续接请求的时间戳：排队可能等很久，重启真正开始时不能让记录已过期。 */
function touchPendingResumes(): void {
  const list = parseResumeList(getSetting(RESUME_KEY))
  if (!list.length) return
  const now = Date.now()
  setSetting(
    RESUME_KEY,
    JSON.stringify(list.map((item) => ({ ...item, created_at: now })))
  )
}

export interface RunningAgent {
  kind: 'chat' | 'terminal' | 'task'
  id: string
  label: string
}

/**
 * 当前正在运行的其它 Agent：其它会话的回答轮次、终端 AI、任务卡 Agent。
 * excludeSessionId 用于把发起重启的会话自己排除掉。
 */
export function listRunningAgents(options: { excludeSessionId?: string } = {}): RunningAgent[] {
  const exclude = options.excludeSessionId ?? ''
  const running: RunningAgent[] = []
  for (const turn of listActiveTurns()) {
    if (turn.sessionId === exclude) continue
    running.push({
      kind: 'chat',
      id: turn.sessionId,
      label: `July 会话 ${turn.sessionId.slice(0, 8)}`,
    })
  }
  for (const sessionId of listBusyTerminalSessions()) {
    running.push({
      kind: 'terminal',
      id: sessionId,
      label: `终端 AI ${sessionId.slice(0, 8)}`,
    })
  }
  for (const run of listActiveRuns()) {
    running.push({
      kind: 'task',
      id: String(run.id),
      label: `任务 Agent ${String(run.id).slice(0, 8)}`,
    })
  }
  return running
}

let restartTimer: NodeJS.Timeout | null = null
let deferTimer: NodeJS.Timeout | null = null

/** 是否已经排定了重启（含正在排队等其它 Agent 结束的情况）。 */
export function isRestartScheduled(): boolean {
  return Boolean(restartTimer || deferTimer)
}

/** 请求重启后端：先发 IPC 让监督进程重新 typecheck + build，再触发优雅退出。 */
export function scheduleSelfRestart(delayMs = 150): void {
  if (restartTimer) return
  if (deferTimer) {
    clearInterval(deferTimer)
    deferTimer = null
  }
  touchPendingResumes()
  restartTimer = setTimeout(() => {
    process.send?.({ type: 'restart' })
    setTimeout(() => requestShutdown('restart'), 100)
  }, delayMs)
}

/**
 * 排队等待重启：轮询到没有任何 Agent 在运行时再真正排定重启。
 * 包括发起方自己这一轮回答——必须等它把回答写完（否则落库的就是半截消息），
 * 再去重建进程。每个节拍刷新一次续接请求的时间戳；超过等待上限仍不空闲就强制重启。
 */
export function scheduleDeferredRestart(): void {
  if (restartTimer || deferTimer) return
  const startedAt = Date.now()
  let lastTouch = startedAt
  deferTimer = setInterval(() => {
    if (restartTimer) return
    const running = listRunningAgents()
    if (!running.length) {
      scheduleSelfRestart(600)
      return
    }
    const now = Date.now()
    if (now - lastTouch >= DEFER_TOUCH_MS) {
      lastTouch = now
      touchPendingResumes()
    }
    if (now - startedAt >= DEFER_MAX_WAIT_MS) {
      // 其它 Agent 迟迟不结束（例如卡在等用户审批）：到点强制重启，避免重启请求被无限拖延
      scheduleSelfRestart(600)
    }
  }, DEFER_POLL_MS)
  deferTimer.unref?.()
}
