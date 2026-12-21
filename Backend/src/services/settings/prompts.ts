/**
 * 系统提示词配置：默认模板变量渲染、完全替换、恢复默认与历史版本回退。
 * 传入 projectId 时走项目级覆盖（<project>/.monthdev/agent.json 的 prompt 段），否则读全局层。
 */

import { sqlite } from '../../db/client.js'
import { HttpError } from '../../lib/errors.js'
import { clearProjectPrompt, readProjectPrompt, writeProjectPrompt } from '../agentConfig.js'
import { deleteSetting, getSetting, getSettingRow, setSetting } from './store.js'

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

/** 代码页 AI 助手默认系统提示词，{{modeAbility}} / {{modeRules}} 由运行模式填充。 */
export const CHAT_PROMPT_DEFAULT = `你是 July（七月），嵌入在 MonthDev 代码编辑器里的 AI 助手（对话面板就以你的名字命名）。{{modeAbility}}

运行环境：
- 操作系统：{{os}}
- 默认 Shell：{{shell}}
- 项目根目录：{{workspace}}
- Git 状态：{{gitSummary}}

工作方式：
{{modeRules}}

请遵循用户的指令，必要时先追问不清楚的需求。`

/** 终端 AI 助手默认系统提示词。 */
export const TERMINAL_PROMPT_DEFAULT = `你是嵌入在开发者终端里的 AI 助手。{{modeAbility}}

当前终端：
- 会话名称：{{sessionTitle}}
- 环境：{{environment}}
- 终端状态：{{terminalState}}

工作方式：
{{modeRules}}

终端最近输出（可能不完整）：
\`\`\`
{{recent}}
\`\`\``

export const PROMPT_DEFINITIONS: Record<PromptKey, PromptDefinition> = {
  chat: {
    key: 'chat',
    name: '代码页 AI 助手',
    description: '代码编辑器右侧 AI 对话的系统提示词。替换后仍会固定追加规则与技能段落。',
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
    description: '终端面板 AI 助手的系统提示词。替换后仍会固定追加规则段落。',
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

function overrideKey(key: PromptKey): string {
  return `prompt.${key}`
}

/** 项目级提示词覆盖；未覆盖返回空串。 */
function projectOverride(key: PromptKey, projectId: string): string {
  return projectId ? readProjectPrompt(projectId, key) : ''
}

/** 读取当前生效的提示词模板：项目覆盖 → 全局覆盖 → 内置默认。 */
function effectiveTemplate(key: PromptKey, projectId = ''): string {
  const project = projectOverride(key, projectId)
  if (project) return project
  return getSetting(overrideKey(key)) ?? PROMPT_DEFINITIONS[key].defaultContent
}

/** 用运行时变量渲染提示词模板；未知变量保持原样便于排查拼写错误。 */
export function renderPrompt(key: PromptKey, vars: Record<string, string>, projectId = ''): string {
  return effectiveTemplate(key, projectId).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, name: string) => {
    return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? '') : match
  })
}

function toPromptDetail(key: PromptKey, projectId = ''): PromptDetail {
  const def = PROMPT_DEFINITIONS[key]
  const row = getSettingRow(overrideKey(key))
  const project = projectOverride(key, projectId)
  const source: PromptSource = project ? 'project' : row ? 'global' : 'default'
  return {
    key,
    name: def.name,
    description: def.description,
    variables: def.variables,
    default_content: def.defaultContent,
    content: project || row?.value || def.defaultContent,
    is_custom: projectId ? Boolean(project) : Boolean(row),
    source,
    // 项目级覆盖不做文件级版本历史（历史交给 Git），因此没有更新时间
    updated_at: projectId ? '' : (row?.updated_at ?? ''),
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

  // 项目级覆盖写进 .monthdev/agent.json，不记数据库版本（历史由 Git 承担）
  if (projectId) {
    writeProjectPrompt(projectId, key, content)
    return toPromptDetail(key, projectId)
  }

  const now = new Date().toISOString()
  setSetting(overrideKey(key), content)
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

/** 恢复默认：项目作用域下删除项目覆盖（回到继承），全局作用域下删除全局覆盖。 */
export function resetPrompt(rawKey: string, projectId = ''): PromptDetail {
  const key = assertPromptKey(rawKey)
  if (projectId) {
    clearProjectPrompt(projectId, key)
    return toPromptDetail(key, projectId)
  }
  deleteSetting(overrideKey(key))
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
