/** Agent 运行时：模型调用、工具循环、事件流。 */

import path from 'node:path'

import { settings } from '../../config.js'
import { AsyncQueue, TIMEOUT } from '../../lib/asyncQueue.js'
import { HttpError } from '../../lib/errors.js'
import { createExecution, type ProcessRunner, type WorkspaceManager } from '../execution/index.js'
import * as aiModels from '../aiModels.js'
import { getProject, projectPath } from '../projects.js'
import * as store from './store.js'
import { buildAgentSystemPrompt, initialUserMessage } from './prompts.js'
import { OpenAICompatibleProvider } from './providers.js'
import * as registry from './registry.js'
import {
  ALL_TOOL_NAMES,
  TOOL_META,
  createToolContext,
  executeTool,
  resolveToolDefs,
} from './tools.js'
import { AgentConfigError, type Dict, type ToolCall, type ToolOutcome } from './types.js'

const ACTIVE_STATUSES = new Set(['queued', 'running'])
const TERMINAL_STATUSES = new Set(['done', 'error', 'stopped'])

function nowIso(): string {
  return new Date().toISOString()
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function acceptanceOf(task: Dict): Dict[] {
  const raw = task.acceptance
  if (!Array.isArray(raw)) return []
  return raw.map((item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const entry = item as Dict
      return { text: String(entry.text ?? ''), done: Boolean(entry.done) }
    }
    return { text: String(item), done: false }
  })
}

class Semaphore {
  private active = 0
  private readonly waiting: Array<() => void> = []

  constructor(private readonly limit: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.limit) {
      this.active += 1
      return () => this.release()
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve))
    this.active += 1
    return () => this.release()
  }

  private release(): void {
    this.active -= 1
    const next = this.waiting.shift()
    if (next) next()
  }
}

interface LiveRun {
  runId: string
  projectId: string
  taskId: string
  agent: Dict
  task: Dict
  root: string
  provider: OpenAICompatibleProvider
  status: string
  cancel: AbortController
  queues: Set<AsyncQueue<Dict | null>>
  pending: string[]
  acceptance: Dict[]
  changedFiles: Set<string>
  decisions: Dict[]
  finishSummary: string
  verification: string
  nextSteps: string
  openQuestions: string[]
  tokensIn: number
  tokensOut: number
  startedAt: number
}

export class AgentRuntime {
  private readonly runner: ProcessRunner
  private readonly workspace: WorkspaceManager
  private readonly runs = new Map<string, LiveRun>()
  private readonly semaphore: Semaphore

  constructor() {
    const execution = createExecution()
    this.runner = execution.runner
    this.workspace = execution.workspace
    this.semaphore = new Semaphore(Math.max(1, settings.agentMaxRuns))
  }

  // ------------------------------------------------------------ 生命周期

  async start(projectId: string, payload: Dict): Promise<Dict> {
    getProject(projectId)
    const root = projectPath(projectId)

    const taskId = String(payload.task_id ?? '').trim()
    if (!taskId) throw new HttpError(400, '缺少 task_id')

    const task = payload.task
    if (!task || typeof task !== 'object' || Array.isArray(task) || !String((task as Dict).title ?? '').trim()) {
      throw new HttpError(400, '任务卡数据无效')
    }

    const agentId = String(payload.agent_id ?? '').trim()
    const stored = agentId ? registry.getAgent(agentId) : null
    const agent: Dict = stored
      ? {
          id: stored.id,
          name: stored.name,
          role: stored.role,
          color: stored.color,
          system_prompt: stored.system_prompt,
          tools: stored.tools,
        }
      : payload.agent && typeof payload.agent === 'object' && !Array.isArray(payload.agent)
        ? (payload.agent as Dict)
        : {}

    const model = aiModels.effectiveModel(stored?.model_id ?? '')
    if (!model.model || !model.api_key) {
      throw new HttpError(400, '未配置 Agent 模型，请先在模型菜单中接入模型')
    }
    const provider = new OpenAICompatibleProvider(
      resolveToolDefs(stored ? stored.tools : ALL_TOOL_NAMES),
      model
    )

    if (store.findActiveRun(projectId, taskId)) {
      throw new HttpError(409, '该任务卡已有 Agent 在执行')
    }

    const run = store.createRun({
      projectId,
      taskId,
      agent,
      task: task as Dict,
      model: String(model.model ?? ''),
    })

    const workspace = this.workspace.prepare(projectId, String(run.id), root)
    const live: LiveRun = {
      runId: String(run.id),
      projectId,
      taskId,
      agent,
      task: task as Dict,
      root: path.resolve(workspace),
      provider,
      status: 'queued',
      cancel: new AbortController(),
      queues: new Set(),
      pending: [],
      acceptance: acceptanceOf(task as Dict),
      changedFiles: new Set(),
      decisions: [],
      finishSummary: '',
      verification: '',
      nextSteps: '',
      openQuestions: [],
      tokensIn: 0,
      tokensOut: 0,
      startedAt: Date.now(),
    }

    this.runs.set(live.runId, live)
    void this.execute(live)
    return run
  }

  addMessage(runId: string, text: string): void {
    const live = this.runs.get(runId)
    if (!live || !ACTIVE_STATUSES.has(live.status)) {
      throw new HttpError(409, '运行已结束，无法追加指令')
    }
    const trimmed = text.trim()
    if (!trimmed) throw new HttpError(400, '指令不能为空')
    live.pending.push(trimmed)
    this.emit(live, 'user.message', { text: trimmed })
  }

  stop(runId: string): void {
    const live = this.runs.get(runId)
    if (!live) throw new HttpError(404, '运行不存在或已结束')
    if (TERMINAL_STATUSES.has(live.status)) return
    live.cancel.abort()
  }

  async *stream(
    runId: string,
    afterSeq: number,
    signal?: AbortSignal
  ): AsyncGenerator<string> {
    const live = this.runs.get(runId)
    let queue: AsyncQueue<Dict | null> | null = null
    if (live && ACTIVE_STATUSES.has(live.status)) {
      queue = new AsyncQueue<Dict | null>(256)
      live.queues.add(queue)
    }

    let sent = Math.max(0, afterSeq)
    try {
      for (const step of store.listSteps(runId, sent)) {
        sent = Math.max(sent, Number(step.seq))
        yield this.stepFrame(runId, step)
      }
      if (!queue) return

      while (true) {
        if (signal?.aborted) break
        const event = await queue.takeWithTimeout(15_000)
        if (event === TIMEOUT) {
          if (signal?.aborted) break
          yield ': ping\n\n'
          continue
        }
        if (event === null) break
        if (Number(event.seq) <= sent) continue
        sent = Number(event.seq)
        yield `id: ${String(event.seq)}\ndata: ${JSON.stringify(event)}\n\n`
      }
    } finally {
      if (live && queue) live.queues.delete(queue)
    }
  }

  // ------------------------------------------------------------ 执行循环

  private async execute(live: LiveRun): Promise<void> {
    try {
      if (live.cancel.signal.aborted) {
        this.finish(live, 'stopped', '运行已停止')
        return
      }
      const release = await this.semaphore.acquire()
      try {
        if (live.cancel.signal.aborted) {
          this.finish(live, 'stopped', '运行已停止')
          return
        }
        live.status = 'running'
        store.updateRun(live.runId, { status: 'running' })
        this.emit(live, 'run.started', {
          agent_name: live.agent.name ?? '',
          task_title: live.task.title ?? '',
        })
        await this.loop(live)
      } finally {
        release()
      }
    } catch (error) {
      if (error instanceof AgentConfigError) this.finish(live, 'error', error.message)
      else this.finish(live, 'error', `运行失败：${(error as Error).message}`)
    } finally {
      try {
        this.workspace.cleanup(live.projectId, live.runId, live.root)
      } catch {
        // 清理失败不影响结果
      }
      this.signalDone(live)
      await sleep(2000)
      this.runs.delete(live.runId)
    }
  }

  private async loop(live: LiveRun): Promise<void> {
    const environment = this.runner.describe()
    const gitSummary = await this.gitSummary(live.root)
    const messages: Dict[] = [
      {
        role: 'system',
        content: buildAgentSystemPrompt(live.agent, live.task, environment, live.root, gitSummary),
      },
      { role: 'user', content: initialUserMessage() },
    ]

    const started = Date.now()
    let steps = 0

    while (steps < settings.agentMaxSteps) {
      if (live.cancel.signal.aborted) {
        this.finish(live, 'stopped', '运行已停止')
        return
      }
      if ((Date.now() - started) / 1000 > settings.agentTimeout) {
        this.finish(live, 'error', '运行超时，任务未完成')
        return
      }
      steps += 1

      for (const text of live.pending) messages.push({ role: 'user', content: text })
      live.pending = []

      const result = await live.provider.complete(messages)
      live.tokensIn += result.input_tokens
      live.tokensOut += result.output_tokens
      if (result.input_tokens || result.output_tokens) {
        this.emit(live, 'run.usage', {
          input_tokens: result.input_tokens,
          output_tokens: result.output_tokens,
          total_tokens: result.input_tokens + result.output_tokens,
        })
      }
      if (result.reasoning) {
        this.emit(live, 'assistant.think', { text: result.reasoning, duration: '' })
      }
      if (result.content) {
        this.emit(live, 'assistant.message', { text: result.content })
      }

      messages.push(result.raw_message)

      if (result.tool_calls.length === 0) {
        messages.push({
          role: 'user',
          content: '请继续执行；如果任务已经完成，请调用 finish 结束。',
        })
        continue
      }

      for (const call of result.tool_calls) {
        if (live.cancel.signal.aborted) {
          this.finish(live, 'stopped', '运行已停止')
          return
        }

        const [tool, title] = TOOL_META[call.name] ?? ['read', call.name]
        this.emit(live, 'tool.started', {
          tool_call_id: call.id,
          tool,
          title,
          summary: this.toolSummary(call),
          detail: {},
        })

        let outcome: ToolOutcome
        if (call.error) {
          outcome = {
            result: { error: call.error },
            tool,
            title,
            summary: call.error,
            detail: { output: [call.error] },
            state: 'error',
            finished: false,
            finish_summary: '',
            verification: '',
            next_steps: '',
            open_questions: [],
            progress: null,
            acceptance: null,
          }
        } else {
          const context = createToolContext({
            run_id: live.runId,
            project_id: live.projectId,
            root: live.root,
            task: live.task,
            runner: this.runner,
            acceptance: live.acceptance,
            changed_files: live.changedFiles,
            decisions: live.decisions,
          })
          outcome = await executeTool(call.name, call.arguments, context)
          live.acceptance = context.acceptance
          live.changedFiles = context.changed_files
          live.decisions = context.decisions
        }

        this.emit(live, 'tool.finished', {
          tool_call_id: call.id,
          tool: outcome.tool,
          title: outcome.title,
          summary: outcome.summary,
          state: outcome.state,
          duration: '',
          detail: outcome.detail,
        })

        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(outcome.result),
        })

        if (outcome.progress !== null && outcome.progress !== undefined) {
          this.emit(live, 'run.progress', {
            progress: outcome.progress,
            acceptance: outcome.acceptance ?? [],
          })
        }
        if (outcome.finished) {
          live.finishSummary = outcome.finish_summary
          live.verification = outcome.verification
          live.nextSteps = outcome.next_steps
          live.openQuestions = outcome.open_questions
          this.finish(live, 'done')
          return
        }
      }
    }

    this.finish(live, 'error', `达到最大步数（${settings.agentMaxSteps}），任务未完成`)
  }

  // ------------------------------------------------------------ 内部工具

  private emit(live: LiveRun, eventType: string, data: Dict): void {
    const step = store.appendStep(live.runId, eventType, data)
    const event: Dict = {
      seq: step.seq,
      type: eventType,
      run_id: live.runId,
      ts: step.created_at,
      data,
    }
    for (const queue of [...live.queues]) queue.push(event)
  }

  private finish(live: LiveRun, status: string, message = ''): void {
    if (TERMINAL_STATUSES.has(live.status)) return
    live.status = status
    const timestamp = nowIso()
    const fields: store.RunUpdate = {
      status,
      ended_at: timestamp,
      tokens_in: live.tokensIn,
      tokens_out: live.tokensOut,
    }

    if (status === 'done') {
      const summary = live.finishSummary || '任务完成'
      store.updateRun(live.runId, fields)
      store.saveSummary({
        runId: live.runId,
        projectId: live.projectId,
        taskId: live.taskId,
        taskTitle: String(live.task.title ?? ''),
        summary,
        filesChanged: [...live.changedFiles].sort(),
        decisions: live.decisions,
        openQuestions: live.openQuestions,
        verification: live.verification,
        nextSteps: live.nextSteps,
      })
      this.emit(live, 'run.finished', { status: 'done', summary })
      return
    }

    if (status === 'stopped') {
      store.updateRun(live.runId, fields)
      this.emit(live, 'run.stopped', { message: message || '运行已停止' })
      return
    }

    fields.error = message
    store.updateRun(live.runId, fields)
    this.emit(live, 'run.error', { message })
  }

  private signalDone(live: LiveRun): void {
    for (const queue of [...live.queues]) queue.push(null)
  }

  private async gitSummary(root: string): Promise<string> {
    try {
      const status = await this.runner.run('git status --short', root, 15)
      const branch = await this.runner.run('git branch --show-current', root, 10)
      if (status.exit_code !== 0) return '不是 Git 仓库或 git 不可用'
      const branchName = (branch.stdout || '').trim() || '-'
      const changes = (status.stdout || '').trim()
      if (!changes) return `分支 ${branchName}，工作区干净`
      return `分支 ${branchName}，未提交改动：\n${changes.slice(0, 1200)}`
    } catch {
      return 'Git 状态未知'
    }
  }

  private toolSummary(call: ToolCall): string {
    const args = call.arguments ?? {}
    for (const key of ['path', 'command', 'pattern', 'query', 'summary']) {
      const value = args[key]
      if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 80)
    }
    return call.name
  }

  private stepFrame(runId: string, step: Dict): string {
    const event = {
      seq: step.seq,
      type: step.type,
      run_id: runId,
      ts: step.created_at,
      data: step.payload,
    }
    return `id: ${String(step.seq)}\ndata: ${JSON.stringify(event)}\n\n`
  }
}

let _runtime: AgentRuntime | null = null

export function getRuntime(): AgentRuntime {
  if (!_runtime) _runtime = new AgentRuntime()
  return _runtime
}
