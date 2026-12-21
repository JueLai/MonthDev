/**
 * 系统提示词配置：默认模板变量渲染、完全替换、恢复默认与历史版本回退。
 *
 * 系统提示词统一存在 Agent 注册表里——代码页 AI 助手就是内置主 Agent「七月」，
 * 终端 AI 助手就是「三月」。传入 projectId 时先看项目覆盖（.monthdev/agent.json 的 agents 段）。
 */

import { sqlite } from '../../db/client.js'
import { HttpError } from '../../lib/errors.js'
import {
  clearProjectAgentOverrideFor,
  getAgentBySlug,
  saveProjectAgentOverride,
  updateAgent,
} from '../agents/registry.js'
import {
  CHAT_PROMPT_DEFAULT,
  TERMINAL_PROMPT_DEFAULT,
  effectiveSystemPrompt,
  systemPromptSource,
} from '../agents/registry.js'

export { CHAT_PROMPT_DEFAULT, TERMINAL_PROMPT_DEFAULT }

export type PromptKey = 'chat' | 'terminal'

export interface PromptVariable {
  name: string
  description: string
}

export interface PromptDefinition {
  key: PromptKey
  name: string
  description: string
  variables: PromptVariable[]
  defaultContent: string
}

export type PromptSource = 'project' | 'global' | 'default'

export interface PromptDetail {
  key: PromptKey
  name: string
  description: string
  variables: PromptVariable[]
  default_content: string
  content: string
  /** 当前作用域是否有自定义覆盖（项目作用域下 = 项目文件里有该键） */
  is_custom: boolean
  /** 生效内容的来源：项目覆盖 / 全局覆盖 / 内置默认 */
  source: PromptSource
  updated_at: string
}

export interface PromptVersion {
  id: number
  key: PromptKey
  content: string
  note: string
  created_at: string
}

/** 提示词 key → 内置主 Agent 的 slug */
const PROMPT_AGENT_SLUG: Record<PromptKey, string> = { chat: 'july', terminal: 'march' }

export const PROMPT_DEFINITIONS: Record<PromptKey, PromptDefinition> = {
  chat: {
    key: 'chat',
    name: '代码页 AI 助手',
    description: '代码编辑器右侧 AI 对话的系统提示词，对应内置主 Agent「七月」。',
    variables: [
      { name: 'modeAbility', description: '当前模式的能力说明（Chat 只读 / Agent 可修改）' },
      { name: 'modeRules', description: '当前模式的内置工作方式条目' },
      { name: 'os', description: '运行环境操作系统' },
      { name: 'shell', description: '默认 Shell' },
      { name: 'workspace', description: '项目根目录' },
      { name: 'gitSummary', description: '当前 Git 状态摘要' },
    ],
    defaultContent: CHAT_PROMPT_DEFAULT,
  },
  terminal: {
    key: 'terminal',
    name: '终端 AI 助手',
    description: '终端面板 AI 助手的系统提示词，对应内置主 Agent「三月」。',
    variables: [
      { name: 'modeAbility', description: '当前模式的能力说明（自动执行 / 手动建议）' },
      { name: 'modeRules', description: '当前模式的内置工作方式条目' },
      { name: 'sessionTitle', description: '终端会话名称' },
      { name: 'environment', description: '终端环境说明（本地或 SSH）' },
      { name: 'terminalState', description: '终端当前状态' },
      { name: 'recent', description: '终端最近的输出内容' },
    ],
    defaultContent: TERMINAL_PROMPT_DEFAULT,
  },
}

const MAX_PROMPT_CONTENT = 50_000
const MAX_HISTORY = 50

function assertPromptKey(raw: string): PromptKey {
  if (raw === 'chat' || raw === 'terminal') return raw
  throw new HttpError(404, `未知的提示词配置：${raw}`)
}

function agentId(key: PromptKey): string {
  const agent = getAgentBySlug(PROMPT_AGENT_SLUG[key])
  if (!agent) throw new HttpError(404, `内置主 Agent「${key}」不存在，请先重启后端补齐内置 Agent`)
  return agent.id
}

/** 读取当前生效的提示词模板：项目覆盖 → 全局配置 → 内置默认。 */
function effectiveTemplate(key: PromptKey, projectId = ''): string {
  const slug = PROMPT_AGENT_SLUG[key]
  return effectiveSystemPrompt(slug, projectId) || PROMPT_DEFINITIONS[key].defaultContent
}

/** 用运行时变量渲染提示词模板；未知变量保持原样便于排查拼写错误。 */
export function renderPrompt(key: PromptKey, vars: Record<string, string>, projectId = ''): string {
  return effectiveTemplate(key, projectId).replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (match, name: string) => {
      return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? '') : match
    }
  )
}

function toPromptDetail(key: PromptKey, projectId = ''): PromptDetail {
  const def = PROMPT_DEFINITIONS[key]
  const source = systemPromptSource(PROMPT_AGENT_SLUG[key], projectId)
  const row = sqlite
    .prepare('select created_at from prompt_versions where key = ? order by id desc limit 1')
    .get(key) as { created_at: string } | undefined
  return {
    key,
    name: def.name,
    description: def.description,
    variables: def.variables,
    default_content: def.defaultContent,
    content: effectiveTemplate(key, projectId),
    is_custom: projectId ? source === 'project' : source !== 'default',
    source,
    // 项目级覆盖不做文件级版本历史（历史交给 Git），因此没有更新时间
    updated_at: projectId ? '' : (row?.created_at ?? ''),
  }
}

export function listPromptDetails(projectId = ''): PromptDetail[] {
  return (Object.keys(PROMPT_DEFINITIONS) as PromptKey[]).map((key) => toPromptDetail(key, projectId))
}

export function getPromptDetail(rawKey: string, projectId = ''): PromptDetail {
  return toPromptDetail(assertPromptKey(rawKey), projectId)
}

export function savePrompt(
  rawKey: string,
  rawContent: string,
  note = '',
  projectId = ''
): PromptDetail {
  const key = assertPromptKey(rawKey)
  const content = String(rawContent ?? '').trim()
  if (!content) throw new HttpError(400, '系统提示词不能为空')
  if (content.length > MAX_PROMPT_CONTENT) {
    throw new HttpError(400, `系统提示词不能超过 ${MAX_PROMPT_CONTENT} 个字符`)
  }

  const id = agentId(key)
  // 项目级覆盖写进 .monthdev/agent.json，不记数据库版本（历史由 Git 承担）
  if (projectId) {
    saveProjectAgentOverride(projectId, PROMPT_AGENT_SLUG[key], { system_prompt: content })
    return toPromptDetail(key, projectId)
  }

  updateAgent(id, { system_prompt: content })
  const now = new Date().toISOString()
  sqlite
    .prepare('insert into prompt_versions (key, content, note, created_at) values (?, ?, ?, ?)')
    .run(key, content, String(note ?? '').trim().slice(0, 200), now)
  sqlite
    .prepare(
      `delete from prompt_versions
       where key = ? and id not in (select id from prompt_versions where key = ? order by id desc limit ?)`
    )
    .run(key, key, MAX_HISTORY)
  return toPromptDetail(key)
}

/** 恢复默认：项目作用域下删除项目覆盖（回到继承），全局作用域下恢复内置默认提示词。 */
export function resetPrompt(rawKey: string, projectId = ''): PromptDetail {
  const key = assertPromptKey(rawKey)
  if (projectId) {
    clearProjectAgentOverrideFor(projectId, PROMPT_AGENT_SLUG[key])
    return toPromptDetail(key, projectId)
  }
  updateAgent(agentId(key), { system_prompt: PROMPT_DEFINITIONS[key].defaultContent })
  return toPromptDetail(key)
}

export function listPromptVersions(rawKey: string, projectId = ''): PromptVersion[] {
  const key = assertPromptKey(rawKey)
  if (projectId) return []
  return sqlite
    .prepare(
      'select id, key, content, note, created_at from prompt_versions where key = ? order by id desc limit ?'
    )
    .all(key, MAX_HISTORY) as PromptVersion[]
}

/** 回退到指定历史版本：把旧内容保存为新的当前版本，并记录一条回退历史。 */
export function rollbackPrompt(rawKey: string, versionId: number, projectId = ''): PromptDetail {
  const key = assertPromptKey(rawKey)
  if (projectId) {
    throw new HttpError(400, '项目级提示词的历史由 Git 记录，不支持版本回退；请直接编辑或删除项目覆盖')
  }
  const row = sqlite
    .prepare('select id, key, content, note, created_at from prompt_versions where id = ? and key = ?')
    .get(versionId, key) as PromptVersion | undefined
  if (!row) throw new HttpError(404, '历史版本不存在')
  return savePrompt(key, row.content, `回退到历史版本 #${row.id}`)
}
