import { api } from './client'

export interface SelfStatus {
  /** 是否由自举监督进程（scripts/self-dev.mjs）启动，支持一键重启后端 */
  supervised: boolean
  project_id: string
  /** 重启流程已启动（含还在等本轮回答写完）：排定后前端保持轮询，直到后端重新就绪 */
  restart_pending?: boolean
  /** 重启走到哪一步：等本轮回答写完 / 等其它 Agent 宽限 / 已开始重建 */
  restart_stage?: 'idle' | 'queued' | 'waiting' | 'restarting'
  /** 排队时在阻挡重启的 Agent 名称（仅 queued / waiting 阶段有值） */
  blocking?: string[]
}

export function fetchSelfStatus(): Promise<SelfStatus> {
  return api.get<SelfStatus>('/self/status')
}

export function restartSelfBackend(): Promise<{ ok: boolean; message?: string }> {
  return api.post<{ ok: boolean; message?: string }>('/self/restart', {})
}
