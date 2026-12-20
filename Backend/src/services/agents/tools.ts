/**
 * Agent 可调用的工具集。
 *
 * 所有路径都限制在项目或运行工作区内；写入、删除会返回 diff，
 * 命令执行捕获 stdout/stderr，不经过 PTY。
 */

import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

import { settings } from '../../config.js'
import { clipOutput, summarizeOutput } from '../../lib/output.js'
import type { CommandResult, ProcessRunner } from '../execution/index.js'
import { isSelfProject, SELF_IGNORED_DIRS } from '../projects.js'
import { runSelfCheck } from '../selfcheck.js'
import { isSupervisedSelfDev, savePendingResume, scheduleSelfRestart } from '../selfRestart.js'
import * as terminalService from '../terminal/index.js'
import { isAwaitingInput, runSessionCommand, sendSessionInput } from '../terminal/session.js'
import { webFetch, webSearch } from './web.js'
import { backupFile } from './checkpoints.js'
import { checkCommandPolicy } from './commandPolicy.js'
import { toolOutcome, type Dict, type ToolOutcome } from './types.js'

const IGNORED_DIRS = new Set([...settings.ignoredDirs, '.git'])
const SENSITIVE_NAMES = new Set([
  '.env',
  '.netrc',
  'credentials',
  'credentials.json',
  'id_rsa',
  'id_ed25519',
])
const SENSITIVE_SUFFIXES = new Set(['.pem', '.key', '.pfx', '.p12'])
/** read_file 单次默认最多返回的行数 */
const READ_FILE_MAX_LINES = 200
/** read_file 单次返回内容的最大字符数，避免单行超长文件一次撑爆上下文 */
const READ_FILE_MAX_CHARS = 24_000
/** restart_backend 的默认续接消息：重启会打断当前轮次，靠这条消息让 AI 接着干 */
const DEFAULT_RESUME_PROMPT =
  '后端已重启完成，新构建已生效。上一轮回答被重启中断，请确认当前状态后继续完成刚才未完成的工作。'

export const TOOL_DEFS: Dict[] = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories under a project-relative path.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative directory, default .' },
          depth: { type: 'integer', minimum: 1, maximum: 4 },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description:
        'Read a UTF-8 text file inside the workspace. Each call returns at most 200 lines or 24000 chars. Check has_more and continue with start_line from hint when needed.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          start_line: { type: 'integer', minimum: 1, description: '1-based first line, default 1' },
          end_line: { type: 'integer', minimum: 1, description: '1-based last line, optional' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: 'Search text files with a regular expression.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string', description: 'Relative directory, default .' },
          glob: { type: 'string', description: 'Optional file glob such as *.ts' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a text file, returning a diff.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_patch',
      description: 'Replace one unique occurrence of old_text with new_text.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          old_text: { type: 'string' },
          new_text: { type: 'string' },
        },
        required: ['path', 'old_text', 'new_text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Delete a single file inside the workspace.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Run a one-shot shell command and capture stdout/stderr.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          cwd: { type: 'string', description: 'Relative working directory' },
          timeout: { type: 'integer', minimum: 1, maximum: 600 },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_terminal',
      description:
        'Create a persistent Agent terminal (real PTY shell) in this project. The terminal is visible to the user in the terminal list and can be reused across commands. Use it for builds, dev servers, tests or step-by-step debugging. The agent decides how many terminals to open and when to close them.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Terminal title, e.g. 构建前端 or 调试后端' },
          cwd: { type: 'string', description: 'Relative working directory inside the project, default .' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_in_terminal',
      description:
        'Write a command into an existing Agent terminal and wait for its output. Check the returned awaiting_input field: if true, the program is waiting for interactive input (e.g. npm create vue prompts), do NOT call run_in_terminal again; use read_terminal to view the prompt and send_terminal_input to answer keys or text. If timed_out is true, the command is still producing output; use read_terminal to check progress.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id returned by create_terminal or list_terminals' },
          command: { type: 'string', description: 'Full command to write into the terminal' },
          wait_seconds: {
            type: 'integer',
            minimum: 1,
            maximum: 30,
            description: 'Maximum seconds to wait for output, default 5',
          },
        },
        required: ['session_id', 'command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_terminal_input',
      description:
        'Send keys or text to an Agent terminal that is waiting for interactive input (run_in_terminal/read_terminal returned awaiting_input: true). Use for CLI prompts and selection lists, e.g. keys ["my-app","enter"] or ["down","space","enter"]. Key names: enter, up, down, left, right, space, tab, escape, backspace, ctrl+c; other strings are sent as literal text. Send ctrl+c to abort a stuck interactive program.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id' },
          keys: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ordered key names or text fragments, e.g. ["down","down","enter"] or ["y","enter"]',
          },
          wait_seconds: {
            type: 'integer',
            minimum: 1,
            maximum: 30,
            description: 'Maximum seconds to wait for output, default 5',
          },
        },
        required: ['session_id', 'keys'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_terminal',
      description: 'Read recent output lines from an Agent terminal session, including whether it is awaiting_input.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id' },
          lines: { type: 'integer', minimum: 10, maximum: 200, description: 'Number of recent lines, default 60' },
        },
        required: ['session_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_terminals',
      description: 'List terminal sessions in this project with id, title, owner and state.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'close_terminal',
      description: 'Close an Agent terminal that is no longer needed.',
      parameters: {
        type: 'object',
        properties: {
          session_id: { type: 'string', description: 'Terminal session id' },
        },
        required: ['session_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description:
        'Ask the user clarifying questions with selectable options and wait for their answers. Use when requirements are ambiguous or there are multiple reasonable approaches (e.g. framework, database, naming, scope). Each question has a type: single (default, pick one option), multi (pick multiple options at once), or plan (large free-form text box for the user to describe a plan, requirements or ideas; options are not needed). Users may also type a custom answer for single/multi, and may skip any or all questions and submit, in which case selected will be empty: treat unanswered questions as no preference and proceed with a reasonable default. Do not use for things you can determine by reading the codebase.',
      parameters: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            minItems: 1,
            maxItems: 4,
            description: 'Questions to ask, 1-4 items',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string', description: 'The complete question to ask' },
                header: {
                  type: 'string',
                  description: 'Short label shown as a chip, max 12 chars, e.g. 数据库',
                },
                type: {
                  type: 'string',
                  enum: ['single', 'multi', 'plan'],
                  description:
                    'Question type: single = pick one option (default); multi = pick multiple options (use for "choose all that apply", required features, etc.); plan = large free-form text box, no options, use when asking the user to describe a plan, requirements or ideas freely',
                },
                options: {
                  type: 'array',
                  maxItems: 4,
                  description:
                    'Selectable options for single/multi questions, 2-4 recommended; omit for plan questions. Users can still type a custom answer for single/multi',
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string', description: 'Option label, 1-5 words' },
                      description: { type: 'string', description: 'Short explanation of the option' },
                    },
                    required: ['label'],
                  },
                },
              },
              required: ['question'],
            },
          },
        },
        required: ['questions'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_status',
      description: 'Show git status --short for the workspace.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Show git diff, optionally limited to one path.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_runs',
      description: 'Search previous agent run summaries in this project.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_acceptance',
      description: 'Mark one acceptance item done or undone (index starts at 1).',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'integer', minimum: 1 },
          done: { type: 'boolean' },
        },
        required: ['index', 'done'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'record_decision',
      description: 'Record a durable project decision for future runs.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'self_check',
      description:
        'Validate changes to MonthDev itself (the built-in self-hosted project): backend typecheck, isolated build, boot the changed backend as an isolated shadow instance on a temporary port and data dir and smoke-test /api/health, /api/projects and /api/agents, then build the frontend. Use after editing this project, especially after Backend changes. It does not restart the running instance and may take 1-3 minutes.',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['all', 'backend', 'frontend'],
            description: 'Which checks to run, default all',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'restart_backend',
      description:
        'Rebuild and restart the running MonthDev backend (self-hosted supervised mode only, i.e. started by start-self.bat). This kills the current turn: your reply is interrupted, and once the backend is back up it automatically sends `resume_prompt` back to you in the same session so you can continue. Call it right after self_check passes for Backend changes instead of asking the user to restart manually. Do not call it twice for the same change.',
      parameters: {
        type: 'object',
        properties: {
          resume_prompt: {
            type: 'string',
            description:
              'Message automatically sent back to you after the restart, e.g. what to verify or do next. Defaults to continuing the interrupted work.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Search the public web (Bing HTML results, no API key needed) and return the top results with title, url and snippet. Use it to look up how other tools or projects implement something. Follow up with web_fetch to read a specific page.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search keywords' },
          count: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: 'How many results to return, default 5',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_fetch',
      description:
        'Fetch a public http(s) URL and return its readable text (HTML tags stripped, scripts and styles removed). Use after web_search to read a specific page.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Absolute http(s) URL' },
          max_chars: {
            type: 'integer',
            minimum: 500,
            maximum: 40000,
            description: 'Maximum characters returned, default 8000',
          },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'todo_write',
      description:
        'Maintain a concise task checklist for multi-step work (3+ steps). Send the complete list every time; it replaces the previous one. Keep at most one item in_progress. Mark items completed immediately as you finish them. Use for planning and progress, not for trivial single-step tasks.',
      parameters: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: {
              type: 'object',
              properties: {
                text: { type: 'string', description: 'Short task description' },
                status: {
                  type: 'string',
                  enum: ['pending', 'in_progress', 'completed'],
                },
              },
              required: ['text', 'status'],
            },
          },
        },
        required: ['todos'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Finish the run with a handoff summary and next steps.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          verification: { type: 'string' },
          next_steps: { type: 'string' },
          open_questions: { type: 'array', items: { type: 'string' } },
        },
        required: ['summary'],
      },
    },
  },
]

export const TOOL_META: Record<string, [string, string]> = {
  list_files: ['read', '列出文件'],
  read_file: ['read', '读取文件'],
  search_code: ['search', '搜索代码'],
  write_file: ['write', '写入文件'],
  apply_patch: ['write', '修改文件'],
  delete_file: ['delete', '删除文件'],
  run_command: ['command', '执行命令'],
  create_terminal: ['command', '创建终端'],
  run_in_terminal: ['command', '终端执行'],
  send_terminal_input: ['command', '终端输入'],
  read_terminal: ['command', '读取终端'],
  list_terminals: ['read', '终端列表'],
  close_terminal: ['command', '关闭终端'],
  ask_user: ['question', '询问用户'],
  git_status: ['command', 'Git 状态'],
  git_diff: ['command', 'Git 差异'],
  search_runs: ['search', '搜索历史运行'],
  update_acceptance: ['test', '更新验收项'],
  record_decision: ['read', '记录决策'],
  self_check: ['test', '自举校验'],
  restart_backend: ['command', '重启后端'],
  web_search: ['search', '联网搜索'],
  web_fetch: ['read', '抓取网页'],
  todo_write: ['plan', '更新任务清单'],
  finish: ['test', '完成任务'],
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

export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

export type AskUserQuestionType = 'single' | 'multi' | 'plan'

export interface AskUserQuestionInput {
  question: string
  header?: string
  /** single 单选 / multi 多选 / plan 规划自由文本 */
  type: AskUserQuestionType
  /** 兼容旧字段，type 为 multi 时同步置为 true */
  multi_select?: boolean
  options: Array<{ label: string; description?: string }>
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

    const options: Array<{ label: string; description?: string }> = []
    // 规划问答只使用大文本框，忽略多余的选项
    if (type !== 'plan' && Array.isArray(value.options)) {
      for (const option of value.options) {
        const obj = (option ?? {}) as Dict
        const label = String(obj.label ?? '').trim().slice(0, 80)
        if (!label) continue
        const description = String(obj.description ?? '').trim().slice(0, 300)
        options.push(description ? { label, description } : { label })
        if (options.length >= 4) break
      }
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

export interface ToolContext {
  run_id: string
  project_id: string
  root: string
  task: Dict
  runner: ProcessRunner
  /** 外部停止信号：用于中止正在执行的命令 */
  signal?: AbortSignal
  /** 代码页对话的文件检查点归属（会话 + 本轮用户消息） */
  checkpoint?: { sessionId: string; messageId: string }
  /** 代码页对话：一次性命令要登记成终端面板可见的只读条目 */
  readonly_terminal?: boolean
  /** 代码页对话本轮参数：restart_backend 靠它在重启后复现同样的对话上下文 */
  turn_payload?: Record<string, string>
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
  checkpoint?: { sessionId: string; messageId: string }
  readonly_terminal?: boolean
  turn_payload?: Record<string, string>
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
    checkpoint: init.checkpoint,
    readonly_terminal: init.readonly_terminal,
    turn_payload: init.turn_payload,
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

function clean(relative: string): string {
  return (relative || '.').replace(/\\/g, '/').trim()
}

function resolvePath(root: string, relative: string): string {
  const base = path.resolve(root)
  const raw = clean(relative)
  if (raw === '' || raw === '.') return base
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new ToolError('请使用工作区内的相对路径')
  }
  const target = path.resolve(base, raw)
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new ToolError('路径越界')
  }
  return target
}

function relativePath(root: string, target: string): string {
  const base = path.resolve(root)
  const resolved = path.resolve(target)
  if (resolved === base) return ''
  if (!resolved.startsWith(base + path.sep)) return path.basename(target)
  return resolved.slice(base.length + 1).replace(/\\/g, '/')
}

function isSensitive(target: string): boolean {
  const name = path.basename(target).toLowerCase()
  if (name === '.env.example') return false
  if (path.resolve(target).split(path.sep).includes('.git')) return true
  if (SENSITIVE_NAMES.has(name) || name.startsWith('.env.')) return true
  return SENSITIVE_SUFFIXES.has(path.extname(name).toLowerCase())
}

function isBinary(target: string): boolean {
  try {
    return readFileSync(target).subarray(0, 8192).includes(0)
  } catch {
    return true
  }
}

function readText(target: string): string {
  const info = statSync(target, { throwIfNoEntry: false })
  if (info?.isDirectory()) throw new ToolError('目标是一个目录')
  if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止访问')
  if (!info) throw new ToolError(`读取文件失败：文件不存在`)
  if (info.size > settings.agentMaxFileBytes) {
    throw new ToolError(`文件过大（${info.size} 字节），请分段读取`)
  }
  if (isBinary(target)) throw new ToolError('二进制文件不能按文本读取')
  try {
    return readFileSync(target, 'utf8')
  } catch (error) {
    throw new ToolError(`读取文件失败：${(error as Error).message}`)
  }
}

/** 修改文件前写入检查点；备份失败不阻塞执行，仅记录告警。 */
function checkpointBeforeWrite(ctx: ToolContext, target: string): void {
  if (!ctx.checkpoint) return
  try {
    backupFile({
      sessionId: ctx.checkpoint.sessionId,
      messageId: ctx.checkpoint.messageId,
      root: ctx.root,
      target,
    })
  } catch (error) {
    console.warn(`[checkpoint] 备份失败：${target}：${(error as Error).message}`)
  }
}

export interface WorkspaceFileText {
  path: string
  content: string
  truncated: boolean
}

/** 读取工作区内文本文件供技能上下文注入，复用路径沙箱与敏感文件限制。 */
export function readWorkspaceFile(
  root: string,
  relative: string,
  maxChars = 20_000
): WorkspaceFileText {
  const target = resolvePath(root, relative)
  const content = readText(target)
  const truncated = content.length > maxChars
  return {
    path: relativePath(root, target) || relative,
    content: truncated
      ? `${content.slice(0, maxChars)}\n...[已截断 ${content.length - maxChars} 字符]`
      : content,
    truncated,
  }
}

export function splitLines(text: string): string[] {
  if (!text) return []
  return text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)
}

function textLines(text: string, limit = 200): string[] {
  const lines = splitLines(text)
  if (lines.length > limit) {
    return [...lines.slice(0, limit), `...[已截断 ${lines.length - limit} 行]`]
  }
  return lines
}

// ---------------------------------------------------------------- diff

interface DiffOp {
  type: 'equal' | 'add' | 'remove'
  line: string
}

function diffOps(oldLines: string[], newLines: string[]): DiffOp[] {
  let prefix = 0
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const head = oldLines.slice(0, prefix)
  const middleOld = oldLines.slice(prefix, oldLines.length - suffix)
  const middleNew = newLines.slice(prefix, newLines.length - suffix)
  const tail = oldLines.slice(oldLines.length - suffix)

  const ops: DiffOp[] = [
    ...head.map((line) => ({ type: 'equal' as const, line })),
  ]

  const rows = middleOld.length
  const cols = middleNew.length
  if (rows * cols > 4_000_000) {
    // 改动过大时退化为整体替换，避免内存爆炸
    ops.push(...middleOld.map((line) => ({ type: 'remove' as const, line })))
    ops.push(...middleNew.map((line) => ({ type: 'add' as const, line })))
  } else if (rows > 0 || cols > 0) {
    const width = cols + 1
    const table = new Uint32Array((rows + 1) * width)
    for (let row = rows - 1; row >= 0; row -= 1) {
      for (let col = cols - 1; col >= 0; col -= 1) {
        table[row * width + col] =
          middleOld[row] === middleNew[col]
            ? (table[(row + 1) * width + col + 1] as number) + 1
            : Math.max(
                table[(row + 1) * width + col] as number,
                table[row * width + col + 1] as number
              )
      }
    }
    let row = 0
    let col = 0
    while (row < rows && col < cols) {
      if (middleOld[row] === middleNew[col]) {
        ops.push({ type: 'equal', line: middleOld[row] as string })
        row += 1
        col += 1
      } else if (
        (table[(row + 1) * width + col] as number) >= (table[row * width + col + 1] as number)
      ) {
        ops.push({ type: 'remove', line: middleOld[row] as string })
        row += 1
      } else {
        ops.push({ type: 'add', line: middleNew[col] as string })
        col += 1
      }
    }
    while (row < rows) {
      ops.push({ type: 'remove', line: middleOld[row] as string })
      row += 1
    }
    while (col < cols) {
      ops.push({ type: 'add', line: middleNew[col] as string })
      col += 1
    }
  }

  ops.push(...tail.map((line) => ({ type: 'equal' as const, line })))
  return ops
}

function formatRange(start: number, stop: number): string {
  let beginning = start + 1
  const length = stop - start
  if (length === 1) return String(beginning)
  if (length === 0) beginning -= 1
  return `${beginning},${length}`
}

function buildUnifiedDiff(oldText: string, newText: string, file: string, context = 3): string[] {
  const oldLines = splitLines(oldText)
  const newLines = splitLines(newText)
  const ops = diffOps(oldLines, newLines)

  const lines: string[] = [`--- a/${file}`, `+++ b/${file}`]

  // 标注每个操作对应的旧/新行号，便于按上下文分组
  const oldAt: number[] = []
  const newAt: number[] = []
  let oldCursor = 0
  let newCursor = 0
  for (const op of ops) {
    oldAt.push(oldCursor)
    newAt.push(newCursor)
    if (op.type !== 'add') oldCursor += 1
    if (op.type !== 'remove') newCursor += 1
  }

  const changes: number[] = []
  ops.forEach((op, index) => {
    if (op.type !== 'equal') changes.push(index)
  })
  if (changes.length === 0) return lines

  let cursor = 0
  while (cursor < changes.length) {
    const first = changes[cursor] as number
    let last = first
    while (
      cursor + 1 < changes.length &&
      (changes[cursor + 1] as number) - last <= 2 * context + 1
    ) {
      cursor += 1
      last = changes[cursor] as number
    }
    cursor += 1

    const startOp = Math.max(0, first - context)
    const endOp = Math.min(ops.length - 1, last + context)
    const oldStart = oldAt[startOp] as number
    const newStart = newAt[startOp] as number
    let oldCount = 0
    let newCount = 0
    for (let index = startOp; index <= endOp; index += 1) {
      const op = ops[index] as DiffOp
      if (op.type !== 'add') oldCount += 1
      if (op.type !== 'remove') newCount += 1
    }

    lines.push(`@@ -${formatRange(oldStart, oldStart + oldCount)} +${formatRange(newStart, newStart + newCount)} @@`)
    for (let index = startOp; index <= endOp; index += 1) {
      const op = ops[index] as DiffOp
      if (op.type === 'equal') lines.push(` ${op.line}`)
      else if (op.type === 'add') lines.push(`+${op.line}`)
      else lines.push(`-${op.line}`)
    }
  }

  return lines
}

function lineNumberOf(text: string, index: number): number {
  let line = 1
  for (let cursor = 0; cursor < index && cursor < text.length; cursor += 1) {
    if (text.charCodeAt(cursor) === 10) line += 1
  }
  return line
}

function occurrenceLineNumbers(text: string, needle: string, limit = 8): number[] {
  const lines: number[] = []
  let from = 0
  while (lines.length < limit) {
    const index = text.indexOf(needle, from)
    if (index === -1) break
    lines.push(lineNumberOf(text, index))
    from = index + Math.max(1, needle.length)
  }
  return lines
}

function normalizeNewlines(text: string, eol: '\r\n' | '\n'): string {
  return text.replace(/\r\n|\r|\n/g, '\n').replace(/\n/g, eol)
}

/** 未匹配时给出文件中最接近 old_text 首行的位置与真实片段，帮助模型重新定位。 */
function buildPatchMissHint(fileText: string, oldText: string): string {
  const fileLines = fileText.replace(/\r\n|\r/g, '\n').split('\n')
  const oldLines = oldText
    .replace(/\r\n|\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
  const anchor = oldLines.find((line) => line.trim().length > 0)?.trim() ?? ''
  if (!anchor) return ''
  const candidates: number[] = []
  for (let index = 0; index < fileLines.length; index += 1) {
    const line = (fileLines[index] ?? '').trimEnd()
    if (line.trim() === anchor || line.trimEnd().endsWith(anchor) || line.includes(anchor)) {
      candidates.push(index + 1)
      if (candidates.length >= 3) break
    }
  }
  if (candidates.length === 0) return ''
  return candidates
    .map((lineNo) => {
      const snippet = fileLines
        .slice(lineNo - 1, lineNo - 1 + Math.min(Math.max(oldLines.length, 1), 4))
        .join('\n')
        .slice(0, 240)
      return `可能位置：第 ${lineNo} 行附近，文件实际内容：\n${snippet}`
    })
    .join('\n')
}

function buildDiff(
  oldText: string,
  newText: string,
  file: string
): { diff: Dict[]; additions: number; deletions: number } {
  const raw = buildUnifiedDiff(oldText, newText, file)
  const result: Dict[] = []
  let additions = 0
  let deletions = 0

  for (const line of raw) {
    if (line.startsWith('---') || line.startsWith('+++')) continue
    if (line.startsWith('@@')) {
      result.push({ type: 'context', text: line })
    } else if (line.startsWith('+')) {
      result.push({ type: 'add', text: line.slice(1) })
      additions += 1
    } else if (line.startsWith('-')) {
      result.push({ type: 'remove', text: line.slice(1) })
      deletions += 1
    } else {
      result.push({ type: 'context', text: line.startsWith(' ') ? line.slice(1) : line })
    }
  }

  return { diff: result.slice(0, 400), additions, deletions }
}

// ---------------------------------------------------------------- 文件遍历

function walkFiles(start: string, selfRoot = false): string[] {
  const files: string[] = []
  const base = path.resolve(start)

  const walk = (dir: string): void => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0
      )
    } catch {
      return
    }

    const atRoot = selfRoot && path.resolve(dir) === base
    for (const entry of entries) {
      if (files.length >= 5000) return
      const target = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        if (atRoot && SELF_IGNORED_DIRS.includes(entry.name)) continue
        walk(target)
      } else if (!isSensitive(target)) {
        files.push(target)
      }
      if (files.length >= 5000) return
    }
  }

  walk(start)
  return files
}

function globToRegExp(glob: string): RegExp {
  let pattern = ''
  for (const char of glob) {
    if (char === '*') pattern += '.*'
    else if (char === '?') pattern += '.'
    else if (char === '[') pattern += '['
    else if (char === ']') pattern += ']'
    else pattern += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${pattern}$`, process.platform === 'win32' ? 'i' : '')
}

// ---------------------------------------------------------------- git

function gitExecutable(): string {
  const configured = settings.gitExecutable
  if (configured && existsSync(configured)) return configured
  return 'git'
}

function gitRun(ctx: ToolContext, args: string[], timeout = 20): Promise<CommandResult> {
  const command = [gitExecutable(), '-C', ctx.root, ...args]
  return new Promise((resolve, reject) => {
    execFile(
      command[0] as string,
      command.slice(1),
      { cwd: ctx.root, timeout: timeout * 1000, windowsHide: true, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error) {
          const failure = error as NodeJS.ErrnoException & { killed?: boolean }
          if (failure.killed) {
            reject(new ToolError('Git 命令执行超时'))
            return
          }
          if (failure.code === 'ENOENT') {
            reject(new ToolError(`Git 执行失败：${failure.message}`))
            return
          }
          // git 返回非 0 退出码时仍然返回结果，由调用方判断
          resolve({
            command: command.join(' '),
            cwd: ctx.root,
            exit_code: typeof failure.code === 'number' ? failure.code : null,
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            duration_ms: 0,
            timed_out: false,
          })
          return
        }
        resolve({
          command: command.join(' '),
          cwd: ctx.root,
          exit_code: 0,
          stdout: stdout ?? '',
          stderr: stderr ?? '',
          duration_ms: 0,
          timed_out: false,
        })
      }
    )
  })
}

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

export async function executeTool(
  name: string,
  args: Dict,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const [tool, title] = TOOL_META[name] ?? ['read', name]

  try {
    if (name === 'list_files') {
      const target = resolvePath(ctx.root, String(args.path ?? '.') || '.')
      if (!statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
        throw new ToolError('目录不存在')
      }
      const depth = Math.max(1, Math.min(Number(args.depth ?? 0) || 2, 4))
      const lines: string[] = []
      const selfProject = isSelfProject(ctx.project_id)

      const walk = (current: string, level: number): void => {
        if (level > depth || lines.length >= 200) return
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
          const child = path.join(current, entry.name)
          if (entry.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name)) continue
            if (selfProject && atProjectRoot && SELF_IGNORED_DIRS.includes(entry.name)) continue
            lines.push(`${relativePath(ctx.root, child)}/`)
            walk(child, level + 1)
          } else {
            if (isSensitive(child)) continue
            lines.push(relativePath(ctx.root, child))
          }
          if (lines.length >= 200) return
        }
      }

      walk(target, 0)
      const relative = relativePath(ctx.root, target) || '.'
      return toolOutcome({
        result: { path: relative, entries: lines },
        tool,
        title,
        summary: `${relative} · ${lines.length} 项`,
        detail: { path: relative, output: lines },
      })
    }

    if (name === 'read_file') {
      const target = resolvePath(ctx.root, String(args.path ?? ''))
      const content = readText(target)
      const lines = splitLines(content)
      const relative = relativePath(ctx.root, target)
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

    if (name === 'search_code') {
      const pattern = String(args.pattern ?? '').trim()
      if (!pattern) throw new ToolError('pattern 不能为空')
      let regex: RegExp
      try {
        regex = new RegExp(pattern)
      } catch (error) {
        throw new ToolError(`正则表达式无效：${(error as Error).message}`)
      }
      const start = resolvePath(ctx.root, String(args.path ?? '.') || '.')
      if (!statSync(start, { throwIfNoEntry: false })?.isDirectory()) {
        throw new ToolError('搜索目录不存在')
      }
      const glob = String(args.glob ?? '').trim()
      const matcher = glob ? globToRegExp(glob) : null
      const matches: Dict[] = []
      const selfRoot = isSelfProject(ctx.project_id) && path.resolve(start) === path.resolve(ctx.root)

      for (const file of walkFiles(start, selfRoot)) {
        if (matcher) {
          const name = path.basename(file)
          const relative = relativePath(ctx.root, file)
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
        let number = 0
        for (const line of splitLines(text)) {
          number += 1
          if (regex.test(line)) {
            matches.push({
              path: relativePath(ctx.root, file),
              line: number,
              text: line.trim().slice(0, 300),
            })
            if (matches.length >= 50) break
          }
        }
        if (matches.length >= 50) break
      }

      return toolOutcome({
        result: { pattern, matches },
        tool,
        title,
        summary: `${pattern} · ${matches.length} 处`,
        detail: { pattern, matches },
      })
    }

    if (name === 'write_file') {
      const target = resolvePath(ctx.root, String(args.path ?? ''))
      if (target === path.resolve(ctx.root)) throw new ToolError('不能写入工作区根目录')
      if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止写入')
      const content = String(args.content ?? '')
      if (Buffer.byteLength(content, 'utf8') > settings.agentMaxFileBytes) {
        throw new ToolError('写入内容过大')
      }
      const old = existsSync(target) ? readText(target) : ''
      checkpointBeforeWrite(ctx, target)
      mkdirSync(path.dirname(target), { recursive: true })
      writeFileSync(target, content, 'utf8')
      const relative = relativePath(ctx.root, target)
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
      const target = resolvePath(ctx.root, String(args.path ?? ''))
      if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止写入')
      const oldText = String(args.old_text ?? '')
      const newText = String(args.new_text ?? '')
      if (!oldText) throw new ToolError('old_text 不能为空')
      const old = readText(target)

      let needle = oldText
      let normalized = false
      let occurrences = old.split(needle).length - 1
      // 仅换行符风格不一致时自动按文件换行符归一化后再匹配
      if (occurrences === 0) {
        const eol: '\r\n' | '\n' = old.includes('\r\n') ? '\r\n' : '\n'
        const candidate = normalizeNewlines(oldText, eol)
        if (candidate !== oldText && old.split(candidate).length - 1 === 1) {
          needle = candidate
          occurrences = 1
          normalized = true
        }
      }
      if (occurrences === 0) {
        const hint = buildPatchMissHint(old, oldText)
        throw new ToolError(
          [
            'old_text 未在文件中找到。',
            ...(hint ? [hint] : []),
            '请先 read_file 读取目标行，确认缩进、空行与精确内容后再缩小 old_text 重试；连续两次失败请换更小片段或改用 write_file。',
          ].join('\n')
        )
      }
      if (occurrences > 1) {
        const lines = occurrenceLineNumbers(old, needle, 8)
        throw new ToolError(
          `old_text 出现 ${occurrences} 次（行：${lines.join('、')}${occurrences > lines.length ? ' 等' : ''}），必须唯一匹配。请补充上下文行使其唯一，或改用 write_file。`
        )
      }
      const content = old.replace(needle, () => newText)
      checkpointBeforeWrite(ctx, target)
      writeFileSync(target, content, 'utf8')
      const relative = relativePath(ctx.root, target)
      ctx.changed_files.add(relative)
      const { diff, additions, deletions } = buildDiff(old, content, relative)
      return toolOutcome({
        result: {
          path: relative,
          additions,
          deletions,
          ...(normalized ? { note: 'old_text 的换行符已按文件风格自动归一化' } : {}),
        },
        tool,
        title,
        summary: `${relative} +${additions} −${deletions}`,
        detail: { path: relative, diff, additions, deletions },
      })
    }

    if (name === 'delete_file') {
      const target = resolvePath(ctx.root, String(args.path ?? ''))
      if (target === path.resolve(ctx.root) || !statSync(target, { throwIfNoEntry: false })?.isFile()) {
        throw new ToolError('只能删除单个文件')
      }
      if (isSensitive(target)) throw new ToolError('该文件被标记为敏感文件，禁止删除')
      const old = readText(target)
      const relative = relativePath(ctx.root, target)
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

    if (name === 'run_command') {
      const command = String(args.command ?? '').trim()
      if (!command) throw new ToolError('command 不能为空')
      const verdict = checkCommandPolicy(command)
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
      const summary = summarizeOutput(result.stdout, result.stderr)
      const output = summary.excerpt ? summary.excerpt.split(/\r\n|\r|\n/) : []
      return toolOutcome({
        result: {
          command,
          cwd: relativeCwd,
          exit_code: result.exit_code,
          stdout: clipOutput(result.stdout),
          stderr: clipOutput(result.stderr),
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
      const verdict = checkCommandPolicy(command)
      if (verdict.decision === 'deny') throw new ToolError(`命令被策略禁止：${verdict.reason}`)
      const waitSeconds = Math.max(1, Math.min(Number(args.wait_seconds ?? 0) || 5, 30))
      let result: Awaited<ReturnType<typeof runSessionCommand>>
      try {
        result = await runSessionCommand(session, command, waitSeconds, {
          signal: ctx.signal,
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
          output: clipped,
        },
        tool,
        title,
        summary: `${command.slice(0, 80)}${result.awaitingInput ? ' · 等待输入' : ''}`,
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
        result = await sendSessionInput(session, keys, waitSeconds, { signal: ctx.signal })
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
          output: clipped,
        },
        tool,
        title,
        summary: `${preview}${result.awaitingInput ? ' · 等待输入' : ''}`,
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
      const results = await webSearch(query, count, ctx.signal)
      return toolOutcome({
        result: { query, results },
        tool,
        title,
        summary: `${results.length} 条结果`,
        detail: {
          output: results.flatMap((item) => [item.title, item.url, item.snippet, '']),
        },
        state: 'done',
      })
    }

    if (name === 'web_fetch') {
      const target = String(args.url ?? '').trim()
      if (!target) throw new ToolError('url 不能为空')
      const maxChars = Math.max(500, Math.min(Number(args.max_chars ?? 0) || 8000, 40_000))
      const page = await webFetch(target, maxChars, ctx.signal)
      if (page.status >= 400) throw new ToolError(`抓取失败：HTTP ${page.status}`)
      return toolOutcome({
        result: {
          url: page.url,
          status: page.status,
          content_type: page.content_type,
          title: page.title,
          content: page.content,
          truncated: page.truncated,
        },
        tool,
        title,
        summary: `${page.title || page.url} · ${page.content.length} 字符`,
        detail: { output: [page.content] },
        state: 'done',
      })
    }

    if (name === 'self_check') {
      if (!isSelfProject(ctx.project_id)) {
        throw new ToolError('self_check 只能在 MonthDev 自身项目中使用')
      }
      const rawScope = String(args.scope ?? 'all').trim().toLowerCase()
      const scope = rawScope === 'backend' || rawScope === 'frontend' ? rawScope : 'all'
      const result = await runSelfCheck(ctx.root, { scope, signal: ctx.signal })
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
          ? '自举校验全部通过'
          : `自举校验未通过：${failed.map((step) => step.name).join('、') || '无可用检查项'}`,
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
      // 先落库续接请求：重启会杀掉当前进程，只有落库的数据能把“接着干”带过重启
      savePendingResume({
        project_id: ctx.project_id,
        session_id: sessionId,
        message: resumePrompt,
        payload: ctx.turn_payload ?? {},
      })
      // 留一点时间让本次工具结果落库与 SSE 收尾，再真正重启
      scheduleSelfRestart(1200)
      return toolOutcome({
        result: { ok: true, restarting: true, resume_prompt: resumePrompt },
        tool,
        title,
        summary: '后端即将重启，重启完成后自动续接',
        detail: {
          output: [
            '监督进程会重新 typecheck + build 并拉起后端（约 20-60 秒）。',
            '本轮回答会被中断；重启完成后会自动在同一会话发送下面这条消息：',
            resumePrompt,
          ],
        },
        state: 'done',
      })
    }

    if (name === 'todo_write') {
      const raw = Array.isArray(args.todos) ? (args.todos as unknown[]) : []
      if (raw.length === 0) throw new ToolError('todos 必须是非空数组')
      if (raw.length > 20) throw new ToolError('todos 最多 20 项')
      const allowed = new Set(['pending', 'in_progress', 'completed'])
      const todos = raw.map((item, index) => {
        const value = (item ?? {}) as Dict
        const text = String(value.text ?? '').trim()
        if (!text) throw new ToolError(`第 ${index + 1} 项缺少 text`)
        const status = String(value.status ?? 'pending')
        return {
          text: text.slice(0, 200),
          status: allowed.has(status) ? status : 'pending',
        }
      })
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
