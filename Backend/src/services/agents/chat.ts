/** 代码页 AI 助手：Chat / Agent 两种模式，支持命令与写操作的审批。 */

import { randomUUID } from 'node:crypto'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import * as aiModels from '../aiModels.js'
import { resolveAgentConfig } from '../agentConfig.js'
import { createExecution, type ProcessRunner } from '../execution/index.js'
import { getProject, isSelfProject, projectPath } from '../projects.js'
import * as terminalService from '../terminal/index.js'
import { kickDeferredRestart, type PendingResume } from '../selfRestart.js'
import * as chatSessions from './chatSessions.js'
import {
  buildModelMessages,
  compactHistory,
  createUserContent,
  emergencyShrinkMessages,
  estimateMessageTokens,
  estimateMessagesTokens,
  estimateTextTokens,
  historyToMessages,
  isContextOverflowError,
  microCompactToolResults,
  pruneInTurnHistory,
  resolveBudget,
  sanitizeTurnMessages,
  trimHistoryToFit,
  trimToolResult,
  type CompactionStats,
  type HistoryCompactionResult,
} from './contextCompress.js'
import { removeTurnCheckpoints } from './checkpoints.js'
import {
  buildApiTestChatPrompt,
  buildChatPrompt,
  buildDocsChatPrompt,
  buildSkillPromptSection,
  buildSkillCatalogSection,
} from './prompts.js'
import { checkCommandPolicy } from './commandPolicy.js'
import { buildRulesPromptSection } from '../rules/loader.js'
import { OpenAICompatibleProvider } from './providers.js'
import {
  createTurn,
  finishTurn,
  recordTurnEvent,
  type LiveTurn,
} from './turnStream.js'
import {
  TOOL_DEFS,
  TOOL_META,
  createToolContext,
  executeTool,
  normalizeQuestions,
} from './tools.js'
import {
  toolOutcome,
  type Dict,
  type ProviderResult,
  type ToolCall,
  type ToolOutcome,
} from './types.js'
import { buildSkillContext } from '../skills/context.js'
import { getSkill, listSkillCatalog } from '../skills/loader.js'
import { getSkillPrefs } from '../skills/prefs.js'
import { writeRoots as docsWriteRoots } from '../docs.js'
import { getUiPrefs } from '../settings/uiPrefs.js'
import { USER_DOCS_PREFIX } from './toolsWorkspace.js'
import { getAgentBySlug, defaultPermissions, maxStepsOf, type AgentConfig, type AgentPermissions } from './registry.js'
import { normalizeChatScope } from './scopes.js'

export {
  liveTurn,
  stopTurn,
  subscribeTurn,
  turnExists,
  type LiveTurnInfo,
} from './turnStream.js'
import type { SkillDef } from '../skills/types.js'

const APPROVAL_TIMEOUT = 600
const QUESTION_TIMEOUT = 600
const PERSIST_INTERVAL = 1000
const TITLE_TIMEOUT_MS = 10_000
const TITLE_WAIT_MS = 2500
const TITLE_MAX_LENGTH = 20
/** 自动摘要失败后的冷却时间，避免每轮都重复失败请求。 */
const SUMMARY_RETRY_COOLDOWN = 60_000

const CHAT_TOOLS = new Set([
  'list_files',
  'read_file',
  'open_file',
  'search_code',
  'git_status',
  'git_diff',
  'git_log',
  'ask_user',
  'todo_write',
  'web_search',
  'web_fetch',
])
const TERMINAL_TOOLS = [
  'create_terminal',
  'run_in_terminal',
  'send_terminal_input',
  'read_terminal',
  'list_terminals',
  'close_terminal',
]
/** 接口测试里会改集合、发请求的工具：Chat（只读问答）模式下不开放 */
const API_TEST_WRITE_TOOLS = new Set([
  'apitest_create_collection',
  'apitest_save_collection',
  'apitest_save_request',
  'apitest_delete_request',
  'apitest_send_request',
  'apitest_run_collection',
])
const AGENT_TOOLS = new Set([
  ...CHAT_TOOLS,
  'write_file',
  'apply_patch',
  'delete_file',
  'create_project_script',
  'git_commit',
  'git_push',
  'run_command',
  ...TERMINAL_TOOLS,
])
const APPROVAL_TOOLS = new Set([
  'write_file',
  'apply_patch',
  'delete_file',
  'create_project_script',
  'git_commit',
  'git_push',
  'run_command',
  'run_in_terminal',
  ...API_TEST_WRITE_TOOLS,
])

/** 只读且无副作用的工具：模型同一轮返回多个时可并行执行 */
const PARALLEL_READ_TOOLS = new Set([
  'list_files',
  'read_file',
  'search_code',
  'git_status',
  'git_diff',
  'git_log',
  'web_search',
  'web_fetch',
])

function toolDefs(mode: string, skill: SkillDef | null = null, selfProject = false): Dict[] {
  const base = mode === 'agent' ? AGENT_TOOLS : CHAT_TOOLS
  const allowed =
    skill && skill.tools.length > 0
      ? new Set([...base].filter((name) => skill.tools.includes(name)))
      : new Set(base)
  // 自举项目额外暴露 self_check / restart_backend：改完自身源码可隔离验证并重启生效
  if (selfProject && mode === 'agent') {
    const allowedBySkill = (name: string): boolean =>
      !skill || skill.tools.length === 0 || skill.tools.includes(name)
    if (allowedBySkill('self_check')) allowed.add('self_check')
    if (allowedBySkill('restart_backend')) allowed.add('restart_backend')
  }
  return TOOL_DEFS.filter((item) => allowed.has(String((item.function as Dict).name)))
}

function toolDefsFor(
  scope: string,
  agent: AgentConfig | null,
  mode: string,
  skill: SkillDef | null = null,
  selfProject = false
): Dict[] {
  if (scope === 'code') return toolDefs(mode, skill, selfProject)
  // 文档页 / 接口测试页：在代码页工具集的基础上再按对应 Agent 配置的工具列表收敛；
  // 创建控制面板脚本属于代码页的事，其他页不提供
  const base = [...(mode === 'agent' ? AGENT_TOOLS : CHAT_TOOLS)].filter(
    (name) => name !== 'create_project_script'
  )
  const agentTools = new Set(agent?.tools ?? [])
  // Chat 模式只读：接口测试里会改集合、发请求的工具不开放
  const chatBlocked = mode === 'chat' ? API_TEST_WRITE_TOOLS : new Set<string>()
  const allowed = new Set(
    [...base, ...(agent?.tools ?? [])].filter(
      (name) =>
        !chatBlocked.has(name) &&
        (agentTools.size === 0 || agentTools.has(name)) &&
        (!skill || skill.tools.length === 0 || skill.tools.includes(name))
    )
  )
  return TOOL_DEFS.filter((item) => allowed.has(String((item.function as Dict).name)))
}

/** 文档页 / 接口测试页 Agent 的权限：可写路径取实际的文档目录（docs 根目录 + 文档库），并禁用命令执行。 */
function docsPermissions(agent: AgentConfig | null, writeRoots: string[]): AgentPermissions {
  const base = agent?.permissions ?? defaultPermissions()
  return {
    readonly: base.readonly,
    write_paths: writeRoots.length ? writeRoots : base.write_paths,
    commands: 'deny',
    network: base.network,
  }
}

/** 估算 messages 数组的构成：系统提示词 / 历史中的工具调用与结果 / 对话内容（不含请求参数 tools 里的函数定义） */
function estimateContextBreakdown(messages: Dict[]): {
  system: number
  tool: number
  dialog: number
} {
  let system = 0
  let tool = 0
  let dialog = 0
  for (const message of messages) {
    const tokens = estimateMessageTokens(message)
    if (message.role === 'system') system += tokens
    else if (message.role === 'tool' || Array.isArray(message.tool_calls)) tool += tokens
    else dialog += tokens
  }
  return { system, tool, dialog }
}

function resolveSkill(root: string, key: string): SkillDef {
  const skill = getSkill(root, key)
  if (!skill) throw new HttpError(400, '技能不存在或已停用')
  // 在「管理技能」里隐藏的技能：不进菜单、不进提示词，直接按 skill_id 指定也不执行
  if (getSkillPrefs().prefs.hidden.includes(skill.id)) {
    throw new HttpError(400, '技能已被隐藏，请在「管理技能」里恢复')
  }
  return skill
}

interface PendingApproval {
  resolve: (approved: boolean) => void
}

interface QuestionResult {
  answers: string[][]
  canceled: boolean
  timeout: boolean
}

interface PendingQuestion {
  resolve: (result: QuestionResult) => void
}

const _pending = new Map<string, PendingApproval>()
const _questions = new Map<string, PendingQuestion>()
/** 正在回复中的会话，避免同一会话并发写入消息。 */
const _busySessions = new Set<string>()
/** 进行中轮次热切换后的审批方式：sessionId → approval_mode，优先于发起时的取值 */
const _turnApprovalModes = new Map<string, string>()
/** 会话当前挂起的审批单：切到自动审批时直接放行 */
const _sessionApprovals = new Map<string, Set<string>>()
/** 会话摘要失败后的冷却截止时间，仅用于自动压缩。 */
const _summaryFailures = new Map<string, number>()
const _runner: ProcessRunner = createExecution().runner

export function resolveApproval(approvalId: string, approved: boolean): void {
  const item = _pending.get(approvalId)
  if (!item) throw new HttpError(404, '审批请求不存在或已结束')
  item.resolve(approved)
}

/** 切换正在进行的这一轮的审批方式：只改本轮，会话默认值由会话接口维护。 */
export function setTurnApprovalMode(sessionId: string, approvalMode: string): 'auto' | 'ask' {
  if (approvalMode !== 'auto' && approvalMode !== 'ask') {
    throw new HttpError(400, '不支持的审批模式')
  }
  if (!_busySessions.has(sessionId)) throw new HttpError(409, '该会话当前没有正在进行的回答')
  _turnApprovalModes.set(sessionId, approvalMode)
  // 已经挂起的审批在切到自动审批时直接放行，免得用户还得再点一次
  if (approvalMode === 'auto') {
    for (const approvalId of _sessionApprovals.get(sessionId) ?? []) {
      _pending.get(approvalId)?.resolve(true)
    }
  }
  return approvalMode
}

function trackSessionApproval(sessionId: string, approvalId: string): void {
  const items = _sessionApprovals.get(sessionId) ?? new Set<string>()
  items.add(approvalId)
  _sessionApprovals.set(sessionId, items)
}

function untrackSessionApproval(sessionId: string, approvalId: string): void {
  const items = _sessionApprovals.get(sessionId)
  if (!items) return
  items.delete(approvalId)
  if (items.size === 0) _sessionApprovals.delete(sessionId)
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

/** 提交用户对 ask_user 问题的回答，取消时忽略 answers。 */
export function resolveQuestion(questionId: string, answers: string[][], canceled: boolean): void {
  const item = _questions.get(questionId)
  if (!item) throw new HttpError(404, '问答请求不存在或已结束')
  item.resolve({ answers: canceled ? [] : answers, canceled, timeout: false })
}

function waitQuestion(questionId: string, signal: AbortSignal): Promise<QuestionResult> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (result: QuestionResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = (): void => finish({ answers: [], canceled: true, timeout: false })
    const timer = setTimeout(
      () => finish({ answers: [], canceled: true, timeout: true }),
      QUESTION_TIMEOUT * 1000
    )
    signal.addEventListener('abort', onAbort, { once: true })
    _questions.set(questionId, { resolve: finish })
  })
}

/** 执行 ask_user：发出问题事件并挂起，等待用户在前端作答或取消。 */
async function askUser(
  call: ToolCall,
  tool: string,
  title: string,
  emit: (event: Dict) => void,
  signal: AbortSignal
): Promise<ToolOutcome> {
  const args = call.arguments ?? {}
  if (signal.aborted) {
    return { ...errorOutcome('对话已停止'), tool, title, summary: '已停止' }
  }

  let questions: ReturnType<typeof normalizeQuestions>
  try {
    questions = normalizeQuestions(args.questions)
  } catch (error) {
    const message = (error as Error).message
    return {
      ...errorOutcome(message),
      tool,
      title,
      summary: message,
      detail: { output: [message] },
    }
  }

  const questionId = randomUUID().replace(/-/g, '').slice(0, 12)
  emit({
    type: 'question_required',
    question_id: questionId,
    id: call.id,
    tool,
    title,
    summary: questions[0]?.question ?? '',
    questions,
  })

  const result = await waitQuestion(questionId, signal)
  _questions.delete(questionId)
  if (!signal.aborted) {
    emit({
      type: 'question_result',
      question_id: questionId,
      answers: result.answers,
      canceled: result.canceled,
    })
  }

  const lines: string[] = []
  questions.forEach((item, index) => {
    const selected = result.answers[index] ?? []
    lines.push(`${index + 1}. ${item.question}`)
    lines.push(`   回答：${selected.length ? selected.join('、') : '（未回答）'}`)
  })

  if (result.canceled) {
    const message = result.timeout ? '等待用户回答超时' : '用户取消了回答'
    return {
      result: { answered: false, canceled: true, timeout: result.timeout },
      tool,
      title,
      summary: message,
      detail: { output: lines.length ? [message, ...lines] : [message] },
      state: 'done',
      finished: false,
      finish_summary: '',
      verification: '',
      next_steps: '',
      open_questions: [],
      progress: null,
      acceptance: null,
    }
  }

  return toolOutcome({
    result: {
      answered: true,
      answers: questions.map((item, index) => ({
        question: item.question,
        selected: result.answers[index] ?? [],
      })),
    },
    tool,
    title,
    summary: `${questions.length} 个问题已回答`,
    detail: { output: lines },
  })
}

function toolSummary(call: ToolCall): string {
  const args = call.arguments ?? {}
  if (call.name === 'send_terminal_input' && Array.isArray(args.keys)) {
    const keys = (args.keys as unknown[]).map((item) => String(item)).join(' ').trim()
    if (keys) return keys.slice(0, 120)
  }
  if (call.name.startsWith('apitest_')) {
    const collection = String(args.collection ?? args.name ?? '').trim()
    const request = String(args.request_id ?? '').trim()
    const parts = [collection, request ? `请求 ${request.slice(0, 8)}` : ''].filter(Boolean)
    if (parts.length) return parts.join(' · ').slice(0, 120)
  }
  if (call.name === 'ask_user' && Array.isArray(args.questions)) {
    const first = args.questions[0] as Dict | undefined
    const question = String(first?.question ?? '').trim()
    if (question) return question.slice(0, 120)
  }
  if (call.name === 'create_project_script') {
    const scriptName = String(args.name ?? '').trim()
    const detail = String(args.path ?? args.command ?? '').trim()
    if (scriptName) return (detail ? `${scriptName} · ${detail}` : scriptName).slice(0, 120)
  }
  for (const key of ['path', 'command', 'pattern', 'query', 'title', 'session_id']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 120)
  }
  return call.name
}

/**
 * 工具卡片「执行中」就带上的信息：命令类工具先给出命令与工作目录，
 * 等 tool_end 再把输出与退出码补上（否则执行中的卡片展不开，看不到正在跑什么）。
 */
function toolStartDetail(name: string, args: Dict): Dict | null {
  const sessionId = String(args.session_id ?? '').trim()
  const terminal = sessionId ? { terminalId: sessionId } : {}
  if (name === 'run_command') {
    return { command: String(args.command ?? ''), cwd: String(args.cwd ?? '.') }
  }
  if (name === 'run_in_terminal') {
    return { command: String(args.command ?? ''), ...terminal }
  }
  if (name === 'send_terminal_input') {
    const keys = Array.isArray(args.keys)
      ? (args.keys as unknown[])
          .map((item) => String(item))
          .join(' ')
          .trim()
      : ''
    return { command: keys, ...terminal }
  }
  return null
}

function approvalDetail(name: string, args: Dict): Dict {
  if (name.startsWith('apitest_')) {
    const method = String(args.method ?? '').trim().toUpperCase()
    const target = [method, String(args.path ?? '').trim()].filter(Boolean).join(' ')
    return {
      path: String(args.collection ?? args.name ?? ''),
      ...(target ? { command: target } : {}),
    }
  }
  if (name === 'run_command') {
    return { command: String(args.command ?? ''), cwd: String(args.cwd ?? '.') }
  }
  if (name === 'run_in_terminal') {
    return { command: String(args.command ?? '') }
  }
  if (name === 'write_file' || name === 'apply_patch' || name === 'delete_file') {
    return { path: String(args.path ?? '') }
  }
  if (name === 'create_project_script') {
    return {
      path: String(args.path ?? ''),
      command: String(args.command ?? ''),
      kind: String(args.kind ?? ''),
    }
  }
  if (name === 'git_commit') {
    // 审批卡片上只显示提交信息首行，避免多行说明撑爆摘要
    const message = String(args.message ?? '').trim()
    const paths = Array.isArray(args.paths) ? (args.paths as unknown[]).length : 0
    return {
      command: message.split(/\r?\n/)[0]?.slice(0, 120) ?? '',
      ...(paths ? { path: `${paths} 个路径` } : {}),
    }
  }
  if (name === 'git_push') {
    const remote = String(args.remote ?? '').trim()
    const branch = String(args.branch ?? '').trim()
    return {
      command: `git push${args.force === true ? ' --force-with-lease' : ''} ${remote} ${branch}`.trim(),
    }
  }
  return {}
}

function resolveModel(modelId: string, projectId = ''): Dict {
  // 带项目 id 时走项目治理配置的解析链（项目覆盖 → 全局连接 → .env 兜底）
  const model = projectId
    ? resolveAgentConfig(projectId, { modelId }).model
    : aiModels.effectiveModel(modelId)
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
      detail: event.detail ?? null,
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
    return
  }
  if (event.type === 'question_required') {
    const block = findToolBlock(blocks, event.id)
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
    for (const block of blocks) {
      if (block.type !== 'tool') continue
      const question = block.question as Dict | null
      if (question && question.id === event.question_id) {
        question.state = event.canceled ? 'canceled' : 'answered'
        question.answers = event.answers ?? []
      }
    }
    return
  }
  if (event.type === 'context_compacted') {
    blocks.push({
      type: 'compaction',
      scope: event.scope === 'turn' ? 'turn' : 'history',
      compacted_messages: Number(event.compacted_messages ?? 0) || 0,
      tokens_before: Number(event.tokens_before ?? 0) || 0,
      tokens_after: Number(event.tokens_after ?? 0) || 0,
    })
  }
}

function settleBlocks(blocks: Dict[]): void {
  for (const block of blocks) {
    if (block.type !== 'tool') continue
    if (block.state === 'running') block.state = 'stopped'
    const approval = block.approval as Dict | null
    if (approval && approval.state === 'pending') approval.state = 'canceled'
    const question = block.question as Dict | null
    if (question && question.state === 'pending') question.state = 'canceled'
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

/**
 * Git 信息拆成两部分：stable 进系统提示词（跨轮稳定，保证前缀缓存命中），
 * detail 随本轮用户消息注入（每轮可变也不影响已缓存的前缀）。
 */
async function gitPromptInfo(root: string): Promise<{ stable: string; detail: string }> {
  try {
    const status = await _runner.run('git status --short', root, 15)
    const branch = await _runner.run('git branch --show-current', root, 10)
    if (status.exit_code !== 0) return { stable: '不是 Git 仓库或 git 不可用', detail: '' }
    const branchName = (branch.stdout || '').trim() || '-'
    const changes = (status.stdout || '').trim()
    const detail = changes
      ? `分支 ${branchName}，未提交改动：\n${changes.slice(0, 1200)}`
      : `分支 ${branchName}，工作区干净`
    return { stable: `分支 ${branchName}（每轮最新改动状态见用户消息末尾）`, detail }
  } catch {
    return { stable: 'Git 状态未知', detail: '' }
  }
}

async function askApproval(
  call: ToolCall,
  tool: string,
  title: string,
  emit: (event: Dict) => void,
  signal: AbortSignal,
  sessionId: string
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
  trackSessionApproval(sessionId, approvalId)
  const approved = await waitApproval(approvalId, signal)
  untrackSessionApproval(sessionId, approvalId)
  _pending.delete(approvalId)
  if (!signal.aborted) emit({ type: 'approval_result', approval_id: approvalId, approved })
  return approved
}

interface TurnOptions {
  projectId: string
  sessionId: string
  message: string
  images: string[]
  references: chatSessions.ChatReference[]
  payload: Dict
  emit: (event: Dict) => void
  signal: AbortSignal
}

async function runChat(options: TurnOptions): Promise<Dict> {
  const { projectId, sessionId, message, images, references, payload, emit, signal } = options
  const root = projectPath(projectId)
  getProject(projectId)
  const selfProject = isSelfProject(projectId)

  // 对话面板归属：code = 代码页（July），docs = 文档页（四月），apitest = 接口测试页（八月）
  const scope = normalizeChatScope(payload.scope)
  const docsScope = scope === 'docs'
  const apiTestScope = scope === 'apitest'
  const agent = getAgentBySlug(
    docsScope ? 'april' : apiTestScope ? 'august' : 'july'
  )
  // 文档页与接口测试页的写入都只限文档目录（接口测试 Agent 的接口文档也写在 md-docs/ 下）
  const permissionScopes = scope === 'code' ? [] : await docsWriteRoots(projectId)
  // 「允许四月访问用户文档」：只有文档 scope 且开关打开时才给用户文档库根（user-docs/ 前缀）
  const allowUserDocs = docsScope && getUiPrefs().prefs.allowDocsAgentUserDocs
  if (allowUserDocs) permissionScopes.push(USER_DOCS_PREFIX)
  const userDocsRoot = allowUserDocs ? settings.docsWorkspaceDir : undefined
  const permissions = scope === 'code' ? null : docsPermissions(agent, permissionScopes)

  const requestedMode = String(payload.mode ?? 'agent')
  const approvalMode = String(payload.approval_mode ?? 'ask')
  /** 本次工具调用实际适用的审批方式：等待期间用户可以切，每次调用前现读 */
  const currentApprovalMode = (): string => _turnApprovalModes.get(sessionId) ?? approvalMode
  const modelId = String(payload.model_id ?? '')
  const model = resolveModel(modelId, projectId)
  const budget = resolveBudget(model)

  const skillId = String(payload.skill_id ?? '').trim()
  const skill = skillId ? resolveSkill(root, skillId) : null
  const mode = skill ? skill.mode : requestedMode
  const activeFile = String(payload.active_file ?? '').trim()

  // 编辑历史消息：先截断该消息及其后的记录，再按新内容重新生成
  const editMessageId = String(payload.edit_message_id ?? '').trim()
  if (editMessageId) {
    const userSeq = chatSessions.getUserMessageSeq(sessionId, editMessageId)
    const removedTurns = chatSessions.listUserMessageIdsFrom(sessionId, userSeq)
    chatSessions.truncateFromUserMessage(sessionId, userSeq)
    removeTurnCheckpoints(sessionId, removedTurns)
  }

  const defs = toolDefsFor(scope, agent, mode, skill, selfProject)
  const provider = new OpenAICompatibleProvider(defs, model)
  const toolDefTokens = estimateTextTokens(JSON.stringify(defs))
  const environment = _runner.describe()
  const git = await gitPromptInfo(root)
  // 系统提示词只放跨轮稳定的内容：Git 改动、当前打开文件这类每轮都会变的信息移到本轮用户消息，
  // 否则前缀每轮都变，整段历史上下文的多轮前缀缓存会全部失效。
  const basePrompt = apiTestScope
    ? buildApiTestChatPrompt(agent ?? {}, mode, environment, root, git.stable, permissionScopes, selfProject)
    : docsScope
      ? buildDocsChatPrompt(agent ?? {}, mode, environment, root, git.stable, permissionScopes, selfProject)
      : buildChatPrompt(mode, environment, root, git.stable, selfProject, projectId)
  const rulesSection = buildRulesPromptSection(root)
  const promptWithRules = rulesSection ? `${basePrompt}\n\n${rulesSection}` : basePrompt
  // 可用技能目录只给代码页（对话面板）：告诉模型项目里有哪些技能可以被用户用 /slash 调用，
  // 只放名字与描述（受预算裁剪），技能正文仍在选中后才加载。
  const skillCatalog =
    scope === 'code' ? buildSkillCatalogSection(listSkillCatalog(root)) : ''
  const basePromptWithCatalog = skillCatalog
    ? `${promptWithRules}\n\n${skillCatalog}`
    : promptWithRules
  const systemText = skill
    ? `${basePromptWithCatalog}\n\n${buildSkillPromptSection(skill)}`
    : basePromptWithCatalog
  /** 单条工具结果的 token 上限，随模型触发阈值收紧 */
  const toolResultTokenLimit = Math.min(
    settings.chatContextToolResultTokens,
    Math.max(500, Math.floor(budget.triggerTokens * 0.3))
  )

  // 历史在写入本轮消息之前读取，避免把当前提问重复带入上下文
  const sessionContext = chatSessions.getSessionContext(sessionId)
  let summary = sessionContext.summary
  let summarySeq = sessionContext.summarySeq
  let history = chatSessions.loadHistory(sessionId, summarySeq)
  const messageWithRefs = chatSessions.formatMessageWithReferences(message, references)
  const skillContext = skill
    ? await buildSkillContext({ skill, root, activeFile, runner: _runner })
    : ''
  const promptMessage = skillContext
    ? messageWithRefs
      ? `${messageWithRefs}\n\n${skillContext}`
      : skillContext
    : messageWithRefs || (skill ? '请开始执行当前技能。' : '')
  // 当前打开文件只给轻量路径提示；技能声明 active_file 时已注入全文，不重复
  const openFileHint =
    activeFile && !(skill && skill.context.includes('active_file'))
      ? `用户当前在编辑器中打开的文件：${activeFile}（仅路径提示；需要内容时用 read_file 读取，不要假设其内容）。`
      : ''
  const roundNotes = [
    openFileHint,
    git.detail ? `当前工作区 Git 状态：\n${git.detail}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const turnMessage = roundNotes ? `${promptMessage}\n\n${roundNotes}`.trim() : promptMessage
  const currentContent = createUserContent(turnMessage, images)

  // 跨轮历史压缩：上下文达到触发阈值时，将较早消息增量摘要并持久化
  let compactionStats: CompactionStats | null = null
  const estimatedBefore = estimateMessagesTokens(
    buildModelMessages(systemText, summary, historyToMessages(history), currentContent)
  )
  if (estimatedBefore >= budget.triggerTokens && history.length > 0) {
    const cooldownUntil = _summaryFailures.get(sessionId) ?? 0
    if (Date.now() >= cooldownUntil) {
      try {
        const compacted = await compactHistory({
          model,
          budget,
          systemText,
          summary,
          history,
          currentContent,
          mode: 'auto',
          signal,
        })
        if (compacted) {
          summary = compacted.summary
          summarySeq = compacted.summarySeq
          history = compacted.remaining
          compactionStats = compacted.stats
          chatSessions.saveSessionSummary(
            sessionId,
            compacted.summary,
            compacted.summarySeq,
            compacted.stats.summary_tokens
          )
          _summaryFailures.delete(sessionId)
        }
      } catch {
        // 摘要失败不阻塞对话：记录冷却时间，后续用确定性裁剪兜底
        if (!signal.aborted) _summaryFailures.set(sessionId, Date.now() + SUMMARY_RETRY_COOLDOWN)
      }
    }
  }

  // 压缩后仍超出预算时，从最旧历史开始确定性裁剪，保证本轮请求能够发送
  let historyMessages = historyToMessages(history)
  const currentEstimate = (): number =>
    estimateMessagesTokens(buildModelMessages(systemText, summary, historyMessages, currentContent))
  if (currentEstimate() >= budget.triggerTokens && history.length > 1) {
    const overhead = estimateMessagesTokens(
      buildModelMessages(systemText, summary, [], currentContent)
    )
    const trimmed = trimHistoryToFit(history, overhead, budget.triggerTokens)
    if (trimmed.length !== history.length) historyMessages = historyToMessages(trimmed)
  }

  const skillRef = skill
    ? {
        id: skill.id,
        name: skill.name,
        slash: skill.slash,
        ...(activeFile && skill.context.includes('active_file') ? { active_file: activeFile } : {}),
      }
    : null
  const turn = await chatSessions.prepareTurn({
    sessionId,
    projectId,
    scope,
    message,
    modelContent: turnMessage,
    images,
    modelId,
    mode,
    approvalMode,
    references,
    skill: skillRef,
  })
  const created = !String(payload.session_id ?? '').trim()
  if (created) emit({ type: 'session', session_id: sessionId })
  // 通知前端本轮落库后的真实消息 ID，供重试、分叉等后续操作使用
  emit({
    type: 'turn',
    user_message_id: turn.userMessageId,
    assistant_message_id: turn.assistantMessageId,
  })

  const hasImages = images.length > 0
  const titleHint = message || skill?.name || ''
  const fallbackTitle = chatSessions.autoTitle(titleHint, hasImages)
  // 新会话的默认标题由 AI 生成，与对话流并行执行
  const titleTask = turn.needsTitle ? generateTitle(model, titleHint, hasImages) : null

  const messages: Dict[] = buildModelMessages(systemText, summary, historyMessages, currentContent)
  let currentUserIndex = messages.length - 1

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

  if (compactionStats) {
    emitEvent({ type: 'context_compacted', ...compactionStats })
  }

  let tokensIn = 0
  let tokensOut = 0
  let cacheHitTokens = 0
  let cacheMissTokens = 0
  let contextTokens = 0
  let contextSystemTokens = 0
  let contextToolTokens = 0
  let apiDurationMs = 0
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
    const maxSteps = maxStepsOf(agent, settings.chatMaxSteps)
    // 用上一次请求的真实输入 token 作为锚点，叠加之后新增消息的估算增量
    let anchorTokens = 0
    let anchorIndex = messages.length
    let turnCompacted = false
    let overflowRetried = false

    const pressureTokens = (): number => {
      if (anchorTokens > 0 && anchorIndex <= messages.length) {
        return anchorTokens + estimateMessagesTokens(messages.slice(anchorIndex))
      }
      return estimateMessagesTokens(messages)
    }

    const emitTurnCompaction = (before: number, compactedMessages: number): void => {
      anchorTokens = 0
      anchorIndex = messages.length
      if (turnCompacted) return
      turnCompacted = true
      emitEvent({
        type: 'context_compacted',
        scope: 'turn',
        compacted_messages: compactedMessages,
        tokens_before: before,
        tokens_after: estimateMessagesTokens(messages),
        summary_tokens: 0,
        summary_seq: 0,
      })
    }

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

      // 轮内微压缩：接近阈值时丢弃旧工具轮次并压缩较早的工具输出
      if (pressureTokens() >= budget.triggerTokens) {
        const before = pressureTokens()
        let compactedCount = 0
        if (pruneInTurnHistory(messages, currentUserIndex, 1)) compactedCount += 1
        compactedCount += microCompactToolResults(messages)
        if (compactedCount > 0) emitTurnCompaction(before, compactedCount)
      }

      let result: ProviderResult
      try {
        result = await provider.streamComplete(messages, emitDelta, signal, emitThinkDelta)
      } catch (caught) {
        if (!signal.aborted && !overflowRetried && isContextOverflowError(caught)) {
          overflowRetried = true
          const before = pressureTokens()
          currentUserIndex = emergencyShrinkMessages(messages, currentUserIndex)
          emitTurnCompaction(before, 0)
          result = await provider.streamComplete(messages, emitDelta, signal, emitThinkDelta)
        } else {
          throw caught
        }
      }

      tokensIn += result.input_tokens
      tokensOut += result.output_tokens
      cacheHitTokens += result.cache_hit_tokens
      cacheMissTokens += result.cache_miss_tokens
      apiDurationMs += result.duration_ms
      // 上下文占用直接取模型 API 返回的本次请求输入 token（prompt_tokens，含 tools 定义），不再自行估算扣减；
      // 仍取最后一次模型调用的快照，不跨步累加。
      if (result.input_tokens > 0) contextTokens = result.input_tokens
      const breakdown = estimateContextBreakdown(messages)
      const estimatedTotal = breakdown.system + breakdown.tool + breakdown.dialog + toolDefTokens
      if (result.input_tokens > 0 && estimatedTotal > 0) {
        // 仅用于弹窗里系统/工具/对话的构成占比，按真实总量等比缩放
        const ratio = result.input_tokens / estimatedTotal
        contextSystemTokens = Math.min(Math.round(breakdown.system * ratio), result.input_tokens)
        contextToolTokens = Math.min(
          Math.round((breakdown.tool + toolDefTokens) * ratio),
          Math.max(0, result.input_tokens - contextSystemTokens)
        )
      }
      // 每次模型响应后立刻上报当前上下文占用，运行中界面也能看到实时增长
      if (result.input_tokens > 0) {
        emitEvent({
          type: 'context',
          context_tokens: contextTokens,
          context_system_tokens: contextSystemTokens,
          context_tool_tokens: contextToolTokens,
        })
      }
      if (result.content) reply = result.content
      anchorTokens = result.input_tokens
      anchorIndex = messages.length
      messages.push(result.raw_message)

      if (result.tool_calls.length === 0) {
        finished = true
        break
      }

      let canceled = false
      const calls = result.tool_calls
      const createContext = () =>
        createToolContext({
          run_id: sessionId,
          project_id: projectId,
          root,
          task: {},
          runner: _runner,
          signal,
          ...(permissions ? { permissions } : {}),
          checkpoint: { sessionId, messageId: turn.userMessageId },
          readonly_terminal: true,
          ...(userDocsRoot ? { user_docs_root: userDocsRoot } : {}),
          turn_payload: {
            mode,
            approval_mode: currentApprovalMode(),
            model_id: modelId,
            skill_id: skillId,
            active_file: activeFile,
            scope,
          },
        })
      const emitToolStart = (call: ToolCall): void => {
        const [tool, title] = TOOL_META[call.name] ?? ['read', call.name]
        const detail = toolStartDetail(call.name, call.arguments ?? {})
        emitEvent({
          type: 'tool_start',
          id: call.id,
          tool,
          title,
          summary: toolSummary(call),
          ...(detail ? { detail } : {}),
        })
      }
      const emitToolEnd = (call: ToolCall, outcome: ToolOutcome): void => {
        emitEvent({
          type: 'tool_end',
          id: call.id,
          // 工具名（不是分类）：前端靠它在编辑器里同步副作用，如 open_file 打开文件
          name: call.name,
          tool: outcome.tool,
          title: outcome.title,
          summary: outcome.summary,
          state: outcome.state,
          detail: outcome.detail,
        })
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: trimToolResult(outcome.result, toolResultTokenLimit),
        })
      }

      for (let index = 0; index < calls.length; ) {
        if (signal.aborted) {
          canceled = true
          break
        }
        const call = calls[index]
        if (!call) break

        // 连续的只读工具并行执行；写操作、命令与询问仍按顺序串行
        if (!call.error && PARALLEL_READ_TOOLS.has(call.name)) {
          const batch: ToolCall[] = []
          while (index < calls.length) {
            const next = calls[index]
            if (!next || next.error || !PARALLEL_READ_TOOLS.has(next.name)) break
            batch.push(next)
            index += 1
          }
          for (const item of batch) emitToolStart(item)
          const outcomes = await Promise.all(
            batch.map((item) => executeTool(item.name, item.arguments ?? {}, createContext()))
          )
          for (let offset = 0; offset < batch.length; offset += 1) {
            const item = batch[offset]
            const outcome = outcomes[offset]
            if (!item || !outcome) continue
            emitToolEnd(item, outcome)
          }
          if (signal.aborted) {
            canceled = true
            break
          }
          continue
        }

        index += 1
        const [tool, title] = TOOL_META[call.name] ?? ['read', call.name]
        emitToolStart(call)

        let outcome: ToolOutcome
        if (call.error) {
          outcome = { ...errorOutcome(call.error), tool, title }
        } else if (call.name === 'ask_user') {
          outcome = await askUser(call, tool, title, emitEvent, signal)
        } else {
          const args = call.arguments ?? {}
          const commandText =
            call.name === 'run_command' || call.name === 'run_in_terminal'
              ? String(args.command ?? '').trim()
              : ''
          const policy = commandText ? checkCommandPolicy(commandText, { projectId }) : null
          const denied = policy?.decision === 'deny'

          let approved = true
          if (denied) {
            approved = false
          } else if (
            mode === 'agent' &&
            currentApprovalMode() === 'ask' &&
            APPROVAL_TOOLS.has(call.name) &&
            policy?.decision !== 'allow'
          ) {
            approved = await askApproval(call, tool, title, emitEvent, signal, sessionId)
            if (!approved && signal.aborted) {
              canceled = true
              break
            }
          }

          if (denied) {
            const message = `命令被策略禁止：${policy?.reason ?? ''}`
            outcome = {
              ...errorOutcome(message),
              tool,
              title,
              summary: '命令被策略禁止',
              detail: { command: commandText, output: [message] },
            }
          } else if (!approved) {
            outcome = {
              ...errorOutcome('用户拒绝了该操作'),
              tool,
              title,
              summary: '用户已拒绝',
              detail: { output: ['用户拒绝了本次操作'] },
            }
          } else {
            outcome = await executeTool(call.name, call.arguments, createContext())
          }
        }

        emitToolEnd(call, outcome)
        if (signal.aborted) {
          canceled = true
          break
        }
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
  // 不汇总工具调用：本轮 assistant/tool 模型消息原样落库，下一轮历史原样回放以命中前缀缓存
  const rawMessages = sanitizeTurnMessages(messages.slice(currentUserIndex + 1))

  chatSessions.finishTurn({
    sessionId,
    messageId: turn.assistantMessageId,
    blocks,
    content: blocksText(blocks),
    rawMessages,
    status,
    error: finalError,
    tokensIn,
    tokensOut,
    cacheHitTokens,
    cacheMissTokens,
    contextTokens,
    contextSystemTokens,
    contextToolTokens,
    apiDurationMs,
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
    context_system_tokens: contextSystemTokens,
    context_tool_tokens: contextToolTokens,
    api_duration_ms: apiDurationMs,
    /** 本轮从开始到结束的总耗时（毫秒），供前端直接展示而不靠本地时间推算 */
    duration_ms: Date.now() - started,
    model_id: modelId,
  }
}

/** 手动压缩会话上下文：把全部尚未压缩的历史消息合并成一份新摘要。 */
export async function compactSession(sessionId: string, modelId = ''): Promise<Dict> {
  if (!chatSessions.sessionExists(sessionId)) throw new HttpError(404, '会话不存在')
  assertSessionIdle(sessionId)
  const sessionContext = chatSessions.getSessionContext(sessionId)
  const model = resolveModel(modelId || sessionContext.modelId, sessionContext.projectId)
  const budget = resolveBudget(model)
  const history = chatSessions.loadHistory(sessionId, sessionContext.summarySeq)
  if (history.length === 0) throw new HttpError(400, '当前没有可压缩的历史消息')

  let result: HistoryCompactionResult | null
  try {
    result = await compactHistory({
      model,
      budget,
      systemText: '',
      summary: sessionContext.summary,
      history,
      currentContent: '',
      mode: 'manual',
    })
  } catch (error) {
    throw new HttpError(502, `上下文压缩失败：${(error as Error).message}`)
  }
  if (!result) throw new HttpError(400, '当前没有可压缩的历史消息')

  chatSessions.saveSessionSummary(
    sessionId,
    result.summary,
    result.summarySeq,
    result.stats.summary_tokens
  )
  _summaryFailures.delete(sessionId)
  return {
    compacted: true,
    compacted_messages: result.stats.compacted_messages,
    tokens_before: result.stats.tokens_before,
    tokens_after: result.stats.tokens_after,
    summary_tokens: result.stats.summary_tokens,
    summary_seq: result.stats.summary_seq,
  }
}

/** 校验会话当前没有正在进行的回复，避免重试等操作与流式写入冲突。 */
export function assertSessionIdle(sessionId: string): void {
  if (_busySessions.has(sessionId)) throw new HttpError(409, '该会话正在回复中')
}

/** 校验模型配置可用，供需要先做数据变更的接口提前检查。 */
export function assertModelReady(modelId: string, projectId = ''): void {
  resolveModel(modelId, projectId)
}

function referenceList(raw: unknown): chatSessions.ChatReference[] {
  if (!Array.isArray(raw)) return []
  const result: chatSessions.ChatReference[] = []
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue
    const value = item as Dict
    const type = value.type === 'selection' ? 'selection' : value.type === 'file' ? 'file' : ''
    const refPath = String(value.path ?? '').trim()
    if (!type || !refPath) continue
    const ref: chatSessions.ChatReference = { type, path: refPath.slice(0, 500) }
    if (typeof value.start_line === 'number') ref.start_line = Math.max(1, Math.floor(value.start_line))
    if (typeof value.end_line === 'number') ref.end_line = Math.max(1, Math.floor(value.end_line))
    if (type === 'selection' && typeof value.content === 'string') {
      ref.content = value.content.slice(0, 20_000)
    }
    result.push(ref)
  }
  return result
}


/** 校验参数后启动一轮回答，校验失败直接抛 HttpError。 */
export function startTurn(
  projectId: string,
  payload: Dict,
  options: { beforeRun?: () => void } = {}
): { turn_id: string; session_id: string } {
  const message = String(payload.message ?? '').trim()
  const images = imageList(payload.images)
  const references = referenceList(payload.references)
  const skillId = String(payload.skill_id ?? '').trim()
  if (!message && images.length === 0 && references.length === 0 && !skillId) {
    throw new HttpError(400, '请输入内容或上传图片')
  }

  const mode = String(payload.mode ?? 'agent')
  if (mode !== 'agent' && mode !== 'chat') throw new HttpError(400, '不支持的对话模式')

  const approvalMode = String(payload.approval_mode ?? 'ask')
  if (approvalMode !== 'auto' && approvalMode !== 'ask') {
    throw new HttpError(400, '不支持的审批模式')
  }

  const root = projectPath(projectId)
  if (skillId) resolveSkill(root, skillId)
  resolveModel(String(payload.model_id ?? ''), projectId)

  const requested = String(payload.session_id ?? '').trim()
  // 归属：新会话取请求里的 scope，已有会话一律沿用库里的值，避免两页混用同一会话
  let scope = normalizeChatScope(payload.scope)
  if (requested) {
    chatSessions.assertSessionProject(requested, projectId)
    scope = chatSessions.getSessionScope(requested)
    if (_busySessions.has(requested)) throw new HttpError(409, '该会话正在回复中')
  }
  payload.scope = scope
  const editMessageId = String(payload.edit_message_id ?? '').trim()
  if (editMessageId) {
    if (!requested) throw new HttpError(400, '编辑消息缺少会话')
    chatSessions.getUserMessageSeq(requested, editMessageId)
  }
  const sessionId = requested || chatSessions.newSessionId()
  _busySessions.add(sessionId)
  // 拍一份终端快照：收尾时关掉本轮新建的 Agent 终端，上一轮留下的常驻终端不受影响
  const terminalBaseline = terminalService.agentSessionIds(projectId, sessionId)

  const turn = createTurn(sessionId)

  // 先用全部校验，再让调用方做数据变更，最后才真正开跑，避免重试失败时丢失原对话
  options.beforeRun?.()
  void executeTurn(turn, projectId, message, images, references, payload, terminalBaseline)

  return { turn_id: turn.id, session_id: sessionId }
}

/**
 * 自举重启后自动续接：用重启前落库的会话与参数，在同一条会话里再发起一轮回答，
 * 让被重启打断的工作接着干。参数不合法时抛 HttpError，由调用方记录日志。
 */
export function resumePendingTurn(record: PendingResume): { turn_id: string; session_id: string } {
  return startTurn(record.project_id, {
    ...record.payload,
    message: record.message,
    session_id: record.session_id,
  })
}

/** 真正执行一轮回答：事件全部缓冲在轮次里，SSE 客户端只是旁听者。 */
async function executeTurn(
  turn: LiveTurn,
  projectId: string,
  message: string,
  images: string[],
  references: chatSessions.ChatReference[],
  payload: Dict,
  terminalBaseline: Set<string>
): Promise<void> {
  const emit = (event: Dict): void => recordTurnEvent(turn, event)
  try {
    const result = await runChat({
      projectId,
      sessionId: turn.sessionId,
      message,
      images,
      references,
      payload,
      emit,
      signal: turn.controller.signal,
    })
    emit({ type: 'done', ...result })
  } catch (error) {
    if (error instanceof HttpError) emit({ type: 'error', message: error.message })
    else emit({ type: 'error', message: `AI 调用失败：${(error as Error).message}` })
  } finally {
    _busySessions.delete(turn.sessionId)
    _turnApprovalModes.delete(turn.sessionId)
    _sessionApprovals.delete(turn.sessionId)
    // 末尾与开头对称：本轮新建的 Agent 终端在回答结束后自动关闭，避免标签堆积
    try {
      terminalService.closeTurnAgentSessions(projectId, turn.sessionId, terminalBaseline)
    } catch {
      /* 终端回收失败不影响轮次结束 */
    }
    finishTurn(turn)
    // 本轮消息已全部输出并落库：若有好排队的自举重启，立刻推进，不等下一个轮询节拍
    kickDeferredRestart()
  }
}
