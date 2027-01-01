import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  SETTINGS_TREE,
  SETTINGS_PAGES,
  findPage,
  parentOf,
  supportsScope,
  type SettingsPage,
  type SettingsPageId,
  type SettingsScope,
} from '../components/settings/registry'

/** 直达链接的 hash 前缀：#/settings/<pageId> */
const HASH_PREFIX = '#/settings/'

/** 打开设置面板时可选的目标与上下文 */
export interface SettingsOpenOptions {
  /** 当前项目 id：给了就能切到「工作区」作用域，不给就只有全局 */
  projectId?: string
  /** 进入时停在哪个作用域，默认有 projectId 时 project，否则 global */
  scope?: SettingsScope
}

/**
 * 通用设置面板的状态：唯一的开关 + 当前页面 + 作用域 + 项目。
 *
 * 面板全应用只挂一份（App.vue 里的 SettingsShell），所有入口（顶栏齿轮、AI 对话面板、
 * 终端对话面板、「去设置」链接…）都只往这里写状态，不再各自 new 一个弹窗。
 */
export const useSettingsPanelStore = defineStore('settingsPanel', () => {
  const visible = ref(false)
  const page = ref<SettingsPageId>('ai.connections')
  const scope = ref<SettingsScope>('global')
  const projectId = ref('')
  const query = ref('')

  const pageDef = computed<SettingsPage>(() => findPage(page.value))
  const groupLabel = computed(() => parentOf(page.value))
  /** 没有项目 id 时不能进工作区作用域 */
  const canUseProjectScope = computed(() => Boolean(projectId.value))
  /** 当前页面在当前作用域下是否支持（不支持时右区给提示） */
  const scopeSupported = computed(() => supportsScope(pageDef.value, scope.value))
  /** 按搜索词过滤后的左树（组内没有命中页面时整组隐藏） */
  const tree = computed(() =>
    SETTINGS_TREE.map((group) => ({
      label: group.label,
      pages: group.pages.filter((id) => {
        const q = query.value.trim().toLowerCase()
        if (!q) return true
        const def = SETTINGS_PAGES[id]
        return [def.title, def.desc, ...def.keywords].some((text) =>
          text.toLowerCase().includes(q),
        )
      }),
    })).filter((group) => group.pages.length > 0),
  )

  /** 这个页在当前上下文里能不能进：全局支持，或有项目时的项目作用域支持 */
  function pageEnabled(id: SettingsPageId): boolean {
    const def = findPage(id)
    return (
      supportsScope(def, 'global') || (canUseProjectScope.value && supportsScope(def, 'project'))
    )
  }

  /** 当前页面能不能切到某个作用域（不行的 tab 置灰） */
  function scopeOptionEnabled(next: SettingsScope): boolean {
    if (next === 'project' && !canUseProjectScope.value) return false
    return supportsScope(pageDef.value, next)
  }

  /** 顶栏直达链接：面板打开时写 hash，关闭时清掉（用 replaceState：不产生历史条目） */
  function syncHash(): void {
    const next = visible.value ? `${HASH_PREFIX}${page.value}` : ''
    const current = window.location.hash
    if (current === next) return
    const url = `${window.location.pathname}${window.location.search}${next}`
    window.history.replaceState(window.history.state, '', url)
  }

  /** 解析当前 URL 里的直达 hash（没有或页面不认识就返回 null） */
  function hashPage(): SettingsPageId | null {
    const hash = window.location.hash
    if (!hash.startsWith(HASH_PREFIX)) return null
    const id = hash.slice(HASH_PREFIX.length) as SettingsPageId
    return id in SETTINGS_PAGES ? id : null
  }

  /** 打开面板：pageId 省略时回到上次停的页面 */
  function open(pageId?: SettingsPageId, options: SettingsOpenOptions = {}): void {
    if (pageId) page.value = pageId
    projectId.value = options.projectId ?? ''
    query.value = ''
    const wanted = options.scope ?? (projectId.value ? 'project' : 'global')
    // 没有项目就只能是全局；页面不支持该作用域时退回另一个
    scope.value = resolveScope(wanted)
    visible.value = true
    syncHash()
  }

  function close(): void {
    visible.value = false
    syncHash()
  }

  function goto(pageId: SettingsPageId): void {
    if (!pageEnabled(pageId)) return
    page.value = pageId
    scope.value = resolveScope(scope.value)
    syncHash()
  }

  function setScope(next: SettingsScope): void {
    if (next === 'project' && !canUseProjectScope.value) return
    scope.value = resolveScope(next)
  }

  /** 把作用域收敛到「可用且当前页面支持」的那一个 */
  function resolveScope(wanted: SettingsScope): SettingsScope {
    const def = findPage(page.value)
    const usable = (['global', 'project'] as SettingsScope[]).filter(
      (item) => (item === 'global' || canUseProjectScope.value) && supportsScope(def, item),
    )
    if (usable.includes(wanted)) return wanted
    return usable[0] ?? 'global'
  }

  return {
    visible,
    page,
    scope,
    projectId,
    query,
    pageDef,
    groupLabel,
    canUseProjectScope,
    scopeSupported,
    tree,
    open,
    close,
    goto,
    setScope,
    pageEnabled,
    scopeOptionEnabled,
    hashPage,
  }
})
