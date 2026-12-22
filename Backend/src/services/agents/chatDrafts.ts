/**
 * 代码页 AI 对话的输入框草稿：按 项目 + 会话（未落库的新对话用 new）各存一份。
 * 文本、@ 引用、技能与图片一起保存，刷新页面或切换会话后恢复；图片按内容哈希落盘去重。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { and, eq } from 'drizzle-orm'

import { settings } from '../../config.js'
import { db } from '../../db/client.js'
import { aiChatDrafts, projects } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import type { Dict } from './types.js'
import { normalizeChatScope } from './scopes.js'

type DraftRow = typeof aiChatDrafts.$inferSelect

/** 未落库的新对话使用的固定草稿键 */
const NEW_DRAFT_KEY = 'new'
/** 文档页未落库新对话的草稿键：与代码页分开存 */
const DOCS_NEW_DRAFT_KEY = 'new-docs'
/** 接口测试页未落库新对话的草稿键 */
const APITEST_NEW_DRAFT_KEY = 'new-apitest'
const ID_RE = /^[a-f0-9]{32}$/
const IMAGE_FILE_RE = /^[a-f0-9]{32}\.(png|jpg|webp|gif)$/

const MAX_CONTENT = 200_000
const MAX_REFERENCES = 20
const MAX_REFERENCE_CONTENT = 20_000
const MAX_IMAGES = 6
const MAX_IMAGE_CHARS = 8_000_000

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

interface DraftImageRef {
  /** 落盘文件名（内容哈希 + 扩展名），同一张图在多份草稿里复用同一个文件 */
  file: string
  mime: string
  size: number
}

export interface ChatDraftDto {
  content: string
  references: Dict[]
  skill: Dict | null
  /** data URL 列表，与输入框里的附件结构一致，前端可直接展示与发送 */
  images: string[]
  updated_at: string
}

export interface SaveDraftInput {
  session_id?: string
  /** 草稿归属：code = 代码页，docs = 文档页，apitest = 接口测试页（只影响未落库新对话的存储槽位） */
  scope?: string
  content?: string
  references?: unknown
  skill?: unknown
  /** 不传表示图片没变，保留原有附件；传数组则整体覆盖 */
  images?: string[]
}

function ensureProject(projectId: string): void {
  const row = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .get()
  if (!row) throw new HttpError(404, '项目不存在')
}

/** 会话 ID → 草稿键：空串归到 new（文档页为 new-docs），非法 ID 直接拒绝。 */
export function normalizeDraftKey(sessionId: string, scope = 'code'): string {
  const value = String(sessionId ?? '').trim()
  if (!value) {
    if (scope === 'docs') return DOCS_NEW_DRAFT_KEY
    if (scope === 'apitest') return APITEST_NEW_DRAFT_KEY
    return NEW_DRAFT_KEY
  }
  if (!ID_RE.test(value)) throw new HttpError(400, '会话 ID 无效')
  return value
}

/** 草稿图片目录：data/chat-attachments/drafts/<projectId> */
export function draftImageDir(projectId: string): string {
  if (!ID_RE.test(projectId)) throw new HttpError(400, '项目 ID 无效')
  return path.join(settings.chatAttachmentDir, 'drafts', projectId)
}

function normalizeReferences(raw: unknown): Dict[] {
  if (!Array.isArray(raw)) return []
  const result: Dict[] = []
  for (const item of raw.slice(0, MAX_REFERENCES)) {
    if (!item || typeof item !== 'object') continue
    const ref = item as Dict
    const type = ref.type === 'selection' ? 'selection' : ref.type === 'file' ? 'file' : ''
    const target = String(ref.path ?? '').trim().slice(0, 500)
    if (!type || !target) continue
    const entry: Dict = { type, path: target }
    if (typeof ref.start_line === 'number') entry.start_line = Math.max(1, Math.trunc(ref.start_line))
    if (typeof ref.end_line === 'number') entry.end_line = Math.max(1, Math.trunc(ref.end_line))
    if (typeof ref.content === 'string' && ref.content) {
      entry.content = ref.content.slice(0, MAX_REFERENCE_CONTENT)
    }
    result.push(entry)
  }
  return result
}

function normalizeSkill(raw: unknown): Dict | null {
  if (!raw || typeof raw !== 'object') return null
  const skill = raw as Dict
  const id = String(skill.id ?? '').trim().slice(0, 200)
  const name = String(skill.name ?? '').trim().slice(0, 200)
  if (!id || !name) return null
  const entry: Dict = { id, name }
  const slash = String(skill.slash ?? '').trim().slice(0, 100)
  if (slash) entry.slash = slash
  const activeFile = String(skill.active_file ?? '').trim().slice(0, 500)
  if (activeFile) entry.active_file = activeFile
  return entry
}

function parseRefs(raw: string): DraftImageRef[] {
  try {
    const list: unknown = JSON.parse(raw || '[]')
    if (!Array.isArray(list)) return []
    return list
      .map((item) => {
        const value = (item ?? {}) as Dict
        const file = String(value.file ?? '')
        if (!IMAGE_FILE_RE.test(file)) return null
        const ref: DraftImageRef = {
          file,
          mime: String(value.mime ?? '') || MIME_BY_EXT[path.extname(file).slice(1)] || 'image/png',
          size: Number(value.size ?? 0) || 0,
        }
        return ref
      })
      .filter((item): item is DraftImageRef => item !== null)
  } catch {
    return []
  }
}

function parseSkill(raw: string): Dict | null {
  if (!raw) return null
  try {
    return normalizeSkill(JSON.parse(raw))
  } catch {
    return null
  }
}

function readImageDataUrl(dir: string, ref: DraftImageRef): string {
  try {
    const data = readFileSync(path.join(dir, ref.file))
    return `data:${ref.mime};base64,${data.toString('base64')}`
  } catch {
    return ''
  }
}

function toDto(projectId: string, row: DraftRow | null): ChatDraftDto {
  if (!row) return { content: '', references: [], skill: null, images: [], updated_at: '' }
  const dir = draftImageDir(projectId)
  const images: string[] = []
  for (const ref of parseRefs(row.imagesJson)) {
    const url = readImageDataUrl(dir, ref)
    if (url) images.push(url)
  }
  let references: Dict[] = []
  try {
    const parsed: unknown = JSON.parse(row.referencesJson || '[]')
    references = normalizeReferences(parsed)
  } catch {
    references = []
  }
  return {
    content: row.content,
    references,
    skill: parseSkill(row.skillJson),
    images,
    updated_at: row.updatedAt,
  }
}

/** 把一张 data URL 图片落盘（按内容哈希去重），返回入库引用；非法图片返回 null。 */
function saveImage(projectId: string, dataUrl: string): DraftImageRef | null {
  const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl)
  if (!match || dataUrl.length > MAX_IMAGE_CHARS) return null
  const type = IMAGE_TYPES[String(match[1] ?? '').toLowerCase()]
  if (!type) return null
  const data = Buffer.from(String(match[2] ?? ''), 'base64')
  if (data.length === 0) return null

  const file = `${createHash('sha1').update(data).digest('hex').slice(0, 32)}.${type.ext}`
  const dir = draftImageDir(projectId)
  mkdirSync(dir, { recursive: true })
  const target = path.join(dir, file)
  // 同一张图重复保存时不再写盘
  if (!existsSync(target)) writeFileSync(target, data)
  return { file, mime: type.mime, size: data.length }
}

/** 删除项目草稿目录里不再被任何草稿引用的图片文件。 */
function pruneImages(projectId: string): void {
  const dir = draftImageDir(projectId)
  let files: string[]
  try {
    files = readdirSync(dir)
  } catch {
    return
  }
  if (!files.length) return

  const rows = db
    .select({ imagesJson: aiChatDrafts.imagesJson })
    .from(aiChatDrafts)
    .where(eq(aiChatDrafts.projectId, projectId))
    .all()
  const used = new Set<string>()
  for (const row of rows) {
    for (const ref of parseRefs(row.imagesJson)) used.add(ref.file)
  }
  for (const file of files) {
    if (used.has(file)) continue
    rmSync(path.join(dir, file), { force: true })
  }
  if (used.size === 0) rmSync(dir, { recursive: true, force: true })
}

function isEmptyDraft(dto: {
  content: string
  references: Dict[]
  skill: Dict | null
  images: unknown[]
}): boolean {
  return !dto.content.trim() && dto.references.length === 0 && !dto.skill && dto.images.length === 0
}

/** 读取某个会话的草稿；没有记录时返回空草稿。 */
export function getDraft(projectId: string, sessionId = '', scope = 'code'): ChatDraftDto {
  ensureProject(projectId)
  const key = normalizeDraftKey(sessionId, scope)
  const row = db
    .select()
    .from(aiChatDrafts)
    .where(and(eq(aiChatDrafts.projectId, projectId), eq(aiChatDrafts.draftKey, key)))
    .get()
  return toDto(projectId, row ?? null)
}

/** 保存草稿；内容、引用、技能与图片都为空时等价于清空。 */
export function saveDraft(projectId: string, input: SaveDraftInput): ChatDraftDto {
  ensureProject(projectId)
  const key = normalizeDraftKey(input.session_id ?? '', normalizeChatScope(input.scope))
  const content = String(input.content ?? '').slice(0, MAX_CONTENT)
  const references = normalizeReferences(input.references)
  const skill = normalizeSkill(input.skill)

  const existing = db
    .select()
    .from(aiChatDrafts)
    .where(and(eq(aiChatDrafts.projectId, projectId), eq(aiChatDrafts.draftKey, key)))
    .get()

  // images 未传表示沿用现有附件（避免每次敲键盘都重传图片）
  let refs: DraftImageRef[]
  if (Array.isArray(input.images)) {
    refs = []
    for (const dataUrl of input.images.slice(0, MAX_IMAGES)) {
      if (typeof dataUrl !== 'string' || !dataUrl) continue
      const ref = saveImage(projectId, dataUrl)
      if (ref && !refs.some((item) => item.file === ref.file)) refs.push(ref)
    }
  } else {
    refs = existing ? parseRefs(existing.imagesJson) : []
  }

  if (isEmptyDraft({ content, references, skill, images: refs })) {
    // key 已经规范化过（可能是内部键 new），不能再走 clearDraft 的会话 ID 校验
    removeDraftRow(projectId, key)
    return { content: '', references: [], skill: null, images: [], updated_at: '' }
  }

  const row: DraftRow = {
    projectId,
    draftKey: key,
    content,
    referencesJson: JSON.stringify(references),
    skillJson: skill ? JSON.stringify(skill) : '',
    imagesJson: JSON.stringify(refs),
    updatedAt: new Date().toISOString(),
  }
  db.insert(aiChatDrafts)
    .values(row)
    .onConflictDoUpdate({
      target: [aiChatDrafts.projectId, aiChatDrafts.draftKey],
      set: {
        content: row.content,
        referencesJson: row.referencesJson,
        skillJson: row.skillJson,
        imagesJson: row.imagesJson,
        updatedAt: row.updatedAt,
      },
    })
    .run()
  pruneImages(projectId)
  return toDto(projectId, row)
}

/** 按已规范化的草稿键删行并回收图片（内部用，跳过会话 ID 校验）。 */
function removeDraftRow(projectId: string, key: string): void {
  db.delete(aiChatDrafts)
    .where(and(eq(aiChatDrafts.projectId, projectId), eq(aiChatDrafts.draftKey, key)))
    .run()
  pruneImages(projectId)
}

/** 清空某个会话的草稿（含图片文件）。 */
export function clearDraft(projectId: string, sessionId = '', scope = 'code'): void {
  removeDraftRow(projectId, normalizeDraftKey(sessionId, scope))
}

/** 会话被删除时清掉它的草稿。 */
export function clearSessionDraft(sessionId: string): void {
  const key = String(sessionId ?? '').trim()
  if (!ID_RE.test(key)) return
  const rows = db
    .select({ projectId: aiChatDrafts.projectId })
    .from(aiChatDrafts)
    .where(eq(aiChatDrafts.draftKey, key))
    .all()
  if (!rows.length) return
  db.delete(aiChatDrafts).where(eq(aiChatDrafts.draftKey, key)).run()
  for (const row of rows) pruneImages(row.projectId)
}

/** 项目被删除时清掉整个草稿图片目录（数据库行由外键级联删除）。 */
export function removeProjectDraftImages(projectId: string): void {
  if (!ID_RE.test(projectId)) return
  rmSync(draftImageDir(projectId), { recursive: true, force: true })
}
