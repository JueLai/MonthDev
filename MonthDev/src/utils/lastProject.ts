/**
 * 「上次打开的项目」记忆（全局唯一一份）：顶栏的当前项目名、`/` 的默认跳转都靠它。
 * 单独放一个模块是为了让 router 也能读到，不用依赖 pinia 是否已激活。
 */

const STORAGE_KEY = 'monthdev:last-project-id'

/** 内置自举项目 id（后端 services/projects.ts 的 SELF_PROJECT_ID）；没有记忆时的兜底项目 */
export const SELF_PROJECT_ID = 'monthdev-self'

export function readLastProjectId(): string {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value && value.trim() ? value : SELF_PROJECT_ID
  } catch {
    return SELF_PROJECT_ID
  }
}

export function writeLastProjectId(id: string): void {
  if (!id) return
  try {
    localStorage.setItem(STORAGE_KEY, id)
  } catch {
    // 本地存储不可用时忽略：只是少了一次记忆
  }
}
