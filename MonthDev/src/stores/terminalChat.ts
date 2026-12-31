import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'
import {
  resetTerminalChat,
  runTerminalCommand,
  stopTerminalChat,
  streamTerminalChat,
  type TerminalChatMode,
  type TerminalChatStep,
} from '../api/terminal'
import { getErrorMessage } from '../api/client'

export type TerminalChatBlock =
  | { type: 'text'; text: string }
  | { type: 'step'; step: TerminalChatStep }
  | { type: 'command'; command: string }

export interface TerminalChatMessage {
  id: string
  role: 'user' | 'assistant'
  /** 仅用户消息使用 */
  text: string
  /** 仅用户消息使用：随消息发送的图片 data URL */
  images?: string[]
  blocks: TerminalChatBlock[]
  error: string
  streaming: boolean
  /** 仅助手消息使用：本轮结束时的状态，max_steps 时界面给“继续”按钮 */
  status?: 'done' | 'error' | 'max_steps' | 'stopped'
  /** 仅助手消息使用：本次请求允许的最大步数 */
  maxSteps?: number
  /** 仅助手消息使用：已经写入终端但输出还没回来的命令 */
  pendingCommand?: string
}

export interface TerminalChatSendOptions {
  images?: string[]
  modelId?: string
}

let seq = 0

function uid() {
  seq += 1
  return `chat-${Date.now()}-${seq}`
}

export const useTerminalChatStore = defineStore('terminalChat', () => {
  const chats = ref<Record<string, TerminalChatMessage[]>>({})
  const busy = ref<Record<string, boolean>>({})
  const modes = ref<Record<string, TerminalChatMode>>({})
  /** 每个会话当前轮次的 controller：「停止」时用它断开流 */
  const controllers = new Map<string, AbortController>()

  function messages(sessionId: string) {
    return chats.value[sessionId] ?? []
  }

  function isBusy(sessionId: string) {
    return Boolean(busy.value[sessionId])
  }

  function mode(sessionId: string): TerminalChatMode {
    return modes.value[sessionId] ?? 'auto'
  }

  function setMode(sessionId: string, value: TerminalChatMode) {
    modes.value = { ...modes.value, [sessionId]: value }
  }

  function push(sessionId: string, message: TerminalChatMessage) {
    chats.value = {
      ...chats.value,
      [sessionId]: [...(chats.value[sessionId] ?? []), message],
    }
  }

  function patchMessage(
    sessionId: string,
    id: string,
    updater: (message: TerminalChatMessage) => void,
  ) {
    const target = chats.value[sessionId]?.find((item) => item.id === id)
    if (target) updater(target)
  }

  async function requestReply(
    projectId: string,
    sessionId: string,
    content: string,
    images: string[] = [],
    modelId = '',
  ) {
    const id = uid()
    push(sessionId, {
      id,
      role: 'assistant',
      text: '',
      blocks: [],
      error: '',
      streaming: true,
    })

    const controller = new AbortController()
    controllers.set(sessionId, controller)

    try {
      await streamTerminalChat(
        projectId,
        sessionId,
        content,
        mode(sessionId),
        (event) => {
          if (event.type === 'delta') {
            const chunk = event.text
            patchMessage(sessionId, id, (message) => {
              const last = message.blocks[message.blocks.length - 1]
              if (last && last.type === 'text') {
                last.text += chunk
              } else if (chunk) {
                message.blocks.push({ type: 'text', text: chunk })
              }
            })
          } else if (event.type === 'step_start') {
            const command = event.command
            patchMessage(sessionId, id, (message) => {
              message.pendingCommand = command
            })
          } else if (event.type === 'step') {
            const step = event.step
            patchMessage(sessionId, id, (message) => {
              // 输出回来了：卸下“正在执行”提示
              if (message.pendingCommand === step.command) message.pendingCommand = ''
              message.blocks.push({ type: 'step', step })
            })
          } else if (event.type === 'command') {
            const command = event.command
            patchMessage(sessionId, id, (message) => {
              if (!command) return
              const exists = message.blocks.some(
                (block) => block.type === 'command' && block.command === command,
              )
              if (!exists) message.blocks.push({ type: 'command', command })
            })
          } else if (event.type === 'done') {
            const result = event.result
            patchMessage(sessionId, id, (message) => {
              if (!message.blocks.length) {
                const fallback = result.text || result.reply
                if (fallback) message.blocks.push({ type: 'text', text: fallback })
              }
              message.error = result.error || ''
              message.status = result.status
              message.maxSteps = result.max_steps
              message.pendingCommand = ''
              message.streaming = false
            })
          } else if (event.type === 'error') {
            const message = event.message
            patchMessage(sessionId, id, (item) => {
              item.error = message
              item.pendingCommand = ''
              item.streaming = false
            })
          }
        },
        controller.signal,
        { images, modelId },
      )
      if (controller.signal.aborted) {
        patchMessage(sessionId, id, (message) => {
          message.status = 'stopped'
          message.error = ''
          message.pendingCommand = ''
          message.streaming = false
        })
      }
    } catch (error) {
      const aborted = controller.signal.aborted
      patchMessage(sessionId, id, (message) => {
        // 主动停止不是错误：只标 stopped，不弹红字
        if (aborted) {
          message.status = 'stopped'
          message.error = ''
        } else {
          message.error = getErrorMessage(error)
        }
        message.pendingCommand = ''
        message.streaming = false
      })
    } finally {
      if (controllers.get(sessionId) === controller) controllers.delete(sessionId)
      patchMessage(sessionId, id, (message) => {
        message.streaming = false
      })
    }
  }

  async function send(
    projectId: string,
    sessionId: string,
    text: string,
    options: TerminalChatSendOptions = {},
  ) {
    const content = text.trim()
    const images = (options.images ?? []).filter(Boolean)
    if ((!content && images.length === 0) || busy.value[sessionId]) return

    push(sessionId, {
      id: uid(),
      role: 'user',
      text: content,
      ...(images.length ? { images } : {}),
      blocks: [],
      error: '',
      streaming: false,
    })
    busy.value = { ...busy.value, [sessionId]: true }
    try {
      await requestReply(projectId, sessionId, content, images, options.modelId ?? '')
    } finally {
      busy.value = { ...busy.value, [sessionId]: false }
    }
  }

  /** 手动模式下运行命令，并把输出交给 AI 继续处理。 */
  async function runCommand(
    projectId: string,
    sessionId: string,
    command: string,
    modelId = '',
  ) {
    if (busy.value[sessionId]) return ''
    busy.value = { ...busy.value, [sessionId]: true }
    try {
      const result = await runTerminalCommand(projectId, sessionId, command)
      const output = (result.output || '').slice(-8000)
      await requestReply(
        projectId,
        sessionId,
        `我手动运行了命令：\n${command}\n\n终端输出：\n${output || '（无输出）'}\n\n请根据输出判断结果并继续；如果需要更多操作，请给出下一步命令。`,
        [],
        modelId,
      )
      return result.output || ''
    } finally {
      busy.value = { ...busy.value, [sessionId]: false }
    }
  }

  /** 停止本轮：通知后端打断推理 + 向终端写 Ctrl+C，再断开流。终端本身不关。 */
  async function stop(projectId: string, sessionId: string) {
    if (!busy.value[sessionId]) return
    try {
      await stopTerminalChat(projectId, sessionId)
    } catch {
      // 会话已结束时后端会 404，前端照常断开本地流
    }
    controllers.get(sessionId)?.abort()
  }

  async function reset(projectId: string, sessionId: string) {
    if (busy.value[sessionId]) return
    try {
      await resetTerminalChat(projectId, sessionId)
    } catch {
      // 会话已结束时后端可能返回 404，前端照常清空本地记录
    }
    const next = { ...chats.value }
    delete next[sessionId]
    chats.value = next
  }

  return { chats, busy, modes, messages, isBusy, mode, setMode, send, runCommand, stop, reset }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTerminalChatStore, import.meta.hot))
}
