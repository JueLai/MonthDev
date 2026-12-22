import type { ProjectTask } from '../api/projectPanel'

/**
 * 控制面板任务 → Agent 运行入参。
 * 系统提示词只注入标题、描述与验收项，所以这里也只传这些（外加任务 id，便于 run 反查）。
 */
export function toRunTask(task: ProjectTask): Record<string, unknown> {
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    priority: task.priority,
    status: task.status,
    acceptance: [{ text: `完成：${task.title}`, done: false }],
  }
}
