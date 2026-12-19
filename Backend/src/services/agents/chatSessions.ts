/** 代码页 AI 对话的会话、消息与图片附件持久化。 */

import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import { and, asc, desc, eq, gte, lt, max, ne, or } from 'drizzle-orm'

import { settings } from '../../config.js'
import { db } from '../../db/client.js'
import { aiChatMessages, aiChatSessions, projects } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import type { Dict } from './types.js'

const MAX_HISTORY = 40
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

type SessionRow = typeof aiChatSessions.$inferSelect
type MessageRow = typeof aiChatMessages.$inferSelect

export interface ChatImageRef {
  id: string
  name: string
  mime: string
  size: number
  file: string
}

export interface ChatSessionDto {
  id: string
  project_id: string
  title: string
  model_id: string
  mode: string
  approval_mode: string
  tokens_in: number
  tokens_out: number
  created_at: string
  updated_at: string
}

export interface ChatMessageDto {
  id: string
  session_id: string
  seq: number
  role: string
  content: string
  images: Dict[]
  blocks: Dict[]
  status: string
  error: string
  model_id: string
  tokens_in: number
  tokens_out: number
  cache_hit_tokens: number
  cache_miss_tokens: number
  context_tokens: number
  created_at: string
  updated_at: string
}

export interface ChatSessionDetail extends ChatSessionDto {
  messages: ChatMessageDto[]
}

export interface HistoryItem {
  role: 'user' | 'assistant'
  content: string
  images: string[]
}

function nowIso(): string {
  return new Date().toISOString()
}

function ensureProject(projectId: string): void {
  const row = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .get()
  if (!row) throw new HttpError(404, '项目不存在')
}

function findSessionRow(sessionId: string): SessionRow | null {
  const row = db.select().from(aiChatSessions).where(eq(aiChatSessions.id, sessionId)).get()
  return row ?? null
}

function sessionToDto(row: SessionRow): ChatSessionDto {
  return {
    id: row.id,
    project_id: row.projectId,
    title: row.title,
    model_id: row.modelId,
    mode: row.mode,
    approval_mode: row.approvalMode,
    tokens_in: row.tokensIn,
    tokens_out: row.tokensOut,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

function imageToDto(sessionId: string, raw: Dict): Dict {
  const file = String(raw.file ?? '')
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    mime: String(raw.mime ?? ''),
    size: Number(raw.size ?? 0) || 0,
    url: `/api/chat/attachments/${encodeURIComponent(sessionId)}/${encodeURIComponent(file)}`,
  }
}

function messageToDto(row: MessageRow): ChatMessageDto {
  const images = Array.isArray(row.images) ? row.images : []
  const blocks = Array.isArray(row.blocks) ? row.blocks : []
  return {
    id: row.id,
    session_id: row.sessionId,
    seq: row.seq,
    role: row.role,
    content: row.content,
    images: images.map((item) => imageToDto(row.sessionId, item)),
    blocks,
    status: row.status,
    error: row.error,
    model_id: row.modelId,
    tokens_in: row.tokensIn,
    tokens_out: row.tokensOut,
    cache_hit_tokens: row.cacheHitTokens,
    cache_miss_tokens: row.cacheMissTokens,
    context_tokens: row.contextTokens,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

// ------------------------------------------------------------ 图片附件

function sessionDir(sessionId: string): string {
  if (!SESSION_ID_RE.test(sessionId)) throw new HttpError(400, '会话 ID 无效')
  return path.join(settings.chatAttachmentDir, sessionId)
}

/** 把 data URL 图片保存到会话附件目录，返回入库用的引用。 */
async function saveImages(sessionId: string, images: string[]): Promise<ChatImageRef[]> {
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

function readAttachmentDataUrl(sessionId: string, file: string, mime: string): string {
  const target = attachmentPath(sessionId, file)
  if (!target) return ''
  try {
    const data = readFileSync(target)
    return `data:${mime || attachmentMime(file)};base64,${data.toString('base64')}`
  } catch {
    return ''
  }
}

// ------------------------------------------------------------ 会话

export function newSessionId(): string {
  return randomUUID().replace(/-/g, '')
}

export function autoTitle(text: string, hasImages: boolean): string {
  const title = text.trim().replace(/\s+/g, ' ').slice(0, 30)
  if (title) return title
  return hasImages ? '图片对话' : '新对话'
}

export interface CreateSessionInput {
  title?: string
  model_id?: string
  mode?: string
  approval_mode?: string
}

export function createSession(
  projectId: string,
  input: CreateSessionInput = {}
): ChatSessionDto {
  ensureProject(projectId)
  const timestamp = nowIso()
  const row: SessionRow = {
    id: newSessionId(),
    projectId,
    title: String(input.title ?? '').trim().slice(0, 120),
    modelId: String(input.model_id ?? ''),
    mode: input.mode === 'chat' ? 'chat' : 'agent',
    approvalMode: input.approval_mode === 'auto' ? 'auto' : 'ask',
    tokensIn: 0,
    tokensOut: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  db.insert(aiChatSessions).values(row).run()
  return sessionToDto(row)
}

export function listSessions(projectId: string): ChatSessionDto[] {
  ensureProject(projectId)
  return db
    .select()
    .from(aiChatSessions)
    .where(eq(aiChatSessions.projectId, projectId))
    .orderBy(desc(aiChatSessions.updatedAt))
    .all()
    .map(sessionToDto)
}

export function getSessionDetail(sessionId: string): ChatSessionDetail {
  const row = findSessionRow(sessionId)
  if (!row) throw new HttpError(404, '会话不存在')
  const messages = db
    .select()
    .from(aiChatMessages)
    .where(eq(aiChatMessages.sessionId, sessionId))
    .orderBy(asc(aiChatMessages.seq))
    .all()
    .map(messageToDto)
  return { ...sessionToDto(row), messages }
}

/** 校验会话存在且归属指定项目；不匹配按不存在处理。 */
export function assertSessionProject(sessionId: string, projectId: string): void {
  const row = findSessionRow(sessionId)
  if (!row || row.projectId !== projectId) throw new HttpError(404, '会话不存在')
}

export function renameSession(sessionId: string, title: string): ChatSessionDto {
  const row = findSessionRow(sessionId)
  if (!row) throw new HttpError(404, '会话不存在')
  const value = title.trim().slice(0, 120)
  if (!value) throw new HttpError(400, '会话标题不能为空')
  const updatedAt = nowIso()
  db.update(aiChatSessions)
    .set({ title: value, updatedAt })
    .where(eq(aiChatSessions.id, sessionId))
    .run()
  return sessionToDto({ ...row, title: value, updatedAt })
}

export async function deleteSession(sessionId: string): Promise<void> {
  const row = findSessionRow(sessionId)
  if (!row) throw new HttpError(404, '会话不存在')
  db.delete(aiChatSessions).where(eq(aiChatSessions.id, sessionId)).run()
  await rm(sessionDir(sessionId), { recursive: true, force: true })
}

// ------------------------------------------------------------ 消息

export interface PrepareTurnInput {
  sessionId: string
  projectId: string
  message: string
  images: string[]
  modelId: string
  mode: string
  approvalMode: string
}

export interface TurnHandle {
  sessionId: string
  assistantMessageId: string
  /** 会话新建或标题为空时，需要由 AI 生成默认标题。 */
  needsTitle: boolean
}

/** 只在会话标题仍为自动占位值时写入 AI 生成的标题，避免覆盖用户手动重命名。 */
export function applyGeneratedTitle(
  sessionId: string,
  fallbackTitle: string,
  title: string
): boolean {
  const value = title.trim().slice(0, 120)
  if (!value) return false
  const result = db
    .update(aiChatSessions)
    .set({ title: value })
    .where(
      and(
        eq(aiChatSessions.id, sessionId),
        or(eq(aiChatSessions.title, ''), eq(aiChatSessions.title, fallbackTitle))
      )
    )
    .run()
  return Number(result.changes ?? 0) > 0
}

/** 发送时落库：确保会话存在，写入用户消息与助手占位消息。 */
export async function prepareTurn(input: PrepareTurnInput): Promise<TurnHandle> {
  ensureProject(input.projectId)
  const existing = findSessionRow(input.sessionId)
  if (existing && existing.projectId !== input.projectId) {
    throw new HttpError(404, '会话不存在')
  }

  const refs = await saveImages(input.sessionId, input.images)
  const timestamp = nowIso()
  const assistantId = newSessionId()
  let needsTitle = false

  db.transaction((tx) => {
    const current = tx
      .select()
      .from(aiChatSessions)
      .where(eq(aiChatSessions.id, input.sessionId))
      .get()

    needsTitle = !current || !current.title
    if (!current) {
      tx.insert(aiChatSessions)
        .values({
          id: input.sessionId,
          projectId: input.projectId,
          title: autoTitle(input.message, refs.length > 0),
          modelId: input.modelId,
          mode: input.mode,
          approvalMode: input.approvalMode,
          tokensIn: 0,
          tokensOut: 0,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run()
    } else {
      const patch: Partial<SessionRow> = {
        modelId: input.modelId,
        mode: input.mode,
        approvalMode: input.approvalMode,
        updatedAt: timestamp,
      }
      if (!current.title) patch.title = autoTitle(input.message, refs.length > 0)
      tx.update(aiChatSessions).set(patch).where(eq(aiChatSessions.id, input.sessionId)).run()
    }

    const last = tx
      .select({ value: max(aiChatMessages.seq) })
      .from(aiChatMessages)
      .where(eq(aiChatMessages.sessionId, input.sessionId))
      .get()
    const userSeq = Number(last?.value ?? 0) + 1

    tx.insert(aiChatMessages)
      .values({
        id: newSessionId(),
        sessionId: input.sessionId,
        seq: userSeq,
        role: 'user',
        content: input.message,
        images: refs as unknown as Dict[],
        blocks: [],
        status: 'done',
        error: '',
        modelId: input.modelId,
        tokensIn: 0,
        tokensOut: 0,
        cacheHitTokens: 0,
        cacheMissTokens: 0,
        contextTokens: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run()

    tx.insert(aiChatMessages)
      .values({
        id: assistantId,
        sessionId: input.sessionId,
        seq: userSeq + 1,
        role: 'assistant',
        content: '',
        images: [],
        blocks: [],
        status: 'streaming',
        error: '',
        modelId: input.modelId,
        tokensIn: 0,
        tokensOut: 0,
        cacheHitTokens: 0,
        cacheMissTokens: 0,
        contextTokens: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run()
  })

  return { sessionId: input.sessionId, assistantMessageId: assistantId, needsTitle }
}

export interface AssistantPatch {
  blocks: Dict[]
  status?: string
  error?: string
}

/** 流式过程中的中间落库。 */
export function updateAssistant(messageId: string, patch: AssistantPatch): void {
  const row: Partial<MessageRow> = {
    blocks: patch.blocks as unknown as Dict[],
    updatedAt: nowIso(),
  }
  if (patch.status !== undefined) row.status = patch.status
  if (patch.error !== undefined) row.error = patch.error
  db.update(aiChatMessages).set(row).where(eq(aiChatMessages.id, messageId)).run()
}

export interface FinishTurnInput {
  sessionId: string
  messageId: string
  blocks: Dict[]
  content: string
  status: string
  error: string
  tokensIn: number
  tokensOut: number
  cacheHitTokens: number
  cacheMissTokens: number
  contextTokens: number
  modelId: string
}

/** 一轮对话结束时写入最终消息并累计会话用量。 */
export function finishTurn(input: FinishTurnInput): void {
  const timestamp = nowIso()
  db.transaction((tx) => {
    tx.update(aiChatMessages)
      .set({
        blocks: input.blocks as unknown as Dict[],
        content: input.content,
        status: input.status,
        error: input.error,
        tokensIn: input.tokensIn,
        tokensOut: input.tokensOut,
        cacheHitTokens: input.cacheHitTokens,
        cacheMissTokens: input.cacheMissTokens,
        contextTokens: input.contextTokens,
        modelId: input.modelId,
        updatedAt: timestamp,
      })
      .where(eq(aiChatMessages.id, input.messageId))
      .run()

    const current = tx
      .select({ tokensIn: aiChatSessions.tokensIn, tokensOut: aiChatSessions.tokensOut })
      .from(aiChatSessions)
      .where(eq(aiChatSessions.id, input.sessionId))
      .get()

    tx.update(aiChatSessions)
      .set({
        tokensIn: Number(current?.tokensIn ?? 0) + input.tokensIn,
        tokensOut: Number(current?.tokensOut ?? 0) + input.tokensOut,
        modelId: input.modelId,
        updatedAt: timestamp,
      })
      .where(eq(aiChatSessions.id, input.sessionId))
      .run()
  })
}

/** 读取会话历史（不含本轮），用户图片按需从磁盘读回 data URL。 */
export function loadHistory(sessionId: string, limit = MAX_HISTORY): HistoryItem[] {
  if (!findSessionRow(sessionId)) return []
  const rows = db
    .select()
    .from(aiChatMessages)
    .where(
      and(eq(aiChatMessages.sessionId, sessionId), ne(aiChatMessages.status, 'streaming'))
    )
    .orderBy(desc(aiChatMessages.seq))
    .limit(limit)
    .all()

  const items: HistoryItem[] = []
  for (const row of rows.reverse()) {
    if (row.role !== 'user' && row.role !== 'assistant') continue
    const content = row.content.trim()
    if (!content) continue

    const images: string[] = []
    if (row.role === 'user' && Array.isArray(row.images)) {
      for (const raw of row.images) {
        const ref = raw as unknown as ChatImageRef
        const dataUrl = readAttachmentDataUrl(row.sessionId, String(ref.file ?? ''), String(ref.mime ?? ''))
        if (dataUrl) images.push(dataUrl)
      }
    }
    items.push({ role: row.role, content, images })
  }
  return items
}

/** 从指定消息处分叉出新会话，复制该消息及之前的完整对话记录与图片附件。 */
export function forkSession(sessionId: string, messageId = ''): ChatSessionDto {
  const source = findSessionRow(sessionId)
  if (!source) throw new HttpError(404, '会话不存在')

  const sourceMessages = db
    .select()
    .from(aiChatMessages)
    .where(eq(aiChatMessages.sessionId, sessionId))
    .orderBy(asc(aiChatMessages.seq))
    .all()

  let cutoff = Number.POSITIVE_INFINITY
  if (messageId) {
    const target = sourceMessages.find((item) => item.id === messageId)
    if (!target) throw new HttpError(404, '消息不存在')
    cutoff = target.seq
  }
  const copied = sourceMessages.filter((item) => item.seq <= cutoff)

  const newId = newSessionId()
  const timestamp = nowIso()
  let tokensIn = 0
  let tokensOut = 0
  let needsDir = false
  for (const row of copied) {
    if (row.role === 'assistant') {
      tokensIn += row.tokensIn
      tokensOut += row.tokensOut
    }
    if (Array.isArray(row.images) && row.images.length > 0) needsDir = true
  }
  if (needsDir) mkdirSync(path.join(settings.chatAttachmentDir, newId), { recursive: true })

  // 分叉标题在前缀序号上递增，如 (1)标题、(2)标题
  const sourceTitle = source.title || '未命名对话'
  const prefix = /^[（(](\d+)[）)]\s*(.*)$/.exec(sourceTitle)
  const nextIndex = prefix ? Number(prefix[1]) + 1 : 1
  const baseTitle = (prefix ? prefix[2] : sourceTitle) || '未命名对话'
  const sessionTitle = `(${nextIndex})${baseTitle}`.slice(0, 120)
  const nextSession: SessionRow = {
    id: newId,
    projectId: source.projectId,
    title: sessionTitle,
    modelId: source.modelId,
    mode: source.mode,
    approvalMode: source.approvalMode,
    tokensIn,
    tokensOut,
    createdAt: timestamp,
    updatedAt: timestamp,
  }

  db.transaction((tx) => {
    tx.insert(aiChatSessions).values(nextSession).run()

    for (const row of copied) {
      const images = Array.isArray(row.images) ? row.images : []
      for (const raw of images) {
        const ref = raw as unknown as ChatImageRef
        const file = String(ref.file ?? '')
        if (!file) continue
        const from = path.join(settings.chatAttachmentDir, sessionId, file)
        const to = path.join(settings.chatAttachmentDir, newId, file)
        if (existsSync(from)) copyFileSync(from, to)
      }
      tx.insert(aiChatMessages)
        .values({
          id: newSessionId(),
          sessionId: newId,
          seq: row.seq,
          role: row.role,
          content: row.content,
          images: row.images as unknown as Dict[],
          blocks: row.blocks as unknown as Dict[],
          status: row.status === 'streaming' ? 'stopped' : row.status,
          error: row.error,
          modelId: row.modelId,
          tokensIn: row.tokensIn,
          tokensOut: row.tokensOut,
          cacheHitTokens: row.cacheHitTokens,
          cacheMissTokens: row.cacheMissTokens,
          contextTokens: row.contextTokens,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })
        .run()
    }
  })

  return sessionToDto(nextSession)
}

export interface RetryTarget {
  message: string
  images: string[]
}

/** 重试某轮回答：截断该轮用户消息及其后的所有记录，返回原提问内容与图片。 */
export function prepareRetry(sessionId: string, assistantMessageId: string): RetryTarget {
  const row = db
    .select()
    .from(aiChatMessages)
    .where(and(eq(aiChatMessages.id, assistantMessageId), eq(aiChatMessages.sessionId, sessionId)))
    .get()
  if (!row || row.role !== 'assistant') throw new HttpError(404, '消息不存在')

  const userRow = db
    .select()
    .from(aiChatMessages)
    .where(
      and(
        eq(aiChatMessages.sessionId, sessionId),
        eq(aiChatMessages.role, 'user'),
        lt(aiChatMessages.seq, row.seq)
      )
    )
    .orderBy(desc(aiChatMessages.seq))
    .limit(1)
    .get()
  if (!userRow) throw new HttpError(400, '找不到对应的用户提问')

  const images: string[] = []
  if (Array.isArray(userRow.images)) {
    for (const raw of userRow.images) {
      const ref = raw as unknown as ChatImageRef
      const dataUrl = readAttachmentDataUrl(sessionId, String(ref.file ?? ''), String(ref.mime ?? ''))
      if (dataUrl) images.push(dataUrl)
    }
  }

  db.delete(aiChatMessages)
    .where(
      and(eq(aiChatMessages.sessionId, sessionId), gte(aiChatMessages.seq, userRow.seq))
    )
    .run()

  return { message: userRow.content, images }
}

/** 服务重启时把遗留的 streaming 消息收尾为 stopped。 */
export function interruptStreamingMessages(): number {
  const timestamp = nowIso()
  const result = db
    .update(aiChatMessages)
    .set({ status: 'stopped', error: '服务重启，对话已中断', updatedAt: timestamp })
    .where(eq(aiChatMessages.status, 'streaming'))
    .run()
  return Number(result.changes ?? 0)
}
