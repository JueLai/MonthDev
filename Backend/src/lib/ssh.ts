import { existsSync } from 'node:fs'
import path from 'node:path'

import { settings } from '../config.js'
import { HttpError } from './errors.js'

/** 优先使用 git 自带的 ssh，其次系统 OpenSSH（与 Python 侧查找顺序一致）。 */
export function sshExecutable(): string {
  const configured = path.isAbsolute(settings.gitExecutable) ? settings.gitExecutable : ''
  const candidates: string[] = []

  if (configured) {
    candidates.push(path.join(path.dirname(configured), '..', 'usr', 'bin', 'ssh.exe'))
  }
  candidates.push(path.join(process.env.WINDIR ?? 'C:/Windows', 'System32', 'OpenSSH', 'ssh.exe'))

  for (const candidate of candidates) {
    if (existsSync(candidate)) return path.resolve(candidate)
  }
  throw new HttpError(500, '未找到 ssh 可执行文件')
}

export function sshKeygenExecutable(): string {
  const configured = path.isAbsolute(settings.gitExecutable) ? settings.gitExecutable : ''
  const candidates = [
    path.join(process.env.WINDIR ?? 'C:/Windows', 'System32', 'OpenSSH', 'ssh-keygen.exe'),
  ]
  if (configured) {
    candidates.push(path.join(path.dirname(configured), '..', 'usr', 'bin', 'ssh-keygen.exe'))
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return path.resolve(candidate)
  }
  throw new HttpError(500, '未找到 ssh-keygen 可执行文件')
}
