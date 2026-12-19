/** 代码页 AI 助手：Chat / Agent 两种模式，支持命令与写操作的审批。 */

import { randomUUID } from 'node:crypto'

import { settings } from '../../config.js'
import { AsyncQueue } from '../../lib/asyncQueue.js'
import { HttpError } from '../../lib/errors.js'
import * as aiModels from '../aiModels.js'
import { createExecution, type ProcessRunner } from '../execution/index.js'
import { getProject, projectPath } from '../projects.js'
import * as chatSessions from './chatSessions.js'
import { buildChatPrompt } from './prompts.js'
import { OpenAICompatibleProvider } from './providers.js'
import { TOOL_DEFS, TOOL_META, createToolContext, executeTool } from './tools.js'
import { type Dict, type ToolCall, type ToolOutcome } from './types.js'

const APPROVAL_TIMEOUT = 600
const PERSIST_INTERVAL = 1000
const TITLE_TIMEOUT_MS = 10_000
const TITLE_WAIT_MS = 2500
const TITLE_MAX_LENGTH = 20

const CHAT_TOOLS = new Set(['list_files', 'read_file', 'search_code', 'git_status', 'git_diff'])
const AGENT_TOOLS = new Set([...CHAT_TOOLS, 'write_file', 'apply_patch', 'delete_file', 'run_command'])
const APPROVAL_TOOLS = new Set(['write_file', 'apply_patch', 'delete_file', 'run_command'])

function toolDefs(mode: string): Dict[] {
  const allowed = mode === 'agent' ? AGENT_TOOLS : CHAT_TOOLS
  return TOOL_DEFS.filter((item) => allowed.has(String((item.function as Dict).name)))
}

interface PendingApproval {
  resolve: (approved: boolean) => void
}

const _pending = new Map<string, PendingApproval>()
/** 正在回复中的会话，避免同一会话并发写入消息。 */
const _busySessions = new Set<string>()
const _runner: ProcessRunner = createExecution().runner

export function resolveApproval(approvalId: string, approved: boolean): void {
  const item = _pending.get(approvalId)
  if (!item) throw new HttpError(404, '审批请求不存在或已结束')
  item.resolve(approved)
}

function waitApproval(approvalId: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolve(value)
    }
    const onAbort = (): void => finish(false)
    const timer = setTimeout(() => finish(false), APPROVAL_TIMEOUT * 1000)
    signal.addEventListener('abort', onAbort, { once: true })
    _pending.set(approvalId, { resolve: finish })
  })
}

function toolSummary(call: ToolCall): string {
  const args = call.arguments ?? {}
  for (const key of ['path', 'command', 'pattern', 'query']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 120)
  }
  return call.name
}

function approvalDetail(name: string, args: Dict): Dict {
  if (name === 'run_command') {
    return { command: String(args.command ?? ''), cwd: String(args.cwd ?? '.') }
  }
  if (name === 'write_file' || name === 'apply_patch' || name === 'delete_file') {
    return { path: String(args.path ?? '') }
  }
  return {}
}

function resolveModel(modelId: string): Dict {
  const model = aiModels.effectiveModel(modelId)
  if (Object.keys(model).length === 0) {
    throw new HttpError(400, '还没有接入模型，请在模型菜单中选择“接入模型”')
  }
  return model
}

/** 过滤出合法的图片 data URL。 */
function imageList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => /^data:image\/[a-z0-9.+-]+;base64,/i.test(item))
}

/** 构造用户消息内容：无图片时保持纯文本，有图片时使用 OpenAI 兼容的多模态分段格式。 */
function userContent(text: string, images: string[]): unknown {
  if (images.length === 0) return text
  const parts: Dict[] = []
  if (text) parts.push({ type: 'text', text })
  for (const url of images) parts.push({ type: 'image_url', image_url: { url } })
  return parts
}

/** 把落库历史转成模型消息，沿用原有 8000 字符截断与图片处理规则。 */
function contextMessages(history: chatSessions.HistoryItem[]): Dict[] {
  const items: Dict[] = []
  for (const item of history) {
    const content = item.content.slice(0, 8000)
    if (item.role === 'user') {
      const images = imageList(item.images)
      if (content || images.length) {
        items.push({ role: 'user', content: userContent(content, images) })
      }
    } else if (content) {
      items.push({ role: 'assistant', content })
    }
  }
  return items
}

function appendTextBlock(blocks: Dict[], text: string): void {
  if (!text) return
  const last = blocks[blocks.length - 1]
  if (last && last.type === 'text') last.text = String(last.text ?? '') + text
  else blocks.push({ type: 'text', text })
}

/** 思考内容单独成块，连续增量合并到同一个思考块中。 */
function appendThinkBlock(blocks: Dict[], text: string): void {
  if (!text) return
  const last = blocks[blocks.length - 1]
  if (last && last.type === 'think') last.text = String(last.text ?? '') + text
  else blocks.push({ type: 'think', text })
}

function findToolBlock(blocks: Dict[], id: unknown): Dict | undefined {
  return blocks.find((block) => block.type === 'tool' && block.id === id)
}

/** 按前端约定同步工具卡片与审批状态，保证落库 blocks 可直接还原界面。 */
function applyAssistantEvent(blocks: Dict[], event: Dict): void {
  if (event.type === 'delta') {
    appendTextBlock(blocks, String(event.text ?? ''))
    return
  }
  if (event.type === 'think_delta') {
    appendThinkBlock(blocks, String(event.text ?? ''))
    return
  }
  if (event.type === 'tool_start') {
    blocks.push({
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
    const block = findToolBlock(blocks, event.id)
    if (block) {
      block.state = event.state
      block.summary = event.summary
      block.detail = event.detail ?? null
    }
    return
  }
  if (event.type === 'approval_required') {
    const block = findToolBlock(blocks, event.id)
    if (block) {
      block.approval = { id: event.approval_id, state: 'pending' }
      if (event.detail) block.detail = event.detail
    }
    return
  }
  if (event.type === 'approval_result') {
    for (const block of blocks) {
      if (block.type !== 'tool') continue
      const approval = block.approval as Dict | null
      if (approval && approval.id === event.approval_id) {
        approval.state = event.approved ? 'approved' : 'rejected'
      }
    }
  }
}

function settleBlocks(blocks: Dict[]): void {
  for (const block of blocks) {
    if (block.type !== 'tool') continue
    if (block.state === 'running') block.state = 'stopped'
    const approval = block.approval as Dict | null
    if (approval && approval.state === 'pending') approval.state = 'canceled'
  }
}

function blocksText(blocks: Dict[]): string {
  return blocks
    .filter((block) => block.type === 'text')
    .map((block) => String(block.text ?? ''))
    .join('\n')
    .trim()
}

/** 清理模型返回的标题文本，异常时回退到用户消息前缀。 */
function cleanTitle(raw: string, message: string, hasImages: boolean): string {
  const line =
    raw
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find(Boolean) ?? ''
  let title = line.replace(/^["'“”‘’`《【\[]+|["'“”‘’`》】\]]+$/g, '')
  title = title.replace(/^(会话)?标题[:：]\s*/u, '').trim()
  title = title.replace(/[。.!！?？,，;；:：]+$/g, '').trim()
  if (!title) return chatSessions.autoTitle(message, hasImages)
  return title.slice(0, TITLE_MAX_LENGTH)
}

/** 用当前会话模型生成简短标题，失败时回退到首条消息前缀。 */
async function generateTitle(model: Dict, message: string, hasImages: boolean): Promise<string> {
  const fallback = chatSessions.autoTitle(message, hasImages)
  if (!message.trim()) return fallback
  try {
    const provider = new OpenAICompatibleProvider([], { ...model, temperature: 0.3 })
    const result = await provider.complete(
      [
        {
          role: 'system',
          content:
            '你是会话标题生成器。根据用户的第一条消息，用中文生成一个简短标题：不超过 16 个字，概括主题，不要引号、标点、序号或“标题：”前缀，只输出标题本身。',
        },
        { role: 'user', content: `用户消息：\n${message.slice(0, 2000)}` },
      ],
      AbortSignal.timeout(TITLE_TIMEOUT_MS)
    )
    return cleanTitle(result.content, message, hasImages)
  } catch {
    return fallback
  }
}

/** 等待标题生成（与对话并行）；超时后让其在后台继续写库，不阻塞对话收尾。 */
async function settleTitle(
  sessionId: string,
  fallbackTitle: string,
  task: Promise<string>
): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve(''), TITLE_WAIT_MS)
  })
  const title = await Promise.race([task, timeout])
  if (timer) clearTimeout(timer)
  if (title) {
    chatSessions.applyGeneratedTitle(sessionId, fallbackTitle, title)
    return
  }
  void task
    .then((late) => {
      if (late) chatSessions.applyGeneratedTitle(sessionId, fallbackTitle, late)
    })
    .catch(() => undefined)
}

function errorOutcome(message: string): ToolOutcome {
  return {
    result: { error: message },
    tool: 'read',
    title: '',
    summary: message,
    detail: { output: [message] },
    state: 'error',
    finished: false,
    finish_summary: '',
    verification: '',
    next_steps: '',
    open_questions: [],
    progress: null,
    acceptance: null,
  }
}

async function gitSummary(root: string): Promise<string> {
  try {
    const status = await _runner.run('git status --short', root, 15)
    const branch = await _runner.run('git branch --show-current', root, 10)
    if (status.exit_code !== 0) return '不是 Git 仓库或 git 不可用'
    const branchName = (branch.stdout || '').trim() || '-'
    const changes = (status.stdout || '').trim()
    if (!changes) return `分支 ${branchName}，工作区干净`
    return `分支 ${branchName}，未提交改动：\n${changes.slice(0, 1200)}`
  } catch {
    return 'Git 状态未知'
  }
}

async function askApproval(
  call: ToolCall,
  tool: string,
  title: string,
  emit: (event: Dict) => void,
  signal: AbortSignal
): Promise<boolean> {
  const approvalId = randomUUID().replace(/-/g, '').slice(0, 12)
  emit({
    type: 'approval_required',
    approval_id: approvalId,
    id: call.id,
    tool,
    title,
    summary: toolSummary(call),
    detail: approvalDetail(call.name, call.arguments ?? {}),
  })
  const approved = await waitApproval(approvalId, signal)
  _pending.delete(approvalId)
  if (!signal.aborted) emit({ type: 'approval_result', approval_id: approvalId, approved })
  return approved
}

interface TurnOptions {
  projectId: string
  sessionId: string
  message: string
  images: string[]
  payload: Dict
  emit: (event: Dict) => void
  signal: AbortSignal
}

async function runChat(options: TurnOptions): Promise<Dict> {
  const { projectId, sessionId, message, images, payload, emit, signal } = options
  const root = projectPath(projectId)
  getProject(projectId)

  const mode = String(payload.mode ?? 'agent')
  const approvalMode = String(payload.approval_mode ?? 'ask')
  const modelId = String(payload.model_id ?? '')
  const model = resolveModel(modelId)

  const provider = new OpenAICompatibleProvider(toolDefs(mode), model)
  const environment = _runner.describe()

  // 历史在写入本轮消息之前读取，避免把当前提问重复带入上下文
  const history = contextMessages(chatSessions.loadHistory(sessionId))
  const turn = await chatSessions.prepareTurn({
    sessionId,
    projectId,
    message,
    images,
    modelId,
    mode,
    approvalMode,
  })
  const created = !String(payload.session_id ?? '').trim()
  if (created) emit({ type: 'session', session_id: sessionId })

  const hasImages = images.length > 0
  const fallbackTitle = chatSessions.autoTitle(message, hasImages)
  // 新会话的默认标题由 AI 生成，与对话流并行执行
  const titleTask = turn.needsTitle ? generateTitle(model, message, hasImages) : null

  const messages: Dict[] = [
    {
      role: 'system',
      content: buildChatPrompt(mode, environment, root, await gitSummary(root)),
    },
    ...history,
    { role: 'user', content: userContent(message, images) },
  ]

  const blocks: Dict[] = []
  let lastFlush = 0

  const flush = (status?: string, error?: string): void => {
    chatSessions.updateAssistant(turn.assistantMessageId, {
      blocks,
      ...(status !== undefined ? { status } : {}),
      ...(error !== undefined ? { error } : {}),
    })
    lastFlush = Date.now()
  }

  const emitEvent = (event: Dict): void => {
    applyAssistantEvent(blocks, event)
    emit(event)
    if (event.type === 'delta' || event.type === 'think_delta') {
      if (Date.now() - lastFlush >= PERSIST_INTERVAL) flush()
    } else {
      flush()
    }
  }

  let tokensIn = 0
  let tokensOut = 0
  let cacheHitTokens = 0
  let cacheMissTokens = 0
  let contextTokens = 0
  let reply = ''
  let status = 'done'
  let error = ''
  const started = Date.now()

  const emitDelta = (text: string): void => {
    if (signal.aborted) throw new Error('对话已停止')
    emitEvent({ type: 'delta', text })
  }

  const emitThinkDelta = (text: string): void => {
    if (signal.aborted) throw new Error('对话已停止')
    emitEvent({ type: 'think_delta', text })
  }

  try {
    let finished = false
    const maxSteps = settings.chatMaxSteps
    for (let step = 0; step < maxSteps; step += 1) {
      if (signal.aborted) {
        status = 'stopped'
        finished = true
        break
      }
      if ((Date.now() - started) / 1000 > settings.agentTimeout) {
        status = 'error'
        error = '对话超时，请缩小指令范围'
        finished = true
        break
      }

      const result = await provider.streamComplete(messages, emitDelta, signal, emitThinkDelta)
      tokensIn += result.input_tokens
      tokensOut += result.output_tokens
      cacheHitTokens += result.cache_hit_tokens
      cacheMissTokens += result.cache_miss_tokens
      // 上下文占用取最后一次模型调用的输入 token 数
      if (result.input_tokens > 0) contextTokens = result.input_tokens
      if (result.content) reply = result.content
      messages.push(result.raw_message)

      if (result.tool_calls.length === 0) {
        finished = true
        break
      }

      let canceled = false
      for (const call of result.tool_calls) {
        if (signal.aborted) {
          canceled = true
          break
        }

        const [tool, title] = TOOL_META[call.name] ?? ['read', call.name]
        emitEvent({
          type: 'tool_start',
          id: call.id,
          tool,
          title,
          summary: toolSummary(call),
        })

        let outcome: ToolOutcome
        if (call.error) {
          outcome = { ...errorOutcome(call.error), tool, title }
        } else {
          let approved = true
          if (mode === 'agent' && approvalMode === 'ask' && APPROVAL_TOOLS.has(call.name)) {
            approved = await askApproval(call, tool, title, emitEvent, signal)
            if (!approved && signal.aborted) {
              canceled = true
              break
            }
          }

          if (!approved) {
            outcome = {
              ...errorOutcome('用户拒绝了该操作'),
              tool,
              title,
              summary: '用户已拒绝',
              detail: { output: ['用户拒绝了本次操作'] },
            }
          } else {
            const context = createToolContext({
              run_id: sessionId,
              project_id: projectId,
              root,
              task: {},
              runner: _runner,
              signal,
            })
            outcome = await executeTool(call.name, call.arguments, context)
          }
        }

        if (canceled) break

        emitEvent({
          type: 'tool_end',
          id: call.id,
          tool: outcome.tool,
          title: outcome.title,
          summary: outcome.summary,
          state: outcome.state,
          detail: outcome.detail,
        })
        if (signal.aborted) {
          canceled = true
          break
        }
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(outcome.result),
        })
      }

      if (canceled) {
        status = 'stopped'
        finished = true
        break
      }
    }

    if (!finished) {
      status = 'error'
      error = `达到最大步数（${maxSteps}），对话未完成`
    }
  } catch (caught) {
    if (signal.aborted) {
      status = 'stopped'
      error = ''
    } else if ((caught as Error).name === 'AgentConfigError') {
      status = 'error'
      error = (caught as Error).message
    } else {
      status = 'error'
      error = `AI 调用失败：${(caught as Error).message}`
    }
  }

  if (status === 'done' && !reply) reply = '已完成。'

  settleBlocks(blocks)
  if (status === 'done' && !blocksText(blocks)) appendTextBlock(blocks, reply)
  const finalError = status === 'stopped' ? error || '已停止' : error

  chatSessions.finishTurn({
    sessionId,
    messageId: turn.assistantMessageId,
    blocks,
    content: blocksText(blocks),
    status,
    error: finalError,
    tokensIn,
    tokensOut,
    cacheHitTokens,
    cacheMissTokens,
    contextTokens,
    modelId,
  })

  if (titleTask) await settleTitle(sessionId, fallbackTitle, titleTask)

  return {
    status,
    text: reply,
    error: status === 'stopped' ? '' : error,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    cache_hit_tokens: cacheHitTokens,
    cache_miss_tokens: cacheMissTokens,
    context_tokens: contextTokens,
    model_id: modelId,
  }
}

/** 校验会话当前没有正在进行的回复，避免重试等操作与流式写入冲突。 */
export function assertSessionIdle(sessionId: string): void {
  if (_busySessions.has(sessionId)) throw new HttpError(409, '该会话正在回复中')
}

/** 校验模型配置可用，供需要先做数据变更的接口提前检查。 */
export function assertModelReady(modelId: string): void {
  resolveModel(modelId)
}

/** 校验参数后返回 SSE 事件流；校验失败直接抛 HttpError。 */
export function startStream(
  projectId: string,
  payload: Dict,
  signal?: AbortSignal
): AsyncGenerator<string> {
  const message = String(payload.message ?? '').trim()
  const images = imageList(payload.images)
  if (!message && images.length === 0) {
    throw new HttpError(400, '请输入内容或上传图片')
  }

  const mode = String(payload.mode ?? 'agent')
  if (mode !== 'agent' && mode !== 'chat') throw new HttpError(400, '不支持的对话模式')

  const approvalMode = String(payload.approval_mode ?? 'ask')
  if (approvalMode !== 'auto' && approvalMode !== 'ask') {
    throw new HttpError(400, '不支持的审批模式')
  }

  projectPath(projectId)
  resolveModel(String(payload.model_id ?? ''))

  const requested = String(payload.session_id ?? '').trim()
  if (requested) {
    chatSessions.assertSessionProject(requested, projectId)
    if (_busySessions.has(requested)) throw new HttpError(409, '该会话正在回复中')
  }
  const sessionId = requested || chatSessions.newSessionId()
  _busySessions.add(sessionId)

  return stream(projectId, sessionId, message, images, payload, signal)
}

async function* stream(
  projectId: string,
  sessionId: string,
  message: string,
  images: string[],
  payload: Dict,
  external?: AbortSignal
): AsyncGenerator<string> {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  external?.addEventListener('abort', onAbort, { once: true })
  if (external?.aborted) controller.abort()

  const queue = new AsyncQueue<Dict | null>()
  const emit = (event: Dict | null): void => {
    queue.push(event)
  }

  void (async () => {
    try {
      const result = await runChat({
        projectId,
        sessionId,
        message,
        images,
        payload,
        emit,
        signal: controller.signal,
      })
      emit({ type: 'done', ...result })
    } catch (error) {
      if (error instanceof HttpError) emit({ type: 'error', message: error.message })
      else emit({ type: 'error', message: `AI 调用失败：${(error as Error).message}` })
    } finally {
      _busySessions.delete(sessionId)
      emit(null)
    }
  })()

  try {
    while (true) {
      const event = await queue.take()
      if (event === null) break
      yield `data: ${JSON.stringify(event)}\n\n`
    }
  } finally {
    controller.abort()
    external?.removeEventListener('abort', onAbort)
  }
}
