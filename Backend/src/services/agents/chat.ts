/** 代码页 AI 助手：Chat / Agent 两种模式，支持命令与写操作的审批。 */

import { randomUUID } from 'node:crypto'

import { settings } from '../../config.js'
import { AsyncQueue } from '../../lib/asyncQueue.js'
import { HttpError } from '../../lib/errors.js'
import * as aiModels from '../aiModels.js'
import { createExecution, type ProcessRunner } from '../execution/index.js'
import { getProject, projectPath } from '../projects.js'
import { buildChatPrompt } from './prompts.js'
import { OpenAICompatibleProvider } from './providers.js'
import { TOOL_DEFS, TOOL_META, createToolContext, executeTool } from './tools.js'
import { type Dict, type ToolCall, type ToolOutcome } from './types.js'

const MAX_HISTORY = 40
const APPROVAL_TIMEOUT = 600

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

function historyOf(payload: Dict): Dict[] {
  const raw = payload.history
  if (!Array.isArray(raw)) return []
  const items: Dict[] = []
  for (const item of raw.slice(-MAX_HISTORY)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const entry = item as Dict
    const role = String(entry.role ?? '')
    const content = String(entry.content ?? '').trim()
    const images = role === 'user' ? imageList(entry.images) : []
    if (role === 'user' && (content || images.length)) {
      items.push({ role, content: userContent(content.slice(0, 8000), images) })
    } else if (role === 'assistant' && content) {
      items.push({ role, content: content.slice(0, 8000) })
    }
  }
  return items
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

async function runChat(
  projectId: string,
  payload: Dict,
  emit: (event: Dict) => void,
  signal: AbortSignal
): Promise<Dict> {
  const root = projectPath(projectId)
  getProject(projectId)

  const mode = String(payload.mode ?? 'agent')
  const approvalMode = String(payload.approval_mode ?? 'ask')
  const message = String(payload.message ?? '').trim()
  const images = imageList(payload.images)
  const model = resolveModel(String(payload.model_id ?? ''))

  const provider = new OpenAICompatibleProvider(toolDefs(mode), model)
  const environment = _runner.describe()
  const messages: Dict[] = [
    {
      role: 'system',
      content: buildChatPrompt(mode, environment, root, await gitSummary(root)),
    },
    ...historyOf(payload),
    { role: 'user', content: userContent(message, images) },
  ]

  let tokensIn = 0
  let tokensOut = 0
  let reply = ''
  let status = 'done'
  let error = ''
  const started = Date.now()

  const emitDelta = (text: string): void => {
    if (signal.aborted) throw new Error('对话已停止')
    emit({ type: 'delta', text })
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

      const result = await provider.streamComplete(messages, emitDelta, signal)
      tokensIn += result.input_tokens
      tokensOut += result.output_tokens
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
        emit({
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
            approved = await askApproval(call, tool, title, emit, signal)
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
              run_id: String(payload.chat_id ?? '') || randomUUID().replace(/-/g, ''),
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

        emit({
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

  return { status, text: reply, error, tokens_in: tokensIn, tokens_out: tokensOut }
}

/** 校验参数后返回 SSE 事件流；校验失败直接抛 HttpError。 */
export function startStream(
  projectId: string,
  payload: Dict,
  signal?: AbortSignal
): AsyncGenerator<string> {
  const message = String(payload.message ?? '').trim()
  if (!message && imageList(payload.images).length === 0) {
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

  return stream(projectId, payload, signal)
}

async function* stream(
  projectId: string,
  payload: Dict,
  external?: AbortSignal
): AsyncGenerator<string> {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  external?.addEventListener('abort', onAbort, { once: true })

  const queue = new AsyncQueue<Dict | null>()
  const emit = (event: Dict | null): void => {
    queue.push(event)
  }

  void (async () => {
    try {
      const result = await runChat(projectId, payload, emit, controller.signal)
      emit({ type: 'done', ...result })
    } catch (error) {
      if (error instanceof HttpError) emit({ type: 'error', message: error.message })
      else emit({ type: 'error', message: `AI 调用失败：${(error as Error).message}` })
    } finally {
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
