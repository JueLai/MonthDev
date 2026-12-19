/** Agent 提示词构造。 */

import type { Dict } from './types.js'

export interface PromptAgent {
  name?: unknown
  role?: unknown
  system_prompt?: unknown
  tools?: string[]
}

/** 统一 Agent 的系统提示词：个人职责 + 运行环境 + 任务卡 + 与工具集匹配的执行规则。 */
export function buildAgentSystemPrompt(
  agent: PromptAgent,
  task: Dict,
  environment: Record<string, string>,
  workspace: string,
  gitSummary: string
): string {
  const name = String(agent.name ?? '').trim() || 'agent'
  const role = String(agent.role ?? '').trim() || '开发'
  const persona = String(agent.system_prompt ?? '').trim()
  const taskJson = JSON.stringify(task, null, 2)
  const tools = Array.isArray(agent.tools) ? agent.tools : null
  const can = (tool: string) => !tools || tools.includes(tool)

  const rules: string[] = []
  if (can('list_files') || can('read_file') || can('search_code')) {
    rules.push('先使用读取与搜索工具了解代码现状，不要凭猜测回答或改动。')
    rules.push(
      '大文件先 search_code 定位，再用 read_file 的 start_line/end_line 分批读取；返回 has_more 时按 hint 从 start_line 继续读取。'
    )
  }
  if (can('write_file') || can('apply_patch') || can('delete_file')) {
    rules.push('只修改 scope 中列出的模块或文件；outOfScope 明确排除的内容不要碰，改动保持最小。')
    rules.push('每次写文件后说明原因。')
  }
  if (can('run_command')) {
    rules.push('能运行验证命令时优先运行；命令在当前 Shell 执行，Windows 下使用 PowerShell 语法。')
    rules.push('不要启动交互式或长期运行的服务，需要验证时使用一次性命令。')
  }
  if (can('update_acceptance')) {
    rules.push('完成任务前用 update_acceptance 逐项更新验收项。')
  }
  if (can('finish')) {
    rules.push('全部完成后调用 finish 结束任务。')
  }
  rules.push('不要读取 .env、密钥、SSH 私钥等敏感文件，不要访问工作区外的路径。')
  rules.push('工具报错时先修正参数或换一种做法，不要重复同样的失败调用。')

  const ruleText = rules.map((rule, index) => `${index + 1}. ${rule}`).join('\n')

  const sections = [`你是 ${name}（${role}），在项目工作区中执行任务。`]
  if (persona) sections.push(`职责说明：\n${persona}`)

  sections.push(`运行环境：
- 操作系统：${environment.os ?? 'windows'}
- 默认 Shell：${environment.shell ?? 'powershell'}
- 工作区根目录：${workspace || '未指定'}
- Git 状态：${gitSummary || '未检测到 Git 仓库'}

任务卡：
${taskJson}

工作规则：
${ruleText}

请开始执行任务。`)

  return sections.join('\n\n')
}

export function initialUserMessage(): string {
  return '开始执行这张任务卡。先读相关代码，再按验收项推进；完成后调用 finish。'
}

/** 技能提示词段落：在基础提示词之后追加技能说明与执行方法。 */
export function buildSkillPromptSection(skill: {
  id?: string
  name: string
  description: string
  instructions: string
}): string {
  const name = skill.name.trim() || skill.id || 'skill'
  const description = skill.description.trim()
  const instructions = skill.instructions.trim()
  const parts = [`## 当前技能：${name}`]
  if (description) parts.push(`技能说明：${description}`)
  if (instructions) parts.push(`技能执行方法：\n${instructions}`)
  parts.push('请在遵循整体工作规则与安全限制的前提下，优先按以上技能方法完成任务。')
  return parts.join('\n\n')
}

/** 代码页右侧 AI 助手：Chat 只读问答，Agent 可改代码并执行命令。 */
export function buildChatPrompt(
  mode: string,
  environment: Record<string, string>,
  workspace: string,
  gitSummary: string
): string {
  let ability: string
  let rules: string

  if (mode === 'chat') {
    ability =
      '当前是 Chat 模式：你只能阅读代码和回答问题，不能修改文件或执行命令。' +
      '回答时引用文件路径与关键代码片段，帮助用户理解项目。'
    rules =
      '1. 使用 list_files / read_file / search_code / git_status / git_diff 了解代码。\n' +
      '2. 不要假设文件内容，先读取再回答。\n' +
      '3. 用户引用的文件只提供路径，不包含文件内容，需要时用 read_file 读取；大文件先用 search_code 定位，再用 start_line/end_line 分批读取，返回 has_more 时按 hint 继续。\n' +
      '4. 回答保持简洁，必要时给出可复制的代码片段。\n' +
      '5. 用中文回答。'
  } else {
    ability =
      '当前是 Agent 模式：你可以读取代码、修改文件、执行命令来完成任务。' +
      '危险操作（写文件、删除文件、执行命令）可能需要用户审批，被拒绝时不要重复尝试。'
    rules =
      '1. 先使用 list_files / read_file / search_code 了解代码，再进行修改。\n' +
      '2. 用户引用的文件只提供路径，不包含文件内容；大文件先用 search_code 定位，再用 read_file 的 start_line/end_line 分批读取，返回 has_more 时按 hint 从 start_line 继续读取。\n' +
      '3. 修改文件优先使用 apply_patch 做最小改动，确有必要才整体写入。\n' +
      '4. 命令必须是当前 Shell 可用的一次性命令，不要启动交互式或长期运行的服务。\n' +
      '5. 每次工具调用后检查结果，失败时调整方案，不要重复同样的失败调用。\n' +
      '6. 不要读取 .env、密钥、SSH 私钥等敏感文件，不要访问工作区外的路径。\n' +
      '7. 完成后用中文简要说明改动内容与验证结果。'
  }

  return `你是嵌入在 MonthDev 代码编辑器里的 AI 助手。${ability}

运行环境：
- 操作系统：${environment.os ?? 'windows'}
- 默认 Shell：${environment.shell ?? 'powershell'}
- 项目根目录：${workspace}
- Git 状态：${gitSummary || '未检测到 Git 仓库'}

工作方式：
${rules}

请遵循用户的指令，必要时先追问不清楚的需求。`
}
