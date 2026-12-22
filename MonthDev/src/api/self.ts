import { api } from './client'

export interface SelfStatus {
  /** 是否由自举监督进程（scripts/self-dev.mjs）启动，支持一键重启后端 */
  supervised: boolean
  project_id: string
  /** 已排定（含排队中）的后端重启：前端据此显示遮罩，直到后端重新就绪 */
  restart_pending?: boolean
}

export function fetchSelfStatus(): Promise<SelfStatus> {
  return api.get<SelfStatus>('/self/status')
}

export function restartSelfBackend(): Promise<{ ok: boolean; message?: string }> {
  return api.post<{ ok: boolean; message?: string }>('/self/restart', {})
}
