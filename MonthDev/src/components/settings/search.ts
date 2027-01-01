import { SETTINGS_FIELDS, type SettingsFieldId } from './fields'
import { SETTINGS_PAGES, type SettingsPage, type SettingsPageId } from './registry'

/**
 * 设置搜索：把 registry 里各页面引用到的 schema 字段（fields.ts）拍平成一张索引，
 * 按「页面 → 命中字段」分组返回。
 *
 * 两级命中：
 *   - 页面级：标题 / 说明 / keywords（keywords 只参与匹配，不显示）
 *   - 字段级：字段标题 + 说明
 * 只有页面级命中的页也会出现在结果里（例如搜「白名单」命中「命令策略」页而没有单个字段），
 * 点分组标题就能进那一页。
 */

export interface SettingsSearchItem {
  fieldId: SettingsFieldId
  title: string
  desc: string
}

export interface SettingsSearchGroup {
  pageId: SettingsPageId
  pageTitle: string
  pageDesc: string
  /** 页面自身的标题/说明/keywords 是否命中 */
  pageHit: boolean
  items: SettingsSearchItem[]
}

interface IndexEntry extends SettingsSearchItem {
  pageId: SettingsPageId
  /** 小写后的检索串：字段标题 + 说明 */
  hay: string
}

let index: IndexEntry[] | null = null

/** 页面引用到的字段（global / project 两种作用域取并集，同一字段只留一条） */
function buildIndex(): IndexEntry[] {
  const entries: IndexEntry[] = []
  const seen = new Set<string>()
  for (const page of Object.values(SETTINGS_PAGES)) {
    const fieldIds = new Set<SettingsFieldId>()
    for (const target of [page.scopes.global, page.scopes.project]) {
      for (const section of target?.fields ?? []) {
        for (const id of section.fields) fieldIds.add(id)
      }
    }
    for (const fieldId of fieldIds) {
      const key = `${page.id}:${fieldId}`
      if (seen.has(key)) continue
      seen.add(key)
      const field = SETTINGS_FIELDS[fieldId]
      entries.push({
        pageId: page.id,
        fieldId,
        title: field.title,
        desc: field.desc,
        hay: `${field.title} ${field.desc}`.toLowerCase(),
      })
    }
  }
  return entries
}

/** 页面级命中：标题 / 说明 / 关键词 */
function pageMatches(page: SettingsPage, q: string): boolean {
  return [page.title, page.desc, ...page.keywords].some((text) => text.toLowerCase().includes(q))
}

/** 按页面分组的搜索命中（query 为空返回空数组） */
export function searchSettings(query: string): SettingsSearchGroup[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  index ??= buildIndex()

  const groups: SettingsSearchGroup[] = []
  const byPage = new Map<SettingsPageId, SettingsSearchGroup>()

  function groupOf(page: SettingsPage): SettingsSearchGroup {
    let group = byPage.get(page.id)
    if (!group) {
      group = {
        pageId: page.id,
        pageTitle: page.title,
        pageDesc: page.desc,
        pageHit: false,
        items: [],
      }
      byPage.set(page.id, group)
      groups.push(group)
    }
    return group
  }

  // 先按页面顺序扫一遍页面级命中，保证结果里页面的先后顺序稳定
  for (const page of Object.values(SETTINGS_PAGES)) {
    if (pageMatches(page, q)) groupOf(page).pageHit = true
  }

  for (const entry of index) {
    if (!entry.hay.includes(q)) continue
    groupOf(SETTINGS_PAGES[entry.pageId]).items.push({
      fieldId: entry.fieldId,
      title: entry.title,
      desc: entry.desc,
    })
  }

  return groups
}

/** 命中总数：字段命中 + 只有页面级命中的页（各算 1） */
export function countHits(groups: SettingsSearchGroup[]): number {
  return groups.reduce(
    (sum, group) => sum + group.items.length + (group.pageHit && !group.items.length ? 1 : 0),
    0,
  )
}
