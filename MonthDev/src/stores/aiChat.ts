import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref, shallowRef, watch } from 'vue'
import {
  compactAiChatSession,
  createAiModel,
  deleteAiChatSession,
  deleteAiModel,
  forkAiChatSession,
  getAiChatSession,
  getLiveAiChatTurn,
  listAiChatSessions,
  listAiChatSkills,
  listAiModels,
  renameAiChatSession,
  resolveAiApproval,
  resolveAiQuestion,
  rewindAiChatSession,
  setAiChatSessionPinned,
  retryAiChat,
  stopAiChatTurn,
  streamAiChat,
  streamAiChatSessionEvents,
  streamAiChatTurn,
  updateAiModel,
  type AiApprovalMode,
  type AiChatCompactResult,
  type AiChatEvent,
  type AiChatMessageDto,
  type AiChatMode,
  type AiChatQuestion,
  type AiChatQuestionItem,
  type AiChatReference,
  type AiChatRewindResult,
  type AiChatSession,
  type AiChatSessionEvent,
  type AiChatSkill,
  type AiChatSkillRef,
  type AiModelConfig,
  type AiToolDetail,
  type CreateAiModelInput,
  type UpdateAiModelInput,
} from '../api/aiChat'
import { resolveApiAsset } from '../api/client'
import { useTerminalStore } from './terminal'

export interface AiToolApproval {
  id: string
  state: 'pending' | 'approved' | 'rejected' | 'canceled'
}

export type AiChatBlock =
  | { type: 'text'; text: string }
  | { type: 'think'; text: string }
  | {
      type: 'compaction'
      scope: 'history' | 'turn'
      compacted_messages: number
      tokens_before: number
      tokens_after: number
    }
  | {
      type: 'tool'
      id: string
      tool: string
      title: string
      summary: string
      state: 'running' | 'done' | 'error' | 'stopped'
      detail: AiToolDetail | null
      approval: AiToolApproval | null
      /** ask_user 工具的交互问答状态 */
      question: AiChatQuestion | null
    }

export interface AiChatMessage {
  id: string
  /** 后端落库后的真实消息 ID，尚未落库的本地消息为空 */
  serverId?: string
  role: 'user' | 'assistant'
  text: string
  images: string[]
  references: AiChatReference[]
  /** 本轮显式使用的技能 */
  skill?: AiChatSkillRef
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
  /** 本轮输入中系统提示词的估算 token 数 */
  contextSystemTokens?: number
  /** 本轮输入中工具调用（含工具定义与结果）的估算 token 数 */
  contextToolTokens?: number
  /** 本轮模型 API 调用累计耗时（毫秒），用于计算吞吐速度 */
  apiDurationMs?: number
  /** 本轮开始时间戳，用于流式过程中计算已耗时 */
  startedAt?: number
  /** 本轮执行总耗时（毫秒），结束后写入 */
  durationMs?: number
}

/** 对话的上下文统计：构成取最后一次模型调用的快照，输入输出为累计消耗 */
export interface AiChatContextTotals {
  /** 系统提示词（含规则、技能与历史摘要） */
  system: number
  /** 工具调用（含工具定义、调用参数与结果） */
  tool: number
  /** 对话内容（用户与助手文本） */
  dialog: number
  /** 当前上下文占用（最后一次模型调用的输入 token 数），用于计算使用率 */
  context: number
  /** 输入总量（累计） */
  input: number
  /** 输出总量（累计） */
  output: number
  /** 总量（累计输入 + 累计输出） */
  total: number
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

/** 还原 ask_user 工具的问答状态，非法结构返回 null。 */
function normalizeQuestion(raw: unknown): AiChatQuestion | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  const id = String(value.id ?? '').trim()
  if (!id) return null
  const state = value.state
  const rawQuestions = Array.isArray(value.questions) ? value.questions : []
  const questions = rawQuestions
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const q = item as Record<string, unknown>
      const question = String(q.question ?? '').trim()
      if (!question) return null
      const rawOptions = Array.isArray(q.options) ? q.options : []
      const options = rawOptions
        .map((option) => {
          if (!option || typeof option !== 'object') return null
          const opt = option as Record<string, unknown>
          const label = String(opt.label ?? '').trim()
          if (!label) return null
          const description = String(opt.description ?? '').trim()
          return description ? { label, description } : { label }
        })
        .filter((option): option is { label: string; description?: string } => Boolean(option))
      const header = String(q.header ?? '').trim()
      const rawType = String(q.type ?? '').trim().toLowerCase()
      const type: AiChatQuestionItem['type'] =
        rawType === 'plan'
          ? 'plan'
          : rawType === 'multi' || q.multi_select
            ? 'multi'
            : 'single'
      return {
        question,
        ...(header ? { header } : {}),
        type,
        ...(type === 'multi' ? { multi_select: true } : {}),
        options: type === 'plan' ? [] : options,
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
  if (!questions.length) return null
  const answers = Array.isArray(value.answers)
    ? value.answers.map((item) =>
        Array.isArray(item) ? item.map((entry) => String(entry)) : [],
      )
    : []
  return {
    id,
    state: state === 'answered' || state === 'canceled' ? state : 'pending',
    questions,
    answers,
  }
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
    if (value.type === 'compaction') {
      result.push({
        type: 'compaction',
        scope: value.scope === 'turn' ? 'turn' : 'history',
        compacted_messages: Number(value.compacted_messages ?? 0) || 0,
        tokens_before: Number(value.tokens_before ?? 0) || 0,
        tokens_after: Number(value.tokens_after ?? 0) || 0,
      })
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
      question: normalizeQuestion(value.question),
    })
  }
  return result
}

/** 从用户消息的 blocks 中恢复主动引用的文件与代码选区。 */
function extractReferences(raw: unknown): AiChatReference[] {
  if (!Array.isArray(raw)) return []
  const result: AiChatReference[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const block = item as Record<string, unknown>
    if (block.type !== 'reference' || !block.ref || typeof block.ref !== 'object') continue
    const ref = block.ref as Record<string, unknown>
    const type = ref.type === 'selection' ? 'selection' : ref.type === 'file' ? 'file' : ''
    const path = String(ref.path ?? '').trim()
    if (!type || !path) continue
    result.push({
      type,
      path,
      ...(typeof ref.start_line === 'number' ? { start_line: ref.start_line } : {}),
      ...(typeof ref.end_line === 'number' ? { end_line: ref.end_line } : {}),
      ...(typeof ref.content === 'string' ? { content: ref.content } : {}),
    })
  }
  return result
}

/** 从用户消息的 blocks 中恢复本轮使用的技能。 */
function extractSkill(raw: unknown): AiChatSkillRef | undefined {
  if (!Array.isArray(raw)) return undefined
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const block = item as Record<string, unknown>
    if (block.type !== 'skill') continue
    const id = String(block.id ?? '').trim()
    const name = String(block.name ?? '').trim()
    if (!id || !name) continue
    const slash = String(block.slash ?? '').trim()
    const activeFile = String(block.active_file ?? '').trim()
    return {
      id,
      name,
      ...(slash ? { slash } : {}),
      ...(activeFile ? { active_file: activeFile } : {}),
    }
  }
  return undefined
}

/** 把落库消息转成界面消息；遗留的运行态与待审批状态统一收尾。 */
function messageFromDto(item: AiChatMessageDto): AiChatMessage {
  const blocks = normalizeBlocks(item.blocks)
  for (const block of blocks) {
    if (block.type !== 'tool') continue
    if (block.state === 'running') block.state = 'stopped'
    if (block.approval?.state === 'pending') block.approval.state = 'canceled'
    if (block.question?.state === 'pending') block.question.state = 'canceled'
  }
  const started = Date.parse(item.created_at)
  const updated = Date.parse(item.updated_at)
  const durationMs =
    Number.isFinite(started) && Number.isFinite(updated) && updated >= started
      ? updated - started
      : 0
  const skill = extractSkill(item.blocks)
  return {
    id: item.id,
    serverId: item.id,
    role: item.role,
    text: item.role === 'user' ? item.content : '',
    images: (Array.isArray(item.images) ? item.images : [])
      .map((image) => resolveApiAsset(image?.url || ''))
      .filter(Boolean),
    references: extractReferences(item.blocks),
    ...(skill ? { skill } : {}),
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
          contextSystemTokens: item.context_system_tokens || 0,
          contextToolTokens: item.context_tool_tokens || 0,
          apiDurationMs: item.api_duration_ms || 0,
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
  const skills = ref<Record<string, AiChatSkill[]>>({})
  const activeSessionIds = ref<Record<string, string>>(readStringMap(ACTIVE_SESSIONS_KEY))
  const chats = ref<Record<string, AiChatMessage[]>>({})
  const modes = ref<Record<string, AiChatMode>>(readRecord(MODES_KEY, ['agent', 'chat']))
  const approvalModes = ref<Record<string, AiApprovalMode>>(
    readRecord(APPROVAL_MODES_KEY, ['auto', 'ask']),
  )

  /**
   * 一轮正在进行的回答：按会话记录，所以同一项目里可以同时跑多个会话
   * （运行中可以另开对话、切换会话或 Fork 旧对话）。
   */
  interface ActiveRun {
    projectId: string
    /** 服务端会话 ID；草稿会话（尚未落库）为空 */
    sessionId: string
    controller: AbortController
  }

  // 热更新会重新执行 setup：运行表挂到 hot.data 上，旧流的 controller 才不会丢
  // （新 store 起来后立刻中断旧流，再按会话重新续接，见 reconnectAfterHmr）
  const runRegistry: { list: ActiveRun[] } =
    (import.meta.hot?.data.aiChatRuns as { list: ActiveRun[] } | undefined) ?? { list: [] }
  if (import.meta.hot) import.meta.hot.data.aiChatRuns = runRegistry
  const activeRuns = shallowRef<ActiveRun[]>([...runRegistry.list])
  /** 上一份 store 实例遗留的运行：连接已作废，中断后按会话重新续接 */
  const inheritedRuns = [...runRegistry.list]
  if (inheritedRuns.length) {
    // 旧流的回调指向上一份 store，留着只会把状态写进已经被替换的对象：立刻断开
    for (const run of inheritedRuns) run.controller.abort()
    syncRuns([])
  }

  function syncRuns(next: ActiveRun[]) {
    runRegistry.list = next
    activeRuns.value = next
  }

  // 会话级事件订阅表：热更新后旧连接作废并重新订阅（见下方 syncSessionWatches）
  const sessionWatches: Record<string, { sessionId: string; controller: AbortController }> =
    (import.meta.hot?.data.aiChatSessionWatches as
      | Record<string, { sessionId: string; controller: AbortController }>
      | undefined) ?? {}
  for (const entry of Object.values(sessionWatches)) entry.controller.abort()
  for (const key of Object.keys(sessionWatches)) delete sessionWatches[key]
  if (import.meta.hot) import.meta.hot.data.aiChatSessionWatches = sessionWatches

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

  // ------------------------------------------------------------ 技能

  /** 拉取项目可用技能，供输入框 / 菜单使用 */
  async function loadSkills(projectId: string): Promise<AiChatSkill[]> {
    const list = await listAiChatSkills(projectId)
    skills.value = { ...skills.value, [projectId]: list }
    return list
  }

  function projectSkills(projectId: string): AiChatSkill[] {
    return skills.value[projectId] ?? []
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

  /** 会话键：真实会话用 ID，未落库的草稿会话用 draft:projectId */
  function conversationKey(projectId: string, sessionId = ''): string {
    return sessionId || draftKey(projectId)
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

  // ------------------------------------------------------------ 运行中的回答

  function runKey(run: ActiveRun): string {
    return conversationKey(run.projectId, run.sessionId)
  }

  function findRun(key: string): ActiveRun | undefined {
    return activeRuns.value.find((run) => runKey(run) === key)
  }

  function isKeyBusy(key: string): boolean {
    return activeRuns.value.some((run) => runKey(run) === key)
  }

  function addRun(run: ActiveRun) {
    syncRuns([...activeRuns.value, run])
  }

  /** 释放某个流占用的运行标记；已被别的流接管时不动。返回是否由它持有。 */
  function removeRun(controller: AbortController): boolean {
    if (!activeRuns.value.some((run) => run.controller === controller)) return false
    syncRuns(activeRuns.value.filter((run) => run.controller !== controller))
    return true
  }

  /** 草稿会话落库后，把运行标记挪到真实会话 ID 上（同一个 run 对象，闭包里仍然有效） */
  function rekeyRun(run: ActiveRun, sessionId: string) {
    if (run.sessionId === sessionId) return
    run.sessionId = sessionId
    syncRuns([...activeRuns.value])
  }

  /** 置顶会话排在前面，同组内按最近更新时间倒序。 */
  function sortSessions(list: AiChatSession[]): AiChatSession[] {
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      return (b.updated_at || '').localeCompare(a.updated_at || '')
    })
  }

  async function refreshSessions(projectId: string): Promise<AiChatSession[]> {
    const list = sortSessions(await listAiChatSessions(projectId))
    sessions.value = { ...sessions.value, [projectId]: list }
    return list
  }

  async function loadSession(sessionId: string) {
    const detail = await getAiChatSession(sessionId)
    // 正在回答的会话保留本地的流式内容，否则切回来时会被库里的半成品覆盖
    if (!isKeyBusy(sessionId)) {
      chats.value = {
        ...chats.value,
        [sessionId]: detail.messages.map(messageFromDto),
      }
    }
    // 页面刷新或连接中断后，若该会话仍有正在进行的回答，自动续接事件流
    void resumeLiveTurn(detail.project_id, sessionId).catch(() => undefined)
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
    setActiveSession(projectId, sessionId)
    await loadSession(sessionId)
  }

  function newChat(projectId: string) {
    // 草稿会话还在跑（首个回合尚未落库）时草稿位一清就找不回来了，等拿到会话 ID 再新建
    if (isKeyBusy(draftKey(projectId))) return
    setActiveSession(projectId, '')
    clearDraft(projectId)
  }

  async function renameSession(projectId: string, sessionId: string, title: string) {
    const updated = await renameAiChatSession(sessionId, title)
    sessions.value = {
      ...sessions.value,
      [projectId]: sortSessions(
        sessionList(projectId).map((item) =>
          item.id === sessionId ? { ...item, ...updated } : item,
        ),
      ),
    }
    return updated
  }

  async function setSessionPinned(projectId: string, sessionId: string, pinned: boolean) {
    const updated = await setAiChatSessionPinned(sessionId, pinned)
    sessions.value = {
      ...sessions.value,
      [projectId]: sortSessions(
        sessionList(projectId).map((item) =>
          item.id === sessionId ? { ...item, ...updated } : item,
        ),
      ),
    }
    return updated
  }

  async function deleteSession(projectId: string, sessionId: string) {
    if (isKeyBusy(sessionId)) return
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

  /** 当前会话是否正在回答 */
  function isBusy(projectId: string) {
    return isKeyBusy(currentKey(projectId))
  }

  /** 指定会话是否正在回答（会话列表用来标出后台仍在跑的会话） */
  function isSessionBusy(sessionId: string) {
    return isKeyBusy(sessionId)
  }

  function patchMessage(
    key: string,
    messageId: string,
    updater: (message: AiChatMessage) => void,
  ) {
    const target = chats.value[key]?.find((item) => item.id === messageId)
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
      if (block.question?.state === 'pending') block.question.state = 'canceled'
    }
    if (errorText && !message.error) message.error = errorText
  }

  /** 把某个会话里仍在转圈的消息收尾（停止、异常中断或热更新遗留） */
  function settleConversation(key: string, errorText = '') {
    const list = chats.value[key]
    if (!list) return
    for (const message of list) {
      if (message.role !== 'assistant') continue
      const active =
        message.streaming ||
        message.blocks.some(
          (block) =>
            block.type === 'tool' &&
            (block.state === 'running' ||
              block.approval?.state === 'pending' ||
              block.question?.state === 'pending'),
        )
      if (active) settleMessage(message, errorText)
    }
  }

  /** 草稿会话落库后，把本地消息挪到真实会话 ID 上 */
  function migrateConversation(projectId: string, from: string, to: string) {
    if (from === to) return
    const list = chats.value[from]
    if (list) {
      const next = { ...chats.value }
      delete next[from]
      next[to] = list
      chats.value = next
    }
    // 用户还停在草稿上时，直接切到刚落库的会话
    if (!activeSessionId(projectId)) setActiveSession(projectId, to)
    void refreshSessions(projectId).catch(() => undefined)
  }

  function applyEvent(run: ActiveRun, messageId: string, event: AiChatEvent) {
    const { projectId } = run
    if (event.type === 'session') {
      // 草稿会话拿到服务端 ID：消息与运行标记一起挪到真实会话上
      if (!run.sessionId) {
        migrateConversation(projectId, draftKey(projectId), event.session_id)
        rekeyRun(run, event.session_id)
      }
      return
    }

    const key = runKey(run)
    if (event.type === 'turn') {
      const list = chats.value[key]
      if (!list) return
      const assistantIndex = list.findIndex((item) => item.id === messageId)
      if (assistantIndex < 0) return
      list[assistantIndex].serverId = event.assistant_message_id
      for (let index = assistantIndex - 1; index >= 0; index -= 1) {
        const item = list[index]
        if (item?.role === 'user') {
          item.serverId = event.user_message_id
          break
        }
      }
      return
    }

    patchMessage(key, messageId, (message) => {
      if (event.type === 'delta') {
        appendText(message, event.text)
        return
      }
      if (event.type === 'think_delta') {
        appendThink(message, event.text)
        return
      }
      if (event.type === 'context') {
        // 每一步模型响应后实时更新当前上下文占用，运行中即可看到增长
        if (event.context_tokens > 0) {
          message.contextTokens = event.context_tokens
          message.contextSystemTokens = event.context_system_tokens ?? 0
          message.contextToolTokens = event.context_tool_tokens ?? 0
        }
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
          question: null,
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
        // Agent 终端发生创建、执行或关闭后同步刷新终端列表
        if (event.detail?.terminalId) {
          const terminalStore = useTerminalStore()
          if (terminalStore.projectId === projectId) {
            void terminalStore.load(projectId).catch(() => undefined)
          }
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
      if (event.type === 'question_required') {
        const block = message.blocks.find(
          (item): item is Extract<AiChatBlock, { type: 'tool' }> =>
            item.type === 'tool' && item.id === event.id,
        )
        if (block) {
          block.question = {
            id: event.question_id,
            state: 'pending',
            questions: event.questions ?? [],
            answers: [],
          }
          if (event.summary) block.summary = event.summary
        }
        return
      }
      if (event.type === 'question_result') {
        for (const item of message.blocks) {
          if (item.type === 'tool' && item.question?.id === event.question_id) {
            item.question.state = event.canceled ? 'canceled' : 'answered'
            item.question.answers = event.answers ?? []
          }
        }
        return
      }
      if (event.type === 'context_compacted') {
        message.blocks.push({
          type: 'compaction',
          scope: event.scope,
          compacted_messages: event.compacted_messages,
          tokens_before: event.tokens_before,
          tokens_after: event.tokens_after,
        })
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
        message.contextSystemTokens = event.context_system_tokens ?? 0
        message.contextToolTokens = event.context_tool_tokens ?? 0
        message.apiDurationMs = event.api_duration_ms ?? 0
        if (event.model_id) message.modelId = event.model_id
        return
      }
      if (event.type === 'error') {
        settleMessage(message, event.message)
        message.error = event.message
      }
    })
  }

  /** 统一的流式请求执行：管理运行标记、abort 与异常收尾。 */
  async function runStream(
    projectId: string,
    assistantId: string,
    invoke: (onEvent: (event: AiChatEvent) => void, signal: AbortSignal) => Promise<void>,
    sessionId = '',
  ) {
    const run: ActiveRun = { projectId, sessionId, controller: new AbortController() }
    const { controller } = run
    addRun(run)
    let reconnected = false
    try {
      await invoke((event) => applyEvent(run, assistantId, event), controller.signal)
    } catch (error) {
      const aborted = controller.signal.aborted
      if (!aborted) {
        // 连接意外断开可能是后端重启：先让出占用，再等后端恢复并续接，避免误报“请求失败”
        removeRun(controller)
        reconnected = await waitForLiveTurn(projectId, run.sessionId)
      }
      if (!reconnected) {
        patchMessage(runKey(run), assistantId, (message) => {
          if (aborted) {
            settleMessage(message, '已停止')
            return
          }
          settleMessage(message)
          message.error = error instanceof Error ? error.message : '请求失败，请稍后重试'
        })
      }
    } finally {
      const owned = removeRun(controller)
      if (owned) {
        patchMessage(runKey(run), assistantId, (message) => {
          if (controller.signal.aborted) settleMessage(message, '已停止')
          message.streaming = false
        })
      }
      void refreshSessions(projectId).catch(() => undefined)
    }
  }

  /**
   * 连接断开后轮询等待后端恢复（例如自举重启要重新构建，可能要几十秒）：
   * 一旦该会话又有正在进行的回答就自动续接；若后端已恢复且这一轮已被收尾（没有续接），
   * 直接以数据库内容为准刷新会话，不再苦等。
   */
  async function waitForLiveTurn(
    projectId: string,
    sessionId: string,
    attempts = 45,
    intervalMs = 2000,
  ): Promise<boolean> {
    if (!sessionId) return false
    let settled = 0
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      // 已经有别的路径（会话事件订阅）接上了这一轮，不必继续等
      if (isKeyBusy(conversationKey(projectId, sessionId))) return true
      const live = await getLiveAiChatTurn(sessionId).catch(() => null)
      if (live?.active) {
        settled = 0
        const resumed = await resumeLiveTurn(projectId, sessionId).catch(() => false)
        if (resumed) return true
      } else if (live) {
        const detail = await getAiChatSession(sessionId).catch(() => null)
        const tail = detail?.messages.filter((item) => item.role === 'assistant').at(-1)
        if (detail && tail && tail.status !== 'streaming') {
          settled += 1
          // 连续两次确认，避免重启刚完成、续接轮次还没启动的瞬间误判
          if (settled >= 2) {
            chats.value = { ...chats.value, [sessionId]: detail.messages.map(messageFromDto) }
            return true
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
    return false
  }

  /**
   * 页面刷新或连接中断后，续接该会话仍在服务端进行的回答。
   * 服务端会从头回放整轮事件，所以先清掉已落库的半成品内容，避免与回放叠加。
   * 本地找不到该轮回答时（例如重启后自动续接是全新的一轮）先从服务端重新拉一次会话。
   */
  async function resumeLiveTurn(projectId: string, sessionId: string): Promise<boolean> {
    if (!sessionId) return false
    const key = conversationKey(projectId, sessionId)
    if (isKeyBusy(key)) return false
    // 没打开过的后台会话不必续接：切过去时会重新从服务端拉取
    if (activeSessionId(projectId) !== sessionId && !chats.value[sessionId]) return false
    const live = await getLiveAiChatTurn(sessionId)
    if (!live.active || !live.turn_id || isKeyBusy(key)) return false
    let assistant = chats.value[sessionId]?.find(
      (item) => item.serverId === live.assistant_message_id,
    )
    if (!assistant) {
      const detail = await getAiChatSession(sessionId).catch(() => null)
      if (!detail) return false
      chats.value = {
        ...chats.value,
        [sessionId]: detail.messages.map(messageFromDto),
      }
      assistant = chats.value[sessionId]?.find(
        (item) => item.serverId === live.assistant_message_id,
      )
    }
    if (!assistant) return false
    if (isKeyBusy(key)) return false

    assistant.blocks = []
    assistant.text = ''
    assistant.error = ''
    assistant.streaming = true
    assistant.startedAt = assistant.startedAt ?? Date.now()

    const run: ActiveRun = { projectId, sessionId, controller: new AbortController() }
    const { controller } = run
    addRun(run)
    try {
      await streamAiChatTurn(
        live.turn_id,
        (event) => applyEvent(run, assistant.id, event),
        controller.signal,
      )
    } catch {
      // 续接失败（轮次刚好结束被回收等）：以数据库内容为准重新拉一次会话
      if (!controller.signal.aborted) {
        const detail = await getAiChatSession(sessionId).catch(() => null)
        if (detail) {
          chats.value = { ...chats.value, [sessionId]: detail.messages.map(messageFromDto) }
        }
      }
    } finally {
      removeRun(controller)
      patchMessage(sessionId, assistant.id, (message) => {
        message.streaming = false
      })
      void refreshSessions(projectId).catch(() => undefined)
    }
    return true
  }

  /** 会话事件订阅的重连间隔：后端重启重建期间会一直连不上，重试到恢复为止。 */
  const SESSION_WATCH_RETRY_MS = 3000

  function stopSessionWatch(projectId: string) {
    const current = sessionWatches[projectId]
    if (!current) return
    delete sessionWatches[projectId]
    current.controller.abort()
  }

  /**
   * 订阅会话级事件：后端自己发起新一轮（如自举重启后的自动续接）时，已经打开的页面
   * 也能立刻跟上。连接断开视为后端重启，稍后自动重连。
   */
  function startSessionWatch(projectId: string, sessionId: string) {
    stopSessionWatch(projectId)
    if (!sessionId) return
    const controller = new AbortController()
    const entry = { sessionId, controller }
    sessionWatches[projectId] = entry
    const retry = () => {
      // 已被主动停止或切换了会话就不再重连
      if (sessionWatches[projectId] !== entry) return
      delete sessionWatches[projectId]
      window.setTimeout(() => {
        if (sessionWatches[projectId]) return
        if (activeSessionId(projectId) !== sessionId) return
        startSessionWatch(projectId, sessionId)
      }, SESSION_WATCH_RETRY_MS)
    }
    void streamAiChatSessionEvents(
      sessionId,
      (event) => {
        if (sessionWatches[projectId] !== entry) return
        handleSessionEvent(projectId, sessionId, event)
      },
      controller.signal,
    ).then(retry, retry)
  }

  /** 以数据库内容为准刷新会话：用于后端跑完一轮但页面没跟着渲染的情形。 */
  async function reloadSession(projectId: string, sessionId: string) {
    if (activeSessionId(projectId) !== sessionId || isKeyBusy(sessionId)) return
    const detail = await getAiChatSession(sessionId).catch(() => null)
    if (!detail || isKeyBusy(sessionId)) return
    chats.value = { ...chats.value, [sessionId]: detail.messages.map(messageFromDto) }
    void refreshSessions(projectId).catch(() => undefined)
  }

  function handleSessionEvent(projectId: string, sessionId: string, event: AiChatSessionEvent) {
    if (event.type === 'turn_finished') {
      // 本地正在跟着流式渲染时由流自己收尾，这里只处理漏掉的那一轮
      void reloadSession(projectId, sessionId)
      return
    }
    if (event.type === 'state') {
      if (event.active) {
        void resumeLiveTurn(projectId, sessionId).catch(() => undefined)
        return
      }
      // 断线期间后端已经跑完一轮：本地最后一条消息落后就整段刷新
      const local = chats.value[sessionId] ?? []
      const last = [...local].reverse().find((item) => item.serverId)?.serverId ?? ''
      if (last !== (event.last_message_id ?? '')) void reloadSession(projectId, sessionId)
      return
    }
    void resumeLiveTurn(projectId, sessionId).catch(() => undefined)
  }

  /** 只给已经打开过会话列表的项目保持订阅，并把订阅跟到当前会话上。 */
  function syncSessionWatches() {
    const loaded = new Set(Object.keys(sessions.value))
    for (const projectId of Object.keys(sessionWatches)) {
      if (!loaded.has(projectId)) stopSessionWatch(projectId)
    }
    for (const projectId of loaded) {
      const sessionId = activeSessionId(projectId)
      if (sessionWatches[projectId]?.sessionId === sessionId) continue
      startSessionWatch(projectId, sessionId)
    }
  }

  watch([activeSessionIds, sessions], syncSessionWatches, { immediate: true })

  /**
   * 前端热更新后重新接上仍在进行的回答。
   * 热更新只保留 state，旧流的 controller 已作废（setup 里已中断，后端与连接解耦会继续跑完）：
   * 这里按会话从服务端回放续接；服务端那一轮已经结束时把遗留的运行态收尾，避免界面卡住。
   */
  async function reconnectAfterHmr(): Promise<void> {
    if (!inheritedRuns.length) return
    const targets = inheritedRuns.splice(0)
    // 热更新的状态合并（pinia 把旧 state 拷进新 ref）发生在 setup 返回之后，等一帧再判断
    await Promise.resolve()
    for (const run of targets) {
      if (!run.sessionId) {
        // 草稿会话的流断在半路：拿不到会话就不再有可续接的轮次
        settleConversation(draftKey(run.projectId), '连接已中断')
        continue
      }
      const key = conversationKey(run.projectId, run.sessionId)
      if (isKeyBusy(key)) continue
      const resumed = await resumeLiveTurn(run.projectId, run.sessionId).catch(() => false)
      if (resumed || isKeyBusy(key)) continue
      settleConversation(key)
      void reloadSession(run.projectId, run.sessionId).catch(() => undefined)
    }
  }

  // 热更新后（store 被重新 setup）自动续接一次；组件重新挂载时也会再调一次，重复调用无副作用
  if (inheritedRuns.length) void reconnectAfterHmr().catch(() => undefined)

  async function send(
    projectId: string,
    text: string,
    images: string[] = [],
    references: AiChatReference[] = [],
    options: {
      skill?: AiChatSkill
      activeFile?: string
      /** 编辑历史消息：本地截断到该消息之前，并通知后端截断其后的记录 */
      edit?: { localId: string; serverId?: string }
    } = {},
  ) {
    const content = text.trim()
    const attachments = images.filter(Boolean)
    const refs = references.filter((ref) => ref.path)
    const skill = options.skill
    const activeFile = options.activeFile?.trim() ?? ''
    if (
      (!content && attachments.length === 0 && refs.length === 0 && !skill) ||
      isBusy(projectId)
    ) {
      return
    }

    const key = currentKey(projectId)
    const sessionId = activeSessionId(projectId)
    const assistantId = uid('msg')
    const modelId = selectedModelId.value
    const skillRef: AiChatSkillRef | undefined = skill
      ? {
          id: skill.id,
          name: skill.name,
          slash: skill.slash,
          ...(activeFile && skill.context.includes('active_file') ? { active_file: activeFile } : {}),
        }
      : undefined

    const current = chats.value[key] ?? []
    let base = current
    if (options.edit) {
      const editIndex = current.findIndex((item) => item.id === options.edit?.localId)
      if (editIndex >= 0) base = current.slice(0, editIndex)
    }

    chats.value = {
      ...chats.value,
      [key]: [
        ...base,
        {
          id: uid('msg'),
          role: 'user',
          text: content,
          images: [...attachments],
          references: [...refs],
          ...(skillRef ? { skill: skillRef } : {}),
          blocks: [],
          error: '',
          streaming: false,
        },
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          images: [],
          references: [],
          blocks: [],
          error: '',
          streaming: true,
          modelId,
          startedAt: Date.now(),
        },
      ],
    }

    const editServerId = options.edit?.serverId ?? ''
    await runStream(projectId, assistantId, (onEvent, signal) =>
      streamAiChat(
        projectId,
        {
          message: content,
          images: attachments,
          references: refs,
          mode: mode(projectId),
          approval_mode: approvalMode(projectId),
          model_id: modelId,
          session_id: sessionId,
          ...(skill ? { skill_id: skill.id } : {}),
          ...(activeFile ? { active_file: activeFile } : {}),
          ...(editServerId ? { edit_message_id: editServerId } : {}),
        },
        onEvent,
        signal,
      ),
      sessionId,
    )
  }

  /** 重试某轮回答：已落库的轮次走服务端截断重试，未落库的本地失败轮次直接重新发送 */
  async function retry(projectId: string, assistantMessageId: string) {
    if (isBusy(projectId)) return
    const key = currentKey(projectId)
    const list = chats.value[key] ?? []
    const assistantIndex = list.findIndex((item) => item.id === assistantMessageId)
    if (assistantIndex < 0) return
    let userIndex = assistantIndex - 1
    while (userIndex >= 0 && list[userIndex]?.role !== 'user') userIndex -= 1
    if (userIndex < 0) return
    const userMessage = list[userIndex]
    const assistantMessage = list[assistantIndex]
    if (!userMessage || !assistantMessage) return

    const sessionId = activeSessionId(projectId)
    const serverMessageId = assistantMessage.serverId ?? ''
    const assistantId = uid('msg')
    const modelId = selectedModelId.value
    chats.value = {
      ...chats.value,
      [key]: [
        ...list.slice(0, userIndex),
        {
          ...userMessage,
          id: uid('msg'),
          serverId: undefined,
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
          references: [],
          blocks: [],
          error: '',
          streaming: true,
          modelId,
          startedAt: Date.now(),
        },
      ],
    }

    if (sessionId && serverMessageId) {
      await runStream(projectId, assistantId, (onEvent, signal) =>
        retryAiChat(
          projectId,
          {
            session_id: sessionId,
            message_id: serverMessageId,
            model_id: modelId,
            mode: mode(projectId),
            approval_mode: approvalMode(projectId),
          },
          onEvent,
          signal,
        ),
        sessionId,
      )
      return
    }

    const skillId = userMessage.skill?.id ?? ''
    const activeFile = userMessage.skill?.active_file ?? ''
    await runStream(projectId, assistantId, (onEvent, signal) =>
      streamAiChat(
        projectId,
        {
          message: userMessage.text,
          images: userMessage.images.filter(Boolean),
          references: userMessage.references,
          mode: mode(projectId),
          approval_mode: approvalMode(projectId),
          model_id: modelId,
          session_id: sessionId,
          ...(skillId ? { skill_id: skillId } : {}),
          ...(activeFile ? { active_file: activeFile } : {}),
        },
        onEvent,
        signal,
      ),
      sessionId,
    )
  }

  /** 回退到某条用户消息之前：按需恢复文件检查点并删除该消息及其后的对话 */
  async function rewind(
    projectId: string,
    userMessageId: string,
    restoreCode = true,
  ): Promise<AiChatRewindResult | null> {
    if (isBusy(projectId)) return null
    const key = currentKey(projectId)
    const list = chats.value[key] ?? []
    const index = list.findIndex((item) => item.id === userMessageId)
    if (index < 0 || list[index]?.role !== 'user') return null
    const message = list[index]
    const sessionId = activeSessionId(projectId)
    const serverId = message?.serverId ?? ''

    let result: AiChatRewindResult = {
      removed_messages: list.length - index,
      restored_files: [],
      failed_files: [],
    }
    if (sessionId && serverId) {
      result = await rewindAiChatSession(sessionId, {
        message_id: serverId,
        restore_code: restoreCode,
      })
    }

    chats.value = { ...chats.value, [key]: list.slice(0, index) }
    if (sessionId) void refreshSessions(projectId).catch(() => undefined)
    return result
  }

  /** 手动压缩当前会话上下文 */
  async function compactSession(projectId: string): Promise<AiChatCompactResult | null> {
    if (isBusy(projectId)) return null
    const sessionId = activeSessionId(projectId)
    if (!sessionId) return null
    const result = await compactAiChatSession(sessionId, {
      model_id: selectedModelId.value,
    })
    void refreshSessions(projectId).catch(() => undefined)
    return result
  }

  /** 从指定消息处分叉出新会话并切换过去；原会话仍在跑也不影响（新会话是独立的一轮） */
  async function forkSession(projectId: string, messageId?: string) {
    const sessionId = activeSessionId(projectId)
    if (!sessionId) return null
    let serverMessageId = ''
    if (messageId) {
      const target = messages(projectId).find((item) => item.id === messageId)
      serverMessageId = target?.serverId ?? ''
    }
    const created = await forkAiChatSession(sessionId, serverMessageId || undefined)
    await refreshSessions(projectId)
    setActiveSession(projectId, created.id)
    await loadSession(created.id)
    return created
  }

  function stop(projectId: string) {
    const key = currentKey(projectId)
    const run = findRun(key)
    // 回答已与连接解耦，必须显式通知后端中断，否则它会继续跑完
    const sessionId = run?.sessionId || activeSessionId(projectId)
    if (sessionId) void stopAiChatTurn(sessionId).catch(() => undefined)
    if (!run) return
    run.controller.abort()
    removeRun(run.controller)
    settleConversation(key, '已停止')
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

  async function answerQuestion(
    projectId: string,
    questionId: string,
    answers: string[][],
    canceled = false,
  ) {
    let target: Extract<AiChatBlock, { type: 'tool' }> | undefined
    for (const message of messages(projectId)) {
      target = message.blocks.find(
        (item): item is Extract<AiChatBlock, { type: 'tool' }> =>
          item.type === 'tool' && item.question?.id === questionId,
      )
      if (target) break
    }
    const question = target?.question
    if (question) {
      question.state = canceled ? 'canceled' : 'answered'
      if (!canceled) question.answers = answers
    }
    try {
      await resolveAiQuestion(questionId, answers, canceled)
    } catch (error) {
      if (question) question.state = 'pending'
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
    skills,
    loadSkills,
    projectSkills,
    sessionList,
    activeSessionId,
    loadSessions,
    openSession,
    newChat,
    renameSession,
    setSessionPinned,
    deleteSession,
    compactSession,
    forkSession,
    // 会话内容也交给 state，热更新时不会把正在看的对话整段清空
    chats,
    messages,
    isBusy,
    isSessionBusy,
    send,
    retry,
    rewind,
    stop,
    approve,
    answerQuestion,
    reconnectAfterHmr,
    stopSessionWatch,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useAiChatStore, import.meta.hot))
}
