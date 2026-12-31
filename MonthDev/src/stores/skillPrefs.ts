import { ref } from 'vue'
import { defineStore } from 'pinia'

import { getSkillPrefs, saveSkillPrefs, type SkillPrefs } from '../api/settings'

/**
 * 技能可见性偏好（隐藏 / 仅手敲 / 置顶）：斜杠菜单只放常用的，长尾收进偏好里。
 *
 * 双写：localStorage 立即生效（首屏不闪、后端没起来也能用），再按 updated_at 基线同步到
 * app_settings 的 ai.skill_prefs，换浏览器 / 设备也能恢复。字段白名单在后端 SkillPrefsSchema。
 */

const STORAGE_KEY = 'monthdev.skill-prefs.v1'

/** 连点几次合并成一次请求 */
const SYNC_DELAY = 400

/** 技能在斜杠菜单里的显示方式 */
export type SkillState = 'on' | 'typed' | 'off'

export const DEFAULT_SKILL_PREFS: SkillPrefs = { hidden: [], typedOnly: [], pinned: [] }

interface LocalPrefs {
  prefs: SkillPrefs
  updatedAt: string
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item).trim()).filter(Boolean)
}

/** 挡掉坏数据：非数组退回空列表，同一个 id 只留一个状态（hidden > typedOnly > pinned） */
function normalizePrefs(raw: unknown): SkillPrefs {
  const source = (raw ?? {}) as Partial<SkillPrefs>
  const hidden = [...new Set(asStringList(source.hidden))]
  const typedOnly = [...new Set(asStringList(source.typedOnly))].filter(
    (id) => !hidden.includes(id),
  )
  const pinned = [...new Set(asStringList(source.pinned))].filter((id) => !hidden.includes(id))
  return { hidden, typedOnly, pinned }
}

function readLocal(): LocalPrefs {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return { prefs: { ...DEFAULT_SKILL_PREFS }, updatedAt: '' }
  }
  if (!raw) return { prefs: { ...DEFAULT_SKILL_PREFS }, updatedAt: '' }
  try {
    const parsed = JSON.parse(raw) as { prefs?: unknown; updatedAt?: unknown }
    return { prefs: normalizePrefs(parsed.prefs), updatedAt: asString(parsed.updatedAt) }
  } catch {
    return { prefs: { ...DEFAULT_SKILL_PREFS }, updatedAt: '' }
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function writeLocal(prefs: SkillPrefs, updatedAt: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ prefs, updatedAt }))
  } catch {
    // 隐私模式等场景写不进去：内存里的值仍然生效，忽略即可
  }
}

export const useSkillPrefsStore = defineStore('skillPrefs', () => {
  const prefs = ref<SkillPrefs>({ ...DEFAULT_SKILL_PREFS })
  /** 与后端对齐的基线时间戳：有了它才知道本地和后端谁更新 */
  const updatedAt = ref('')
  /** 已改本地但还没成功同步到后端 */
  const pending = ref(false)

  let started = false
  let inflight = false
  let again = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const initial = readLocal()
  prefs.value = initial.prefs
  updatedAt.value = initial.updatedAt

  function persist(next: SkillPrefs, nextUpdatedAt: string): void {
    prefs.value = next
    updatedAt.value = nextUpdatedAt
    writeLocal(next, nextUpdatedAt)
  }

  async function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (inflight) {
      again = true
      return
    }
    inflight = true
    try {
      const saved = await saveSkillPrefs(prefs.value, updatedAt.value)
      if (saved.applied) persist(prefs.value, saved.updated_at)
      else persist(saved.prefs, saved.updated_at)
      pending.value = false
    } catch {
      pending.value = true
    } finally {
      inflight = false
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
      const remote = await getSkillPrefs()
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

  function apply(next: Partial<SkillPrefs>): void {
    // 用当前时刻走服务端的时间线，不沿用旧基线（否则推送会被当成过期写入）
    persist(normalizePrefs({ ...prefs.value, ...next }), new Date().toISOString())
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void flush(), SYNC_DELAY)
  }

  /** 某个技能现在的状态：隐藏 > 仅手敲 > 正常显示 */
  function stateOf(id: string): SkillState {
    if (prefs.value.hidden.includes(id)) return 'off'
    if (prefs.value.typedOnly.includes(id)) return 'typed'
    return 'on'
  }

  function isPinned(id: string): boolean {
    return prefs.value.pinned.includes(id)
  }

  function setState(id: string, state: SkillState): void {
    const hidden = prefs.value.hidden.filter((item) => item !== id)
    const typedOnly = prefs.value.typedOnly.filter((item) => item !== id)
    if (state === 'off') hidden.push(id)
    else if (state === 'typed') typedOnly.push(id)
    // 隐藏的技能不保留置顶
    const pinned =
      state === 'off' ? prefs.value.pinned.filter((item) => item !== id) : prefs.value.pinned
    apply({ hidden, typedOnly, pinned })
  }

  function togglePin(id: string): void {
    const pinned = prefs.value.pinned.includes(id)
      ? prefs.value.pinned.filter((item) => item !== id)
      : [...prefs.value.pinned, id]
    apply({ pinned })
  }

  return { prefs, updatedAt, pending, load, flush, stateOf, isPinned, setState, togglePin }
})
