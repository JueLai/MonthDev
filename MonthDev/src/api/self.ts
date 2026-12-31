import { api } from './client'

export interface SelfStatus {
  /** 是否由自举监督进程（scripts/self-dev.mjs）启动，支持一键重启后端 */
  supervised: boolean
  project_id: string
  /** 已排定（含排队中）的后端重启：前端据此显示遮罩，直到后端重新就绪 */
  restart_pending?: boolean
  /** 重启走到哪一步：排队等 Agent 结束 / 已开始重建 */
  restart_stage?: 'idle' | 'waiting' | 'restarting'
  /** 排队时在阻挡重启的 Agent 名称（仅 waiting 阶段有值） */
  blocking?: string[]
}

export function fetchSelfStatus(): Promise<SelfStatus> {
  return api.get<SelfStatus>('/self/status')
}

export function restartSelfBackend(): Promise<{ ok: boolean; message?: string }> {
  return api.post<{ ok: boolean; message?: string }>('/self/restart', {})
}
