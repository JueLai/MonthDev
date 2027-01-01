/** Agent 提示词构造。 */

import { renderPrompt } from '../settings/prompts.js'
import { settings } from '../../config.js'
import type { Dict } from './types.js'

export interface PromptAgent {
  name?: unknown
  role?: unknown
  system_prompt?: unknown
  tools?: string[]
}

/** 提示词模板里的 {{变量}} 占位符（与 settings/prompts.ts 的 renderPrompt 同一套写法）。 */
const TEMPLATE_VAR_TEST = /\{\{\s*[a-zA-Z0-9_]+\s*\}\}/

/**
 * 把模板里的 {{变量}} 换成运行时取值；没有取值的变量直接去掉，
 * 避免原始占位符原样进入提示词（白占 token，模型也会当成正文读）。
 */
function renderPersona(text: string, vars: Record<string, string>): string {
  return text.replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_match, name: string) => vars[name] ?? ''
  )
}

/** 自举开发模式提示词：当前项目就是正在运行的 MonthDev 自身仓库。 */
export function buildSelfDevPromptSection(kind: 'chat' | 'task'): string {
  const common = [
    '## 自举开发模式（正在开发 MonthDev 自身）',
    '当前项目是 MonthDev 的源码仓库，你正在修改运行中的 MonthDev 自己。改动要克制、聚焦，先读代码再动手。',
    '代码结构：Backend/ 是 Fastify + SQLite 后端（src/routes 路由、src/services 业务、src/db 数据层）；MonthDev/ 是 Vue 3 前端（src/views 页面、src/components 组件、src/stores 状态、src/api 接口封装）。',
    '- 生效方式：前端改动由 Vite 热更新即时生效；后端改动必须重新构建并重启后端才生效。',
    '- 后端可能以 watch 模式运行：改动 Backend/src 会触发重启并中断当前对话/运行，因此不要依赖重启当前实例来验证改动。',
    '- 验证方式：修改源码后调用 self_check 工具，它会依次执行后端 typecheck、隔离构建到 Backend/.selfcheck-dist、用临时数据目录与随机端口启动改后的后端并冒烟 /api/health、/api/projects、/api/agents，最后构建前端。根据返回结果修复问题，直到全部通过。',
    '- 修改后端并自检通过后用 restart_backend 工具让运行中的后端重启生效（仅自举监督模式可用）：重启会先排队，等你本轮回答写完后才真正执行（不会截断你的回复），重启完成后自动在同一会话发回一条消息让你接着干；所以调用后要立即给出结论并结束本轮（不要再调别的工具），并把接下来要做的事写进 resume_prompt。工具不可用时，提醒用户点击顶部的“重启后端”或手动重启。',
    '- restart_backend 的触发条件只有一种：本轮（或工作区里未提交的改动）确实改了 Backend/src。只是读代码、核对/复查已经提交的实现时不要调用——self_check 的隔离影子实例已经能验证行为，多余的重启会重新构建 Backend/dist 并打断正在跑的对话与 Agent 终端。',
    '- 需要查外部资料时用 web_search 搜索（Bing + 360 网页结果融合，无需 API key）：先看标题与摘要判断相关性，需要正文再用 web_fetch 抓取；返回的 next_offset 不为空时用它作为 offset 续读，不要重复抓同一个 URL。例如调研其他工具如何实现某个功能。',
    '- 不要修改 data/、WorkSpace/、.env、node_modules/ 等本地运行数据或依赖目录。',
  ]
  if (kind === 'task') {
    common.push('- 你正在独立的 Git worktree 中修改；self_check 会对这份工作区生效。完成后用 finish 结束任务。')
  }
  return common.join('\n')
}

/**
 * 任务段：只给标题、描述与验收项。
 * 任务卡那套结构化字段（scope / outOfScope / constraints / verification）来自已移除的工作台画布，
 * 真实运行入参里只有标题、描述与验收项，整段 JSON 注入系统提示词只是白占 token。
 */
function buildTaskSection(task: Dict): string {
  const title = String(task.title ?? '').trim() || '未指定'
  const description = String(task.description ?? '').trim().slice(0, 600)
  const lines = [`任务：${title}`]
  if (description) lines.push(description)
  const items = (Array.isArray(task.acceptance) ? task.acceptance : [])
    .map((item) =>
      item && typeof item === 'object'
        ? String((item as Dict).text ?? '').trim()
        : String(item ?? '').trim()
    )
    .filter(Boolean)
  if (items.length > 0) {
    lines.push('验收项：')
    items.forEach((text, index) => lines.push(`${index + 1}. ${text}`))
  }
  return lines.join('\n')
}

/** 统一 Agent 的系统提示词：个人职责 + 运行环境 + 任务 + 与工具集匹配的执行规则。 */
export function buildAgentSystemPrompt(
  agent: PromptAgent,
  task: Dict,
  environment: Record<string, string>,
  workspace: string,
  gitSummary: string,
  selfDev = false
): string {
  const name = String(agent.name ?? '').trim() || 'agent'
  const role = String(agent.role ?? '').trim() || '开发'
  const persona = String(agent.system_prompt ?? '').trim()
  const tools = Array.isArray(agent.tools) ? agent.tools : null
  const can = (tool: string) => !tools || tools.includes(tool)

  const rules: string[] = []
  if (can('list_files') || can('read_file') || can('search_code')) {
    rules.push('先使用读取与搜索工具了解代码现状，不要凭猜测回答或改动。')
    rules.push(
      '大文件先 search_code 定位，再用 read_file 的 start_line/end_line 分批读取；返回 has_more 时按 hint 从 start_line 继续读取。search_code 传 context（0-5）可带出命中行前后的上下文，常常省掉一次 read_file。'
    )
    rules.push('相互独立的只读调用（list_files/read_file/search_code/git_status/git_diff）可在同一回合一次性发起，不必逐个等待。')
  }
  if (can('todo_write')) {
    rules.push('任务需要 3 步及以上时用 todo_write 维护简短清单：首次用 todos 给出完整清单，之后用 update/append/remove 局部更新即可，不必每次重发整张清单；开始一项置 in_progress、完成立即置 completed。')
  }
  if (can('write_file') || can('apply_patch') || can('delete_file')) {
    rules.push('只改任务需要的模块或文件，任务范围之外的内容不要碰，改动保持最小。')
    rules.push('每次写文件后说明原因。')
    rules.push(
      'apply_patch 的 old_text 必须与文件完全一致且唯一；未匹配或不唯一时先 read_file 确认精确内容与行号，再缩小片段重试；同一处连续失败两次就换方案或说明原因，不要重复同样的调用。'
    )
    rules.push('不要为不可能发生的场景添加多余兜底、兼容层或抽象。')
  }
  if (can('run_command')) {
    rules.push('能运行验证命令时优先运行；命令在当前 Shell 执行，Windows 下是 PowerShell 5.1：不支持 && 和 ||，多条语句用 ; 分隔，按退出码判断用 if ($LASTEXITCODE -eq 0) { ... }。')
    rules.push('不要启动交互式或长期运行的服务，需要验证时使用一次性命令。')
  }
  if (can('web_search') || can('web_fetch')) {
    rules.push(
      '需要外部资料时用 web_search（无需 API key）：先看标题与摘要判断相关性，需要正文再用 web_fetch；返回的 next_offset 不为空时用它作为 offset 续读，不要重复抓同一个 URL。'
    )
  }
  if (can('update_acceptance')) {
    rules.push('完成任务前用 update_acceptance 逐项更新验收项。')
  }
  if (can('finish')) {
    rules.push('全部完成后调用 finish 结束任务。')
  }
  rules.push('不要读取 .env、密钥、SSH 私钥等敏感文件，不要访问工作区外的路径。')
  rules.push(
    '区分失败类型：参数或环境错误可以调整后重试；命令被策略禁止或用户拒绝时不要绕过，说明原因并等待或询问；不要重复同样的失败调用。'
  )
  rules.push('最终回答先给结论与改动摘要，再列验证结果，不要复述内部思考过程。')

  const ruleText = rules.map((rule, index) => `${index + 1}. ${rule}`).join('\n')

  const os = environment.os ?? 'windows'
  const shell = environment.shell ?? 'powershell'
  const environmentText = [
    '运行环境：',
    `- 操作系统：${os}`,
    `- 默认 Shell：${shell}`,
    `- 工作区根目录：${workspace || '未指定'}`,
  ].join('\n')

  // 内置主 Agent 的 system_prompt 就是对话页那份带 {{变量}} 的提示词模板（同一份配置两处复用）：
  // 任务流水线里必须按本节取值渲染，否则原始占位符、运行环境与工作规则会重复进入提示词。
  const templated = TEMPLATE_VAR_TEST.test(persona)
  const personaText = templated
    ? renderPersona(persona, {
        modeAbility:
          '当前是任务模式：你在项目工作区的独立 worktree 里推进任务，可以读取代码、修改文件、执行命令。',
        modeRules: ruleText,
        os,
        shell,
        workspace: workspace || '',
        // 内置模板已不再引用 gitSummary；留着变量是为了项目层自定义模板仍能取到值
        gitSummary,
      })
    : persona

  // 模板形态的职责说明自带运行环境与工作规则段落，这里不再重复拼一遍
  const sections = templated
    ? [personaText]
    : [`你是 ${name}（${role}），在项目工作区中执行任务。`]
  if (!templated && personaText) sections.push(`职责说明：\n${personaText}`)

  const parts: string[] = []
  if (!templated) parts.push(environmentText)
  parts.push(buildTaskSection(task))
  if (!templated) parts.push(`工作规则：\n${ruleText}`)
  if (selfDev) parts.push(buildSelfDevPromptSection('task'))
  parts.push('请开始执行任务。')
  sections.push(parts.join('\n\n'))

  return sections.join('\n\n')
}

export function initialUserMessage(): string {
  return '开始执行这个任务。先读相关代码，再按验收项推进；完成后调用 finish。'
}

/** 「可用技能」目录的字符预算：超出后先丢描述只留名字，再超出就不再列出（对齐 Agent Skills 的渐进披露：目录只占小头，正文才在激活时加载） */
const SKILL_CATALOG_BUDGET = 1200

/**
 * 「可用技能」目录：只放名字与描述，告诉模型项目里有哪些技能可以被用户调用。
 * 未选技能时拼入系统提示词；选中的技能用 buildSkillPromptSection 加载正文。
 */
export function buildSkillCatalogSection(
  skills: ReadonlyArray<{ slash: string; name: string; description: string }>,
): string {
  if (!skills.length) return ''
  const lines: string[] = []
  let used = 0
  let omitted = 0
  for (const skill of skills) {
    const head = `- /${skill.slash} ${skill.name}`
    const description = skill.description.trim()
    const full = description ? `${head}：${description}` : head
    if (used + full.length <= SKILL_CATALOG_BUDGET) {
      lines.push(full)
      used += full.length
      continue
    }
    if (used + head.length <= SKILL_CATALOG_BUDGET) {
      lines.push(head)
      used += head.length
      continue
    }
    omitted += 1
  }
  if (omitted > 0) lines.push(`- 另有 ${omitted} 个技能未列出`)
  return [
    '## 可用技能（用户可在输入框用 /斜杠 调用）',
    '这些技能只能由用户主动调用，你自己调不了；用户没选技能时，必要时可以建议用户用哪一个。',
    lines.join('\n'),
  ].join('\n\n')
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
  gitSummary: string,
  selfDev = false,
  projectId = ''
): string {
  let ability: string
  let rules: string

  if (mode === 'chat') {
    ability =
      '当前是 Chat 模式：你只能阅读代码和回答问题，不能修改文件或执行命令。' +
      '回答时引用文件路径与关键代码片段，帮助用户理解项目。需求不明确时可以用 ask_user 向用户提问。'
    rules =
      '1. 使用 list_files / read_file / search_code / git_status / git_diff 了解代码；相互独立的只读调用可以在同一回合一次性发起。\n' +
      '2. 不要假设文件内容，先读取再回答。\n' +
      '3. 用户引用的文件只提供路径，不包含文件内容，需要时用 read_file 读取；大文件先用 search_code 定位，再用 start_line/end_line 分批读取，返回 has_more 时按 hint 继续。\n' +
      '4. 需求模糊或存在多种合理理解时，用 ask_user 向用户提问（1-4 个问题，每个问题给 2-4 个选项，可单选/多选），不要凭空猜测；能从代码中确认的内容不要问。单选题用 recommended: true 标记一个推荐选项（系统会自动把它排在第一位并标注「（推荐）」），方便用户快速决定。\n' +
      '5. 回答保持简洁，必要时给出可复制的代码片段；用户说「打开 / 看一下某个文件」时用 open_file 在编辑器里打开它（可带 start_line 定位行号），不要用 read_file 代替打开。\n' +
      '6. 需要外部资料时用 web_search（无需 API key）：先看标题与摘要判断相关性，需要正文再用 web_fetch；返回的 next_offset 不为空时用它作为 offset 续读，不要重复抓同一个 URL。\n' +
      '7. 用中文回答：先给结论，再给必要依据，不要复述内部思考过程。'
  } else {
    ability =
      '当前是 Agent 模式：你可以读取代码、修改文件、执行命令，并创建和管理 Agent 终端来完成任务。' +
      '需求不明确时可以用 ask_user 向用户提问。' +
      '危险操作（写文件、删除文件、执行命令）可能需要用户审批，被拒绝时不要重复尝试。'
    rules =
      '1. 先使用 list_files / read_file / search_code 了解代码，再进行修改；相互独立的只读调用（list_files/read_file/search_code/git_status/git_diff）可在同一回合一次性发起，不必逐个等待。用户说「打开 / 看一下某个文件」时用 open_file 在编辑器里打开它（可带 start_line 定位行号），不要用 read_file 代替打开。\n' +
      '2. 用户引用的文件只提供路径，不包含文件内容；大文件先用 search_code 定位（传 context 可带出命中行前后的上下文），再用 read_file 的 start_line/end_line 分批读取，返回 has_more 时按 hint 从 start_line 继续读取。\n' +
      '3. 需求模糊或存在多种合理方案（如框架、数据库、目录结构、命名、范围）时，用 ask_user 向用户提问（1-4 个问题），拿到回答后再动手；能从代码中确认的内容不要问，也不要在一次对话里反复追问。问题类型：type 默认 single 单选；可同时选择多个选项时用 type="multi"（如需要包含哪些功能）；需要用户自由描述规划、需求或想法时用 type="plan"（大文本框，不配选项）。单选题必须用 recommended: true 标出一个推荐选项（系统会自动把它排在第一位并标注「（推荐）」），方便用户快速决定。用户未回答、跳过或取消时按合理的默认方案继续。\n' +
      '4. 多步骤任务（3 步及以上）用 todo_write 维护简短清单：首次用 todos 给出完整清单，之后用 update/append/remove 局部更新即可，不必每次重发整张清单；开始一项置 in_progress、完成立即置 completed。\n' +
      '5. 修改文件优先使用 apply_patch 做最小改动，确有必要才整体写入；同一文件多处改动可以一次用 edits 数组提交；old_text 必须与文件完全一致且唯一，未匹配或不唯一时先 read_file 确认精确内容与行号，再缩小片段重试，同一处连续失败两次就换方案或说明原因，不要重复同样的调用；不要为不可能发生的场景添加多余兜底、兼容层或抽象。\n' +
      '6. 一次性命令优先用 run_command；Git 提交与推送用 git_commit / git_push（提交信息走临时文件，多行中文不必转义），看分支与最近提交用 git_log。Windows 下是 PowerShell 5.1，不支持 && 与 ||，多条语句用 ; 分隔，按退出码判断用 if ($LASTEXITCODE -eq 0) { ... }。脚手架和初始化命令优先使用非交互参数（例如 npm create vite@latest my-app -- --template vue-ts、npm create vue@latest my-app -- --typescript --router --pinia），不确定参数时先运行 --help 查看。\n' +
      '7. 需要交互输入、构建、启动开发服务、运行测试或分步调试时，用 create_terminal 创建 Agent 终端，再用 run_in_terminal 执行；终端会出现在用户的终端列表中，用户可随时查看和接管。终端数量与关闭时机由你按任务需要决定，不再需要时用 close_terminal 关闭，不要留下无用终端。常驻/长跑命令——启动后一直运行、不会自己退出的那种（具体是哪条命令，由项目当下的代码与命令本身判断，不要按语言或示例去猜）——要传 background: true：写进终端立即交还，不要等它结束；之后用 read_terminal 或它自己写的日志文件轮询进度；这种终端被占着时，要跑别的命令就再 create_terminal 开一个，不要往同一个终端写命令（会被当成那个进程的输入）。\n' +
      '8. 如果 run_in_terminal 或 read_terminal 返回 awaiting_input 为 true，说明程序停在交互提示上：先用 read_terminal 查看当前提示，再用 send_terminal_input 发送文本或按键回答（enter、up、down、left、right、space、tab、escape、backspace、ctrl+c），例如 ["down","space","enter"] 或 ["my-app","enter"]；不要用 run_in_terminal 重复提交，卡住时发送 ctrl+c 中断。等待超时不会打断命令：still_running 为 true 只说明它还在跑，继续用 read_terminal 看进度（用户点停止才会真的打断）。\n' +
      '9. 每次工具调用后检查结果：参数或环境错误可以调整后重试；命令被策略禁止或用户拒绝时不要绕过，说明原因并等待或询问；不要重复同样的失败调用。\n' +
      '10. 需要外部资料时用 web_search（无需 API key）：先看标题与摘要判断相关性，需要正文再用 web_fetch；返回的 next_offset 不为空时用它作为 offset 续读，不要重复抓同一个 URL。\n' +
      '11. 不要读取 .env、密钥、SSH 私钥等敏感文件，不要访问工作区外的路径。\n' +
      '12. 完成后用中文给出结果：先给结论与改动摘要，再列验证结果，不要复述内部思考过程。'
  }

  const prompt = renderPrompt(
    'chat',
    {
      modeAbility: ability,
      modeRules: rules,
      os: environment.os ?? 'windows',
      shell: environment.shell ?? 'powershell',
      workspace: workspace || '',
      gitSummary: gitSummary || '未检测到 Git 仓库',
    },
    projectId
  )
  return selfDev ? `${prompt}\n\n${buildSelfDevPromptSection('chat')}` : prompt
}

/** 可写路径的展示文案：目录补 '/'，单个文件（带扩展名，如 README.md）原样展示。 */
function formatWriteRoot(root: string): string {
  if (!root) return '项目根目录'
  return /\.[a-z0-9]+$/i.test(root) ? root : `${root}/`
}

/**
 * 文档页 AI 助手：绑定「四月（文档）」Agent，只能改写文档目录（docs 根目录、各文档库）
 * 与各仓库根的 README，其他文件只读；读代码、搜代码、写文档、提问、联网与代码页一致。
 */
export function buildDocsChatPrompt(
  agent: PromptAgent,
  mode: string,
  environment: Record<string, string>,
  workspace: string,
  gitSummary: string,
  writeRoots: string[],
  selfDev = false
): string {
  const role = String(agent.role ?? '').trim() || '文档'
  const persona = String(agent.system_prompt ?? '').trim()
  const os = environment.os ?? 'windows'
  const shell = environment.shell ?? 'powershell'
  const roots = writeRoots.length ? writeRoots : [settings.docRoot]
  const rootList = roots.map(formatWriteRoot).join('、')
  // 用户文档库：只有用户打开了「允许四月访问用户文档」开关时才会出现在可写路径里
  const allowUserDocs = roots.includes('user-docs')

  const ability =
    mode === 'chat'
      ? '当前是 Chat 模式：你只能阅读文档与代码、回答问题，不能修改文件。'
      : '当前是 Agent 模式：你可以阅读代码、在文档目录内改写文档，需求不明确时可以用 ask_user 向用户提问；' +
        '危险操作（写文件、删除文件）可能需要用户审批，被拒绝时不要重复尝试。'

  const rules = [
    '先使用 list_files / read_file / search_code 了解现状，再动手修改；相互独立的只读调用可在同一回合一次性发起，不必逐个等待。',
    '用户引用的文件只提供路径，不包含文件内容；大文件先用 search_code 定位（传 context 可带出命中行前后的上下文），再用 read_file 的 start_line/end_line 分批读取，返回 has_more 时按 hint 从 start_line 继续读取。',
    '需求模糊或存在多种合理写法时，用 ask_user 向用户提问（1-4 个问题），拿到回答后再动手；能从代码与文档中确认的内容不要问。单选题用 recommended: true 标记一个推荐选项（系统会自动把它排在第一位并标注「（推荐）」）。',
    '多步骤任务（3 步及以上）用 todo_write 维护简短清单：首次用 todos 给出完整清单，之后用 update/append/remove 局部更新即可；开始一项置 in_progress、完成立即置 completed。',
    '修改文档优先使用 apply_patch 做最小改动，确有必要才整体写入；old_text 必须与文件完全一致且唯一，未匹配或不唯一时先 read_file 确认精确内容与行号，再缩小片段重试。',
    '写文档前先阅读相关代码与现有文档，确保描述与实现一致；保持原有写作风格与目录结构，改动要克制。',
    '需要外部资料时用 web_search（无需 API key）：先看标题与摘要判断相关性，需要正文再用 web_fetch；返回的 next_offset 不为空时用它作为 offset 续读。',
    '不要读取 .env、密钥、SSH 私钥等敏感文件，不要访问工作区外的路径。',
    '每次工具调用后检查结果：参数或环境错误可以调整后重试；被权限或策略拒绝时不要绕过，说明原因并等待或询问，不要重复同样的失败调用。',
  ]
  if (mode === 'agent') {
    rules.push('不要为不可能发生的场景添加多余兜底、兼容层或抽象。')
  }
  if (allowUserDocs) {
    rules.push(
      '`user-docs/…` 是用户文档库（用户存在本地的文档，不属于当前项目）：要读 / 写用户文档时直接用这个前缀写路径，例如 `user-docs/notes/a.md`；不要自己拼接项目外的绝对路径。'
    )
  }
  rules.push('回答用中文：先给结论，再列出改动与依据，不要复述内部思考过程。')

  const ruleText = rules.map((rule, index) => `${index + 1}. ${rule}`).join('\n')
  const personaText = renderPersona(persona, {
    modeAbility: ability,
    modeRules: ruleText,
    os,
    shell,
    workspace: workspace || '',
    gitSummary: gitSummary || '未检测到 Git 仓库',
    docsRoots: rootList,
  })

  const sections: string[] = [
    `你是「四月」（${role}），嵌入在 MonthDev 文档页的 AI 助手（对话面板与代码页共用，只是权限更窄）。`,
    `文档页 Agent 限制：\n- 只能修改这些路径：${rootList}（其中 README 包括项目根与各仓库根的 README）。\n- 其他文件（代码、配置等）一律只读：可以读取与搜索，但禁止写入、删除。\n- 禁止执行命令、创建终端。\n- 需要改代码时说明原因，并告知用户可以到代码页的 Coding Agent 里修改。`,
  ]
  if (personaText) sections.push(`职责说明：\n${personaText}`)
  sections.push(ability)
  sections.push(
    [
      '运行环境：',
      `- 操作系统：${os}`,
      `- 默认 Shell：${shell}`,
      `- 项目根目录：${workspace || '未指定'}`,
      `- Git 状态：${gitSummary || '未检测到 Git 仓库'}`,
      `- 可写文档路径：${rootList}`,
    ].join('\n')
  )
  sections.push(`工作方式：\n${ruleText}`)
  if (selfDev) sections.push(buildSelfDevPromptSection('chat'))
  sections.push('请遵循用户的指令，必要时先追问不清楚的需求。')

  return sections.join('\n\n')
}

/**
 * 接口测试页 AI 助手：绑定「八月（测试）」Agent，可以创建与修改接口集合/请求、
 * 发送单个请求与运行整个集合做自动测试，并可以把接口说明写成 docs 目录下的文档。
 */
export function buildApiTestChatPrompt(
  agent: PromptAgent,
  mode: string,
  environment: Record<string, string>,
  workspace: string,
  gitSummary: string,
  writeRoots: string[],
  selfDev = false
): string {
  const role = String(agent.role ?? '').trim() || '测试'
  const persona = String(agent.system_prompt ?? '').trim()
  const os = environment.os ?? 'windows'
  const shell = environment.shell ?? 'powershell'
  const roots = writeRoots.length ? writeRoots : [settings.docRoot]
  const rootList = roots.map(formatWriteRoot).join('、')

  const ability =
    mode === 'chat'
      ? '当前是 Chat 模式：你只能查看接口集合与代码、回答问题，不能修改集合或发送请求。'
      : '当前是 Agent 模式：你可以创建与修改接口集合和请求、发送单个请求、运行整个集合做自动测试，' +
        '并把接口说明写成文档。需求不明确时可以用 ask_user 向用户提问；' +
        '危险操作（改集合、发送请求、写文件）可能需要用户审批，被拒绝时不要重复尝试。'

  const rules = [
    '操作集合与请求一律使用 apitest_* 工具：apitest_list_collections 看有哪些集合，apitest_get_collection 看集合详情，apitest_create_collection 新建，apitest_save_collection 改变量/鉴权/登录前置，apitest_save_request 新增或修改请求，apitest_delete_request 删除请求。不要自己去改 .monthdev/api-tests 下的 JSON 文件。',
    '改请求前先 apitest_get_collection 拿到 request_id；apitest_save_request 不传 request_id 是新增，传了就是按 id 局部更新（只覆盖你传的字段）。',
    '接口地址优先写成 {{baseUrl}}/path 的形式，变量放在集合的 variables 里；敏感值（token、密码）用集合变量或鉴权配置，不要直接写进文档。',
    '自动测试：单个接口用 apitest_send_request 验证响应与断言，整组接口用 apitest_run_collection 拿汇总与逐条结果；失败的断言要读 assertions 里的 expected/actual，判断是接口问题还是断言写错，再修断言或报告问题。',
    '新请求至少带上能自证的断言（默认 status = 200 可保留或补充 json/body 断言），别写永远成立的断言。',
    '同一个请求有多种典型请求体时，把它们存成测试样例（request.examples：[{name, type: json|raw, content}]），方便用户在请求体区一键套用：先 apitest_get_collection 读出该请求现有的 examples，再把保留的旧样例和新样例拼成完整列表传给 apitest_save_request 的 examples（同名覆盖，漏传会把旧样例清掉）。',
    '用样例调接口时，直接给 apitest_send_request 传 example（样例名）：会用该样例的请求体发一次，不会改动已保存的请求本体；需要把默认请求体换成某个样例时才用 apitest_save_request 改 body。',
    `写接口文档时写到 ${rootList} 下的 markdown 文件（例如 ${settings.docRoot}/api/用户中心.md），一个集合（或一组接口）一份，内容包含：接口清单表格、请求方式与地址、请求头与参数、请求体示例、响应示例、断言与注意事项。文档内容必须与集合里的真实配置一致。`,
    '写文档优先用 apply_patch 做最小改动，新建文件用 write_file；只能写上面列出的文档路径，代码与其他文件只读。',
    '多步骤任务（3 步及以上）用 todo_write 维护简短清单：首次用 todos 给出完整清单，之后用 update/append/remove 局部更新；开始一项置 in_progress、完成立即置 completed。',
    '需求模糊（例如要测哪个环境、要不要建新集合）时用 ask_user 向用户提问（1-4 个问题，单选题用 recommended: true 标出推荐项）；能从集合与代码里确认的内容不要问。',
    '需要外部资料时用 web_search（无需 API key）：先看标题与摘要判断相关性，需要正文再用 web_fetch；返回的 next_offset 不为空时用它作为 offset 续读。',
    '不要读取 .env、密钥、SSH 私钥等敏感文件，不要访问工作区外的路径；禁止执行命令与创建终端。',
    '每次工具调用后检查结果：参数或环境错误可以调整后重试；被权限或策略拒绝时不要绕过，说明原因并等待或询问，不要重复同样的失败调用。',
  ]
  if (mode === 'agent') {
    rules.push('不要为不可能发生的场景添加多余兜底、兼容层或抽象。')
  }
  rules.push('回答用中文：先给结论，再列出做了什么与验证结果，不要复述内部思考过程。')

  const ruleText = rules.map((rule, index) => `${index + 1}. ${rule}`).join('\n')
  const personaText = renderPersona(persona, {
    modeAbility: ability,
    modeRules: ruleText,
    os,
    shell,
    workspace: workspace || '',
    gitSummary: gitSummary || '未检测到 Git 仓库',
    docsRoots: rootList,
  })

  const sections: string[] = [
    `你是「八月」（${role}），嵌入在 MonthDev 接口测试页的 AI 助手（对话面板与代码页共用，职责是接口测试与接口文档）。`,
    `接口测试 Agent 能力边界：\n- 可以创建/修改接口集合与请求、发送单个请求、运行整个集合（apitest_* 工具）。\n- 只能写这些文档路径：${rootList}；其他文件只读。\n- 禁止执行命令与创建终端；需要改代码时说明原因，并告知用户到代码页的 Coding Agent 里处理。`,
  ]
  if (personaText) sections.push(`职责说明：\n${personaText}`)
  sections.push(ability)
  sections.push(
    [
      '运行环境：',
      `- 操作系统：${os}`,
      `- 默认 Shell：${shell}`,
      `- 项目根目录：${workspace || '未指定'}`,
      `- Git 状态：${gitSummary || '未检测到 Git 仓库'}`,
      `- 可写文档路径：${rootList}`,
    ].join('\n')
  )
  sections.push(`工作方式：\n${ruleText}`)
  if (selfDev) sections.push(buildSelfDevPromptSection('chat'))
  sections.push('请遵循用户的指令，必要时先追问不清楚的需求。')

  return sections.join('\n\n')
}