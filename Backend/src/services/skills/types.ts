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
  /** 要调用的内置功能 id，取自 services/skills/actions.ts 的注册表；未登记的会被丢弃 */
  actions: string[]
  /** 执行动作后是否仍把消息发给模型；声明了 actions 时默认 false，否则默认 true */
  send: boolean
  /** 技能正文（Markdown），作为执行方法注入系统提示词 */
  instructions: string
  source: SkillSource
  enabled: boolean
}

export type SkillSummary = Omit<SkillDef, 'instructions' | 'enabled'>
