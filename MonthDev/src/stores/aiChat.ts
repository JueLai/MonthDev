import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'
import {
  createAiModel,
  deleteAiModel,
  listAiModels,
  resolveAiApproval,
  streamAiChat,
  type AiApprovalMode,
  type AiChatEvent,
  type AiChatHistoryItem,
  type AiChatMode,
  type AiModelConfig,
  type AiToolDetail,
  type CreateAiModelInput,
} from '../api/aiChat'

export interface AiToolApproval {
  id: string
  state: 'pending' | 'approved' | 'rejected'
}

export type AiChatBlock =
  | { type: 'text'; text: string }
  | {
      type: 'tool'
      id: string
      tool: string
      title: string
      summary: string
      state: 'running' | 'done' | 'error'
      detail: AiToolDetail | null
      approval: AiToolApproval | null
    }

export interface AiChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  blocks: AiChatBlock[]
  error: string
  streaming: boolean
}

const MODEL_KEY = 'monthdev.ai.model'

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

export const useAiChatStore = defineStore('aiChat', () => {
  const models = ref<AiModelConfig[]>([])
  const selectedModelId = ref(readModel())
  const chats = ref<Record<string, AiChatMessage[]>>({})
  const busy = ref<Record<string, boolean>>({})
  const modes = ref<Record<string, AiChatMode>>({})
  const approvalModes = ref<Record<string, AiApprovalMode>>({})
  const chatIds: Record<string, string> = {}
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
  }

  function approvalMode(projectId: string): AiApprovalMode {
    return approvalModes.value[projectId] ?? 'ask'
  }

  function setApprovalMode(projectId: string, value: AiApprovalMode) {
    approvalModes.value = { ...approvalModes.value, [projectId]: value }
  }

  function messages(projectId: string) {
    return chats.value[projectId] ?? []
  }

  function isBusy(projectId: string) {
    return Boolean(busy.value[projectId])
  }

  function patchMessage(
    projectId: string,
    messageId: string,
    updater: (message: AiChatMessage) => void,
  ) {
    const target = chats.value[projectId]?.find((item) => item.id === messageId)
    if (target) updater(target)
  }

  function appendText(message: AiChatMessage, text: string) {
    if (!text) return
    const last = message.blocks[message.blocks.length - 1]
    if (last && last.type === 'text') last.text += text
    else message.blocks.push({ type: 'text', text })
  }

  function historyFor(projectId: string): AiChatHistoryItem[] {
    const items: AiChatHistoryItem[] = []
    for (const message of messages(projectId)) {
      if (message.role === 'user') {
        if (message.text.trim()) items.push({ role: 'user', content: message.text })
        continue
      }
      const text = message.blocks
        .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
        .map((block) => block.text)
        .join('\n')
        .trim()
      if (text) items.push({ role: 'assistant', content: text })
    }
    return items.slice(-40)
  }

  function applyEvent(projectId: string, messageId: string, event: AiChatEvent) {
    patchMessage(projectId, messageId, (message) => {
      if (event.type === 'delta') {
        appendText(message, event.text)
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
        message.error = event.error || ''
        message.streaming = false
        return
      }
      if (event.type === 'error') {
        message.error = event.message
        message.streaming = false
      }
    })
  }

  async function send(projectId: string, text: string) {
    const content = text.trim()
    if (!content || busy.value[projectId]) return

    const history = historyFor(projectId)
    const chatId = chatIds[projectId] ?? uid('chat')
    chatIds[projectId] = chatId
    const assistantId = uid('msg')

    chats.value = {
      ...chats.value,
      [projectId]: [
        ...messages(projectId),
        {
          id: uid('msg'),
          role: 'user',
          text: content,
          blocks: [],
          error: '',
          streaming: false,
        },
        {
          id: assistantId,
          role: 'assistant',
          text: '',
          blocks: [],
          error: '',
          streaming: true,
        },
      ],
    }
    busy.value = { ...busy.value, [projectId]: true }

    const controller = new AbortController()
    controllers[projectId] = controller
    try {
      await streamAiChat(
        projectId,
        {
          message: content,
          mode: mode(projectId),
          approval_mode: approvalMode(projectId),
          model_id: selectedModelId.value,
          chat_id: chatId,
          history,
        },
        (event) => applyEvent(projectId, assistantId, event),
        controller.signal,
      )
    } catch (error) {
      patchMessage(projectId, assistantId, (message) => {
        message.error =
          controller.signal.aborted && error instanceof DOMException
            ? '已停止'
            : error instanceof Error
              ? error.message
              : '请求失败，请稍后重试'
      })
    } finally {
      delete controllers[projectId]
      patchMessage(projectId, assistantId, (message) => {
        message.streaming = false
      })
      busy.value = { ...busy.value, [projectId]: false }
    }
  }

  function stop(projectId: string) {
    controllers[projectId]?.abort()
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

  function reset(projectId: string) {
    controllers[projectId]?.abort()
    delete chatIds[projectId]
    const next = { ...chats.value }
    delete next[projectId]
    chats.value = next
  }

  return {
    models,
    selectedModelId,
    selectModel,
    loadModels,
    addModel,
    removeModel,
    mode,
    setMode,
    approvalMode,
    setApprovalMode,
    messages,
    isBusy,
    send,
    stop,
    approve,
    reset,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useAiChatStore, import.meta.hot))
}
