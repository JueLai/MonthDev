/** 对话图片附件：data URL 落盘、读取路径校验与 DTO 转换。 */

import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import type { Dict } from './types.js'

const SESSION_ID_RE = /^[a-f0-9]{32}$/
const IMAGE_FILE_RE = /^[a-f0-9]{16}\.(png|jpg|webp|gif)$/

const IMAGE_TYPES: Record<string, { mime: string; ext: string }> = {
  png: { mime: 'image/png', ext: 'png' },
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  jpg: { mime: 'image/jpeg', ext: 'jpg' },
  webp: { mime: 'image/webp', ext: 'webp' },
  gif: { mime: 'image/gif', ext: 'gif' },
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

export interface ChatImageRef {
  id: string
  name: string
  mime: string
  size: number
  file: string
}

export function imageToDto(sessionId: string, raw: Dict): Dict {
  const file = String(raw.file ?? '')
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    mime: String(raw.mime ?? ''),
    size: Number(raw.size ?? 0) || 0,
    url: `/api/chat/attachments/${encodeURIComponent(sessionId)}/${encodeURIComponent(file)}`,
  }
}

export function sessionDir(sessionId: string): string {
  if (!SESSION_ID_RE.test(sessionId)) throw new HttpError(400, '会话 ID 无效')
  return path.join(settings.chatAttachmentDir, sessionId)
}

/** 把 data URL 图片保存到会话附件目录，返回入库用的引用。 */
export async function saveImages(sessionId: string, images: string[]): Promise<ChatImageRef[]> {
  const refs: ChatImageRef[] = []
  if (images.length === 0) return refs

  const dir = sessionDir(sessionId)
  await mkdir(dir, { recursive: true })
  for (const [index, dataUrl] of images.entries()) {
    const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl)
    if (!match) continue
    const type = IMAGE_TYPES[String(match[1] ?? '').toLowerCase()]
    if (!type) continue
    const data = Buffer.from(String(match[2] ?? ''), 'base64')
    if (data.length === 0) continue

    const id = randomBytes(8).toString('hex')
    const file = `${id}.${type.ext}`
    await writeFile(path.join(dir, file), data)
    refs.push({
      id,
      name: `image-${index + 1}.${type.ext}`,
      mime: type.mime,
      size: data.length,
      file,
    })
  }
  return refs
}

/** 附件读取路径，非法文件名返回 null。 */
export function attachmentPath(sessionId: string, file: string): string | null {
  if (!SESSION_ID_RE.test(sessionId) || !IMAGE_FILE_RE.test(file)) return null
  return path.join(settings.chatAttachmentDir, sessionId, file)
}

export function attachmentMime(file: string): string {
  const ext = path.extname(file).slice(1).toLowerCase()
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

export function readAttachmentDataUrl(sessionId: string, file: string, mime: string): string {
  const target = attachmentPath(sessionId, file)
  if (!target) return ''
  try {
    const data = readFileSync(target)
    return `data:${mime || attachmentMime(file)};base64,${data.toString('base64')}`
  } catch {
    return ''
  }
}
