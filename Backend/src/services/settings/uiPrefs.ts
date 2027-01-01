/**
 * 界面偏好（IDE 配置）：存 app_settings 的 ui.prefs 键。
 *
 * 前端 localStorage 与这张表双写：本地先立即生效，再按 updated_at 基线做「后写胜出」同步。
 * 这里是一份白名单——新增界面偏好必须先在 UiPrefs 里登记，未知键写入时会被丢弃
 * （顺带挡住往这个键里塞密钥类敏感值）。
 */

import { z } from 'zod'

import { getSettingRow, setSetting } from './store.js'

/** 工具卡片的默认折叠策略：仅写入/删除类展开（默认）/ 全部展开 / 全部收起 */
export const TOOL_BLOCK_EXPAND_MODES = ['writes', 'all', 'none'] as const

/** 顶栏导航条上的入口标识（顺序即顶栏的固定顺序）；前端 AppHeader 按这些 key 渲染 */
export const BANNER_ITEM_KEYS = [
  'nav',
  'code',
  'docs',
  'tests',
  'agents',
  'terminal',
  'database',
  'gitea',
] as const

export const UiPrefsSchema = z.object({
  /** 控制台「终端」卡片是否列出 Agent 自动打开的终端 */
  showAgentTerminals: z.boolean(),
  /** 对话区正文字号（px）：缩放消息区，代码块与工具块一起跟着变 */
  chatFontSize: z.number().int().min(11).max(18),
  /** 对话里工具卡片（命令 / 读文件 / 写入…）的默认展开策略 */
  toolBlockExpand: z.enum(TOOL_BLOCK_EXPAND_MODES),
  /** 是否允许文档助手（四月）访问用户文档库（user-docs/… 前缀） */
  allowDocsAgentUserDocs: z.boolean(),
  /**
   * 顶栏导航条要隐藏的入口：存「隐藏项」而不是「显示项」，
   * 以后新增的入口默认就是显示的，老用户的偏好不用迁移
   */
  bannerHidden: z.array(z.enum(BANNER_ITEM_KEYS)).max(BANNER_ITEM_KEYS.length),
})

/** 局部更新：只带要改的字段 */
export const UiPrefsPatchSchema = UiPrefsSchema.partial()
export type UiPrefsPatch = z.infer<typeof UiPrefsPatchSchema>

export type UiPrefs = z.infer<typeof UiPrefsSchema>

/**
 * 首次使用（库里没有记录）时的默认值：控制台默认不显示 Agent 终端、对话字号 13px、
 * 工具卡片只展开写入/删除类（与升级前的写死行为一致）。
 */
export const DEFAULT_UI_PREFS: UiPrefs = {
  showAgentTerminals: false,
  chatFontSize: 13,
  toolBlockExpand: 'writes',
  allowDocsAgentUserDocs: false,
  bannerHidden: [],
}

export interface UiPrefsState {
  prefs: UiPrefs
  /** 库里最后一次写入的时间；空串表示还没写过 */
  updated_at: string
}

export interface UiPrefsSaveResult extends UiPrefsState {
  /** false = 库里有更新的写入，本次覆盖被放弃，返回的是库里的最新值 */
  applied: boolean
}

const KEY = 'ui.prefs'

/**
 * 只挑出 schema 认识且合法的字段。
 *
 * 逐字段校验（而不是整包 safeParse）：某一个字段非法只把那个字段退回默认，
 * 不能让一个可疑值把其它合法偏好一起弄丢；白名单之外的键在这里直接丢弃。
 */
function pickValid(raw: unknown): UiPrefsPatch {
  const source = (raw ?? {}) as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(DEFAULT_UI_PREFS)) {
    const parsed = UiPrefsPatchSchema.safeParse({ [key]: source[key] })
    const value = parsed.success ? (parsed.data as Record<string, unknown>)[key] : undefined
    if (value !== undefined) patch[key] = value
  }
  return patch as UiPrefsPatch
}

/** JSON 损坏、字段非法或越界时退回默认值 */
function normalize(raw: unknown): UiPrefs {
  return { ...DEFAULT_UI_PREFS, ...pickValid(raw) }
}

export function getUiPrefs(): UiPrefsState {
  const row = getSettingRow(KEY)
  if (!row) return { prefs: { ...DEFAULT_UI_PREFS }, updated_at: '' }
  let raw: unknown = null
  try {
    raw = JSON.parse(row.value)
  } catch {
    raw = null
  }
  return { prefs: normalize(raw), updated_at: row.updated_at }
}

/**
 * 保存界面偏好。
 *
 * baseline 是调用方改动前的基线时间戳：库里 updated_at 比它新，说明别的客户端写过更新的值，
 * 本次覆盖直接放弃并把库里最新值交回去，避免旧页面把新值盖掉。
 */
export function saveUiPrefs(patch: UiPrefsPatch, baseline = ''): UiPrefsSaveResult {
  const row = getSettingRow(KEY)
  if (row && baseline && row.updated_at > baseline) {
    return { ...getUiPrefs(), applied: false }
  }
  const current = getUiPrefs().prefs
  const next: UiPrefs = { ...current, ...pickValid(patch) }
  setSetting(KEY, JSON.stringify(next))
  return { ...getUiPrefs(), applied: true }
}
