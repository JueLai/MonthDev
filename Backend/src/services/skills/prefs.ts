/**
 * 技能可见性偏好：存 app_settings 的 `ai.skill_prefs` 键。
 *
 * 技能多了以后斜杠菜单不该把全部技能平铺出来，这份偏好决定每个技能出现的位置：
 * - `hidden`：完全隐藏（不进菜单、不进可用技能目录，手敲 /slash 也不执行）
 * - `typedOnly`：不进菜单列表，手敲完整 /slash 才可选中（长尾技能）
 * - `pinned`：置顶，排在菜单最前面（顺序即数组顺序）
 *
 * 前端 localStorage 与这张表双写（同 ui.prefs 的写法）：本地先立即生效，再按 updated_at 基线
 * 做「后写胜出」同步。
 */

import { z } from 'zod'

import { getSettingRow, setSetting } from '../settings/store.js'

/** 技能 id 上限：只是防御异常数据，正常项目远到不了 */
const MAX_IDS = 500
const MAX_ID_LENGTH = 120

const IdListSchema = z.array(z.string().trim().min(1).max(MAX_ID_LENGTH)).max(MAX_IDS)

export const SkillPrefsSchema = z.object({
  /** 完全隐藏的技能 id */
  hidden: IdListSchema,
  /** 仅手敲可用的技能 id（不进菜单列表） */
  typedOnly: IdListSchema,
  /** 置顶的技能 id，顺序即菜单里的显示顺序 */
  pinned: IdListSchema,
})

export const SkillPrefsPatchSchema = SkillPrefsSchema.partial()
export type SkillPrefsPatch = z.infer<typeof SkillPrefsPatchSchema>
export type SkillPrefs = z.infer<typeof SkillPrefsSchema>

export const DEFAULT_SKILL_PREFS: SkillPrefs = { hidden: [], typedOnly: [], pinned: [] }

export interface SkillPrefsState {
  prefs: SkillPrefs
  /** 库里最后一次写入的时间；空串表示还没写过 */
  updated_at: string
}

export interface SkillPrefsSaveResult extends SkillPrefsState {
  /** false = 库里有更新的写入，本次覆盖被放弃，返回的是库里的最新值 */
  applied: boolean
}

const KEY = 'ai.skill_prefs'

/** 去重并保持顺序：同一个 id 不能既隐藏又置顶之类的矛盾状态由调用方负责收敛 */
function dedupe(list: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of list) {
    const value = item.trim()
    if (!value || seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

/** 逐字段校验：某一个字段非法只把它退回默认，白名单之外的键直接丢弃 */
function pickValid(raw: unknown): SkillPrefsPatch {
  const source = (raw ?? {}) as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(DEFAULT_SKILL_PREFS)) {
    const parsed = SkillPrefsPatchSchema.safeParse({ [key]: source[key] })
    const value = parsed.success ? (parsed.data as Record<string, unknown>)[key] : undefined
    if (value !== undefined) patch[key] = dedupe(value as string[])
  }
  return patch as SkillPrefsPatch
}

/** JSON 损坏或字段非法时退回默认值；同一技能只允许出现在一个状态里（hidden > typedOnly > pinned） */
function normalize(raw: unknown): SkillPrefs {
  const picked = pickValid(raw)
  const hidden = dedupe(picked.hidden ?? [])
  const typedOnly = dedupe(picked.typedOnly ?? []).filter((id) => !hidden.includes(id))
  const pinned = dedupe(picked.pinned ?? []).filter((id) => !hidden.includes(id))
  return { hidden, typedOnly, pinned }
}

export function getSkillPrefs(): SkillPrefsState {
  const row = getSettingRow(KEY)
  if (!row) return { prefs: normalize(null), updated_at: '' }
  let raw: unknown = null
  try {
    raw = JSON.parse(row.value)
  } catch {
    raw = null
  }
  return { prefs: normalize(raw), updated_at: row.updated_at }
}

/**
 * 保存技能偏好。
 *
 * baseline 是调用方改动前的基线时间戳：库里 updated_at 比它新，说明别的客户端写过更新的值，
 * 本次覆盖直接放弃并把库里最新值交回去。
 */
export function saveSkillPrefs(patch: SkillPrefsPatch, baseline = ''): SkillPrefsSaveResult {
  const row = getSettingRow(KEY)
  if (row && baseline && row.updated_at > baseline) {
    return { ...getSkillPrefs(), applied: false }
  }
  const current = getSkillPrefs().prefs
  const next = normalize({ ...current, ...pickValid(patch) })
  setSetting(KEY, JSON.stringify(next))
  return { ...getSkillPrefs(), applied: true }
}
