import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'

import {
  clearWallpaperImage,
  loadWallpaperImage,
  saveWallpaperImage,
} from '../utils/wallpaperStore'

/** 导航页：搜索引擎偏好、快捷链接与文件夹（全部存放在浏览器 localStorage，不走后端）。 */

export type NavEngineId = 'bing' | 'baidu' | 'google'

export interface NavEngine {
  id: NavEngineId
  label: string
  /** 搜索地址前缀，后接 encodeURIComponent(query) */
  searchPrefix: string
}

export const NAV_ENGINES: NavEngine[] = [
  { id: 'bing', label: 'Bing', searchPrefix: 'https://www.bing.com/search?q=' },
  { id: 'baidu', label: '百度', searchPrefix: 'https://www.baidu.com/s?wd=' },
  { id: 'google', label: 'Google', searchPrefix: 'https://www.google.com/search?q=' },
]

export interface NavFolder {
  id: string
  name: string
}

export interface NavShortcut {
  id: string
  /** 备注名；留空时外链用主机名、项目用项目名 */
  title: string
  /** 外链网址；项目快捷方式为空串 */
  url: string
  /** MonthDev 项目 id；空串表示普通外链 */
  projectId: string
  /** 所属文件夹 id；空串表示未分组（直接显示在页面上） */
  folderId: string
}

/** 新建/编辑快捷方式的入参 */
export interface NavShortcutInput {
  title: string
  url: string
  projectId: string
  folderId?: string
}

/** 导航页壁纸：仅导航页使用，不影响其它页面 */
export type NavWallpaperKind = 'builtin' | 'url' | 'file'

export interface NavWallpaper {
  /** 图片来源：builtin 内置默认壁纸 / url 外链 / file 本地图片（存在 IndexedDB，无损原图） */
  kind: NavWallpaperKind
  /** kind='url' 时的图片地址；内置壁纸与本地图片为空串 */
  url: string
  /** 遮罩强度 0~0.85：越大背景越淡、内容越清楚 */
  dim: number
  /** 模糊半径 0~20（px） */
  blur: number
}

interface NavPersist {
  engine: NavEngineId
  shortcuts: NavShortcut[]
  folders: NavFolder[]
  /** 全局展示顺序：文件夹与快捷方式的 id 列表（同层内的相对顺序就是页面顺序） */
  order: string[]
  wallpaper: NavWallpaper
}

const STORAGE_KEY = 'monthdev.nav.v1'

const MAX_FOLDER_NAME = 20

/** 首次打开（无本地记录）时预置的常用开发站点 */
const PRESET_SHORTCUTS: NavShortcut[] = [
  { id: 'preset-github', title: 'GitHub', url: 'https://github.com', projectId: '', folderId: '' },
  { id: 'preset-vue', title: 'Vue', url: 'https://cn.vuejs.org', projectId: '', folderId: '' },
  {
    id: 'preset-mdn',
    title: 'MDN',
    url: 'https://developer.mozilla.org/zh-CN/',
    projectId: '',
    folderId: '',
  },
]

function fallback(): NavPersist {
  return {
    engine: 'bing',
    shortcuts: PRESET_SHORTCUTS.map((item) => ({ ...item })),
    folders: [],
    order: PRESET_SHORTCUTS.map((item) => item.id),
    wallpaper: { ...DEFAULT_WALLPAPER },
  }
}

/** 内置默认壁纸：随前端一起发布的 4K 原图（public/wallpapers/default.jpg） */
export const BUILTIN_WALLPAPER_SRC = '/wallpapers/default.jpg'

const DEFAULT_WALLPAPER: NavWallpaper = { kind: 'builtin', url: '', dim: 0.35, blur: 0 }

/** 壁纸参数归一化：挡掉越界数值，避免旧数据或手改 localStorage 导致样式异常 */
function normalizeWallpaper(raw: unknown): NavWallpaper {
  const source = (raw ?? {}) as Partial<NavWallpaper> & { url?: unknown }
  const clamp = (value: unknown, max: number, fallbackValue: number) =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(0, value))
      : fallbackValue
  const url = asString(source.url).trim()
  const dim = clamp(source.dim, 0.85, DEFAULT_WALLPAPER.dim)
  const blur = clamp(source.blur, 20, DEFAULT_WALLPAPER.blur)

  // 旧版本把本地图片压缩成 data URL 存在 localStorage（既模糊又占空间），直接丢弃重新选图
  if (source.kind === 'file' || url.startsWith('data:')) {
    return { kind: 'file', url: '', dim, blur }
  }
  if (url) return { kind: 'url', url, dim, blur }
  // 没填地址的一律回落到内置默认壁纸（含旧数据里表示「未设置」的 kind='none'）
  return { ...DEFAULT_WALLPAPER, dim, blur }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function readPersisted(): NavPersist {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return fallback()
  }
  if (!raw) return fallback()

  try {
    const parsed = JSON.parse(raw) as Partial<NavPersist> | null
    if (!parsed) return fallback()

    const engine = NAV_ENGINES.some((item) => item.id === parsed.engine)
      ? (parsed.engine as NavEngineId)
      : 'bing'

    const folders = Array.isArray(parsed.folders)
      ? parsed.folders
          .filter((item): item is NavFolder => !!item && typeof item.id === 'string')
          .map((item) => ({ id: item.id, name: asString(item.name).trim() || '未命名' }))
      : []
    const folderIds = new Set(folders.map((item) => item.id))

    const shortcuts = Array.isArray(parsed.shortcuts)
      ? parsed.shortcuts
          .filter((item): item is NavShortcut => !!item && typeof item.id === 'string')
          .map((item) => {
            const folderId = asString(item.folderId)
            return {
              id: item.id,
              title: asString(item.title),
              url: asString(item.url),
              projectId: asString(item.projectId),
              // 旧版本数据没有 folderId；引用了已删文件夹的也退回未分组
              folderId: folderIds.has(folderId) ? folderId : '',
            }
          })
          .filter((item) => item.url || item.projectId)
      : []

    const rawOrder = Array.isArray(parsed.order)
      ? parsed.order.filter((item): item is string => typeof item === 'string')
      : []
    // 丢掉已不存在的 id，再把新出现的 id 追到末尾（旧数据没有 order 时也能自愈）
    const validIds = new Set([
      ...folders.map((item) => item.id),
      ...shortcuts.map((item) => item.id),
    ])
    const seen = new Set<string>()
    const order: string[] = []
    for (const id of [...rawOrder, ...folders.map((f) => f.id), ...shortcuts.map((s) => s.id)]) {
      if (!validIds.has(id) || seen.has(id)) continue
      seen.add(id)
      order.push(id)
    }

    return { engine, shortcuts, folders, order, wallpaper: normalizeWallpaper(parsed.wallpaper) }
  } catch {
    return fallback()
  }
}

function writePersisted(data: NavPersist): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    /* 隐私模式等场景写不进去就只在内存里生效 */
  }
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

/** 补全协议头；无法识别为网址时返回空串。 */
function normalizeUrl(raw: string): string {
  const text = raw.trim()
  if (!text) return ''
  if (/^https?:\/\//i.test(text)) return text
  if (/^javascript:/i.test(text)) return ''
  if (!/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(text) && !/^localhost(:\d+)?(\/.*)?$/i.test(text)) {
    return ''
  }
  return `${/^localhost/i.test(text) ? 'http' : 'https'}://${text}`
}

export const useNavStore = defineStore('nav', () => {
  const initial = readPersisted()
  const engine = ref<NavEngineId>(initial.engine)
  const shortcuts = ref<NavShortcut[]>(initial.shortcuts)
  const folders = ref<NavFolder[]>(initial.folders)
  const order = ref<string[]>(initial.order)
  const wallpaper = ref<NavWallpaper>(initial.wallpaper)
  /** 本地壁纸的运行时地址（object URL）：不写进 localStorage，每次进页从 IndexedDB 重新取 */
  const localSrc = ref('')

  function revokeLocalSrc(): void {
    if (!localSrc.value) return
    URL.revokeObjectURL(localSrc.value)
    localSrc.value = ''
  }

  /** 壁纸层实际要用的图片地址（内置壁纸、外链或本地图片的 object URL） */
  const wallpaperSrc = computed(() => {
    if (wallpaper.value.kind === 'file') return localSrc.value
    if (wallpaper.value.kind === 'url') return wallpaper.value.url
    return BUILTIN_WALLPAPER_SRC
  })

  /** 启动时恢复本地壁纸：IndexedDB 里存的是原始文件，无任何压缩 */
  async function restoreWallpaper(): Promise<void> {
    if (wallpaper.value.kind !== 'file' || localSrc.value) return
    const blob = await loadWallpaperImage()
    if (!blob) {
      // 图已不在（清了浏览器数据），把记录也收回，回到内置默认壁纸
      if (wallpaper.value.kind === 'file') {
        wallpaper.value = {
          ...DEFAULT_WALLPAPER,
          dim: wallpaper.value.dim,
          blur: wallpaper.value.blur,
        }
      }
      return
    }
    localSrc.value = URL.createObjectURL(blob)
  }

  function persist(): void {
    writePersisted({
      engine: engine.value,
      folders: folders.value.map((item) => ({ ...item })),
      shortcuts: shortcuts.value.map((item) => ({ ...item })),
      order: [...order.value],
      wallpaper: { ...wallpaper.value },
    })
  }

  // 初始化就尝试恢复本地壁纸（IndexedDB 是异步的，恢复完壁纸层会自动重绘）
  void restoreWallpaper()

  watch([engine, shortcuts, folders, order, wallpaper], persist, { deep: true })

  function remember(id: string): void {
    if (!order.value.includes(id)) order.value = [...order.value, id]
  }

  function forget(id: string): void {
    order.value = order.value.filter((item) => item !== id)
  }

  /** 按展示顺序排序（order 里没有的 id 往末尾排，保持原有相对顺序） */
  function sortByOrder<T extends { id: string }>(items: T[]): T[] {
    const index = new Map<string, number>()
    order.value.forEach((id, i) => index.set(id, i))
    return items
      .map((item, i) => ({ item, i }))
      .sort((a, b) => {
        const ai = index.get(a.item.id) ?? Number.MAX_SAFE_INTEGER
        const bi = index.get(b.item.id) ?? Number.MAX_SAFE_INTEGER
        return ai === bi ? a.i - b.i : ai - bi
      })
      .map((entry) => entry.item)
  }

  function setEngine(id: NavEngineId): void {
    engine.value = id
  }

  function buildSearchUrl(query: string, engineId: NavEngineId = engine.value): string {
    const target = NAV_ENGINES.find((item) => item.id === engineId) ?? NAV_ENGINES[0]
    return `${target.searchPrefix}${encodeURIComponent(query.trim())}`
  }

  /** 输入内容看起来像网址（无空格且能补全为 http(s) 地址） */
  function isUrlLike(text: string): boolean {
    const value = text.trim()
    if (!value || /\s/.test(value)) return false
    return normalizeUrl(value) !== ''
  }

  // ---------- 文件夹 ----------

  function folderById(id: string | null | undefined): NavFolder | undefined {
    return id ? folders.value.find((item) => item.id === id) : undefined
  }

  /** 快捷方式所在的文件夹；未分组或文件夹已删除时返回 undefined */
  function folderOf(shortcut: NavShortcut): NavFolder | undefined {
    return folderById(shortcut.folderId)
  }

  function shortcutsIn(folderId: string): NavShortcut[] {
    return sortByOrder(shortcuts.value.filter((item) => item.folderId === folderId))
  }

  /** 页面顶层直接显示的快捷方式（未分组的，按拖拽后的顺序） */
  function rootShortcuts(): NavShortcut[] {
    return sortByOrder(shortcuts.value.filter((item) => !folderById(item.folderId)))
  }

  /** 页面顶层显示的文件夹（按拖拽后的顺序） */
  function rootFolders(): NavFolder[] {
    return sortByOrder(folders.value)
  }

  function addFolder(rawName: string): NavFolder | null {
    const name = rawName.trim().slice(0, MAX_FOLDER_NAME)
    if (!name) return null
    // 同名文件夹不重复创建，直接复用已有的
    const existing = folders.value.find((item) => item.name === name)
    if (existing) return existing

    const folder: NavFolder = { id: createId('fd'), name }
    folders.value = [...folders.value, folder]
    remember(folder.id)
    return folder
  }

  function renameFolder(id: string, rawName: string): boolean {
    const name = rawName.trim().slice(0, MAX_FOLDER_NAME)
    if (!name) return false
    if (folders.value.some((item) => item.id !== id && item.name === name)) return false
    folders.value = folders.value.map((item) => (item.id === id ? { ...item, name } : item))
    return true
  }

  /** 删除文件夹；mode=keep 时其中的快捷方式退回未分组，mode=delete 时一并删除。 */
  function removeFolder(id: string, mode: 'keep' | 'delete' = 'keep'): void {
    folders.value = folders.value.filter((item) => item.id !== id)
    forget(id)
    if (mode === 'delete') {
      for (const item of shortcuts.value.filter((entry) => entry.folderId === id)) forget(item.id)
      shortcuts.value = shortcuts.value.filter((item) => item.folderId !== id)
      return
    }
    shortcuts.value = shortcuts.value.map((item) =>
      item.folderId === id ? { ...item, folderId: '' } : item,
    )
  }

  // ---------- 快捷方式 ----------

  function resolveFolderId(raw: string | undefined): string {
    const id = (raw ?? '').trim()
    return folderById(id) ? id : ''
  }

  function addShortcut(input: NavShortcutInput): NavShortcut {
    const shortcut: NavShortcut = {
      id: createId('sc'),
      title: input.title.trim(),
      url: input.projectId ? '' : input.url.trim(),
      projectId: input.projectId,
      folderId: resolveFolderId(input.folderId),
    }
    shortcuts.value = [...shortcuts.value, shortcut]
    remember(shortcut.id)
    return shortcut
  }

  function updateShortcut(id: string, input: NavShortcutInput): void {
    shortcuts.value = shortcuts.value.map((item) =>
      item.id === id
        ? {
            ...item,
            title: input.title.trim(),
            url: input.projectId ? '' : input.url.trim(),
            projectId: input.projectId,
            folderId:
              input.folderId === undefined ? item.folderId : resolveFolderId(input.folderId),
          }
        : item,
    )
  }

  function removeShortcut(id: string): void {
    shortcuts.value = shortcuts.value.filter((item) => item.id !== id)
    forget(id)
  }

  /** 把快捷方式移动到指定文件夹（folderId 为空串表示移出到未分组）。 */
  function moveShortcut(id: string, folderId: string): boolean {
    const target = resolveFolderId(folderId)
    const current = shortcuts.value.find((item) => item.id === id)
    if (!current || current.folderId === target) return false
    shortcuts.value = shortcuts.value.map((item) =>
      item.id === id ? { ...item, folderId: target } : item,
    )
    return true
  }

  /**
   * 拖拽排序：把 id 移动到 targetId 前面或后面。
   * after=true 表示插在 target 后面；顺序没变时返回 false（不触发无意义的更新）。
   */
  function relocate(id: string, targetId: string, after: boolean): boolean {
    if (!id || !targetId || id === targetId) return false
    const next = order.value.filter((item) => item !== id)
    const targetIndex = next.indexOf(targetId)
    if (targetIndex < 0) return false

    next.splice(after ? targetIndex + 1 : targetIndex, 0, id)
    if (next.length === order.value.length && next.every((v, i) => v === order.value[i])) {
      return false
    }
    order.value = next
    return true
  }

  /** 设置外链壁纸（传空串即恢复默认壁纸） */
  function setWallpaperUrl(url: string): void {
    const value = url.trim()
    if (!value) {
      resetWallpaper()
      return
    }
    revokeLocalSrc()
    wallpaper.value = {
      kind: 'url',
      url: value,
      dim: wallpaper.value.dim,
      blur: wallpaper.value.blur,
    }
    void clearWallpaperImage()
  }

  /** 用本地图片做壁纸：原图存进 IndexedDB，这里只生成运行时地址 */
  async function setWallpaperFile(file: File): Promise<void> {
    await saveWallpaperImage(file)
    revokeLocalSrc()
    localSrc.value = URL.createObjectURL(file)
    wallpaper.value = {
      kind: 'file',
      url: '',
      dim: wallpaper.value.dim,
      blur: wallpaper.value.blur,
    }
  }

  /** 调壁纸的遮罩与模糊 */
  function tuneWallpaper(dim: number, blur: number): void {
    wallpaper.value = {
      ...wallpaper.value,
      dim: Math.min(0.85, Math.max(0, dim)),
      blur: Math.min(20, Math.max(0, blur)),
    }
  }

  /** 恢复内置默认壁纸：清掉本地图片，遮罩与模糊也回到默认值 */
  function resetWallpaper(): void {
    revokeLocalSrc()
    wallpaper.value = { ...DEFAULT_WALLPAPER }
    void clearWallpaperImage()
  }

  function findProjectShortcut(projectId: string): NavShortcut | undefined {
    return shortcuts.value.find((item) => item.projectId === projectId)
  }

  /** 把项目钉成/取消快捷方式，返回操作后是否处于已钉状态。 */
  function toggleProjectShortcut(project: { id: string; name: string }): boolean {
    const existing = findProjectShortcut(project.id)
    if (existing) {
      removeShortcut(existing.id)
      return false
    }
    addShortcut({ title: project.name, url: '', projectId: project.id })
    return true
  }

  return {
    engine,
    shortcuts,
    folders,
    wallpaper,
    wallpaperSrc,
    restoreWallpaper,
    setEngine,
    buildSearchUrl,
    isUrlLike,
    normalizeUrl,
    folderById,
    folderOf,
    shortcutsIn,
    rootShortcuts,
    rootFolders,
    addFolder,
    renameFolder,
    removeFolder,
    addShortcut,
    updateShortcut,
    removeShortcut,
    moveShortcut,
    relocate,
    setWallpaperUrl,
    setWallpaperFile,
    tuneWallpaper,
    resetWallpaper,
    findProjectShortcut,
    toggleProjectShortcut,
  }
})
