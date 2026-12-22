/** Agent 调试：拼装真实运行时会下发的系统提示词与工具清单。 */

import { settings } from '../../config.js'
import { createExecution } from '../execution/index.js'
import * as aiModels from '../aiModels.js'
import { getProject, projectPath } from '../projects.js'
import { buildRulesPromptSection } from '../rules/loader.js'
import { buildAgentSystemPrompt, initialUserMessage } from './prompts.js'
import type { AgentConfig } from './registry.js'
import { maxStepsOf } from './registry.js'
import { toolCatalog } from './tools.js'
import type { Dict } from './types.js'

const runner = createExecution().runner

async function gitSummary(root: string): Promise<string> {
  try {
    const status = await runner.run('git status --short', root, 15)
    const branch = await runner.run('git branch --show-current', root, 10)
    if (status.exit_code !== 0) return '不是 Git 仓库或 git 不可用'
    const branchName = (branch.stdout || '').trim() || '-'
    const changes = (status.stdout || '').trim()
    if (!changes) return `分支 ${branchName}，工作区干净`
    return `分支 ${branchName}，未提交改动：\n${changes.slice(0, 1200)}`
  } catch {
    return 'Git 状态未知'
  }
}

export interface DebugInput {
  project_id?: string
  task?: Dict
}

export async function buildAgentDebug(agent: AgentConfig, input: DebugInput): Promise<Dict> {
  const projectId = String(input.project_id ?? '').trim()
  let project: Dict | null = null
  let workspace = ''

  if (projectId) {
    const info = getProject(projectId)
    project = { id: info.id, name: info.name }
    workspace = projectPath(projectId)
  }

  const environment = runner.describe()
  const summary = workspace ? await gitSummary(workspace) : ''
  const task = input.task ?? {}
  const model = aiModels.effectiveModel(agent.model_id)
  // 系统提示词里不注入 Git 状态（与 runtime.ts 的 loop 保持一致），git_summary 仍单独返回给调试面板
  const baseSystemPrompt = buildAgentSystemPrompt(agent, task, environment, workspace, '')
  const rulesSection = buildRulesPromptSection(workspace || null)

  return {
    agent,
    project,
    model: {
      id: String(model.id ?? ''),
      name: String(model.name ?? ''),
      model: String(model.model ?? ''),
      base_url: String(model.base_url ?? ''),
      configured: Boolean(model.model && model.api_key),
    },
    environment,
    workspace,
    git_summary: summary,
    system_prompt: rulesSection ? `${baseSystemPrompt}\n\n${rulesSection}` : baseSystemPrompt,
    messages: [{ role: 'user', content: initialUserMessage() }],
    tools: toolCatalog(agent.tools),
    catalog: toolCatalog(),
    limits: {
      max_steps: maxStepsOf(agent, settings.agentMaxSteps),
      timeout: settings.agentTimeout,
      command_timeout: settings.agentCommandTimeout,
      max_file_bytes: settings.agentMaxFileBytes,
      max_runs: settings.agentMaxRuns,
    },
  }
}
