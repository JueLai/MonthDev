import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'
import {
  createAiModel,
  deleteAiChatSession,
  deleteAiModel,
  forkAiChatSession,
  getAiChatSession,
  listAiChatSessions,
  listAiModels,
  renameAiChatSession,
  resolveAiApproval,
  retryAiChat,
  streamAiChat,
  updateAiModel,
  type AiApprovalMode,
  type AiChatEvent,
  type AiChatMessageDto,
  type AiChatMode,
  type AiChatSession,
  type AiModelConfig,
  type AiToolDetail,
  type CreateAiModelInput,
  type UpdateAiModelInput,
} from '../api/aiChat'
import { resolveApiAsset } from '../api/client'

export interface AiToolApproval {
  id: string
  state: 'pending' | 'approved' | 'rejected' | 'canceled'
}

export type AiChatBlock =
  | { type: 'text'; text: string }
  | { type: 'think'; text: string }
  | {
      type: 'tool'
      id: string
      tool: string
      title: string
      summary: string
      state: 'running' | 'done' | 'error' | 'stopped'
      detail: AiToolDetail | null
      approval: AiToolApproval | null
    }

export interface AiChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  images: string[]
  blocks: AiChatBlock[]
  error: string
  streaming: boolean
  /** 本轮使用的模型 ID */
  modelId?: string
  /** 本轮消耗的输入/输出 token 数（多步累加） */
  inputTokens?: number
  outputTokens?: number
  /** 输入 token 中缓存命中/未命中的数量 */
  cacheHitTokens?: number
  cacheMissTokens?: number
  /** 最后一次模型调用时的上下文 token 数 */
  contextTokens?: number
  /** 本轮开始时间戳，用于流式过程中计算已耗时 */
  startedAt?: number
  /** 本轮执行总耗时（毫秒），结束后写入 */
  durationMs?: number
}

const MODEL_KEY = 'monthdev.ai.model'
const MODES_KEY = 'monthdev.ai.modes'
const APPROVAL_MODES_KEY = 'monthdev.ai.approvalModes'
const ACTIVE_SESSIONS_KEY = 'monthdev.ai.activeSessions'

let seq = 0

function uid(prefix: string) {
  seq += 1
  return `${prefix}-${Date.now()}-${seq}`
}

function readModel(): string {
  try {
    return localStorage.getItem(MODEL_KEY) || ''
  } catch {
    return ''
  }
}

function readRecord<T extends string>(key: string, allowed: readonly T[]): Record<string, T> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const result: Record<string, T> = {}
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
        result[id] = value as T
      }
    }
    return result
  } catch {
    return {}
  }
}

/** 读取“项目 -> 当前会话 ID”的本地记录。 */
function readStringMap(key: string): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const result: Record<string, string> = {}
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string' && value) result[id] = value
    }
    return result
  } catch {
    return {}
  }
}

function writeRecord(key: string, value: Record<string, string>) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 本地存储不可用时忽略
  }
}

function draftKey(projectId: string): string {
  return `draft:${projectId}`
}

function normalizeApproval(raw: unknown): AiToolApproval | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const id = typeof value.id === 'string' ? value.id : ''
  const state = value.state
  if (!id) return null
  if (state !== 'pending' && state !== 'approved' && state !== 'rejected' && state !== 'canceled') {
    return null
  }
  return { id, state }
}

/** 还原后端落库的渲染块 JSON，非法项直接丢弃。 */
function normalizeBlocks(raw: unknown): AiChatBlock[] {
  if (!Array.isArray(raw)) return []
  const result: AiChatBlock[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const value = item as Record<string, unknown>
    if (value.type === 'text' && typeof value.text === 'string') {
      result.push({ type: 'text', text: value.text })
      continue
    }
    if (value.type === 'think' && typeof value.text === 'string') {
      result.push({ type: 'think', text: value.text })
      continue
    }
    if (value.type !== 'tool') continue
    const state = value.state
    result.push({
      type: 'tool',
      id: String(value.id ?? ''),
      tool: String(value.tool ?? 'read'),
      title: String(value.title ?? ''),
      summary: String(value.summary ?? ''),
      state: state === 'running' || state === 'error' || state === 'stopped' ? state : 'done',
      detail: value.detail && typeof value.detail === 'object' ? (value.detail as AiToolDetail) : null,
      approval: normalizeApproval(value.approval),
    })
  }
  return result
}

/** 把落库消息转成界面消息；遗留的运行态与待审批状态统一收尾。 */
function messageFromDto(item: AiChatMessageDto): AiChatMessage {
  const blocks = normalizeBlocks(item.blocks)
  for (const block of blocks) {
    if (block.type !== 'tool') continue
    if (block.state === 'running') block.state = 'stopped'
    if (block.approval?.state === 'pending') block.approval.state = 'canceled'
  }
  const started = Date.parse(item.created_at)
  const updated = Date.parse(item.updated_at)
  const durationMs =
    Number.isFinite(started) && Number.isFinite(updated) && updated >= started
      ? updated - started
      : 0
  return {
    id: item.id,
    role: item.role,
    text: item.role === 'user' ? item.content : '',
    images: (Array.isArray(item.images) ? item.images : [])
      .map((image) => resolveApiAsset(image?.url || ''))
      .filter(Boolean),
    blocks,
    error: item.error || '',
    streaming: false,
    ...(item.model_id ? { modelId: item.model_id } : {}),
    ...(item.role === 'assistant'
      ? {
          inputTokens: item.tokens_in || 0,
          outputTokens: item.tokens_out || 0,
          cacheHitTokens: item.cache_hit_tokens || 0,
          cacheMissTokens: item.cache_miss_tokens || 0,
          contextTokens: item.context_tokens || item.tokens_in || 0,
        }
      : {}),
    ...(Number.isFinite(started) ? { startedAt: started } : {}),
    ...(durationMs > 0 ? { durationMs } : {}),
  }
}

export const useAiChatStore = defineStore('aiChat', () => {
  const models = ref<AiModelConfig[]>([])
  const selectedModelId = ref(readModel())
  const sessions = ref<Record<string, AiChatSession[]>>({})
  const activeSessionIds = ref<Record<string, string>>(readStringMap(ACTIVE_SESSIONS_KEY))
  const chats = ref<Record<string, AiChatMessage[]>>({})
  const busy = ref<Record<string, boolean>>({})
  const modes = ref<Record<string, AiChatMode>>(readRecord(MODES_KEY, ['agent', 'chat']))
  const approvalModes = ref<Record<string, AiApprovalMode>>(
    readRecord(APPROVAL_MODES_KEY, ['auto', 'ask']),
  )
  const controllers: Record<string, AbortController> = {}

  function selectModel(modelId: string) {
    selectedModelId.value = modelId
    try {
      localStorage.setItem(MODEL_KEY, modelId)
    } catch {
      // 本地存储不可用时忽略
    }
  }

  async function loadModels() {
    const list = await listAiModels()
    models.value = list
    if (!list.some((item) => item.id === selectedModelId.value)) {
      selectModel(list[0]?.id ?? '')
    }
  }

  async function addModel(input: CreateAiModelInput) {
    const model = await createAiModel(input)
    models.value = [...models.value, model]
    selectModel(model.id)
    return model
  }

  async function editModel(modelId: string, input: UpdateAiModelInput) {
    const model = await updateAiModel(modelId, input)
    models.value = models.value.map((item) => (item.id === model.id ? model : item))
    return model
  }

  async function removeModel(modelId: string) {
    await deleteAiModel(modelId)
    models.value = models.value.filter((item) => item.id !== modelId)
    if (selectedModelId.value === modelId) {
      selectModel(models.value[0]?.id ?? '')
    }
  }

  function mode(projectId: string): AiChatMode {
    return modes.value[projectId] ?? 'agent'
  }

  function setMode(projectId: string, value: AiChatMode) {
    modes.value = { ...modes.value, [projectId]: value }
    writeRecord(MODES_KEY, modes.value)
  }

  function approvalMode(projectId: string): AiApprovalMode {
    return approvalModes.value[projectId] ?? 'ask'
  }

  function setApprovalMode(projectId: string, value: AiApprovalMode) {
    approvalModes.value = { ...approvalModes.value, [projectId]: value }
    writeRecord(APPROVAL_MODES_KEY, approvalModes.value)
  }

  // ------------------------------------------------------------ 会话

  function sessionList(projectId: string): AiChatSession[] {
    return sessions.value[projectId] ?? []
  }

  function activeSessionId(projectId: string): string {
    return activeSessionIds.value[projectId] ?? ''
  }

  function currentKey(projectId: string): string {
    return activeSessionId(projectId) || draftKey(projectId)
  }

  function setActiveSession(projectId: string, sessionId: string) {
    activeSessionIds.value = { ...activeSessionIds.value, [projectId]: sessionId }
    writeRecord(ACTIVE_SESSIONS_KEY, activeSessionIds.value)
  }

  function clearDraft(projectId: string) {
    const key = draftKey(projectId)
    if (!chats.value[key]) return
    const next = { ...chats.value }
    delete next[key]
    chats.value = next
  }

  async function refreshSessions(projectId: string): Promise<AiChatSession[]> {
    const list = await listAiChatSessions(projectId)
    sessions.value = { ...sessions.value, [projectId]: list }
    return list
  }

  async function loadSession(sessionId: string) {
    const detail = await getAiChatSession(sessionId)
    chats.value = {
      ...chats.value,
      [sessionId]: detail.messages.map(messageFromDto),
    }
  }

  /** 首次进入项目：拉取会话列表并恢复上次选中的会话（没有则选最近一条）。 */
  async function loadSessions(projectId: string) {
    const list = await refreshSessions(projectId)
    const saved = activeSessionId(projectId)
    const target = list.some((item) => item.id === saved) ? saved : (list[0]?.id ?? '')
    if (!target) {
      setActiveSession(projectId, '')
      return
    }
    setActiveSession(projectId, target)
    await loadSession(target)
  }

  async function openSession(projectId: string, sessionId: string) {
    if (busy.value[projectId]) return
    setActiveSession(projectId, sessionId)
    await loadSession(sessionId)
  }

  function newChat(projectId: string) {
    if (busy.value[projectId]) return
    setActiveSession(projectId, '')
    clearDraft(projectId)
  }

  async function renameSession(projectId: string, sessionId: string, title: string) {
    const updated = await renameAiChatSession(sessionId, title)
    sessions.value = {
      ...sessions.value,
      [projectId]: sessionList(projectId).map((item) =>
        item.id === sessionId ? { ...item, ...updated } : item,
      ),
    }
    return updated
  }

  async function deleteSession(projectId: string, sessionId: string) {
    if (busy.value[projectId]) return
    await deleteAiChatSession(sessionId)
    const next = sessionList(projectId).filter((item) => item.id !== sessionId)
    sessions.value = { ...sessions.value, [projectId]: next }

    const nextChats = { ...chats.value }
    delete nextChats[sessionId]
    chats.value = nextChats

    if (activeSessionId(projectId) === sessionId) {
      const fallback = next[0]?.id ?? ''
      setActiveSession(projectId, fallback)
      if (fallback) await loadSession(fallback)
      else clearDraft(projectId)
    }
  }

  // ------------------------------------------------------------ 消息

  function messages(projectId: string) {
    return chats.value[currentKey(projectId)] ?? []
  }

  function isBusy(projectId: string) {
    return Boolean(busy.value[projectId])
  }

  function patchMessage(
    projectId: string,
    messageId: string,
    updater: (message: AiChatMessage) => void,
  ) {
    const target = chats.value[currentKey(projectId)]?.find((item) => item.id === messageId)
    if (target) updater(target)
  }

  function appendText(message: AiChatMessage, text: string) {
    appendBlockText(message, 'text', text)
  }

  /** 思考内容单独成块，连续增量合并到最近的思考块中。 */
  function appendThink(message: AiChatMessage, text: string) {
    appendBlockText(message, 'think', text)
  }

  function appendBlockText(message: AiChatMessage, type: 'text' | 'think', text: string) {
    if (!text) return
    const last = message.blocks[message.blocks.length - 1]
    if (last && last.type === type) {
      if (last.type === 'text' || last.type === 'think') last.text += text
      return
    }
    message.blocks.push(type === 'think' ? { type: 'think', text } : { type: 'text', text })
  }

  /** 把消息里仍在转圈的工具调用与待审批项收尾，避免停止后继续显示运行态。 */
  function settleMessage(message: AiChatMessage, errorText = '') {
    if (message.streaming && message.durationMs === undefined && message.startedAt) {
      message.durationMs = Math.max(0, Date.now() - message.startedAt)
    }
    message.streaming = false
    for (const block of message.blocks) {
      if (block.type !== 'tool') continue
      if (block.state === 'running') block.state = 'stopped'
      if (block.approval?.state === 'pending') block.approval.state = 'canceled'
    }
    if (errorText && !message.error) message.error = errorText
  }

  function settleProject(projectId: string, errorText = '') {
    const list = chats.value[currentKey(projectId)]
    if (!list) return
    for (const message of list) {
      if (message.role !== 'assistant') continue
      const active =
        message.streaming ||
        message.blocks.some(
          (block) =>
            block.type === 'tool' &&
            (block.state === 'running' || block.approval?.state === 'pending'),
        )
      if (active) settleMessage(message, errorText)
    }
  }

  function applyEvent(projectId: string, messageId: string, event: AiChatEvent) {
    if (event.type === 'session') {
      if (!activeSessionId(projectId)) {
        const key = draftKey(projectId)
        const list = chats.value[key] ?? []
        const next = { ...chats.value }
        delete next[key]
        next[event.session_id] = list
        chats.value = next
        setActiveSession(projectId, event.session_id)
        void refreshSessions(projectId).catch(() => undefined)
      }
      return
    }

    patchMessage(projectId, messageId, (message) => {
      if (event.type === 'delta') {
        appendText(message, event.text)
        return
      }
      if (event.type === 'think_delta') {
        appendThink(message, event.text)
        return
      }
      if (event.type === 'tool_start') {
        message.blocks.push({
          type: 'tool',
          id: event.id,
          tool: event.tool,
          title: event.title,
          summary: event.summary,
          state: 'running',
          detail: null,
          approval: null,
        })
        return
      }
      if (event.type === 'tool_end') {
        const block = message.blocks.find(
          (item): item is Extract<AiChatBlock, { type: 'tool' }> =>
            item.type === 'tool' && item.id === event.id,
        )
        if (block) {
          block.state = event.state
          block.summary = event.summary
          block.detail = event.detail
        }
        return
      }
      if (event.type === 'approval_required') {
        const block = message.blocks.find(
          (item): item is Extract<AiChatBlock, { type: 'tool' }> =>
            item.type === 'tool' && item.id === event.id,
        )
        if (block) {
          block.approval = { id: event.approval_id, state: 'pending' }
          if (event.detail) block.detail = event.detail
        }
        return
      }
      if (event.type === 'approval_result') {
        for (const item of message.blocks) {
          if (item.type === 'tool' && item.approval?.id === event.approval_id) {
            item.approval.state = event.approved ? 'approved' : 'rejected'
          }
        }
        return
      }
      if (event.type === 'done') {
        const hasText = message.blocks.some(
          (item) => item.type === 'text' && item.text.trim(),
        )
        if (!hasText && event.text) appendText(message, event.text)
        settleMessage(message)
        message.error = event.error || (event.status === 'stopped' ? '已停止' : '')
        message.inputTokens = event.tokens_in ?? 0
        message.outputTokens = event.tokens_out ?? 0
        message.cacheHitTokens = event.cache_hit_tokens ?? 0
        message.cacheMissTokens = event.cache_miss_tokens ?? 0
        message.contextTokens = event.context_tokens ?? message.inputTokens
        if (event.model_id) message.modelId = event.model_id
        return
      }
      if (event.type === 'error') {
        settleMessage(message, event.message)
        message.error = event.message
      }
    })
  }

  /** 统一的流式请求执行：管理 busy、abort 与异常收尾。 */
  async function runStream(
    projectId: string,
    assistantId: string,
    invoke: (onEvent: (event: AiChatEvent) => void, signal: AbortSignal) => Promise<void>,
  ) {
    busy.value = { ...busy.value, [projectId]: true }

    const controller = new AbortController()
    controllers[projectId] = controller
    try {
      await invoke((event) => applyEvent(projectId, assistantId, event), controller.signal)
    } catch (error) {
      const aborted = controller.signal.aborted
      patchMessage(projectId, assistantId, (message) => {
        if (aborted) {
          settleMessage(message, '已停止')
          return
        }
        settleMessage(message)
        message.error = error instanceof Error ? error.message : '请求失败，请稍后重试'
      })
    } finally {
      if (controllers[projectId] === controller) {
        delete controllers[projectId]
        busy.value = { ...busy.value, [projectId]: false }
      }
      patchMessage(projectId, assistantId, (message) => {
        if (controller.signal.aborted) settleMessage(message, '已停止')
        message.streaming = false
      })
      void refreshSessions(projectId).catch(() => undefined)
    }
  }

  async function send(projectId: string, text: string, images: string[] = []) {
    const content = text.trim()
    const attachments = images.filter(Boolean)
    if ((!content && attachments.length === 0) || busy.value[projectId]) return

    const key = currentKey(projectId)
    const sessionId = activeSessionId(projectId)
    const assistantId = uid('msg')
    const modelId = selectedModelId.value

    chats.value = {
      ...chats.value,
      [key]: [
        ...(chats.value[key] ?? []),
        {
          id: uid('msg'),
          role: 'user',
          text: content,
          images: [...attachments],
          blocks: [],
          error: '',
          streaming: false,
        },
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          images: [],
          blocks: [],
          error: '',
          streaming: true,
          modelId,
          startedAt: Date.now(),
        },
      ],
    }

    await runStream(projectId, assistantId, (onEvent, signal) =>
      streamAiChat(
        projectId,
        {
          message: content,
          images: attachments,
          mode: mode(projectId),
          approval_mode: approvalMode(projectId),
          model_id: modelId,
          session_id: sessionId,
        },
        onEvent,
        signal,
      ),
    )
  }

  /** 重试某轮回答：截断该轮及其后的本地消息，并沿用原提问重新流式请求 */
  async function retry(projectId: string, assistantMessageId: string) {
    if (busy.value[projectId]) return
    const sessionId = activeSessionId(projectId)
    if (!sessionId) return
    const key = currentKey(projectId)
    const list = chats.value[key] ?? []
    const assistantIndex = list.findIndex((item) => item.id === assistantMessageId)
    if (assistantIndex < 0) return
    let userIndex = assistantIndex - 1
    while (userIndex >= 0 && list[userIndex]?.role !== 'user') userIndex -= 1
    if (userIndex < 0) return
    const userMessage = list[userIndex]
    if (!userMessage) return

    const assistantId = uid('msg')
    const modelId = selectedModelId.value
    chats.value = {
      ...chats.value,
      [key]: [
        ...list.slice(0, userIndex),
        {
          ...userMessage,
          id: uid('msg'),
          error: '',
          streaming: false,
          startedAt: undefined,
          durationMs: undefined,
        },
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          images: [],
          blocks: [],
          error: '',
          streaming: true,
          modelId,
          startedAt: Date.now(),
        },
      ],
    }

    await runStream(projectId, assistantId, (onEvent, signal) =>
      retryAiChat(
        projectId,
        {
          session_id: sessionId,
          message_id: assistantMessageId,
          model_id: modelId,
          mode: mode(projectId),
          approval_mode: approvalMode(projectId),
        },
        onEvent,
        signal,
      ),
    )
  }

  /** 从指定消息处分叉出新会话并切换过去 */
  async function forkSession(projectId: string, messageId?: string) {
    if (busy.value[projectId]) return null
    const sessionId = activeSessionId(projectId)
    if (!sessionId) return null
    const created = await forkAiChatSession(sessionId, messageId)
    await refreshSessions(projectId)
    setActiveSession(projectId, created.id)
    await loadSession(created.id)
    return created
  }

  function stop(projectId: string) {
    const controller = controllers[projectId]
    if (!controller) return
    controller.abort()
    delete controllers[projectId]
    busy.value = { ...busy.value, [projectId]: false }
    settleProject(projectId, '已停止')
  }

  async function approve(projectId: string, approvalId: string, approved: boolean) {
    let target: Extract<AiChatBlock, { type: 'tool' }> | undefined
    for (const message of messages(projectId)) {
      target = message.blocks.find(
        (item): item is Extract<AiChatBlock, { type: 'tool' }> =>
          item.type === 'tool' && item.approval?.id === approvalId,
      )
      if (target) break
    }
    if (target?.approval) target.approval.state = approved ? 'approved' : 'rejected'
    try {
      await resolveAiApproval(approvalId, approved)
    } catch (error) {
      if (target?.approval) target.approval.state = 'pending'
      throw error
    }
  }

  return {
    models,
    selectedModelId,
    selectModel,
    loadModels,
    addModel,
    editModel,
    removeModel,
    mode,
    setMode,
    approvalMode,
    setApprovalMode,
    sessionList,
    activeSessionId,
    loadSessions,
    openSession,
    newChat,
    renameSession,
    deleteSession,
    forkSession,
    messages,
    isBusy,
    send,
    retry,
    stop,
    approve,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useAiChatStore, import.meta.hot))
}
