/** DeepSeek 模型族的上下文窗口档位与识别辅助。 */

export interface ContextWindowPreset {
  label: string
  value: string
}

/** DeepSeek 适配：模型上下文长度可选档位（200K / 500K / 1M）。 */
export const DEEPSEEK_CONTEXT_PRESETS: ContextWindowPreset[] = [
  { label: '200K', value: '200000' },
  { label: '500K', value: '500000' },
  { label: '1M', value: '1000000' },
]

/** 按模型 ID 或名称粗粒度识别 DeepSeek 模型，用于切换特化的参数控件。 */
export function isDeepSeekModel(input: { model?: string; name?: string }): boolean {
  return /deepseek/i.test(`${input.model ?? ''} ${input.name ?? ''}`)
}

/**
 * 生成上下文长度下拉选项。
 * 留空表示不显式配置，由后端按模型族推断（DeepSeek 为 128K）。
 * 若已保存的值不在预设档位里（例如手工填过 128000），追加一项，避免编辑时丢值。
 */
export function buildContextWindowOptions(
  current: string,
  fallbackLabel = '默认（自动推断 128K）',
): ContextWindowPreset[] {
  const options: ContextWindowPreset[] = [{ label: fallbackLabel, value: '' }, ...DEEPSEEK_CONTEXT_PRESETS]
  const value = current.trim()
  if (value && !options.some((option) => option.value === value)) {
    options.push({ label: `${value}（当前值）`, value })
  }
  return options
}
