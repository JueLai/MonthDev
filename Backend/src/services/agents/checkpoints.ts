/**
 * 代码页 AI 对话的文件检查点。
 *
 * 每个用户轮次在第一次修改某个文件前备份原始内容，回退时按轮次从新到旧恢复，
 * 最终得到最早一轮修改前的文件状态。仅跟踪文件编辑工具，终端命令改动不纳入检查点。
 */

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'

interface CheckpointEntry {
  existed: boolean
  backup?: string
}

interface CheckpointManifest {
  files: Record<string, CheckpointEntry>
}

export interface RestoreCheckpointResult {
  files: string[]
  failed: Array<{ path: string; error: string }>
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/

function checkpointsRoot(): string {
  return path.join(settings.dataDir, 'chat-checkpoints')
}

function safeId(value: string): string | null {
  return SAFE_ID.test(value) ? value : null
}

function sessionDir(sessionId: string): string | null {
  const session = safeId(sessionId)
  return session ? path.join(checkpointsRoot(), session) : null
}

function turnDir(sessionId: string, messageId: string): string | null {
  const session = sessionDir(sessionId)
  const message = safeId(messageId)
  return session && message ? path.join(session, message) : null
}

function manifestPath(dir: string): string {
  return path.join(dir, 'manifest.json')
}

function readManifest(dir: string): CheckpointManifest {
  try {
    const raw = JSON.parse(readFileSync(manifestPath(dir), 'utf8')) as CheckpointManifest
    if (raw && raw.files && typeof raw.files === 'object') return { files: raw.files }
  } catch {
    // 没有检查点或文件损坏时按空清单处理
  }
  return { files: {} }
}

function writeManifest(dir: string, manifest: CheckpointManifest): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(manifestPath(dir), JSON.stringify(manifest, null, 2), 'utf8')
}

function relativeKey(root: string, target: string): string | null {
  const base = path.resolve(root)
  const resolved = path.resolve(target)
  if (resolved === base || !resolved.startsWith(base + path.sep)) return null
  return resolved.slice(base.length + 1).replace(/\\/g, '/')
}

/** 在工具第一次修改文件前备份原始内容；同一轮内同一文件只备份一次。 */
export function backupFile(input: {
  sessionId: string
  messageId: string
  root: string
  target: string
}): void {
  const dir = turnDir(input.sessionId, input.messageId)
  if (!dir) return
  const key = relativeKey(input.root, input.target)
  if (!key) return

  const manifest = readManifest(dir)
  if (manifest.files[key]) return

  const info = statSync(input.target, { throwIfNoEntry: false })
  if (info?.isFile()) {
    const backup = String(Object.keys(manifest.files).length)
    const filesDir = path.join(dir, 'files')
    mkdirSync(filesDir, { recursive: true })
    copyFileSync(input.target, path.join(filesDir, backup))
    manifest.files[key] = { existed: true, backup }
  } else {
    manifest.files[key] = { existed: false }
  }
  writeManifest(dir, manifest)
}

/** 列出多个轮次检查点涉及的文件。 */
export function listTurnCheckpointFiles(sessionId: string, messageIds: string[]): string[] {
  const files = new Set<string>()
  for (const messageId of messageIds) {
    const dir = turnDir(sessionId, messageId)
    if (!dir || !existsSync(manifestPath(dir))) continue
    for (const key of Object.keys(readManifest(dir).files)) files.add(key)
  }
  return [...files].sort()
}

/** 按从新到旧的轮次顺序恢复文件；被删除的文件若原本不存在则重新删除。 */
export function restoreTurnCheckpoints(
  root: string,
  sessionId: string,
  messageIds: string[]
): RestoreCheckpointResult {
  const base = path.resolve(root)
  const restored = new Set<string>()
  const failed: Array<{ path: string; error: string }> = []

  for (const messageId of messageIds) {
    const dir = turnDir(sessionId, messageId)
    if (!dir || !existsSync(manifestPath(dir))) continue
    const manifest = readManifest(dir)
    for (const [key, entry] of Object.entries(manifest.files)) {
      const target = path.resolve(base, key)
      if (target === base || !target.startsWith(base + path.sep)) {
        failed.push({ path: key, error: '路径越界' })
        continue
      }
      try {
        if (entry.existed) {
          const backup = path.join(dir, 'files', String(entry.backup ?? ''))
          if (!existsSync(backup)) {
            failed.push({ path: key, error: '备份文件不存在' })
            continue
          }
          mkdirSync(path.dirname(target), { recursive: true })
          copyFileSync(backup, target)
        } else if (existsSync(target)) {
          // Windows 中文路径下 rmSync 可能静默失效，单文件删除使用 unlinkSync
          unlinkSync(target)
        }
        restored.add(key)
      } catch (error) {
        failed.push({ path: key, error: (error as Error).message })
      }
    }
  }

  return { files: [...restored].sort(), failed }
}

export function removeTurnCheckpoints(sessionId: string, messageIds: string[]): void {
  for (const messageId of messageIds) {
    const dir = turnDir(sessionId, messageId)
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
}

export function removeSessionCheckpoints(sessionId: string): void {
  const dir = sessionDir(sessionId)
  if (dir) rmSync(dir, { recursive: true, force: true })
}

/** Fork 会话时复制被保留轮次的检查点，保证分叉会话也能回退。 */
export function copyTurnCheckpoint(
  sourceSessionId: string,
  sourceMessageId: string,
  targetSessionId: string,
  targetMessageId: string
): void {
  const from = turnDir(sourceSessionId, sourceMessageId)
  const to = turnDir(targetSessionId, targetMessageId)
  if (!from || !to || !existsSync(from)) return
  mkdirSync(path.dirname(to), { recursive: true })
  cpSync(from, to, { recursive: true })
}
