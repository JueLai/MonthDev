/**
 * 自举模式下的后端自重启：通知监督进程重建并拉起进程，
 * 并把「重启完成后要自动发出的续接消息」落库——重启会杀掉内存里正在跑的轮次，
 * 只有落库的数据能带着它跨过进程重启。
 */

import { requestShutdown } from '../lib/lifecycle.js'
import { deleteSetting, getSetting, setSetting } from './settings/store.js'

/** 续接请求在 app_settings 中的键。 */
const RESUME_KEY = 'self.restart_resume'
/** 续接请求的有效期：超过这个时间的记录视为陈旧残留，直接丢弃。 */
const RESUME_TTL_MS = 10 * 60_000

/** 只有经 scripts/self-dev.mjs 监督启动时，才允许后端自请重启。 */
export function isSupervisedSelfDev(): boolean {
  return Boolean(process.send) && process.env.MONTHDEV_SELF_DEV === '1'
}

/** 请求重启后端：先发 IPC 让监督进程重新 typecheck + build，再触发优雅退出。 */
export function scheduleSelfRestart(delayMs = 150): void {
  setTimeout(() => {
    process.send?.({ type: 'restart' })
    setTimeout(() => requestShutdown('restart'), 100)
  }, delayMs)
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

/** 记录“重启完成后自动续接”的请求：重启前的进程在退出前调用。 */
export function savePendingResume(record: Omit<PendingResume, 'created_at'>): void {
  setSetting(RESUME_KEY, JSON.stringify({ ...record, created_at: Date.now() }))
}

/** 启动时取出续接请求（取出即删除，避免重复触发）；缺失或过期返回 null。 */
export function takePendingResume(): PendingResume | null {
  const raw = getSetting(RESUME_KEY)
  if (!raw) return null
  deleteSetting(RESUME_KEY)
  try {
    const record = JSON.parse(raw) as PendingResume
    if (!record?.project_id || !record?.session_id || !record?.message) return null
    if (Date.now() - Number(record.created_at ?? 0) > RESUME_TTL_MS) return null
    return record
  } catch {
    return null
  }
}
