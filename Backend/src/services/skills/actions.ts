/**
 * 技能可调用的内置功能（内置动作）注册表。
 *
 * 技能的 frontmatter 用 `actions: [id]` 声明要调用的内置功能，id 只能取自本表：
 * 加载器按本表校验，未登记的 id 会被丢弃并告警。动作会不断增加，所以这里是唯一真相——
 * 创建技能的 AI（见 `Backend/skills/skill-creator.md`）与界面都来这里查，不靠记忆写 id。
 *
 * 新增一个动作要同时补两处：
 * 1. 本表登记 id / 名称 / 说明；
 * 2. 前端处理器映射 `MonthDev/src/components/aichat/AiChatPanel.vue` 的 `SKILL_ACTION_RUNNERS`
 *    实现同名 id（动作在对话面板里执行，因此实现在前端）。
 */

export interface SkillActionDef {
  id: string
  name: string
  description: string
}

export const SKILL_ACTIONS: SkillActionDef[] = [
  {
    id: 'compact_context',
    name: '压缩上下文',
    description:
      '把当前会话较早的历史合并成摘要（POST /api/chat/sessions/:id/compact），释放上下文窗口占用，右下角占用百分比随之下降。',
  },
  {
    id: 'reload_files',
    name: '重载文件',
    description:
      '重读编辑器中已打开的文件并刷新文件树，跳过有未保存改动的标签；文档页重读当前文档。',
  },
  {
    id: 'new_session',
    name: '新建会话',
    description: '在当前项目新建一个空会话并切换过去，此前的对话上下文不再带入后续请求。',
  },
]

const ACTION_IDS = new Set(SKILL_ACTIONS.map((action) => action.id))

/** 供接口与技能创建流程查询的可用内置动作列表 */
export function listSkillActions(): SkillActionDef[] {
  return SKILL_ACTIONS.map((action) => ({ ...action }))
}

/** 校验技能声明的动作 id：丢弃未登记项、去重、保持声明顺序 */
export function normalizeSkillActions(names: string[]): string[] {
  const result: string[] = []
  for (const raw of names) {
    const id = raw.trim()
    if (!id) continue
    if (!ACTION_IDS.has(id)) {
      console.warn(`[skills] 忽略未登记的内置动作：${id}`)
      continue
    }
    if (!result.includes(id)) result.push(id)
  }
  return result
}
