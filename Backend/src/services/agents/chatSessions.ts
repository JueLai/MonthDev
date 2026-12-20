/** 代码页 AI 对话的会话、消息与图片附件持久化。 */

import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import { and, asc, count, desc, eq, gt, gte, lt, max, ne, or } from 'drizzle-orm'

import { settings } from '../../config.js'
import { db } from '../../db/client.js'
import { aiChatMessages, aiChatSessions, projects } from '../../db/schema.js'
import { HttpError } from '../../lib/errors.js'
import { copyTurnCheckpoint, removeSessionCheckpoints } from './checkpoints.js'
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
  pinned: boolean
  context_summary_seq: number
  context_summary_tokens: number
  context_compressed_at: string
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
  /** 本轮输入中系统提示词（含规则/技能/摘要）的估算 token 数 */
  context_system_tokens: number
  /** 本轮输入中工具定义、工具调用与结果的估算 token 数 */
  context_tool_tokens: number
  api_duration_ms: number
  created_at: string
  updated_at: string
}

export interface ChatSessionDetail extends ChatSessionDto {
  messages: ChatMessageDto[]
}

export interface HistoryItem {
  seq: number
  role: 'user' | 'assistant'
  content: string
  images: string[]
}

/** 用户消息中主动引用的文件或代码选区。 */
export interface ChatReference {
  type: 'file' | 'selection'
  path: string
  start_line?: number
  end_line?: number
  content?: string
}

/** 本轮显式使用的技能，随用户消息落库以便历史回放与重试。 */
export interface ChatSkillRef {
  id: string
  name: string
  slash?: string
  active_file?: string
}

function collectSkill(blocks: unknown): ChatSkillRef | null {
  if (!Array.isArray(blocks)) return null
  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') continue
    const block = raw as Dict
    if (block.type !== 'skill') continue
    const id = String(block.id ?? '').trim()
    const name = String(block.name ?? '').trim()
    if (!id || !name) continue
    const skill: ChatSkillRef = { id, name }
    const slash = String(block.slash ?? '').trim()
    if (slash) skill.slash = slash
    const activeFile = String(block.active_file ?? '').trim()
    if (activeFile) skill.active_file = activeFile
    return skill
  }
  return null
}

function collectReferences(blocks: unknown): ChatReference[] {
  if (!Array.isArray(blocks)) return []
  const result: ChatReference[] = []
  for (const raw of blocks) {
    if (!raw || typeof raw !== 'object') continue
    const block = raw as Dict
    if (block.type !== 'reference' || !block.ref || typeof block.ref !== 'object') continue
    const ref = block.ref as Dict
    const type = ref.type === 'selection' ? 'selection' : ref.type === 'file' ? 'file' : ''
    const refPath = String(ref.path ?? '').trim()
    if (!type || !refPath) continue
    const item: ChatReference = { type, path: refPath }
    if (typeof ref.start_line === 'number') item.start_line = ref.start_line
    if (typeof ref.end_line === 'number') item.end_line = ref.end_line
    if (typeof ref.content === 'string' && ref.content) item.content = ref.content
    result.push(item)
  }
  return result
}

function referenceBlocks(references: ChatReference[]): Dict[] {
  return references.map((ref) => ({ type: 'reference', ref }))
}

/** 把引用上下文拼到用户消息后面，供模型理解文件路径与选区代码。 */
export function formatMessageWithReferences(message: string, references: ChatReference[]): string {
  if (references.length === 0) return message
  const lines: string[] = [message, '', '【用户引用的上下文】']
  for (const ref of references) {
    if (ref.type === 'file') {
      lines.push(`- 引用文件：${ref.path}（如需查看内容请读取该文件）`)
      continue
    }
    const start = ref.start_line ?? 0
    const end = ref.end_line ?? start
    const range = start ? `（第 ${start}-${end} 行）` : ''
    lines.push(`- 引用代码选区：${ref.path}${range}`)
    if (ref.content) {
      const ext = ref.path.includes('.') ? ref.path.split('.').pop() ?? '' : ''
      lines.push('```' + ext, ref.content, '```')
    }
  }
  lines.push('以上引用内容由用户主动提供，请结合它们理解和回答用户问题。')
  return lines.join('\n')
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
    pinned: Boolean(row.pinned),
    context_summary_seq: row.contextSummarySeq,
    context_summary_tokens: row.contextSummaryTokens,
    context_compressed_at: row.contextCompressedAt,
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
    context_system_tokens: row.contextSystemTokens,
    context_tool_tokens: row.contextToolTokens,
    api_duration_ms: row.apiDurationMs,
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
    pinned: false,
    contextSummary: '',
    contextSummarySeq: 0,
    contextSummaryTokens: 0,
    contextCompressedAt: '',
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
    .orderBy(desc(aiChatSessions.pinned), desc(aiChatSessions.updatedAt))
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

/** 设置会话置顶状态，不改变最近更新时间以免影响同组内排序。 */
export function setSessionPinned(sessionId: string, pinned: boolean): ChatSessionDto {
  const row = findSessionRow(sessionId)
  if (!row) throw new HttpError(404, '会话不存在')
  db.update(aiChatSessions)
    .set({ pinned })
    .where(eq(aiChatSessions.id, sessionId))
    .run()
  return sessionToDto({ ...row, pinned })
}

export async function deleteSession(sessionId: string): Promise<void> {
  const row = findSessionRow(sessionId)
  if (!row) throw new HttpError(404, '会话不存在')
  db.delete(aiChatSessions).where(eq(aiChatSessions.id, sessionId)).run()
  await rm(sessionDir(sessionId), { recursive: true, force: true })
  removeSessionCheckpoints(sessionId)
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
  references?: ChatReference[]
  skill?: ChatSkillRef | null
}

export interface TurnHandle {
  sessionId: string
  userMessageId: string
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
  const userId = newSessionId()
  const assistantId = newSessionId()
  let needsTitle = false

  db.transaction((tx) => {
    const current = tx
      .select()
      .from(aiChatSessions)
      .where(eq(aiChatSessions.id, input.sessionId))
      .get()

    needsTitle = !current || !current.title
    const titleHint = input.message || input.skill?.name || ''
    if (!current) {
      tx.insert(aiChatSessions)
        .values({
          id: input.sessionId,
          projectId: input.projectId,
          title: autoTitle(titleHint, refs.length > 0),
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
      if (!current.title) patch.title = autoTitle(titleHint, refs.length > 0)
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
        id: userId,
        sessionId: input.sessionId,
        seq: userSeq,
        role: 'user',
        content: input.message,
        images: refs as unknown as Dict[],
        blocks: [
          ...referenceBlocks(input.references ?? []),
          ...(input.skill ? [{ type: 'skill', ...input.skill }] : []),
        ],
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

  return {
    sessionId: input.sessionId,
    userMessageId: userId,
    assistantMessageId: assistantId,
    needsTitle,
  }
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
  contextSystemTokens: number
  contextToolTokens: number
  apiDurationMs: number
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
        contextSystemTokens: input.contextSystemTokens,
        contextToolTokens: input.contextToolTokens,
        apiDurationMs: input.apiDurationMs,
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

export function sessionExists(sessionId: string): boolean {
  return Boolean(findSessionRow(sessionId))
}

/** 会话最后一条消息的 ID，供前端判断本地视图是否落后于数据库。 */
export function lastMessageId(sessionId: string): string {
  const row = db
    .select({ id: aiChatMessages.id })
    .from(aiChatMessages)
    .where(eq(aiChatMessages.sessionId, sessionId))
    .orderBy(desc(aiChatMessages.seq))
    .limit(1)
    .get()
  return row?.id ?? ''
}

/** 读取会话摘要与所属模型，供上下文组装与压缩使用；新会话尚未落库时返回空状态。 */
export function getSessionContext(sessionId: string): {
  summary: string
  summarySeq: number
  modelId: string
} {
  const row = findSessionRow(sessionId)
  if (!row) return { summary: '', summarySeq: 0, modelId: '' }
  return {
    summary: row.contextSummary || '',
    summarySeq: row.contextSummarySeq || 0,
    modelId: row.modelId || '',
  }
}

/** 保存滚动摘要及覆盖到的消息序号，后续上下文从该序号之后读取原文。 */
export function saveSessionSummary(
  sessionId: string,
  summary: string,
  summarySeq: number,
  summaryTokens: number
): void {
  const row = findSessionRow(sessionId)
  if (!row) throw new HttpError(404, '会话不存在')
  db.update(aiChatSessions)
    .set({
      contextSummary: summary,
      contextSummarySeq: summarySeq,
      contextSummaryTokens: summaryTokens,
      contextCompressedAt: nowIso(),
    })
    .where(eq(aiChatSessions.id, sessionId))
    .run()
}

/** 读取会话历史（不含本轮），支持从摘要边界之后读取，用户图片按需从磁盘读回 data URL。 */
export function loadHistory(sessionId: string, afterSeq = 0): HistoryItem[] {
  if (!findSessionRow(sessionId)) return []
  const conditions = [
    eq(aiChatMessages.sessionId, sessionId),
    ne(aiChatMessages.status, 'streaming'),
  ]
  if (afterSeq > 0) conditions.push(gt(aiChatMessages.seq, afterSeq))
  const rows = db
    .select()
    .from(aiChatMessages)
    .where(and(...conditions))
    .orderBy(asc(aiChatMessages.seq))
    .all()

  const items: HistoryItem[] = []
  for (const row of rows) {
    if (row.role !== 'user' && row.role !== 'assistant') continue
    let content =
      row.role === 'user'
        ? formatMessageWithReferences(row.content.trim(), collectReferences(row.blocks)).trim()
        : row.content.trim()
    if (row.role === 'user') {
      const skill = collectSkill(row.blocks)
      if (skill) content = content ? `【技能：${skill.name}】\n${content}` : `【技能：${skill.name}】`
    }

    const images: string[] = []
    if (row.role === 'user' && Array.isArray(row.images)) {
      for (const raw of row.images) {
        const ref = raw as unknown as ChatImageRef
        const dataUrl = readAttachmentDataUrl(row.sessionId, String(ref.file ?? ''), String(ref.mime ?? ''))
        if (dataUrl) images.push(dataUrl)
      }
    }
    if (!content && images.length === 0) continue
    items.push({ seq: row.seq, role: row.role, content, images })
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
  const keepSummary =
    source.contextSummarySeq > 0 &&
    (cutoff === Number.POSITIVE_INFINITY || source.contextSummarySeq <= cutoff)
  const nextSession: SessionRow = {
    id: newId,
    projectId: source.projectId,
    title: sessionTitle,
    modelId: source.modelId,
    mode: source.mode,
    approvalMode: source.approvalMode,
    tokensIn,
    tokensOut,
    pinned: false,
    contextSummary: keepSummary ? source.contextSummary : '',
    contextSummarySeq: keepSummary ? source.contextSummarySeq : 0,
    contextSummaryTokens: keepSummary ? source.contextSummaryTokens : 0,
    contextCompressedAt: keepSummary ? source.contextCompressedAt : '',
    createdAt: timestamp,
    updatedAt: timestamp,
  }

  const messageIdPairs: Array<{ oldId: string; newId: string; role: string }> = []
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
      const newMessageId = newSessionId()
      messageIdPairs.push({ oldId: row.id, newId: newMessageId, role: row.role })
      tx.insert(aiChatMessages)
        .values({
          id: newMessageId,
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
          contextSystemTokens: row.contextSystemTokens,
          contextToolTokens: row.contextToolTokens,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })
        .run()
    }
  })

  for (const pair of messageIdPairs) {
    if (pair.role !== 'user') continue
    copyTurnCheckpoint(sessionId, pair.oldId, newId, pair.newId)
  }

  return sessionToDto(nextSession)
}

export interface RetryTarget {
  userSeq: number
  message: string
  images: string[]
  references: ChatReference[]
  skill: ChatSkillRef | null
}

/** 读取重试目标（不改动数据），先完成校验再截断，避免重试失败时丢失原对话。 */
export function getRetryTarget(sessionId: string, assistantMessageId: string): RetryTarget {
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

  const references = collectReferences(userRow.blocks)
  const skill = collectSkill(userRow.blocks)
  return { userSeq: userRow.seq, message: userRow.content, images, references, skill }
}

/** 截断某轮用户消息及其后的所有记录，供重试重新生成。 */
export function truncateFromUserMessage(sessionId: string, userSeq: number): void {
  db.delete(aiChatMessages)
    .where(and(eq(aiChatMessages.sessionId, sessionId), gte(aiChatMessages.seq, userSeq)))
    .run()

  // 摘要覆盖了被删除的消息时，摘要失效需要清空
  const session = findSessionRow(sessionId)
  if (session && session.contextSummarySeq >= userSeq) {
    db.update(aiChatSessions)
      .set({
        contextSummary: '',
        contextSummarySeq: 0,
        contextSummaryTokens: 0,
        contextCompressedAt: '',
      })
      .where(eq(aiChatSessions.id, sessionId))
      .run()
  }
}

/** 查询会话所属项目，供回退时定位项目工作区。 */
export function getSessionProjectId(sessionId: string): string {
  const row = findSessionRow(sessionId)
  if (!row) throw new HttpError(404, '会话不存在')
  return row.projectId
}

/** 返回指定用户消息的序号，用于重试、编辑和回退定位。 */
export function getUserMessageSeq(sessionId: string, messageId: string): number {
  const row = db
    .select({ seq: aiChatMessages.seq, role: aiChatMessages.role })
    .from(aiChatMessages)
    .where(and(eq(aiChatMessages.id, messageId), eq(aiChatMessages.sessionId, sessionId)))
    .get()
  if (!row || row.role !== 'user') throw new HttpError(404, '消息不存在')
  return row.seq
}

/** 列出指定序号之后的全部用户消息 ID（按时间顺序）。 */
export function listUserMessageIdsFrom(sessionId: string, fromSeq: number): string[] {
  return db
    .select({ id: aiChatMessages.id })
    .from(aiChatMessages)
    .where(
      and(
        eq(aiChatMessages.sessionId, sessionId),
        eq(aiChatMessages.role, 'user'),
        gte(aiChatMessages.seq, fromSeq)
      )
    )
    .orderBy(asc(aiChatMessages.seq))
    .all()
    .map((row) => row.id)
}

/** 统计指定序号之后的全部消息数量。 */
export function countMessagesFrom(sessionId: string, fromSeq: number): number {
  const row = db
    .select({ value: count() })
    .from(aiChatMessages)
    .where(and(eq(aiChatMessages.sessionId, sessionId), gte(aiChatMessages.seq, fromSeq)))
    .get()
  return Number(row?.value ?? 0)
}

/** 把中断消息的渲染块还原成文本，供重启后续接的上下文看到中断前的进度。 */
function partialContent(blocks: Dict[] | null): string {
  const parts: string[] = []
  for (const block of blocks ?? []) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text') {
      const text = String(block.text ?? '').trim()
      if (text) parts.push(text)
    } else if (block.type === 'tool') {
      const title = String(block.title ?? '').trim() || String(block.tool ?? '')
      const summary = String(block.summary ?? '').trim()
      if (title) parts.push(`【工具】${title}${summary ? `：${summary}` : ''}`)
    }
  }
  return parts.join('\n').slice(0, 6000)
}

/** 服务重启时把遗留的 streaming 消息收尾为 stopped，并把已生成的内容落到 content。 */
export function interruptStreamingMessages(): number {
  const timestamp = nowIso()
  const rows = db
    .select({ id: aiChatMessages.id, blocks: aiChatMessages.blocks })
    .from(aiChatMessages)
    .where(eq(aiChatMessages.status, 'streaming'))
    .all()
  for (const row of rows) {
    db.update(aiChatMessages)
      .set({
        status: 'stopped',
        error: '服务重启，对话已中断',
        content: partialContent(row.blocks as unknown as Dict[] | null),
        updatedAt: timestamp,
      })
      .where(eq(aiChatMessages.id, row.id))
      .run()
  }
  return rows.length
}
