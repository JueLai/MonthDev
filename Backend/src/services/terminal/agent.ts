/** 终端 AI 助手：直接在当前终端执行命令，读取输出后继续推理。 */

import { AsyncQueue } from '../../lib/asyncQueue.js'
import { HttpError } from '../../lib/errors.js'
import { settings } from '../../config.js'
import { resolveAgentConfig } from '../agentConfig.js'
import { getAgentBySlug, maxStepsOf } from '../agents/registry.js'
import * as aiModels from '../aiModels.js'
import * as sshFiles from '../sshFiles.js'
import { projectPath } from '../projects.js'
import { buildRulesPromptSection } from '../rules/loader.js'
import { renderPrompt } from '../settings/prompts.js'
import { checkCommandPolicy } from '../agents/commandPolicy.js'
import { createUserContent } from '../agents/contextCompress.js'
import { OpenAICompatibleProvider } from '../agents/providers.js'
import { AgentConfigError, type Dict, type ToolCall } from '../agents/types.js'
import { runSessionCommand, type TerminalSession } from './session.js'

const MAX_OUTPUT = 12_000
const MAX_TAIL_LINES = 100
const HISTORY_MESSAGES = 20
const MAX_IMAGES = 6

const RUN_COMMAND_TOOL: Dict = {
  type: 'function',
  function: {
    name: 'run_command',
    description:
      '在当前终端中执行一条命令，返回命令产生的新输出。命令会直接输入到真实终端并回车执行。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的完整命令' },
        wait_seconds: {
          type: 'integer',
          minimum: 1,
          maximum: 30,
          description: '等待输出的最长时间，默认 3 秒',
        },
        background: {
          type: 'boolean',
          description:
            '常驻/长跑命令——启动后一直运行、不会自己退出的那种（看命令本身与项目代码判断，不按语言或示例去猜）——传 true：写进终端立即返回，不等它退出；之后读它的日志文件或 read_terminal 看进度',
        },
      },
      required: ['command'],
    },
  },
}

const SUGGEST_COMMAND_TOOL: Dict = {
  type: 'function',
  function: {
    name: 'suggest_command',
    description:
      '向用户提出一条待执行的终端命令，不会自动执行；用户在界面上点击运行后才会写入终端。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '建议执行的完整命令' },
      },
      required: ['command'],
    },
  },
}

const READ_TERMINAL_TOOL: Dict = {
  type: 'function',
  function: {
    name: 'read_terminal',
    description: '读取当前终端最近的输出行，用于确认当前终端状态。',
    parameters: {
      type: 'object',
      properties: {
        lines: {
          type: 'integer',
          minimum: 10,
          maximum: 200,
          description: '读取的行数，默认 60',
        },
      },
      required: [],
    },
  },
}

const LIST_REMOTE_FILES_TOOL: Dict = {
  type: 'function',
  function: {
    name: 'list_remote_files',
    description: '列出 SSH 会话目标服务器上的目录内容，仅限 SSH 会话。',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: '远程绝对路径，留空表示登录用户的默认目录',
        },
      },
      required: [],
    },
  },
}

const AUTO_TOOL_DEFS: Dict[] = [RUN_COMMAND_TOOL, READ_TERMINAL_TOOL, LIST_REMOTE_FILES_TOOL]
const MANUAL_TOOL_DEFS: Dict[] = [SUGGEST_COMMAND_TOOL, READ_TERMINAL_TOOL, LIST_REMOTE_FILES_TOOL]

/** 按会话保存多轮上下文，与 Python 版一致只留最近 20 条消息。 */
const historyBySession = new Map<string, Dict[]>()
/** 同一会话同时只允许一个 AI 请求。 */
const busySessions = new Set<string>()
/** 每个会话当前轮次的 controller：「停止」时用它打断推理与等待。 */
const activeRuns = new Map<string, AbortController>()

export function reset(sessionId: string): void {
  historyBySession.delete(sessionId)
}

export function forget(sessionId: string): void {
  reset(sessionId)
  busySessions.delete(sessionId)
  activeRuns.get(sessionId)?.abort()
  activeRuns.delete(sessionId)
}

/**
 * 中断当前轮次：只断开模型推理与命令等待，不关闭终端。
 * 返回是否真有一轮在跑（没有时端点仍返回成功，保持幂等）。
 */
export function abort(sessionId: string): boolean {
  const controller = activeRuns.get(sessionId)
  if (!controller) return false
  controller.abort()
  return true
}

/** 当前正在请求 AI 的终端会话：供自举重启前判断是不是还有终端 AI 在跑。 */
export function listBusySessions(): string[] {
  return [...busySessions]
}

function systemPrompt(session: TerminalSession, recent: string, mode: string): string {
  let environment: string
  if (session.kind === 'ssh') {
    const target = session.sshTarget
    environment =
      `SSH 远程 Linux 终端，主机 ${target?.host ?? ''}，` +
      `用户 ${target?.username || '未知'}，` +
      `工作目录 ${session.remoteDir || '登录后的默认目录'}。` +
      '请使用 Linux/POSIX 命令。'
  } else {
    environment = `本地 Windows PowerShell 终端，工作目录 ${session.cwd}。请使用 PowerShell 兼容的命令。`
  }

  const manual = mode === 'manual'
  const ability = manual
    ? '当前是手动模式：你不能直接执行命令。需要执行时调用 suggest_command 提出命令，' +
      '由用户点击运行后才会写入终端。你仍然可以调用 read_terminal 查看终端状态。'
    : '你可以调用 run_command 直接在当前终端执行命令，并读取输出继续处理。'

  const rules = manual
    ? [
        '1. 需要用户执行命令时调用 suggest_command，每条命令单独一次调用。',
        '2. 不要执行需要交互输入的程序（如 vim、top、less、nano），改用非交互参数。',
        '3. 危险操作要先说明风险，再给出命令。',
        '4. 命令必须适配当前 shell，并用中文说明每条命令的用途。',
        '5. 最终用中文简要说明操作思路，不要重复大段输出。',
      ]
    : [
        '1. 需要执行命令时调用 run_command，拿到输出后检查结果；失败则调整命令重试。',
        '2. 不要执行需要交互输入的程序（如 vim、top、less、nano），改用非交互参数。',
        '3. 删除、覆盖、重启服务、改权限等危险操作，必须先向用户说明并获得同意，除非用户明确要求执行。',
        '4. 一次只执行必要的命令，命令必须适配当前 shell。',
        '5. 命令可能耗时较长时，设置更大的 wait_seconds；输出不完整就再次调用 read_terminal 查看进展。',
        '6. 常驻/长跑命令——启动后一直运行、不会自己退出的那种（具体是哪条命令，由项目当下的代码与命令本身判断，不要按语言或示例去猜）——传 background: true：写进终端立即返回，不要等它退出，也不要再往这个终端写别的命令；之后读它的日志文件或用 read_terminal 看进度。',
        '7. 最终用中文简要说明你做了什么、结果如何，不要重复大段命令输出。',
      ]

  const rendered = renderPrompt(
    'terminal',
    {
      modeAbility: ability,
      modeRules: rules.join('\n'),
      sessionTitle: session.title,
      environment,
      terminalState: session.state,
      recent,
    },
    session.projectId
  )

  let root: string | null = null
  if (session.projectId) {
    try {
      root = projectPath(session.projectId)
    } catch {
      root = null
    }
  }
  const rulesSection = buildRulesPromptSection(root)
  return rulesSection ? `${rendered}\n\n${rulesSection}` : rendered
}

async function runCommand(
  session: TerminalSession,
  command: string,
  waitSeconds: number,
  options: { signal?: AbortSignal; maxWaitSeconds?: number; background?: boolean } = {}
): Promise<Dict> {
  const text = (command ?? '').trim()
  if (!text) return { error: '命令不能为空' }
  const verdict = checkCommandPolicy(text, { projectId: session.projectId })
  if (verdict.decision === 'deny') {
    return { error: `命令被策略禁止：${verdict.reason}` }
  }
  const background = options.background === true

  try {
    const result = await runSessionCommand(session, text, waitSeconds, {
      signal: options.signal,
      background,
      ...(background ? {} : { maxWaitSeconds: options.maxWaitSeconds ?? settings.agentCommandTimeout }),
    })
    return {
      command: text,
      output: result.output.slice(0, MAX_OUTPUT),
      truncated: result.output.length > MAX_OUTPUT,
      ...(result.stillRunning ? { still_running: true } : {}),
      ...(result.background ? { background: true } : {}),
    }
  } catch (error) {
    return {
      error:
        error instanceof HttpError ? error.message : `命令执行失败：${(error as Error).message}`,
    }
  }
}

function readTerminal(session: TerminalSession, lines: number): Dict {
  const count = Math.max(10, Math.min(Number(lines) || 60, 200))
  const data = session.recentText(count)
  return { lines: data.lines, state: data.state }
}

async function listRemoteFiles(session: TerminalSession, remotePath: string): Promise<Dict> {
  if (session.kind !== 'ssh') return { error: '仅 SSH 会话支持浏览远程目录' }
  try {
    const data = await sshFiles.listDir(session, remotePath || '')
    const rawEntries = Array.isArray(data.entries) ? (data.entries as Dict[]) : []
    const entries = rawEntries.slice(0, 200).map((item) => {
      const name = String(item.name ?? '')
      return item.type === 'directory' ? `${name}/` : name
    })
    return {
      path: data.path,
      entries,
      truncated: Boolean(data.truncated) || rawEntries.length > 200,
    }
  } catch (error) {
    if (error instanceof HttpError) return { error: error.message }
    return { error: `读取远程目录失败：${(error as Error).message}` }
  }
}

async function executeTool(
  session: TerminalSession,
  call: ToolCall,
  signal?: AbortSignal
): Promise<{ result: Dict; step: Dict | null }> {
  const args = call.arguments ?? {}
  if (call.name === 'run_command') {
    const command = String(args.command ?? '')
    const started = Date.now()
    const result = await runCommand(session, command, Number(args.wait_seconds ?? 3), {
      signal,
      background: args.background === true,
    })
    const step = {
      command,
      output: String(result.output ?? result.error ?? ''),
      error: String(
        result.error ?? (result.still_running && !result.background ? '等待超过最长等待，命令仍在终端里运行' : '')
      ),
      duration_ms: Date.now() - started,
    }
    return { result, step }
  }
  if (call.name === 'read_terminal') {
    return { result: readTerminal(session, Number(args.lines ?? 60)), step: null }
  }
  if (call.name === 'list_remote_files') {
    return { result: await listRemoteFiles(session, String(args.path ?? '')), step: null }
  }
  return { result: { error: `未知工具：${call.name}` }, step: null }
}

async function runChat(
  session: TerminalSession,
  message: string,
  mode: string,
  images: string[],
  modelId: string,
  emit: (event: Dict) => void,
  signal: AbortSignal
): Promise<Dict> {
  const recent = (session.recentText(MAX_TAIL_LINES).lines as string[]).join('\n').slice(-6000)
  const userContent = createUserContent(message, images)
  const messages: Dict[] = [
    { role: 'system', content: systemPrompt(session, recent, mode) },
    ...(historyBySession.get(session.id) ?? []),
    { role: 'user', content: userContent },
  ]

  const model = resolveModelFor(session.projectId, modelId)
  const provider = new OpenAICompatibleProvider(
    mode === 'manual' ? MANUAL_TOOL_DEFS : AUTO_TOOL_DEFS,
    model
  )

  const steps: Dict[] = []
  const commands: string[] = []
  const display: string[] = []
  let reply = ''
  let status = 'done'
  let error = ''
  let tokensIn = 0
  let tokensOut = 0
  /** 步数与超时：终端 Agent（march）的 max_steps 优先，0 时用全局默认 */
  const maxSteps = maxStepsOf(getAgentBySlug('march'), settings.agentMaxSteps)
  const deadline = Date.now() + settings.agentTimeout * 1000

  const pushDelta = (text: string): void => {
    if (signal.aborted) throw new Error('流式响应已关闭')
    display.push(text)
    emit({ type: 'delta', text })
  }

  try {
    let finished = false
    for (let step = 0; step < maxSteps; step += 1) {
      if (signal.aborted) {
        status = 'stopped'
        finished = true
        break
      }
      if (Date.now() > deadline) {
        status = 'max_steps'
        error = '处理超时，请缩小指令范围'
        finished = true
        break
      }

      const result = await provider.streamComplete(messages, pushDelta, signal)
      tokensIn += result.input_tokens
      tokensOut += result.output_tokens
      if (result.content) reply = result.content
      messages.push(result.raw_message)

      if (result.tool_calls.length === 0) {
        finished = true
        break
      }

      for (const call of result.tool_calls) {
        // 已经按了停止：剩下的工具调用一条也不执行（否则停止后还会冒出一条命令）
        if (signal.aborted) {
          status = 'stopped'
          finished = true
          break
        }
        let content: Dict
        let toolStep: Dict | null = null

        if (call.error) {
          content = { error: call.error }
        } else if (mode === 'manual' && call.name === 'suggest_command') {
          const command = String((call.arguments ?? {}).command ?? '').trim()
          if (command && !commands.includes(command)) {
            commands.push(command)
            emit({ type: 'command', command })
          }
          content = {
            ok: Boolean(command),
            note: command ? '命令已加入待运行列表，等待用户点击运行' : '命令为空',
          }
        } else if (mode === 'manual' && call.name === 'run_command') {
          content = { error: '手动模式下不能直接执行命令，请使用 suggest_command' }
        } else {
          // 命令写入终端前先告知界面，否则在输出回来前看不到正在跑什么
          if (call.name === 'run_command') {
            const pending = String((call.arguments ?? {}).command ?? '').trim()
            if (pending) emit({ type: 'step_start', command: pending })
          }
          const outcome = await executeTool(session, call, signal)
          content = outcome.result
          toolStep = outcome.step
          if (toolStep) {
            steps.push(toolStep)
            emit({ type: 'step', step: toolStep })
          }
        }

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(content),
        })
      }
    }

    if (!finished) {
      status = 'max_steps'
      if (!reply) error = `达到最大执行步数（${maxSteps}）`
    }
  } catch (caught) {
    if (caught instanceof AgentConfigError) throw caught
    if (signal.aborted) {
      status = 'stopped'
      error = ''
    } else {
      status = 'error'
      error = `AI 调用失败：${(caught as Error).message}`
    }
  }

  if (!reply && !error && status !== 'stopped') {
    status = 'error'
    error = 'AI 没有返回内容'
  }

  const nextHistory = [
    ...(historyBySession.get(session.id) ?? []),
    { role: 'user', content: userContent },
    { role: 'assistant', content: reply || error },
  ]
  historyBySession.set(session.id, nextHistory.slice(-HISTORY_MESSAGES))

  return {
    text: display.join('').trim(),
    reply,
    steps,
    commands,
    mode,
    status,
    error: status === 'stopped' ? '' : error,
    /** 本次请求允许的最大步数，界面上在达到上限时提示用 */
    max_steps: maxSteps,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
  }
}

/** 手动模式下，用户确认后执行单条命令并返回输出。 */
export async function runOnce(
  session: TerminalSession,
  command: string,
  waitSeconds = 5,
  maxWaitSeconds?: number,
  background = false
): Promise<Dict> {
  const text = (command ?? '').trim()
  if (!text) throw new HttpError(400, '命令不能为空')
  if (busySessions.has(session.id)) {
    throw new HttpError(409, 'AI 正在处理上一条指令，请稍候')
  }

  busySessions.add(session.id)
  try {
    const result = await runCommand(session, text, waitSeconds, { maxWaitSeconds, background })
    if (result.error) throw new HttpError(409, String(result.error))
    return {
      command: text,
      output: String(result.output ?? ''),
      still_running: Boolean(result.still_running),
      background: Boolean(result.background),
    }
  } finally {
    busySessions.delete(session.id)
  }
}

/** 终端 AI 的模型：有项目时走项目治理配置的解析链（项目覆盖 → 全局 → .env），否则只走全局层。 */
function resolveModelFor(projectId: string, modelId: string): Dict {
  return projectId
    ? resolveAgentConfig(projectId, { modelId }).model
    : aiModels.effectiveModel(modelId)
}

/** 过滤出合法的图片 data URL。 */
function imageList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => /^data:image\/[a-z0-9.+-]+;base64,/i.test(item))
    .slice(0, MAX_IMAGES)
}

function validateChat(
  message: string,
  mode: string,
  projectId: string,
  images: string[],
  modelId: string
): string {
  const text = (message ?? '').trim()
  if (!text && images.length === 0) throw new HttpError(400, '请输入内容或上传图片')
  if (mode !== 'auto' && mode !== 'manual') throw new HttpError(400, '不支持的运行模式')
  if (Object.keys(resolveModelFor(projectId, modelId)).length === 0) {
    throw new HttpError(400, '还没有接入模型，请在模型菜单中选择“接入模型”')
  }
  return text
}

/** 校验参数后返回 SSE 事件流；校验失败直接抛 HttpError。 */
export function startStream(
  session: TerminalSession,
  message: string,
  mode = 'auto',
  images: unknown = [],
  modelId = '',
  signal?: AbortSignal
): AsyncGenerator<string> {
  const urls = imageList(images)
  const text = validateChat(message, mode, session.projectId, urls, modelId)

  if (busySessions.has(session.id)) {
    throw new HttpError(409, 'AI 正在处理上一条指令，请稍候')
  }
  busySessions.add(session.id)

  return stream(session, text, mode, urls, modelId, signal)
}

async function* stream(
  session: TerminalSession,
  message: string,
  mode: string,
  images: string[],
  modelId: string,
  external?: AbortSignal
): AsyncGenerator<string> {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  external?.addEventListener('abort', onAbort, { once: true })
  activeRuns.set(session.id, controller)

  const queue = new AsyncQueue<Dict | null>()
  const emit = (event: Dict | null): void => {
    queue.push(event)
  }

  void (async () => {
    try {
      const result = await runChat(
        session,
        message,
        mode,
        images,
        modelId,
        emit,
        controller.signal
      )
      emit({ type: 'done', result })
    } catch (error) {
      const text =
        error instanceof HttpError || error instanceof AgentConfigError
          ? (error as Error).message
          : `AI 调用失败：${(error as Error).message}`
      emit({ type: 'error', message: text })
    } finally {
      busySessions.delete(session.id)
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
    if (activeRuns.get(session.id) === controller) activeRuns.delete(session.id)
    external?.removeEventListener('abort', onAbort)
    busySessions.delete(session.id)
  }
}
