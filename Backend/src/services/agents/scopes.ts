/** AI 对话面板的归属：code = 代码页（July），docs = 文档页（四月），apitest = 接口测试页（八月）。 */

export type ChatScope = 'code' | 'docs' | 'apitest'

/** 规范化对话归属：未知取值回落到代码页（历史数据也只有 code / docs）。 */
export function normalizeChatScope(raw: unknown): ChatScope {
  const value = String(raw ?? '').trim()
  if (value === 'docs' || value === 'apitest') return value
  return 'code'
}
