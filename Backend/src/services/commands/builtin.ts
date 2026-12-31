/**
 * 对话面板的内置指令（斜杠指令）注册表。
 *
 * 内置指令与技能是两回事，不要混用：
 * - 技能（`.monthdev/skills/*.md`）是写进提示词交给模型执行的方法，一律请求模型；
 * - 内置指令是宿主自己做的固定动作，不请求模型，也不写进提示词。
 *
 * 指令在对话面板里执行，真正的实现在前端
 * `MonthDev/src/components/aichat/AiChatPanel.vue` 的 `COMMAND_RUNNERS`；
 * 新增一条指令要同时补两处：
 * 1. 本表登记 id / 名称 / 斜杠名 / 说明；
 * 2. 前端的 `COMMAND_RUNNERS` 实现同名 id。
 */

export interface BuiltinCommandDef {
  id: string
  name: string
  /** 输入框里的斜杠指令名，不含前导 / */
  slash: string
  description: string
}

export const BUILTIN_COMMANDS: BuiltinCommandDef[] = [
  {
    id: 'compact_context',
    name: '压缩上下文',
    slash: 'compact',
    description:
      '把当前会话较早的历史合并成摘要（POST /api/chat/sessions/:id/compact），释放上下文窗口占用，右下角占用百分比随之下降。',
  },
  {
    id: 'reload_files',
    name: '重载文件',
    slash: 'reload',
    description:
      '重读编辑器中已打开的文件并刷新文件树，跳过有未保存改动的标签；文档页重读当前文档。',
  },
  {
    id: 'new_session',
    name: '新建会话',
    slash: 'new',
    description: '在当前项目新建一个空会话并切换过去，此前的对话上下文不再带入后续请求。',
  },
]

/** 供接口与界面查询的内置指令列表 */
export function listBuiltinCommands(): BuiltinCommandDef[] {
  return BUILTIN_COMMANDS.map((command) => ({ ...command }))
}
