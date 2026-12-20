import { api } from './client'

export interface SelfStatus {
  /** 是否由自举监督进程（scripts/self-dev.mjs）启动，支持一键重启后端 */
  supervised: boolean
  project_id: string
}

export function fetchSelfStatus(): Promise<SelfStatus> {
  return api.get<SelfStatus>('/self/status')
}

export function restartSelfBackend(): Promise<{ ok: boolean; message?: string }> {
  return api.post<{ ok: boolean; message?: string }>('/self/restart', {})
}
