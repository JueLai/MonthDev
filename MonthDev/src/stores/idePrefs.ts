import { ref } from 'vue'
import { defineStore } from 'pinia'

import {
  BANNER_ITEM_KEYS,
  getUiPrefs,
  saveUiPrefs,
  type BannerItemKey,
  type ToolBlockExpandMode,
  type UiPrefs,
} from '../api/settings'

/**
 * IDE 界面偏好：用户习惯集中登记在这里，后续「可修改的界面配置」都往这里加字段。
 *
 * 双写：localStorage 立即生效（首屏不闪、后端没起来也能用），再按 updated_at 基线同步到后端
 * 的 app_settings 表，换浏览器 / 设备也能恢复。字段白名单在后端 UiPrefsSchema 里，
 * 新增偏好时两边一起加。
 */

const STORAGE_KEY = 'monthdev.ide-prefs.v1'

/** 连改几次合并成一次请求 */
const SYNC_DELAY = 400

/** 对话字号边界：与后端 UiPrefsSchema 的 min/max 保持一致 */
export const CHAT_FONT_SIZE_MIN = 11
export const CHAT_FONT_SIZE_MAX = 18
export const CHAT_FONT_SIZE_DEFAULT = 13

/** 工具卡片的默认折叠策略选项（顺序即界面上的展示顺序） */
export const TOOL_BLOCK_EXPAND_OPTIONS: { value: ToolBlockExpandMode; label: string }[] = [
  { value: 'writes', label: '仅写入类' },
  { value: 'all', label: '全部展开' },
  { value: 'none', label: '全部收起' },
]

/** 对话字号曾经只存 localStorage（未进界面偏好），首次读到时搬过来 */
const LEGACY_FONT_SIZE_KEY = 'monthdev.ai.chatFontSize'

/**
 * 与后端 DEFAULT_UI_PREFS 保持一致：控制台默认不显示 Agent 终端、对话字号 13px、
 * 工具卡片只展开写入/删除类（与升级前的写死行为一致）。
 */
export const DEFAULT_IDE_PREFS: UiPrefs = {
  showAgentTerminals: false,
  chatFontSize: CHAT_FONT_SIZE_DEFAULT,
  toolBlockExpand: 'writes',
  allowDocsAgentUserDocs: false,
  bannerHidden: [],
}

/** 对话字号取整并夹到 11–18：非数字退回默认值 */
export function clampChatFontSize(value: number): number {
  if (!Number.isFinite(value)) return CHAT_FONT_SIZE_DEFAULT
  return Math.min(CHAT_FONT_SIZE_MAX, Math.max(CHAT_FONT_SIZE_MIN, Math.round(value)))
}

interface LocalPrefs {
  prefs: UiPrefs
  updatedAt: string
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 三选一枚举：不认识的旧值 / 脏值回退到默认的「仅写入类」 */
function normalizeExpandMode(value: unknown): ToolBlockExpandMode {
  return TOOL_BLOCK_EXPAND_OPTIONS.some((option) => option.value === value)
    ? (value as ToolBlockExpandMode)
    : DEFAULT_IDE_PREFS.toolBlockExpand
}

/** 顶栏导航条隐藏项：只留认识的 key（顺序无关），去重；脏值全丢就回到全部显示 */
function normalizeBannerHidden(value: unknown): BannerItemKey[] {
  if (!Array.isArray(value)) return []
  const kept = value.filter((item): item is BannerItemKey =>
    BANNER_ITEM_KEYS.includes(item as BannerItemKey),
  )
  return [...new Set(kept)]
}

/** 挡掉越界值与旧数据（照 stores/nav.ts 的 normalizeWallpaper 写法） */
function normalizePrefs(raw: unknown): UiPrefs {
  const source = (raw ?? {}) as Partial<UiPrefs>
  return {
    showAgentTerminals:
      typeof source.showAgentTerminals === 'boolean'
        ? source.showAgentTerminals
        : DEFAULT_IDE_PREFS.showAgentTerminals,
    chatFontSize: clampChatFontSize(Number(source.chatFontSize)),
    toolBlockExpand: normalizeExpandMode(source.toolBlockExpand),
    allowDocsAgentUserDocs:
      typeof source.allowDocsAgentUserDocs === 'boolean'
        ? source.allowDocsAgentUserDocs
        : DEFAULT_IDE_PREFS.allowDocsAgentUserDocs,
    bannerHidden: normalizeBannerHidden(source.bannerHidden),
  }
}

/** 旧版只存在 localStorage 里的字号：仅在界面偏好尚未落盘时搬一次 */
function readLegacyFontSize(): number | null {
  try {
    const raw = Number(localStorage.getItem(LEGACY_FONT_SIZE_KEY))
    if (!Number.isFinite(raw) || raw <= 0) return null
    return clampChatFontSize(raw)
  } catch {
    return null
  }
}

function readLocal(): LocalPrefs {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return { prefs: { ...DEFAULT_IDE_PREFS }, updatedAt: '' }
  }
  if (!raw) {
    // 界面偏好还没落过盘：把旧版单独存的对话字号搬进来
    const legacy = readLegacyFontSize()
    if (legacy !== null) {
      return {
        prefs: { ...DEFAULT_IDE_PREFS, chatFontSize: legacy },
        updatedAt: new Date().toISOString(),
      }
    }
    return { prefs: { ...DEFAULT_IDE_PREFS }, updatedAt: '' }
  }
  try {
    const parsed = JSON.parse(raw) as { prefs?: unknown; updatedAt?: unknown }
    return { prefs: normalizePrefs(parsed.prefs), updatedAt: asString(parsed.updatedAt) }
  } catch {
    return { prefs: { ...DEFAULT_IDE_PREFS }, updatedAt: '' }
  }
}

function writeLocal(prefs: UiPrefs, updatedAt: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ prefs, updatedAt }))
  } catch {
    // 隐私模式等场景写不进去：内存里的值仍然生效，忽略即可
  }
}

export const useIdePrefsStore = defineStore('idePrefs', () => {
  const prefs = ref<UiPrefs>({ ...DEFAULT_IDE_PREFS })
  /** 与后端对齐的基线时间戳：有了它才知道本地和后端谁更新 */
  const updatedAt = ref('')
  /** 已改本地但还没成功同步到后端 */
  const pending = ref(false)
  const syncing = ref(false)

  let started = false
  let inflight = false
  let again = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function persist(next: UiPrefs, nextUpdatedAt: string): void {
    prefs.value = next
    updatedAt.value = nextUpdatedAt
    writeLocal(next, nextUpdatedAt)
  }

  /** 首次进入时先用本地值，保证后端慢/没起来也不影响渲染 */
  const initial = readLocal()
  prefs.value = initial.prefs
  updatedAt.value = initial.updatedAt

  /** 把当前值推到后端；库里已经有更新的写入时以库里的值为准 */
  async function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (inflight) {
      // 在途请求结束后再补一次，保证最后一次改动一定落库
      again = true
      return
    }
    inflight = true
    syncing.value = true
    try {
      const saved = await saveUiPrefs(prefs.value, updatedAt.value)
      if (saved.applied) {
        // 服务器收下了：沿用它的时间戳作为下一次写入的基线
        persist(prefs.value, saved.updated_at)
      } else {
        // 别的客户端写过更新的值：换成服务器的那份
        persist(saved.prefs, saved.updated_at)
      }
      pending.value = false
    } catch {
      pending.value = true
    } finally {
      inflight = false
      syncing.value = false
      if (again) {
        again = false
        void flush()
      }
    }
  }

  /** 启动同步：本地有更新的改动就推上去，否则拉后端的值覆盖本地 */
  async function load(): Promise<void> {
    if (started) return
    started = true
    try {
      const remote = await getUiPrefs()
      if (updatedAt.value && (!remote.updated_at || updatedAt.value > remote.updated_at)) {
        await flush()
      } else {
        persist(remote.prefs, remote.updated_at)
      }
      pending.value = false
    } catch {
      // 后端不可用：继续用本地值，下次启动再对齐
    }
  }

  function setPref<K extends keyof UiPrefs>(key: K, value: UiPrefs[K]): void {
    if (prefs.value[key] === value) return
    // 用当前时刻走服务端的时间线，不沿用旧基线（否则推送会被当成过期写入）
    persist({ ...prefs.value, [key]: value }, new Date().toISOString())
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void flush(), SYNC_DELAY)
  }

  return { prefs, updatedAt, pending, syncing, load, flush, setPref }
})
