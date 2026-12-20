/** 系统提示词配置：默认模板变量渲染、完全替换、恢复默认与历史版本回退。 */

import { sqlite } from '../../db/client.js'
import { HttpError } from '../../lib/errors.js'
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

export interface PromptDetail {
  key: PromptKey
  name: string
  description: string
  variables: PromptVariable[]
  default_content: string
  content: string
  is_custom: boolean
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
export const CHAT_PROMPT_DEFAULT = `你是嵌入在 MonthDev 代码编辑器里的 AI 助手。{{modeAbility}}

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

/** 读取当前生效的提示词模板：有自定义覆盖用覆盖，否则用默认模板。 */
function effectiveTemplate(key: PromptKey): string {
  return getSetting(overrideKey(key)) ?? PROMPT_DEFINITIONS[key].defaultContent
}

/** 用运行时变量渲染提示词模板；未知变量保持原样便于排查拼写错误。 */
export function renderPrompt(key: PromptKey, vars: Record<string, string>): string {
  return effectiveTemplate(key).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, name: string) => {
    return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? '') : match
  })
}

function toPromptDetail(key: PromptKey): PromptDetail {
  const def = PROMPT_DEFINITIONS[key]
  const row = getSettingRow(overrideKey(key))
  return {
    key,
    name: def.name,
    description: def.description,
    variables: def.variables,
    default_content: def.defaultContent,
    content: row?.value ?? def.defaultContent,
    is_custom: Boolean(row),
    updated_at: row?.updated_at ?? '',
  }
}

export function listPromptDetails(): PromptDetail[] {
  return (Object.keys(PROMPT_DEFINITIONS) as PromptKey[]).map(toPromptDetail)
}

export function getPromptDetail(rawKey: string): PromptDetail {
  return toPromptDetail(assertPromptKey(rawKey))
}

export function savePrompt(rawKey: string, rawContent: string, note = ''): PromptDetail {
  const key = assertPromptKey(rawKey)
  const content = String(rawContent ?? '').trim()
  if (!content) throw new HttpError(400, '系统提示词不能为空')
  if (content.length > MAX_PROMPT_CONTENT) {
    throw new HttpError(400, `系统提示词不能超过 ${MAX_PROMPT_CONTENT} 个字符`)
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

/** 恢复默认：删除自定义覆盖，默认模板重新生效。 */
export function resetPrompt(rawKey: string): PromptDetail {
  const key = assertPromptKey(rawKey)
  deleteSetting(overrideKey(key))
  return toPromptDetail(key)
}

export function listPromptVersions(rawKey: string): PromptVersion[] {
  const key = assertPromptKey(rawKey)
  return sqlite
    .prepare(
      'select id, key, content, note, created_at from prompt_versions where key = ? order by id desc limit ?'
    )
    .all(key, MAX_HISTORY) as PromptVersion[]
}

/** 回退到指定历史版本：把旧内容保存为新的当前版本，并记录一条回退历史。 */
export function rollbackPrompt(rawKey: string, versionId: number): PromptDetail {
  const key = assertPromptKey(rawKey)
  const row = sqlite
    .prepare('select id, key, content, note, created_at from prompt_versions where id = ? and key = ?')
    .get(versionId, key) as PromptVersion | undefined
  if (!row) throw new HttpError(404, '历史版本不存在')
  return savePrompt(key, row.content, `回退到历史版本 #${row.id}`)
}
