import { api } from './client'

export type SshAuthType = 'agent' | 'key' | 'password'

export interface SshHost {
  id: string
  name: string
  host: string
  port: number
  username: string
  auth_type: SshAuthType
  key_path: string
  has_password: boolean
  remote_dir: string
  created_at: string
  updated_at: string
}

export interface SshHostInput {
  name?: string
  host: string
  port?: number
  username?: string
  auth_type?: SshAuthType
  key_path?: string
  password?: string
  host_id?: string
  remote_dir?: string
}

export function listSshHosts(): Promise<SshHost[]> {
  return api.get<SshHost[]>('/ssh/hosts')
}

export function createSshHost(input: SshHostInput): Promise<SshHost> {
  return api.post<SshHost>('/ssh/hosts', input)
}

export function updateSshHost(id: string, input: SshHostInput): Promise<SshHost> {
  return api.put<SshHost>(`/ssh/hosts/${id}`, input)
}

export function deleteSshHost(id: string): Promise<void> {
  return api.delete<void>(`/ssh/hosts/${id}`)
}
