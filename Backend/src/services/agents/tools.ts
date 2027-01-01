/**
 * Agent 可调用的工具集。
 *
 * 所有路径都限制在项目或运行工作区内；写入、删除会返回 diff，
 * 命令执行捕获 stdout/stderr，不经过 PTY。
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { settings } from '../../config.js'
import { HttpError } from '../../lib/errors.js'
import { clipOutput, stripShellNoise, summarizeOutput } from '../../lib/output.js'
import type { CommandResult, ProcessRunner } from '../execution/index.js'
import { isSelfProject, SELF_IGNORED_DIRS } from '../projects.js'
import {
  createProjectScript,
  SCRIPTS_CONFIG_RELATIVE,
  type ProjectScriptList,
} from '../projectScripts.js'
import { runSelfCheck, type SelfCheckScope } from '../selfcheck.js'
import {
  isSupervisedSelfDev,
  listRunningAgents,
  savePendingResume,
  scheduleDeferredRestart,
} from '../selfRestart.js'
import * as terminalService from '../terminal/index.js'
import {
  hasRunningCommand,
  isAwaitingInput,
  runSessionCommand,
  sendSessionInput,
} from '../terminal/session.js'
import { normalizeSearchOptions, webFetch, webSearch } from './web.js'
import { runApiTestTool } from './toolsApiTest.js'
import { checkCommandPolicy } from './commandPolicy.js'
import { checkFileWrite } from './fileGuard.js'
import { toolOutcome, type Dict, type ToolOutcome } from './types.js'
import type { AgentPermissions } from './registry.js'
import { TOOL_DEFS, TOOL_META } from './toolDefs.js'
import { ToolError } from './toolError.js'
import {
  applyPatchHunks,
  buildDiff,
  diffPreview,
  splitLines,
  textLines,
} from './toolsDiff.js'
import {
  checkpointBeforeWrite,
  gitRun,
  globToRegExp,
  IGNORED_DIRS,
  isBinary,
  isSensitive,
  logicalPath,
  readText,
  relativePath,
  resolvePath,
  resolveToolPath,
  walkFiles,
} from './toolsWorkspace.js'

export { TOOL_DEFS, TOOL_META } from './toolDefs.js'
export { ToolError } from './toolError.js'
export { splitLines } from './toolsDiff.js'
export { readWorkspaceFile, type WorkspaceFileText } from './toolsWorkspace.js'

/** read_file 单次默认最多返回的行数 */
const READ_FILE_MAX_LINES = 200
/** read_file 单次返回内容的最大字符数，避免单行超长文件一次撑爆上下文 */
const READ_FILE_MAX_CHARS = 24_000
/** search_code 单次最多返回的命中条数 */
const SEARCH_MATCH_LIMIT = 50
/** search_code 统计命中总数的上限，避免超大仓库里无限扫文件 */
const SEARCH_MATCH_COUNT_LIMIT = 5000
/** restart_backend 的默认续接消息：重启会打断当前轮次，靠这条消息让 AI 接着干 */
const DEFAULT_RESUME_PROMPT =
  '后端已重启完成，新构建已生效。上一轮回答被重启中断，请确认当前状态后继续完成刚才未完成的工作。'

interface TodoItem {
  text: string
  status: string
}

/**
 * todo_write 的清单按 项目 + 运行/会话 保存：
 * 局部更新（update / append / remove）需要拿到上一版清单，这样模型不必每次重发整张表。
 */
const todoLists = new Map<string, TodoItem[]>()
/** 清单条数上限：超过后丢弃最早的，避免进程内无限堆积 */
const TODO_LIST_CACHE_LIMIT = 200

function todoKey(ctx: ToolContext): string {
  return `${ctx.project_id}::${ctx.run_id}`
}

function parseTodoList(raw: unknown[]): TodoItem[] {
  if (raw.length === 0) throw new ToolError('todos 必须是非空数组')
  if (raw.length > 20) throw new ToolError('todos 最多 20 项')
  const allowed = new Set(['pending', 'in_progress', 'completed'])
  return raw.map((item, index) => {
    const value = (item ?? {}) as Dict
    const text = String(value.text ?? '').trim()
    if (!text) throw new ToolError(`第 ${index + 1} 项缺少 text`)
    const status = String(value.status ?? 'pending')
    return { text: text.slice(0, 200), status: allowed.has(status) ? status : 'pending' }
  })
}

function applyTodoUpdates(current: TodoItem[], args: Dict): TodoItem[] {
  if (current.length === 0) {
    throw new ToolError('当前还没有清单：首次调用请用 todos 传入完整清单，之后才能用 update / append / remove 局部更新')
  }
  const todos = current.map((item) => ({ ...item }))
  const allowed = new Set(['pending', 'in_progress', 'completed'])
  const updates = Array.isArray(args.update) ? (args.update as unknown[]) : []
  for (const raw of updates) {
    const value = (raw ?? {}) as Dict
    const index = Number(value.index)
    if (!Number.isInteger(index) || index < 1 || index > todos.length) {
      throw new ToolError(`update 的 index 必须是 1-${todos.length} 的整数（收到 ${String(value.index ?? '')}）`)
    }
    const target = todos[index - 1] as TodoItem
    const text = String(value.text ?? '').trim()
    if (text) target.text = text.slice(0, 200)
    const status = String(value.status ?? '')
    if (status && allowed.has(status)) target.status = status
  }
  const appended = Array.isArray(args.append) ? (args.append as unknown[]) : []
  for (const raw of appended) {
    const text = String(raw ?? '').trim()
    if (!text) continue
    if (todos.length >= 20) throw new ToolError('todos 最多 20 项')
    todos.push({ text: text.slice(0, 200), status: 'pending' })
  }
  const removals = Array.isArray(args.remove) ? (args.remove as unknown[]) : []
  const drop = new Set<number>()
  for (const raw of removals) {
    const index = Number(raw)
    if (!Number.isInteger(index) || index < 1 || index > todos.length) {
      throw new ToolError(`remove 的下标必须是 1-${todos.length} 的整数（收到 ${String(raw ?? '')}）`)
    }
    drop.add(index - 1)
  }
  return todos.filter((_, index) => !drop.has(index))
}


export interface ToolDescriptor {
  name: string
  category: string
  title: string
  description: string
  parameters: Dict
}

export const ALL_TOOL_NAMES: string[] = TOOL_DEFS.map((item) =>
  String((item.function as Dict).name)
)

function describeTool(item: Dict): ToolDescriptor {
  const fn = item.function as Dict
  const name = String(fn.name)
  const [category, title] = TOOL_META[name] ?? ['read', name]
  return {
    name,
    category,
    title,
    description: String(fn.description ?? ''),
    parameters: (fn.parameters ?? {}) as Dict,
  }
}

/** 工具目录；传入 names 时按顺序返回对应工具。 */
export function toolCatalog(names?: string[]): ToolDescriptor[] {
  if (!names) return TOOL_DEFS.map(describeTool)
  const chosen = new Set(names)
  return TOOL_DEFS.filter((item) => chosen.has(String((item.function as Dict).name))).map(
    describeTool
  )
}

/** 按名称取工具定义；未知名称会被忽略。 */
export function resolveToolDefs(names: string[]): Dict[] {
  const chosen = new Set(names)
  return TOOL_DEFS.filter((item) => chosen.has(String((item.function as Dict).name)))
}

/** 清洗工具名：去重并剔除不存在的工具。 */
export function normalizeToolNames(names: unknown): string[] {
  if (!Array.isArray(names)) return []
  const valid = new Set(ALL_TOOL_NAMES)
  const result: string[] = []
  for (const item of names) {
    const name = String(item).trim()
    if (!valid.has(name) || result.includes(name)) continue
    result.push(name)
  }
  return result
}


export type AskUserQuestionType = 'single' | 'multi' | 'plan'

export interface AskUserQuestionInput {
  question: string
  header?: string
  /** single 单选 / multi 多选 / plan 规划自由文本 */
  type: AskUserQuestionType
  /** 兼容旧字段，type 为 multi 时同步置为 true */
  multi_select?: boolean
  /** 单选题：总是存在且仅有 1 个推荐选项，并固定排在第一位 */
  options: Array<{ label: string; description?: string; recommended?: boolean }>
}

/** 清洗 ask_user 的问题参数，非法结构抛 ToolError。 */
export function normalizeQuestions(raw: unknown): AskUserQuestionInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ToolError('questions 必须是非空数组')
  }
  if (raw.length > 4) throw new ToolError('一次最多询问 4 个问题')

  return raw.map((item, index) => {
    const value = (item ?? {}) as Dict
    const question = String(value.question ?? '').trim()
    if (!question) throw new ToolError(`第 ${index + 1} 个问题缺少 question`)

    const header = String(value.header ?? '').trim().slice(0, 24)
    const rawType = String(value.type ?? '').trim().toLowerCase()
    let type: AskUserQuestionType = 'single'
    if (rawType === 'plan' || rawType === 'textarea' || rawType === 'free') {
      type = 'plan'
    } else if (rawType === 'multi' || rawType === 'multiple' || value.multi_select) {
      type = 'multi'
    }

    const options: Array<{ label: string; description?: string; recommended?: boolean }> = []
    // 规划问答只使用大文本框，忽略多余的选项
    if (type !== 'plan' && Array.isArray(value.options)) {
      for (const option of value.options) {
        const obj = (option ?? {}) as Dict
        const label = String(obj.label ?? '').trim().slice(0, 80)
        if (!label) continue
        const description = String(obj.description ?? '').trim().slice(0, 300)
        const recommended = obj.recommended === true || obj.recommended === 'true'
        options.push({
          label,
          ...(description ? { description } : {}),
          ...(recommended ? { recommended: true } : {}),
        })
        if (options.length >= 4) break
      }
    }
    if (type === 'single' && options.length) {
      // 单选题必须有推荐选项：模型未标记时默认第一个选项，并把它固定排到第一位
      const recommendedIndex = options.findIndex((option) => option.recommended)
      const recommendedOption = options[recommendedIndex >= 0 ? recommendedIndex : 0]
      options.forEach((option) => delete option.recommended)
      if (recommendedOption) {
        recommendedOption.recommended = true
        options.splice(options.indexOf(recommendedOption), 1)
        options.unshift(recommendedOption)
      }
    } else {
      // 推荐选项只用于单选题
      options.forEach((option) => delete option.recommended)
    }

    return {
      question: question.slice(0, 500),
      ...(header ? { header } : {}),
      type,
      ...(type === 'multi' ? { multi_select: true } : {}),
      options,
    }
  })
}

/**
 * 可配置的文件写入保护：命中全局 / 项目 file_guard 的 deny 且未被 allow 反悔时直接拒绝。
 * 属于项目治理策略（不是审批），因此不走审批流程，理由写进 tool 错误里让模型放弃重试。
 */
function assertFileWritable(ctx: ToolContext, target: string, action: '写入' | '删除'): void {
  const result = checkFileWrite(ctx.project_id, logicalPath(ctx.root, ctx.user_docs_root, target))
  if (!result.denied) return
  throw new ToolError(
    `${action}被文件保护策略拒绝：${result.reason}。这是项目/全局安全策略，请勿重试；` +
      '如确需修改该文件，请让用户在「安全策略 → 文件写入保护」中调整（例外放行）'
  )
}

/** 需要执行命令 / 管理终端的工具：Agent 权限为只读或禁止命令时统一拒绝 */
const COMMAND_TOOLS = new Set([
  'run_command',
  'create_terminal',
  'run_in_terminal',
  'send_terminal_input',
  'read_terminal',
  'list_terminals',
  'close_terminal',
])
/** 联网工具 */
const NETWORK_TOOLS = new Set(['web_search', 'web_fetch'])
/**
 * Git 写操作（提交 / 推送）：按 commands 开关收口，不随文件只读禁用，
 * 这样只读的代码管理 Agent 仍可以提交与推送。
 */
const GIT_WRITE_TOOLS = new Set(['git_commit', 'git_push'])

/**
 * Agent 权限执行：命令与联网工具按配置收口（写路径在写工具里单独校验）。
 * 属于权限策略而不是审批，命中时直接报错让模型放弃重试。
 */
function permissionDenied(name: string, ctx: ToolContext): string {
  const permissions = ctx.permissions
  if (!permissions) return ''
  if (COMMAND_TOOLS.has(name) && (permissions.readonly || permissions.commands === 'deny')) {
    return `当前 Agent 不允许执行命令（${name} 已禁用）`
  }
  if (GIT_WRITE_TOOLS.has(name) && permissions.commands === 'deny') {
    return `当前 Agent 不允许执行命令（${name} 已禁用）`
  }
  if (NETWORK_TOOLS.has(name) && !permissions.network) {
    return `当前 Agent 不允许联网（${name} 已禁用）`
  }
  return ''
}

/** 把权限里的可写路径前缀（相对项目根的目录）规范化成可比较的形式。 */
function normalizeWriteRoot(raw: string): string {
  return String(raw ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+|\/+$/g, '')
}

/** 可写路径的展示文案：目录补 '/'，单个文件（带扩展名）原样展示。 */
function formatWriteRoot(root: string): string {
  if (!root) return '项目根目录'
  return /\.[a-z0-9]+$/i.test(root) ? root : `${root}/`
}

/**
 * 按 Agent 权限校验写 / 删：只读一律禁止；限制了可写路径时，
 * 目标文件必须落在其中一个目录内，或是被单独授权的文件（空路径表示整个项目）。
 */
function assertAgentWritable(ctx: ToolContext, target: string, action: '写入' | '删除'): void {
  const permissions = ctx.permissions
  if (!permissions) return
  if (permissions.readonly) {
    throw new ToolError(`当前 Agent 为只读，禁止${action}文件。这是权限策略，请勿重试`)
  }
  const roots = permissions.write_paths.map(normalizeWriteRoot)
  if (roots.length === 0 || roots.includes('')) return
  const relative = logicalPath(ctx.root, ctx.user_docs_root, target).replace(/\\/g, '/')
  if (relative.startsWith('..')) {
    throw new ToolError(`只能${action}工作区内的文件`)
  }
  const allowed = roots.some(
    (root) =>
      relative === root ||
      relative.startsWith(`${root}/`) ||
      // 单个文件的写权限（如 README.md）：文件名大小写不敏感匹配
      relative.toLowerCase() === root.toLowerCase()
  )
  if (allowed) return
  throw new ToolError(
    `${action}被 Agent 权限拒绝：只能修改 ${roots.map(formatWriteRoot).join('、')}，${relative} 只读。` +
      '这是权限策略，请勿重试；如确需修改该文件，请告知用户到代码页的 Coding Agent 中处理'
  )
}

export interface ToolContext {
  run_id: string
  project_id: string
  root: string
  task: Dict
  runner: ProcessRunner
  /** 外部停止信号：用于中止正在执行的命令 */
  signal?: AbortSignal
  /** 当前 Agent 的权限（只读 / 可写路径 / 命令 / 联网），不传表示不受限 */
  permissions?: AgentPermissions
  /** 代码页对话的文件检查点归属（会话 + 本轮用户消息） */
  checkpoint?: { sessionId: string; messageId: string }
  /** 代码页对话：一次性命令要登记成终端面板可见的只读条目 */
  readonly_terminal?: boolean
  /** 代码页对话本轮参数：restart_backend 靠它在重启后复现同样的对话上下文 */
  turn_payload?: Record<string, string>
  /**
   * 用户文档库根（仅文档 scope 且用户打开了「允许四月访问用户文档」时才给）：
   * 有它才能用 `user-docs/…` 前缀读写用户文档库；其他 Agent 不传。
   */
  user_docs_root?: string
  acceptance: Dict[]
  changed_files: Set<string>
  decisions: Dict[]
  finished: boolean
  finish_summary: string
  verification: string
  next_steps: string
  open_questions: string[]
}

export function createToolContext(init: {
  run_id: string
  project_id: string
  root: string
  task?: Dict
  runner: ProcessRunner
  signal?: AbortSignal
  permissions?: AgentPermissions
  checkpoint?: { sessionId: string; messageId: string }
  readonly_terminal?: boolean
  turn_payload?: Record<string, string>
  user_docs_root?: string
  acceptance?: Dict[]
  changed_files?: Set<string>
  decisions?: Dict[]
}): ToolContext {
  return {
    run_id: init.run_id,
    project_id: init.project_id,
    root: init.root,
    task: init.task ?? {},
    runner: init.runner,
    signal: init.signal,
    permissions: init.permissions,
    checkpoint: init.checkpoint,
    readonly_terminal: init.readonly_terminal,
    turn_payload: init.turn_payload,
    user_docs_root: init.user_docs_root,
    acceptance: init.acceptance ?? [],
    changed_files: init.changed_files ?? new Set<string>(),
    decisions: init.decisions ?? [],
    finished: false,
    finish_summary: '',
    verification: '',
    next_steps: '',
    open_questions: [],
  }
}



// ---------------------------------------------------------------- 文件遍历


// ---------------------------------------------------------------- git


// ---------------------------------------------------------------- 工具实现

function progressOf(acceptance: Dict[]): number {
  if (acceptance.length === 0) return 0
  const done = acceptance.filter((item) => item.done).length
  const raw = (done / acceptance.length) * 100
  const floor = Math.floor(raw)
  const fraction = raw - floor
  // 与 Python round() 一致：恰好 0.5 时取偶数
  if (fraction > 0.5) return floor + 1
  if (fraction < 0.5) return floor
  return floor % 2 === 0 ? floor : floor + 1
}

function errorOutcome(name: string, message: string): ToolOutcome {
  const [tool, title] = TOOL_META[name] ?? ['read', name]
  return toolOutcome({
    result: { error: message },
    tool,
    title,
    summary: message,
    detail: { output: [message] },
    state: 'error',
  })
}

/** 工具参数路径 → 绝对路径：`user-docs/…` 映射到用户文档库根（未授权时直接报错） */
function toolTarget(ctx: ToolContext, relative: string): string {
  return resolveToolPath(ctx.root, ctx.user_docs_root, relative)
}

/** 工具输出展示用的相对路径：用户文档库内的目标带上 `user-docs/` 前缀 */
function toolLabel(ctx: ToolContext, target: string): string {
  return logicalPath(ctx.root, ctx.user_docs_root, target)
}

export async function executeTool(
  name: string,
  args: Dict,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const [tool, title] = TOOL_META[name] ?? ['read', name]

  try {
    const denied = permissionDenied(name, ctx)
    if (denied) throw new ToolError(denied)

    // 接口测试工具（八月 Agent）：读写 .monthdev/api-tests 集合与运行测试
    const apiTestOutcome = await runApiTestTool(name, args, ctx)
    if (apiTestOutcome) return apiTestOutcome

    if (name === 'list_files') {
      const target = toolTarget(ctx, String(args.path ?? '.') || '.')
      if (!statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
        throw new ToolError('目录不存在')
      }
      const depth = Math.max(1, Math.min(Number(args.depth ?? 0) || 2, 4))
      const lines: string[] = []
      const selfProject = isSelfProject(ctx.project_id)
      // 输出行数上限：只限制「往更深层展开」，请求目录自身这一层用一道高得多的硬上限
      const LIMIT = 200
      const FIRST_LEVEL_LIMIT = 600

      let truncated = false
      const pending: { abs: string; level: number }[] = []

      /** 列出一个目录的条目，超过 limit 行的后面部分会丢（记进 truncated）。 */
      const listDir = (current: string, level: number, limit: number): void => {
        let entries
        try {
          entries = readdirSync(current, { withFileTypes: true })
        } catch {
          return
        }
        entries.sort((left, right) => {
          const leftFile = left.isDirectory() ? 0 : 1
          const rightFile = right.isDirectory() ? 0 : 1
          if (leftFile !== rightFile) return leftFile - rightFile
          return left.name.toLowerCase() < right.name.toLowerCase()
            ? -1
            : left.name.toLowerCase() > right.name.toLowerCase()
              ? 1
              : 0
        })

        const atProjectRoot = path.resolve(current) === path.resolve(ctx.root)
        for (const entry of entries) {
          if (lines.length >= limit) {
            truncated = true
            return
          }
          const child = path.join(current, entry.name)
          if (entry.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name)) continue
            if (selfProject && atProjectRoot && SELF_IGNORED_DIRS.includes(entry.name)) continue
            lines.push(`${toolLabel(ctx, child)}/`)
            if (level + 1 <= depth) pending.push({ abs: child, level: level + 1 })
          } else {
            if (isSensitive(child)) continue
            lines.push(toolLabel(ctx, child))
          }
        }
      }

      // 广度优先：请求的目录（第 0 层）一定完整列出，绝不被行数上限截掉
      // （原来深度优先 + 到 200 行直接返回，字母序靠后的一级目录会被整块丢掉）
      listDir(target, 0, FIRST_LEVEL_LIMIT)
      const skipped: string[] = []
      while (pending.length > 0) {
        const next = pending.shift()!
        if (lines.length >= LIMIT) {
          skipped.push(`${toolLabel(ctx, next.abs)}/`)
          continue
        }
        listDir(next.abs, next.level, LIMIT)
      }

      const relative = toolLabel(ctx, target) || '.'
      const hints: string[] = []
      if (truncated) hints.push('输出已达行数上限，部分条目未列出，可按 path 逐个目录查看')
      if (skipped.length) {
        hints.push(
          `已展开到第 ${depth} 层，还有 ${skipped.length} 个目录未展开（如 ${skipped
            .slice(0, 3)
            .join('、')}），对其中某个目录再调用 list_files 并传 path 即可查看`,
        )
      }
      return toolOutcome({
        result: {
          path: relative,
          entries: lines,
          ...(hints.length ? { has_more: true, hint: hints.join('；') } : {}),
        },
        tool,
        title,
        summary: `${relative} · ${lines.length} 项${truncated ? '（已截断）' : ''}`,
        detail: { path: relative, output: lines },
      })
    }

    if (name === 'read_file') {
      const target = toolTarget(ctx, String(args.path ?? ''))
      const content = readText(target)
      const lines = splitLines(content)
      const relative = toolLabel(ctx, target)
      const total = lines.length
      if (total === 0) {
        return toolOutcome({
          result: {
            path: relative,
            content: '',
            line_count: 0,
            start_line: 0,
            end_line: 0,
            has_more: false,
          },
          tool,
          title,
          summary: `${relative} · 空文件`,
          detail: { path: relative },
        })
      }

      const start = Math.max(1, Math.min(Number(args.start_line ?? 0) || 1, total))
      const requestedEnd = Math.max(start, Math.min(Number(args.end_line ?? 0) || total, total))
      // 单次读取同时受行数与字符预算限制，超出时返回 has_more 交给模型继续分批读取
      const lineLimitedEnd = Math.min(requestedEnd, start + READ_FILE_MAX_LINES - 1)
      const selectedLines: string[] = []
      let usedChars = 0
      let end = start - 1
      let truncatedLine = false
      for (let index = start - 1; index < lineLimitedEnd; index += 1) {
        const line = lines[index] ?? ''
        const extra = selectedLines.length === 0 ? line.length : line.length + 1
        if (selectedLines.length > 0 && usedChars + extra > READ_FILE_MAX_CHARS) break
        if (selectedLines.length === 0 && line.length > READ_FILE_MAX_CHARS) {
          selectedLines.push(line.slice(0, READ_FILE_MAX_CHARS))
          usedChars = READ_FILE_MAX_CHARS
          end = index + 1
          truncatedLine = true
          break
        }
        selectedLines.push(line)
        usedChars += extra
        end = index + 1
      }

      const selected = selectedLines.join('\n')
      const hasMore = end < total
      const hint = hasMore
        ? `还有内容未显示，请用 start_line=${end + 1} 继续读取（文件共 ${total} 行）`
        : ''
      return toolOutcome({
        result: {
          path: relative,
          content: selected,
          line_count: total,
          start_line: start,
          end_line: end,
          has_more: hasMore,
          ...(hint ? { hint } : {}),
          ...(truncatedLine ? { truncated_line: true } : {}),
        },
        tool,
        title,
        summary: `${relative} · ${start}-${end} 行${hasMore ? `（共 ${total} 行）` : ''}`,
        detail: { path: relative },
      })
    }

    if (name === 'open_file') {
      const target = toolTarget(ctx, String(args.path ?? ''))
      const info = statSync(target, { throwIfNoEntry: false })
      if (!info || !info.isFile()) {
        throw new ToolError(`文件不存在：${String(args.path ?? '')}（可先用 list_files 确认路径）`)
      }
      const relative = toolLabel(ctx, target)
      // 行号只做跳转提示：文件改名 / 行号越界由编辑器自己收拢，这里不读内容
      const startLine = Math.max(0, Math.round(Number(args.start_line ?? 0)) || 0)
      const rawEnd = Math.max(0, Math.round(Number(args.end_line ?? 0)) || 0)
      const endLine = startLine > 0 && rawEnd > startLine ? rawEnd : 0
      const lines = startLine > 0 ? { startLine, ...(endLine ? { endLine } : {}) } : {}
      return toolOutcome({
        result: { path: relative, opened: true, ...lines },
        tool,
        title,
        summary: `${relative}${startLine > 0 ? ` · 第 ${startLine} 行` : ''}`,
        detail: { path: relative, ...lines },
      })
    }

    if (name === 'search_code') {
      const pattern = String(args.pattern ?? '').trim()
      if (!pattern) throw new ToolError('pattern 不能为空')
      let regex: RegExp
      try {
        regex = new RegExp(pattern)
      } catch (error) {
        throw new ToolError(`正则表达式无效：${(error as Error).message}`)
      }
      const start = toolTarget(ctx, String(args.path ?? '.') || '.')
      const startInfo = statSync(start, { throwIfNoEntry: false })
      if (!startInfo) {
        throw new ToolError(`搜索路径不存在：${String(args.path ?? '')}（可先用 list_files 查看目录结构）`)
      }
      const glob = String(args.glob ?? '').trim()
      const matcher = glob ? globToRegExp(glob) : null
      const context = Math.max(0, Math.min(5, Math.round(Number(args.context ?? 0)) || 0))
      const offset = Math.max(0, Math.round(Number(args.offset ?? 0)) || 0)
      const matches: Dict[] = []
      // 命中总数单独统计：超过返回上限后仍继续计数，让模型知道还有多少没显示
      let total = 0
      const selfRoot =
        isSelfProject(ctx.project_id) &&
        startInfo.isDirectory() &&
        path.resolve(start) === path.resolve(ctx.root)
      // 兼容模型把 path 写成单个文件：只搜索该文件，而不是报目录不存在
      const files = startInfo.isFile() ? [start] : walkFiles(start, selfRoot).sort()
      // 分页时前面的命中只需计数，不需要再拼上下文
      const pageEnd = offset + SEARCH_MATCH_LIMIT

      for (const file of files) {
        if (matcher) {
          const name = path.basename(file)
          const relative = toolLabel(ctx, file)
          if (!matcher.test(name) && !matcher.test(relative)) continue
        }
        const info = statSync(file, { throwIfNoEntry: false })
        if (!info || info.size > settings.agentMaxFileBytes || isBinary(file)) continue
        let text: string
        try {
          text = readFileSync(file, 'utf8')
        } catch {
          continue
        }
        const lines = splitLines(text)
        const relative = toolLabel(ctx, file)
        for (let index = 0; index < lines.length; index += 1) {
          const line = lines[index] as string
          if (!regex.test(line)) continue
          total += 1
          if (total <= offset || total > pageEnd) continue
          // 保留行首缩进（只裁长度），命中行与本行在 window 里按源码顶序排列，行号自带
          const clipped = line.length > 300 ? `${line.slice(0, 300)}…` : line
          const match: Dict = { path: relative, line: index + 1, text: clipped }
          if (context > 0) {
            const window: Dict[] = []
            const from = Math.max(0, index - context)
            const to = Math.min(lines.length - 1, index + context)
            for (let cursor = from; cursor <= to; cursor += 1) {
              const row = (lines[cursor] ?? '').slice(0, 300)
              window.push(
                cursor === index ? { line: cursor + 1, text: row, match: true } : { line: cursor + 1, text: row }
              )
            }
            match.window = window
          }
          matches.push(match)
        }
        if (total >= SEARCH_MATCH_COUNT_LIMIT) break
      }

      const truncated = total > offset + matches.length
      const nextOffset = truncated ? offset + matches.length : null
      return toolOutcome({
        result: {
          pattern,
          total,
          returned: matches.length,
          offset,
          truncated,
          has_more: truncated,
          ...(nextOffset === null ? {} : { next_offset: nextOffset }),
          matches,
        },
        tool,
        title,
        summary: truncated
          ? `${pattern} · 第 ${offset + 1}-${offset + matches.length} 条，共 ${total} 处（has_more，用 offset=${nextOffset} 续读）`
          : `${pattern} · ${total} 处`,
        detail: { pattern, matches },
      })
    }

    if (name === 'write_file') {
      const target = toolTarget(ctx, String(args.path ?? ''))
      if (target === path.resolve(ctx.root)) throw new ToolError('不能写入工作区根目录')
      if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止写入')
      assertFileWritable(ctx, target, '写入')
      assertAgentWritable(ctx, target, '写入')
      const content = String(args.content ?? '')
      if (Buffer.byteLength(content, 'utf8') > settings.agentMaxFileBytes) {
        throw new ToolError('写入内容过大')
      }
      const old = existsSync(target) ? readText(target) : ''
      checkpointBeforeWrite(ctx, target)
      mkdirSync(path.dirname(target), { recursive: true })
      writeFileSync(target, content, 'utf8')
      const relative = toolLabel(ctx, target)
      ctx.changed_files.add(relative)
      const { diff, additions, deletions } = buildDiff(old, content, relative)
      return toolOutcome({
        result: { path: relative, additions, deletions },
        tool,
        title,
        summary: `${relative} +${additions} −${deletions}`,
        detail: { path: relative, diff, additions, deletions },
      })
    }

    if (name === 'apply_patch') {
      const target = toolTarget(ctx, String(args.path ?? ''))
      if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止写入')
      assertFileWritable(ctx, target, '写入')
      assertAgentWritable(ctx, target, '写入')
      const many = Array.isArray(args.edits) && args.edits.length > 0
      if (many && (args.edits as unknown[]).length > 20) throw new ToolError('edits 最多 20 处')
      const rawHunk = (item: unknown): Dict => (item ?? {}) as Dict
      const hunks = (many ? (args.edits as unknown[]) : [args]).map((item, index) => {
        const value = rawHunk(item)
        const oldText = String(value.old_text ?? '')
        const newText = String(value.new_text ?? '')
        if (!oldText) {
          throw new ToolError(many ? `第 ${index + 1} 处 old_text 不能为空` : 'old_text 不能为空')
        }
        return { old_text: oldText, new_text: newText }
      })
      const old = readText(target)
      // 多处改动逐段匹配，全部通过后才落盘；失败时一次性报出所有有问题的 hunk
      const { content, failures } = applyPatchHunks(old, hunks, many)
      if (failures.length) {
        throw new ToolError(
          [
            ...failures,
            '请先 read_file 读取目标行，确认缩进、空行与精确内容后再缩小 old_text 重试；连续两次失败请改用 read_file 的 start_line/end_line 精确读取后小范围修改；若提示被其它处改动覆盖，请把重叠的改动合并成一处 edit（或拆成多次 apply_patch 调用）。',
          ].join('\n')
        )
      }
      if (content === old) throw new ToolError('补丁没有产生任何改动：old_text 与 new_text 相同')

      checkpointBeforeWrite(ctx, target)
      writeFileSync(target, content, 'utf8')
      const relative = toolLabel(ctx, target)
      ctx.changed_files.add(relative)
      const { diff, additions, deletions } = buildDiff(old, content, relative)
      return toolOutcome({
        result: {
          path: relative,
          applied: hunks.length,
          additions,
          deletions,
          diff: diffPreview(diff),
        },
        tool,
        title,
        summary: `${relative} +${additions} −${deletions}`,
        detail: { path: relative, diff, additions, deletions },
      })
    }

    if (name === 'delete_file') {
      const target = toolTarget(ctx, String(args.path ?? ''))
      if (target === path.resolve(ctx.root) || !statSync(target, { throwIfNoEntry: false })?.isFile()) {
        throw new ToolError('只能删除单个文件')
      }
      if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止删除')
      assertFileWritable(ctx, target, '删除')
      assertAgentWritable(ctx, target, '删除')
      const old = readText(target)
      const relative = toolLabel(ctx, target)
      checkpointBeforeWrite(ctx, target)
      unlinkSync(target)
      ctx.changed_files.add(relative)
      const { diff, additions, deletions } = buildDiff(old, '', relative)
      return toolOutcome({
        result: { path: relative, deletions },
        tool,
        title,
        summary: `${relative} 已删除`,
        detail: { path: relative, diff, additions, deletions },
      })
    }

    if (name === 'create_project_script') {
      const rawKind = String(args.kind ?? '').trim().toLowerCase()
      const kind = rawKind === 'file' ? 'file' : rawKind === 'custom' ? 'custom' : ''
      if (!kind) throw new ToolError("kind 必须是 file（本地脚本文件）或 custom（自定义命令）")
      const scriptName = String(args.name ?? '').trim()
      if (!scriptName) throw new ToolError('name 不能为空（脚本名称）')
      const filePath = kind === 'file' ? String(args.path ?? '').trim() : ''
      const command = kind === 'custom' ? String(args.command ?? '').trim() : ''
      if (kind === 'file' && !filePath) {
        throw new ToolError('引用本地脚本文件时需要 path（项目内相对路径，例如 scripts/start.ps1）')
      }
      if (kind === 'custom' && !command) throw new ToolError('自定义命令需要 command')

      // 写入的是项目配置，文件保护与 Agent 写权限照样生效
      const configPath = path.join(ctx.root, SCRIPTS_CONFIG_RELATIVE)
      assertFileWritable(ctx, configPath, '写入')
      assertAgentWritable(ctx, configPath, '写入')
      checkpointBeforeWrite(ctx, configPath)
      let list: ProjectScriptList
      try {
        list = createProjectScript(ctx.project_id, { name: scriptName, kind, path: filePath, command })
      } catch (error) {
        if (error instanceof HttpError) throw new ToolError(error.message)
        throw error
      }
      ctx.changed_files.add(SCRIPTS_CONFIG_RELATIVE)
      const created = list.scripts[list.scripts.length - 1]
      return toolOutcome({
        result: {
          ok: true,
          script: created ?? null,
          scripts: list.scripts.map((item) => ({
            name: item.name,
            kind: item.kind,
            detail: item.detail,
          })),
        },
        tool,
        title,
        summary: `${created?.name ?? scriptName} · ${created?.detail ?? ''}`,
        detail: {
          output: [
            `已在控制面板创建脚本「${created?.name ?? scriptName}」`,
            `类型：${kind === 'file' ? '本地脚本文件' : '自定义命令'}`,
            `实际命令：${created?.command ?? command}`,
            `配置已写入 ${SCRIPTS_CONFIG_RELATIVE}，当前共 ${list.scripts.length} 个脚本`,
          ],
        },
      })
    }

    if (name === 'run_command') {
      const command = String(args.command ?? '').trim()
      if (!command) throw new ToolError('command 不能为空')
      const verdict = checkCommandPolicy(command, { projectId: ctx.project_id })
      if (verdict.decision === 'deny') throw new ToolError(`命令被策略禁止：${verdict.reason}`)
      const cwd = resolvePath(ctx.root, String(args.cwd ?? '.') || '.')
      if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
        throw new ToolError('工作目录不存在')
      }
      const timeout = Math.max(
        1,
        Math.min(Number(args.timeout ?? 0) || settings.agentCommandTimeout, 600)
      )
      const relativeCwd = relativePath(ctx.root, cwd) || '.'
      // 代码页对话里的一次性命令登记成只读终端条目：用户能在终端面板看到命令与实时输出
      const terminal = ctx.readonly_terminal
        ? terminalService.createCommandSession({
            projectId: ctx.project_id,
            cwd,
            command,
            runId: ctx.run_id,
          })
        : null
      terminal?.appendOutput(`${relativeCwd}> ${command}\r\n`)
      let result: CommandResult
      try {
        result = await ctx.runner.run(command, cwd, timeout, ctx.signal, (chunk) => {
          terminal?.appendOutput(chunk.replace(/\r?\n/g, '\r\n'))
        })
      } catch (error) {
        terminal?.appendOutput(`\r\n[命令执行失败] ${(error as Error).message}\r\n`)
        terminal?.finishCommand(null)
        throw error
      }
      const status = result.timed_out ? '超时' : `exit ${result.exit_code ?? '-'}`
      terminal?.appendOutput(`\r\n[${status} · ${(result.duration_ms / 1000).toFixed(1)}s]\r\n`)
      terminal?.finishCommand(result.exit_code)
      if (ctx.signal?.aborted) throw new ToolError('命令已停止')
      // PowerShell 会把本机命令的 stderr 包成错误记录，先去掉装饰行再摘要和回传
      const stdout = stripShellNoise(result.stdout)
      const stderr = stripShellNoise(result.stderr)
      const summary = summarizeOutput(stdout, stderr)
      const output = summary.excerpt ? summary.excerpt.split(/\r\n|\r|\n/) : []
      return toolOutcome({
        result: {
          command,
          cwd: relativeCwd,
          exit_code: result.exit_code,
          stdout: clipOutput(stdout),
          stderr: clipOutput(stderr),
          error_lines: summary.error_lines,
          excerpt: summary.excerpt,
          timed_out: result.timed_out,
          terminal_id: terminal?.id ?? null,
        },
        tool,
        title,
        summary: command.slice(0, 80),
        detail: {
          command,
          cwd: relativeCwd,
          output,
          exitCode: result.exit_code,
          terminalId: terminal?.id ?? '',
        },
        state: result.exit_code === 0 ? 'done' : 'error',
      })
    }

    if (name === 'list_terminals') {
      const sessions = terminalService.listSessions(ctx.project_id) as Dict[]
      const entries = sessions.map((item) => ({
        session_id: String(item.id ?? ''),
        title: String(item.title ?? ''),
        owner: String(item.owner ?? 'user'),
        kind: String(item.kind ?? 'local'),
        cwd: String(item.cwd ?? ''),
        state: String(item.state ?? ''),
        attached: Boolean(item.attached),
        agent_busy: Boolean(item.agent_busy),
      }))
      return toolOutcome({
        result: { terminals: entries },
        tool,
        title,
        summary: `${entries.length} 个终端`,
        detail: {
          output: entries.map(
            (item) =>
              `${item.session_id} · ${item.title} · ${item.owner} · ${item.state}${item.attached ? ' · 已连接' : ''}`
          ),
        },
      })
    }

    if (name === 'create_terminal') {
      const sessionTitle = String(args.title ?? '').trim() || 'Agent 终端'
      const cwd = String(args.cwd ?? '.').trim() || '.'
      const session = await terminalService.createSession({
        projectId: ctx.project_id,
        rows: 30,
        cols: 120,
        cwd,
        title: sessionTitle,
        owner: 'agent',
        agentSessionId: ctx.run_id,
      })
      const data = session.toDict()
      const relativeCwd = String(data.cwd || '') || '.'
      return toolOutcome({
        result: {
          session_id: session.id,
          title: session.title,
          cwd: relativeCwd,
          owner: session.owner,
          state: session.state,
        },
        tool,
        title,
        summary: `${session.title} · ${relativeCwd}`,
        detail: {
          terminalId: session.id,
          output: [`已创建 Agent 终端：${session.title}（${session.id}）`],
        },
      })
    }

    if (name === 'run_in_terminal') {
      const sessionId = String(args.session_id ?? '').trim()
      if (!sessionId) throw new ToolError('session_id 不能为空')
      const session = terminalService.findSession(ctx.project_id, sessionId)
      if (!session) throw new ToolError('终端会话不存在')
      if (session.owner !== 'agent') throw new ToolError('只能操作 Agent 创建的终端')
      const command = String(args.command ?? '').trim()
      if (!command) throw new ToolError('command 不能为空')
      const verdict = checkCommandPolicy(command, { projectId: ctx.project_id })
      if (verdict.decision === 'deny') throw new ToolError(`命令被策略禁止：${verdict.reason}`)
      const waitSeconds = Math.max(1, Math.min(Number(args.wait_seconds ?? 0) || 5, 30))
      const background = args.background === true
      if (hasRunningCommand(session)) {
        throw new ToolError(
          '这个终端里有命令还在跑（或停在交互提示）：先用 read_terminal 查看，交互提示用 send_terminal_input 回答，要执行新命令请用 create_terminal 新建终端'
        )
      }
      let result: Awaited<ReturnType<typeof runSessionCommand>>
      try {
        result = await runSessionCommand(session, command, waitSeconds, {
          signal: ctx.signal,
          background,
          ...(background ? {} : { maxWaitSeconds: settings.agentCommandTimeout }),
        })
      } catch (error) {
        throw new ToolError((error as Error).message)
      }
      if (ctx.signal?.aborted) throw new ToolError('命令已停止')
      const clipped =
        result.output.length > 12_000
          ? `${result.output.slice(0, 12_000)}\n...[输出过长已截断]`
          : result.output
      const cwd = String(session.toDict().cwd || '') || '.'
      return toolOutcome({
        result: {
          session_id: session.id,
          command,
          cwd,
          state: result.state,
          exit_code: result.exitCode,
          awaiting_input: result.awaitingInput,
          timed_out: result.timedOut,
          still_running: result.stillRunning,
          background: result.background,
          output: clipped,
        },
        tool,
        title,
        summary: `${command.slice(0, 80)}${result.background ? ' · 后台常驻' : result.stillRunning ? ' · 仍在运行' : ''}${result.awaitingInput ? ' · 等待输入' : ''}`,
        detail: {
          terminalId: session.id,
          command,
          cwd,
          output: clipped ? textLines(clipped, 200) : [],
          exitCode: result.exitCode,
        },
      })
    }

    if (name === 'send_terminal_input') {
      const sessionId = String(args.session_id ?? '').trim()
      if (!sessionId) throw new ToolError('session_id 不能为空')
      const session = terminalService.findSession(ctx.project_id, sessionId)
      if (!session) throw new ToolError('终端会话不存在')
      if (session.owner !== 'agent') throw new ToolError('只能操作 Agent 创建的终端')
      const keys = Array.isArray(args.keys)
        ? (args.keys as unknown[]).map((item) => String(item))
        : []
      if (!keys.length) throw new ToolError('keys 不能为空')
      if (!isAwaitingInput(session)) {
        throw new ToolError('终端当前不在交互提示状态，请使用 run_in_terminal 执行命令')
      }
      const waitSeconds = Math.max(1, Math.min(Number(args.wait_seconds ?? 0) || 5, 30))
      let result: Awaited<ReturnType<typeof sendSessionInput>>
      try {
        result = await sendSessionInput(session, keys, waitSeconds, {
          signal: ctx.signal,
          maxWaitSeconds: settings.agentCommandTimeout,
        })
      } catch (error) {
        throw new ToolError((error as Error).message)
      }
      if (ctx.signal?.aborted) throw new ToolError('命令已停止')
      const clipped =
        result.output.length > 12_000
          ? `${result.output.slice(0, 12_000)}\n...[输出过长已截断]`
          : result.output
      const preview = keys.join(' ').slice(0, 80)
      return toolOutcome({
        result: {
          session_id: session.id,
          keys,
          state: result.state,
          exit_code: result.exitCode,
          awaiting_input: result.awaitingInput,
          timed_out: result.timedOut,
          still_running: result.stillRunning,
          output: clipped,
        },
        tool,
        title,
        summary: `${preview}${result.awaitingInput ? ' · 等待输入' : result.stillRunning ? ' · 仍在运行' : ''}`,
        detail: {
          terminalId: session.id,
          output: clipped ? textLines(clipped, 200) : [],
          exitCode: result.exitCode,
        },
      })
    }

    if (name === 'read_terminal') {
      const sessionId = String(args.session_id ?? '').trim()
      if (!sessionId) throw new ToolError('session_id 不能为空')
      const session = terminalService.findSession(ctx.project_id, sessionId)
      if (!session) throw new ToolError('终端会话不存在')
      if (session.owner !== 'agent') throw new ToolError('只能操作 Agent 创建的终端')
      const count = Math.max(10, Math.min(Number(args.lines ?? 0) || 60, 200))
      const data = session.recentText(count)
      const lines = Array.isArray(data.lines) ? (data.lines as unknown[]).map(String) : []
      const awaitingInput = isAwaitingInput(session)
      return toolOutcome({
        result: {
          session_id: session.id,
          state: data.state,
          exit_code: data.exit_code,
          awaiting_input: awaitingInput,
          lines,
        },
        tool,
        title,
        summary: `${session.title} · ${lines.length} 行${awaitingInput ? ' · 等待输入' : ''}`,
        detail: { terminalId: session.id, output: lines },
      })
    }

    if (name === 'close_terminal') {
      const sessionId = String(args.session_id ?? '').trim()
      if (!sessionId) throw new ToolError('session_id 不能为空')
      const session = terminalService.findSession(ctx.project_id, sessionId)
      if (!session) throw new ToolError('终端会话不存在')
      if (session.owner !== 'agent') throw new ToolError('只能操作 Agent 创建的终端')
      const sessionTitle = session.title
      terminalService.closeSession(ctx.project_id, session.id)
      return toolOutcome({
        result: { session_id: session.id, closed: true },
        tool,
        title,
        summary: `${sessionTitle} 已关闭`,
        detail: { terminalId: session.id, output: [`已关闭终端：${sessionTitle}`] },
      })
    }

    if (name === 'git_status') {
      const result = await gitRun(ctx, ['status', '--short'])
      const output = textLines(result.stdout || result.stderr || '工作区干净')
      return toolOutcome({
        result: { output: result.stdout, exit_code: result.exit_code },
        tool,
        title,
        summary: 'git status --short',
        detail: { command: 'git status --short', output, exitCode: result.exit_code },
        state: result.exit_code === 0 ? 'done' : 'error',
      })
    }

    if (name === 'git_diff') {
      const target = String(args.path ?? '').trim()
      const gitArgs = ['diff']
      if (target) {
        const resolved = resolvePath(ctx.root, target)
        gitArgs.push('--', relativePath(ctx.root, resolved))
      }
      const result = await gitRun(ctx, gitArgs)
      const output = textLines(result.stdout || result.stderr || '没有未提交的修改', 300)
      return toolOutcome({
        result: { output: result.stdout, exit_code: result.exit_code },
        tool,
        title,
        summary: target || '全部改动',
        detail: { command: gitArgs.join(' '), output, exitCode: result.exit_code },
        state: result.exit_code === 0 ? 'done' : 'error',
      })
    }

    if (name === 'git_log') {
      const limit = Math.max(1, Math.min(30, Math.round(Number(args.limit ?? 10)) || 10))
      const target = String(args.path ?? '').trim()
      const logArgs = ['log', `-${limit}`, '--date=short', '--pretty=%h%x1f%ad%x1f%an%x1f%s']
      if (target) logArgs.push('--', relativePath(ctx.root, resolvePath(ctx.root, target)))

      const [branchRun, upstreamRun, countRun, logRun] = await Promise.all([
        gitRun(ctx, ['rev-parse', '--abbrev-ref', 'HEAD']),
        gitRun(ctx, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']),
        gitRun(ctx, ['rev-list', '--left-right', '--count', '@{u}...HEAD']),
        gitRun(ctx, logArgs),
      ])
      if (logRun.exit_code !== 0) {
        throw new ToolError(`git log 失败：${(logRun.stderr || logRun.stdout).trim().slice(0, 400)}`)
      }
      const branch = branchRun.stdout.trim()
      const upstream = upstreamRun.exit_code === 0 ? upstreamRun.stdout.trim() : ''
      // `--left-right --count @{u}...HEAD` 输出 “落后\t领先”
      const counts = countRun.exit_code === 0 ? countRun.stdout.trim().split(/\s+/) : []
      const behind = Number(counts[0] ?? 0) || 0
      const ahead = Number(counts[1] ?? 0) || 0
      const commits = splitLines(logRun.stdout)
        .map((line) => line.split('\x1f'))
        .filter((parts) => parts.length >= 4)
        .map((parts) => ({
          hash: parts[0] ?? '',
          date: parts[1] ?? '',
          author: parts[2] ?? '',
          subject: (parts[3] ?? '').slice(0, 120),
        }))
      const output = [
        `分支：${branch || '未知'}${upstream ? ` → ${upstream}` : '（无上游）'}`,
        upstream ? `与上游差异：领先 ${ahead}，落后 ${behind}` : '',
        ...commits.map((item) => `${item.hash} ${item.date} ${item.subject}（${item.author}）`),
      ].filter(Boolean)
      return toolOutcome({
        result: { branch, upstream, ahead, behind, commits },
        tool,
        title,
        summary: `${branch || '分支'} · ${commits.length} 条提交`,
        detail: { command: logArgs.join(' '), output },
      })
    }

    if (name === 'git_commit') {
      const message = String(args.message ?? '').trim()
      if (!message) throw new ToolError('message 不能为空')
      const rawPaths = Array.isArray(args.paths) ? (args.paths as unknown[]) : []
      const paths = rawPaths
        .map((item) => String(item ?? '').trim())
        .filter(Boolean)
        .map((item) => relativePath(ctx.root, resolvePath(ctx.root, item)))
        .filter(Boolean)
        .slice(0, 50)

      const addRun = await gitRun(ctx, paths.length ? ['add', '--', ...paths] : ['add', '-A'])
      if (addRun.exit_code !== 0) {
        throw new ToolError(`git add 失败：${(addRun.stderr || addRun.stdout).trim().slice(0, 400)}`)
      }
      const stagedRun = await gitRun(ctx, ['diff', '--cached', '--name-only'])
      const files = splitLines(stagedRun.stdout)
        .map((line) => line.trim())
        .filter(Boolean)
      if (!files.length) throw new ToolError('没有可提交的改动（暂存区为空）')

      // 提交信息写临时文件走 git commit -F，彻底绕开 shell 引号与中文编码问题
      const tempDir = mkdtempSync(path.join(tmpdir(), 'monthdev-commit-'))
      try {
        const messageFile = path.join(tempDir, 'message.txt')
        writeFileSync(messageFile, message, 'utf8')
        const commitRun = await gitRun(ctx, ['commit', '-F', messageFile], 60)
        if (commitRun.exit_code !== 0) {
          throw new ToolError(
            `git commit 失败：${(commitRun.stderr || commitRun.stdout).trim().slice(0, 600)}（改动已暂存）`
          )
        }
      } finally {
        rmSync(tempDir, { recursive: true, force: true })
      }
      const headRun = await gitRun(ctx, ['log', '-1', '--pretty=%h %s'])
      const head = headRun.stdout.trim()
      return toolOutcome({
        result: { commit: head, files: files.slice(0, 60), file_count: files.length },
        tool,
        title,
        summary: head || `已提交 ${files.length} 个文件`,
        detail: {
          command: 'git commit -F <message>',
          output: [head, ...files.slice(0, 40).map((file) => `  ${file}`)],
        },
      })
    }

    if (name === 'git_push') {
      const branchRun = await gitRun(ctx, ['rev-parse', '--abbrev-ref', 'HEAD'])
      const current = branchRun.stdout.trim()
      if (!current || current === 'HEAD') {
        throw new ToolError('当前不在任何分支上，请先切到要推送的分支')
      }
      const branch = String(args.branch ?? '').trim() || current
      const upstreamRun = await gitRun(ctx, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
      const upstream = upstreamRun.exit_code === 0 ? upstreamRun.stdout.trim() : ''
      // 上游形如 github/main：拆成 remote 与分支名
      const [upstreamRemote, upstreamBranch] = upstream.includes('/')
        ? [upstream.slice(0, upstream.indexOf('/')), upstream.slice(upstream.indexOf('/') + 1)]
        : ['', '']
      const remote = String(args.remote ?? '').trim() || upstreamRemote
      if (!remote) {
        throw new ToolError('当前分支没有上游远程，请传 remote（可先用 git_status 查看分支）')
      }
      const setUpstream = args.set_upstream === false ? false : !upstream || upstreamBranch !== branch
      const force = args.force === true

      const beforeRun = await gitRun(ctx, ['rev-parse', '--short', `${remote}/${branch}`])
      const before = beforeRun.exit_code === 0 ? beforeRun.stdout.trim() : ''
      const pushArgs = ['push']
      if (force) pushArgs.push('--force-with-lease')
      if (setUpstream) pushArgs.push('-u')
      pushArgs.push(remote, branch)

      const pushRun = await gitRun(ctx, pushArgs, 120)
      if (pushRun.exit_code !== 0) {
        throw new ToolError(`git push 失败：${(pushRun.stderr || pushRun.stdout).trim().slice(0, 600)}`)
      }
      const afterRun = await gitRun(ctx, ['rev-parse', '--short', `${remote}/${branch}`])
      const after = afterRun.exit_code === 0 ? afterRun.stdout.trim() : ''
      const range = before && after ? `${before}..${after}` : after || ''
      const output = [
        `已推送：${remote}/${branch}${range ? ` ${range}` : ''}${force ? '（force-with-lease）' : ''}`,
        ...textLines(pushRun.stderr || pushRun.stdout, 20),
      ]
      return toolOutcome({
        result: { remote, branch, from: before, to: after, forced: force },
        tool,
        title,
        summary: `${remote}/${branch}${range ? ` · ${range}` : ''}`,
        detail: { command: pushArgs.join(' '), output },
      })
    }

    if (name === 'search_runs') {
      const { searchSummaries } = await import('./store.js')
      const query = String(args.query ?? '').trim()
      if (!query) throw new ToolError('query 不能为空')
      const results = searchSummaries(ctx.project_id, query)
      const matches = results.map((item) => ({
        path: item.task_title,
        line: 0,
        text: String(item.summary ?? '').slice(0, 300),
      }))
      return toolOutcome({
        result: { results },
        tool,
        title,
        summary: `${query} · ${results.length} 条`,
        detail: { pattern: query, matches },
      })
    }

    if (name === 'update_acceptance') {
      const index = Number(args.index ?? 0) || 0
      if (index < 1 || index > ctx.acceptance.length) throw new ToolError('验收项序号超出范围')
      const done = Boolean(args.done)
      const item = ctx.acceptance[index - 1] as Dict
      item.done = done
      const progress = progressOf(ctx.acceptance)
      return toolOutcome({
        result: { progress, acceptance: ctx.acceptance },
        tool,
        title,
        summary: `${index}. ${String(item.text ?? '').trim().slice(0, 60)} → ${done ? '完成' : '未完成'}`,
        detail: { output: [`当前进度 ${progress}%`] },
        progress,
        acceptance: ctx.acceptance,
      })
    }

    if (name === 'record_decision') {
      const decisionTitle = String(args.title ?? '').trim()
      const content = String(args.content ?? '').trim()
      if (!decisionTitle || !content) throw new ToolError('title 和 content 不能为空')
      ctx.decisions.push({ title: decisionTitle, content })
      return toolOutcome({
        result: { ok: true },
        tool,
        title,
        summary: decisionTitle,
        detail: { output: [content] },
      })
    }

    if (name === 'web_search') {
      const query = String(args.query ?? '').trim()
      if (!query) throw new ToolError('query 不能为空')
      const count = Math.max(1, Math.min(Number(args.count ?? 0) || 5, 10))
      const options = normalizeSearchOptions(args)
      const results = await webSearch(query, count, ctx.signal, options)
      return toolOutcome({
        result: { query, ...(Object.keys(options).length ? { filters: options } : {}), results },
        tool,
        title,
        summary: `${results.length} 条结果`,
        detail: {
          // 结构化结果给前端渲染成可点击的链接列表（output 保留给导出与旧会话兼容）
          webResults: results.map((item) => ({
            title: item.title,
            url: item.url,
            snippet: item.snippet,
            ...(item.published_at ? { publishedAt: item.published_at } : {}),
            ...(item.engines?.length ? { engines: item.engines } : {}),
          })),
          output: results.flatMap((item) => [
            item.title,
            item.url,
            // 时间与来源引擎跟摘要分开一行，不把摘要污染成噪声
            [item.published_at, item.engines?.join('/')].filter(Boolean).join(' · '),
            item.snippet,
            '',
          ]),
        },
        state: 'done',
      })
    }

    if (name === 'web_fetch') {
      const target = String(args.url ?? '').trim()
      if (!target) throw new ToolError('url 不能为空')
      const maxChars = Math.max(500, Math.min(Number(args.max_chars ?? 0) || 8000, 40_000))
      const offset = Math.max(0, Math.floor(Number(args.offset ?? 0) || 0))
      const page = await webFetch(target, maxChars, ctx.signal, offset)
      if (page.status >= 400) throw new ToolError(`抓取失败：HTTP ${page.status}`)
      return toolOutcome({
        result: {
          url: page.url,
          status: page.status,
          content_type: page.content_type,
          title: page.title,
          content: page.content,
          total_chars: page.total_chars,
          offset: page.offset,
          next_offset: page.next_offset,
        },
        tool,
        title,
        summary: `${page.title || page.url} · ${page.offset + page.content.length}/${page.total_chars} 字符`,
        detail: { output: [page.content] },
        state: 'done',
      })
    }

    if (name === 'self_check') {
      if (!isSelfProject(ctx.project_id)) {
        throw new ToolError('self_check 只能在 MonthDev 自身项目中使用')
      }
      const rawScope = String(args.scope ?? 'all').trim().toLowerCase()
      const scope: SelfCheckScope =
        rawScope === 'backend' || rawScope === 'frontend' || rawScope === 'typecheck'
          ? (rawScope as SelfCheckScope)
          : 'all'
      const checks = Array.isArray(args.checks) ? args.checks.map((item) => String(item ?? '')) : []
      const result = await runSelfCheck(ctx.root, { scope, signal: ctx.signal, checks })
      const failed = result.steps.filter((step) => !step.ok)
      const output = result.steps.flatMap((step) => [
        `${step.ok ? '[通过]' : '[失败]'} ${step.name} · ${step.command}${step.timed_out ? ' · 超时' : ''}`,
        ...(step.output ? [step.output] : []),
      ])
      return toolOutcome({
        result: {
          passed: result.passed,
          steps: result.steps.map((step) => ({
            name: step.name,
            ok: step.ok,
            exit_code: step.exit_code,
            timed_out: step.timed_out,
            duration_ms: step.duration_ms,
            output: clipOutput(step.output, 3500),
          })),
        },
        tool,
        title,
        summary: result.passed
          ? scope === 'typecheck'
            ? '类型检查通过'
            : '自举校验全部通过'
          : `${scope === 'typecheck' ? '类型检查' : '自举校验'}未通过：${failed.map((step) => step.name).join('、') || '无可用检查项'}`,
        detail: { output },
        state: result.passed ? 'done' : 'error',
      })
    }

    if (name === 'restart_backend') {
      if (!isSelfProject(ctx.project_id)) {
        throw new ToolError('restart_backend 只能在 MonthDev 自身项目中使用')
      }
      if (!isSupervisedSelfDev()) {
        throw new ToolError(
          '当前不是自举监督模式启动（需用 start-self.bat），无法自重启；请让用户手动重启后端'
        )
      }
      const sessionId = ctx.checkpoint?.sessionId ?? ''
      if (!sessionId) throw new ToolError('缺少会话上下文，无法安排重启后的自动续接')
      const resumePrompt = String(args.resume_prompt ?? '').trim().slice(0, 2000) || DEFAULT_RESUME_PROMPT
      // 先落库续接请求：重启会杀掉当前进程，只有落库的数据能把“接着干”带过重启。
      // 多个会话可能先后请求重启，按会话各存一条，重启后逐个续上，互不覆盖。
      savePendingResume({
        project_id: ctx.project_id,
        session_id: sessionId,
        message: resumePrompt,
        payload: ctx.turn_payload ?? {},
      })

      // 一律先排队：重启会杀掉当前进程，包括发起方自己这一轮回答，
      // 等「本轮回答写完」再真正重启，才不会把刚写到一半的回答截成半截消息。
      // 其它 Agent 只给一小段宽限（不等 wait_for_others=false），别的项目的长任务不该拖住重启。
      const waitForOthers = args.wait_for_others !== false
      const blocking = waitForOthers ? listRunningAgents({ excludeSessionId: sessionId }) : []
      scheduleDeferredRestart({ selfSessionId: sessionId, waitForOthers })
      return toolOutcome({
        result: {
          ok: true,
          queued: true,
          waiting_for: blocking.map((item) => item.label),
          resume_prompt: resumePrompt,
        },
        tool,
        title,
        summary: blocking.length
          ? `已排队：本轮结束后重启（其它 ${blocking.length} 个 Agent 最多再等 15 秒）`
          : '已排队：本轮回答结束后自动重启',
        detail: {
          output: [
            ...(blocking.length
              ? [
                  '当前还有其它 Agent 在运行，现在重启会把它们正在干的话打断：',
                  ...blocking.map((item) => `- ${item.label}`),
                  '它们最多再等 15 秒；还不结束就照样重启（别的项目的长任务不能拖住重启）。',
                ]
              : []),
            '本次重启请求已排队（续接消息已落库）：会等本轮回答写完，',
            '自动重新 typecheck + build 并拉起后端，之后自动在对应会话发送续接消息。',
            '本轮不需要再调一次 restart_backend，也不要再发起新的工具调用：',
            '请立即把结论写清楚并结束本轮，让重启尽快开始。',
            `重启后本会话会收到：${resumePrompt}`,
          ],
        },
        state: 'done',
      })
    }

    if (name === 'todo_write') {
      const key = todoKey(ctx)
      const current = todoLists.get(key) ?? []
      let todos: TodoItem[]
      if (Array.isArray(args.todos)) {
        // 全量覆盖：传入完整清单
        todos = parseTodoList(args.todos as unknown[])
      } else {
        // 局部更新：基于上一版清单改状态、追加或删除
        todos = applyTodoUpdates(current, args)
        if (todos.length === 0) throw new ToolError('清单不能为空：至少保留一项')
      }
      if (!todoLists.has(key) && todoLists.size >= TODO_LIST_CACHE_LIMIT) {
        const oldest = todoLists.keys().next().value
        if (oldest !== undefined) todoLists.delete(oldest)
      }
      todoLists.set(key, todos)
      const completed = todos.filter((item) => item.status === 'completed').length
      const lines = todos.map((item) => {
        const mark = item.status === 'completed' ? '☑' : item.status === 'in_progress' ? '◐' : '☐'
        return `${mark} ${item.text}`
      })
      return toolOutcome({
        result: { ok: true, total: todos.length, completed, todos },
        tool,
        title,
        summary: `${completed}/${todos.length} 已完成`,
        detail: { output: lines },
        state: 'done',
      })
    }

    if (name === 'finish') {
      const summary = String(args.summary ?? '').trim()
      if (!summary) throw new ToolError('summary 不能为空')
      ctx.finished = true
      ctx.finish_summary = summary
      ctx.verification = String(args.verification ?? '').trim()
      ctx.next_steps = String(args.next_steps ?? '').trim()
      const questions = Array.isArray(args.open_questions) ? (args.open_questions as unknown[]) : []
      ctx.open_questions = questions.map((item) => String(item)).filter((item) => item.trim() !== '')
      return toolOutcome({
        result: { ok: true },
        tool,
        title,
        summary: summary.slice(0, 80),
        detail: { output: [summary] },
        finished: true,
        finish_summary: summary,
        verification: ctx.verification,
        next_steps: ctx.next_steps,
        open_questions: ctx.open_questions,
      })
    }

    if (name === 'ask_user') {
      // ask_user 需要前端交互，由代码页对话循环单独处理
      throw new ToolError('ask_user 只能在代码页 AI 对话中使用')
    }

    throw new ToolError(`未知工具：${name}`)
  } catch (error) {
    if (error instanceof ToolError) return errorOutcome(name, error.message)
    return errorOutcome(name, `工具执行失败：${(error as Error).message}`)
  }
}
