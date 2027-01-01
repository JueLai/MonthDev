/**
 * 自举模式下的后端自重启：通知监督进程重建并拉起进程，
 * 并把「重启完成后要自动发出的续接消息」落库——重启会杀掉内存里正在跑的轮次，
 * 只有落库的数据能带着它跨过进程重启。
 *
 * 多个会话（多个 July 面板 / 终端）可能先后请求重启：
 * - 续接请求按会话分别落库，互不覆盖；重启完成后逐个续上；
 * - 重启会打断所有正在跑的 Agent（包括发起方自己那一轮），因此 restart_backend 只是一个信号：
 *   先排队，等发起方这一轮回答真正写完（消息全部输出完）才真正重启，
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
/** 给「其它 Agent」的宽限：这么久还没结束就不再等，别的项目的长任务不该拖住重启。 */
const DEFER_OTHERS_GRACE_MS = 15_000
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
 * 当前正在运行的其它 Agent：其它会话的回答轮次、终端 AI、任务 Agent。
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
/** 排队期间真正在挡重启的 Agent：供界面显示「在等谁」，也是给用户的解释。 */
let deferBlocking: RunningAgent[] = []
/** 排队阶段：等发起方本轮回答写完（queued）还是等其它 Agent 的宽限（waiting） */
let deferStage: 'queued' | 'waiting' = 'queued'
/** 让排队立刻重新算一次：轮次收尾时调用，回答一写完就排定重启，不用等下一个节拍 */
let deferTick: (() => void) | null = null

export type RestartStage = 'idle' | 'queued' | 'waiting' | 'restarting'

export interface RestartState {
  stage: RestartStage
  /** queued / waiting 阶段在阻挡重启的 Agent；其它阶段为空 */
  blocking: RunningAgent[]
}

/**
 * 重启走到哪一步了：
 * - queued：重启信号已记录，正在等发起方这一轮回答写完（界面不上锁）；
 * - waiting：等其它 Agent 的一小段宽限（界面不上锁）；
 * - restarting：真正开始重建。
 */
export function restartState(): RestartState {
  if (restartTimer) return { stage: 'restarting', blocking: [] }
  if (deferTimer) return { stage: deferStage, blocking: deferBlocking }
  return { stage: 'idle', blocking: [] }
}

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
  deferTick = null
  deferBlocking = []
  touchPendingResumes()
  restartTimer = setTimeout(() => {
    process.send?.({ type: 'restart' })
    setTimeout(() => requestShutdown('restart'), 100)
  }, delayMs)
}

export interface DeferredRestartOptions {
  /** 发起重启的会话：它自己这一轮必须写完再重启，否则落库的是半截回答 */
  selfSessionId?: string
  /** 是否给其它 Agent 宽限（默认给，最多 DEFER_OTHERS_GRACE_MS）；false 表示只等发起方自己 */
  waitForOthers?: boolean
}

/**
 * 排队等待重启。只死等两件事：
 * - 发起方自己这一轮回答（不能把刚落库的回答截成半截）；
 * - 其它 Agent 的一小段宽限（DEFER_OTHERS_GRACE_MS），超时后直接重启。
 * 别的项目、别的会话跑着长任务，不该让 MonthDev 的重启无限期挂着。
 * 每个节拍刷新一次续接请求的时间戳；发起方自己卡住（如等用户审批）超过上限也强制重启。
 */
export function scheduleDeferredRestart(options: DeferredRestartOptions = {}): void {
  if (restartTimer || deferTimer) return
  const selfSessionId = options.selfSessionId ?? ''
  const waitForOthers = options.waitForOthers ?? true
  const startedAt = Date.now()
  let lastTouch = startedAt
  const tick = (): void => {
    if (restartTimer) return
    const now = Date.now()
    const running = listRunningAgents()
    const own = selfSessionId
      ? running.filter((item) => item.kind === 'chat' && item.id === selfSessionId)
      : []
    const others = running.filter((item) => !own.includes(item))
    const othersStillWaited = waitForOthers && now - startedAt < DEFER_OTHERS_GRACE_MS
    const blocking = [...own, ...(othersStillWaited ? others : [])]
    deferBlocking = blocking
    if (!blocking.length) {
      scheduleSelfRestart(600)
      return
    }
    // 还在等发起方自己这一轮写完 → queued；只剩其它 Agent 的宽限 → waiting
    deferStage = own.length ? 'queued' : 'waiting'
    if (now - lastTouch >= DEFER_TOUCH_MS) {
      lastTouch = now
      touchPendingResumes()
    }
    if (now - startedAt >= DEFER_MAX_WAIT_MS) {
      // 发起方那一轮迟迟不结束（例如卡在等用户审批）：到点强制重启
      scheduleSelfRestart(600)
    }
  }
  deferTick = tick
  deferTimer = setInterval(tick, DEFER_POLL_MS)
  deferTimer.unref?.()
  // 先算一次，状态查询立刻就能看到是谁在挡着
  tick()
}

/**
 * 回答轮次收尾时催一下排队：重启信号等的是「本轮消息全部输出完」，
 * 收尾后立刻重算，就不用等下一个 2s 节拍才开始重启。
 */
export function kickDeferredRestart(): void {
  if (restartTimer || !deferTick) return
  deferTick()
}
