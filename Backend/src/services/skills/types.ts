/** 代码页 AI 技能定义。 */

export type SkillMode = 'chat' | 'agent'

export type SkillContextType = 'git_diff' | 'active_file' | 'selection'

export type SkillSource = 'builtin' | 'project'

export interface SkillDef {
  id: string
  name: string
  description: string
  /** 斜杠命令名，不含前导 / */
  slash: string
  /** 技能允许的模式：chat 只读，agent 可改代码 */
  mode: SkillMode
  /** 技能允许使用的工具子集；为空表示沿用模式默认工具集 */
  tools: string[]
  /** 需要自动注入的上下文 */
  context: SkillContextType[]
  /** 技能正文（Markdown），作为执行方法注入系统提示词 */
  instructions: string
  source: SkillSource
  enabled: boolean
  /** 用户能否在输入框用 /slash 调用（false = 只能由后端按 skill_id 指定，不进斜杠菜单） */
  userInvocable: boolean
  /** 是否列入系统提示词里的「可用技能」目录（false = 相当于只能手敲的暗技能） */
  modelInvocable: boolean
}

/** 接口返回给前端的技能摘要（不含正文与 enabled，字段用 snake_case） */
export interface SkillSummary {
  id: string
  name: string
  description: string
  slash: string
  mode: SkillMode
  tools: string[]
  context: SkillContextType[]
  source: SkillSource
  /** 用户能否在斜杠菜单里看到并用 /slash 调用 */
  user_invocable: boolean
  /** 是否列入系统提示词里的「可用技能」目录 */
  model_invocable: boolean
}
