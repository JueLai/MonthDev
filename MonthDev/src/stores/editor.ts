import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import * as docsApi from '../api/docs'
import { fetchDocsWorkspace } from '../api/docsWorkspace'
import type { DocRepo } from '../api/docs'
import * as filesApi from '../api/files'
import { getErrorMessage } from '../api/client'
import { DOC_ASSETS_DIR, DOC_DEFAULT_CATEGORIES, DOC_ROOT, normalizeDocName } from '../utils/docs'
import { isImageFile } from '../utils/language'
import { useToastStore } from './toast'
import type { FileNode, OpenTab } from '../types/editor'
import { CONTROL_PANEL_PATH } from '../types/editor'
import {
  baseName,
  collectDirectoryPaths,
  controlPanelTab,
  readDeleteSkipUntil,
  readDocsExpandedState,
  readExpandedState,
  readTabsState,
  rememberDeleteSkip,
  DOCS_EXPANDED_STATE_PREFIX,
  EXPANDED_STATE_PREFIX,
  TABS_STATE_PREFIX,
} from '../utils/editorPersistence'


export type EntryDialogMode = 'create-file' | 'create-directory' | 'rename'

/**
 * 文档来源：
 * - project：当前项目的文档（项目根 + 各仓库的 docs_root、项目文档库）；
 * - user：本地用户文档库（数据目录下的隐藏项目，整目录平铺）。
 *
 * 两份文档树里的路径都带前缀（`project:a.md` / `user:b.md`），
 * 这样才能同同名文档不会串内容；跟后端交互前再用 docApiTarget 拆回项目 + 真实路径。
 */
export type DocSource = 'project' | 'user'

const DOC_PREFIX: Record<DocSource, string> = {
  project: 'project:',
  user: 'user:',
}

function isDocKey(key: string): boolean {
  return key.startsWith(DOC_PREFIX.project) || key.startsWith(DOC_PREFIX.user)
}

export interface EntryDialogState {
  kind: 'code' | 'docs'
  mode: EntryDialogMode
  parent: string | null
  path: string
  name: string
}

export interface DeleteDialogState {
  /** 待删除的路径：单个删除时为该路径，多选删除时为筛选后的顶层路径 */
  paths: string[]
  /** 弹窗里展示的名称，单个时为节点名，多个时为「xxx 等 N 项」 */
  name: string
  dirty: boolean
}


export const useEditorStore = defineStore('editor', () => {
  const toast = useToastStore()
  const projectId = ref<string | null>(null)

  /** 文档树的两种来源：项目文档（当前项目）与用户文档（本地文档库） */
  const docSources = ref<Record<DocSource, DocRepo[]>>({ project: [], user: [] })
  /** 用户文档库的隐藏项目 id 与本地目录（/docs-workspace） */
  const userDocsProjectId = ref('')
  const userDocsPath = ref('')
  /** 文档树背景右键菜单的默认目标目录（空串则用项目文档默认根） */
  const docsMenuRoot = ref('')
  const tree = ref<FileNode[]>([])
  /** 项目文件变化计数：AI / 终端等外部来源写入后自增，控制面板等外部卡片据此刷新 */
  const treeRevision = ref(0)
  const expandedPaths = ref<Set<string>>(new Set())
  /** 正在按需加载子条目的目录（懒加载的目录展开后的一瞬间） */
  const treeDirLoading = ref<Set<string>>(new Set())
  /** 文档页自己的展开状态，与代码页的 expandedPaths 完全独立 */
  const docsExpandedPaths = ref<Set<string>>(new Set())
  const tabs = ref<OpenTab[]>([])
  const activePath = ref<string | null>(null)
  /**
   * 打开文件后要定位到的行（AI 的 open_file 用）：seq 递增保证同一文件再次定位也会触发；
   * 编辑器（MonacoEditor）消费后滚动到该行。
   */
  const revealTarget = ref<{ path: string; line: number; endLine: number | null; seq: number } | null>(
    null,
  )
  let revealSeq = 0
  const contents = ref<Record<string, string>>({})
  const savedContents = ref<Record<string, string>>({})
  /** 文件是否带 UTF-8 BOM，用于状态栏展示编码 */
  const boms = ref<Record<string, boolean>>({})
  const loadingFiles = ref<Set<string>>(new Set())
  // 文档页独立的打开状态，避免和代码编辑器共用 activePath 而互相切换
  const docsActivePath = ref<string | null>(null)
  const docsContents = ref<Record<string, string>>({})
  const docsSavedContents = ref<Record<string, string>>({})
  const docsLoadingFiles = ref<Set<string>>(new Set())
  const loadingTree = ref(false)
  const docsLoaded = ref(false)
  /** 旧 docs/ → md-docs/ 迁移进行中（禁用树上迁移按钮） */
  const docsMigrating = ref(false)
  const loadingDocs = ref(false)
  const clipboard = ref<{ path: string; mode: 'copy' | 'cut' } | null>(null)
  /** 文件树里多选的路径（Ctrl 点击切换、Shift 点击区间选择） */
  const selectedPaths = ref<Set<string>>(new Set())
  /** Shift 区间选择的起始路径 */
  const selectionAnchor = ref<string | null>(null)
  const treeMenu = ref<{ x: number; y: number; path: string | null } | null>(null)
  const diffPath = ref<string | null>(null)
  /** 自定义对比内容（如 AI 修改前后的文本）；为空时对比已保存与当前编辑器内容 */
  const diffCustom = ref<{ original: string; modified: string } | null>(null)
  const entryDialog = ref<EntryDialogState | null>(null)
  const entryBusy = ref(false)
  const deleteDialog = ref<DeleteDialogState | null>(null)
  const deleteBusy = ref(false)
  /** 还在上传中的文件数：拖入多个文件时逐个串行上传 */
  const uploading = ref(0)

  function docKeyOf(source: DocSource, path: string): string {
    return `${DOC_PREFIX[source]}${path.replace(/^\/+/, '')}`
  }

  function docSourceOf(key: string): DocSource {
    return key.startsWith(DOC_PREFIX.user) ? 'user' : 'project'
  }

  /** 去掉来源前缀；代码树路径、未带前缀的路径原样返回 */
  function docPathOf(key: string): string {
    if (key.startsWith(DOC_PREFIX.user)) return key.slice(DOC_PREFIX.user.length)
    if (key.startsWith(DOC_PREFIX.project)) return key.slice(DOC_PREFIX.project.length)
    return key
  }

  /** 文档 key 对应的后端目标：用户文档走隐藏项目，项目文档走当前项目 */
  function docApiTarget(key: string): { projectId: string; path: string } {
    const source = docSourceOf(key)
    return {
      projectId: (source === 'user' ? userDocsProjectId.value : projectId.value) ?? '',
      path: docPathOf(key),
    }
  }

  /** 文档所在的项目 id（图片 / 预览 / 上传等接口要用） */
  function docProjectIdOf(key: string): string {
    return docApiTarget(key).projectId
  }

  function prefixNodes(nodes: FileNode[], source: DocSource): FileNode[] {
    return nodes.map((node) => ({
      ...node,
      path: docKeyOf(source, node.path),
      children: node.children ? prefixNodes(node.children, source) : undefined,
    }))
  }

  function reposToNodes(repos: DocRepo[], source: DocSource): FileNode[] {
    return repos.flatMap((repo) =>
      repo.flat
        ? prefixNodes(repo.nodes, source)
        : [
            {
              name: repo.name,
              path: docKeyOf(source, repo.docs_root),
              type: 'directory' as const,
              kind: 'repo' as const,
              repoPath: repo.path,
              docsRoot: docKeyOf(source, repo.docs_root),
              library: repo.kind === 'library',
              missing: repo.missing,
              legacyRoot: repo.legacy_root ? docKeyOf(source, repo.legacy_root) : '',
              legacyMovable: repo.legacy_movable === true,
              children: prefixNodes(repo.nodes, source),
            },
          ],
    )
  }

  /** 项目文档块（带 project: 前缀） */
  const projectDocsTree = computed<FileNode[]>(() => reposToNodes(docSources.value.project, 'project'))
  /** 用户文档块（平铺，带 user: 前缀） */
  const userDocsTree = computed<FileNode[]>(() => reposToNodes(docSources.value.user, 'user'))
  /** 两块合并的文档树（@ 引用、节点查找用） */
  const docsTree = computed<FileNode[]>(() => [...projectDocsTree.value, ...userDocsTree.value])
  /** 提供给 Agent 的文档树：不带前缀、只含项目文档（四月现阶段只读得到项目文档） */
  const docsAgentTree = computed<FileNode[]>(() =>
    docSources.value.project.flatMap((repo) =>
      repo.flat
        ? repo.nodes
        : [
            {
              name: repo.name,
              path: repo.docs_root,
              type: 'directory' as const,
              kind: 'repo' as const,
              repoPath: repo.path,
              docsRoot: repo.docs_root,
              library: repo.kind === 'library',
              children: repo.nodes,
            },
          ],
    ),
  )

  const activeTab = computed(() => tabs.value.find((tab) => tab.path === activePath.value) ?? null)
  const activeContent = computed(() =>
    activePath.value ? (contents.value[activePath.value] ?? '') : '',
  )
  const activeHasBom = computed(() =>
    activePath.value ? Boolean(boms.value[activePath.value]) : false,
  )
  const activeFileLoading = computed(
    () => activePath.value !== null && loadingFiles.value.has(activePath.value),
  )
  const docsActiveContent = computed(() =>
    docsActivePath.value ? (docsContents.value[docsActivePath.value] ?? '') : '',
  )
  const docsActiveLoading = computed(
    () => docsActivePath.value !== null && docsLoadingFiles.value.has(docsActivePath.value),
  )
  const docsDirty = computed(() => {
    const path = docsActivePath.value
    if (!path) return false
    return (docsContents.value[path] ?? '') !== (docsSavedContents.value[path] ?? '')
  })
  /** 当前文件树里可见的节点顺序（深度优先，未展开的目录不含子节点），用于 Shift 区间选择 */
  const visibleTreePaths = computed<string[]>(() => {
    const list: string[] = []
    const walk = (nodes: FileNode[]) => {
      for (const node of nodes) {
        list.push(node.path)
        if (node.type === 'directory' && expandedPaths.value.has(node.path) && node.children) {
          walk(node.children)
        }
      }
    }
    walk(tree.value)
    return list
  })

  const diffNode = computed(() => (diffPath.value ? nodeAt(diffPath.value) : undefined))
  const diffOriginal = computed(() => {
    if (!diffPath.value) return ''
    if (diffCustom.value) return diffCustom.value.original
    return savedContents.value[diffPath.value] ?? ''
  })
  const diffModified = computed(() => {
    if (!diffPath.value) return ''
    if (diffCustom.value) return diffCustom.value.modified
    return contents.value[diffPath.value] ?? ''
  })

  function nodeAt(path: string, nodes: FileNode[] = tree.value): FileNode | undefined {
    for (const node of nodes) {
      if (node.path === path) return node
      if (node.children) {
        const match = nodeAt(path, node.children)
        if (match) return match
      }
    }
    return undefined
  }

  /** 文档树可能超出代码树节点上限，查找时回退到文档树。 */
  function resolveNode(path: string): FileNode | undefined {
    return nodeAt(path) ?? nodeAt(path, docsTree.value)
  }

  /**
   * 按相对路径后缀在文件树中查找文件（大小写不敏感）：
   * 对话正文里的路径可能只写文件名或省略了外层目录，这里补全成真实相对路径。
   */
  function resolveLoosePath(rawPath: string): FileNode | undefined {
    const normalized = rawPath.replace(/\\/g, '/').replace(/^\.?\//, '').trim()
    if (!normalized) return undefined
    const needle = normalized.toLowerCase()
    const collect = (nodes: FileNode[], out: FileNode[]): void => {
      for (const node of nodes) {
        if (node.type === 'file') {
          const lower = node.path.toLowerCase()
          if (lower === needle || lower.endsWith(`/${needle}`)) out.push(node)
        }
        if (node.children) collect(node.children, out)
      }
    }
    const matches: FileNode[] = []
    collect(tree.value, matches)
    if (matches.length === 0) collect(docsTree.value, matches)
    if (matches.length === 0) return undefined
    // 多个同名文件时优先路径最短（更靠近根目录）的一个
    matches.sort((left, right) => left.path.length - right.path.length)
    return matches[0]
  }

  /** 文档页优先用文档树节点，避免拿到代码树里没有仓库信息的同名目录。 */
  function resolveDocNode(path: string): FileNode | undefined {
    return nodeAt(path, docsTree.value) ?? nodeAt(path)
  }

  /** 文档归属的仓库（带来源）：先用带前缀的真实路径匹配，再回到对应的来源里找 */
  function docOwnerOf(
    key: string,
  ): { repo: DocRepo; path: string; source: DocSource } | undefined {
    const source = docSourceOf(key)
    const path = docPathOf(key)
    let match: DocRepo | undefined
    let score = -1
    for (const repo of docSources.value[source]) {
      const inDocs = path === repo.docs_root || path.startsWith(`${repo.docs_root}/`)
      const inRepo = !repo.path || path === repo.path || path.startsWith(`${repo.path}/`)
      if (!inDocs && !inRepo) continue
      const value = inDocs ? repo.docs_root.length + 1 : repo.path.length
      if (value > score) {
        score = value
        match = repo
      }
    }
    return match ? { repo: match, path, source } : undefined
  }

  /** 文档归属的仓库：优先按文档根目录匹配，仓库根的 README 这类文件再按仓库目录匹配。 */
  function docRepoOfPath(key: string): DocRepo | undefined {
    return docOwnerOf(key)?.repo
  }

  /** 文档在它的仓库内的相对路径，供面包屑展示；仓库根的 README 也能正确得到文件名。 */
  function docPathWithinRepo(key: string): string {
    const owner = docOwnerOf(key)
    if (!owner) return docPathOf(key)
    const path = owner.path
    const docsRoot = owner.repo.docs_root
    if (path === docsRoot || path.startsWith(`${docsRoot}/`)) {
      return path.slice(docsRoot.length).replace(/^\//, '')
    }
    const repoRoot = owner.repo.path ? `${owner.repo.path}/` : ''
    return path.startsWith(repoRoot) ? path.slice(repoRoot.length) : path
  }

  function isDocAssetsPath(key: string): boolean {
    const owner = docOwnerOf(key)
    return Boolean(owner && owner.path === `${owner.repo.docs_root}/${DOC_ASSETS_DIR}`)
  }

  /**
   * 文档根下默认创建的四个分类目录（设计 / 开发 / 接口 / 测试文档）：
   * 由 MonthDev 统一维护，不允许重命名或删除。
   */
  function isDefaultDocCategoryPath(key: string): boolean {
    const owner = docOwnerOf(key)
    if (!owner) return false
    const { docs_root: docsRoot } = owner.repo
    const prefix = docsRoot ? `${docsRoot}/` : ''
    if (!owner.path.startsWith(prefix)) return false
    return DOC_DEFAULT_CATEGORIES.includes(owner.path.slice(prefix.length))
  }

  /** 某个来源的「新建文档」默认目录（带前缀） */
  function docRootKey(source: DocSource): string {
    const repos = docSources.value[source]
    if (source === 'user') {
      return docKeyOf('user', repos[0]?.docs_root ?? '')
    }
    return docKeyOf('project', repos.find((repo) => repo.path === '')?.docs_root ?? DOC_ROOT)
  }

  const defaultDocsRoot = computed(() => docRootKey('project'))
  const userDocsRoot = computed(() => docRootKey('user'))
  const activeDocRepo = computed(() =>
    activePath.value ? docRepoOfPath(activePath.value) : undefined,
  )

  function fail(err: unknown) {
    toast.error(getErrorMessage(err))
  }

  function persistExpanded() {
    const id = projectId.value
    if (!id) return
    try {
      localStorage.setItem(
        `${EXPANDED_STATE_PREFIX}${id}`,
        JSON.stringify([...expandedPaths.value]),
      )
      localStorage.setItem(
        `${DOCS_EXPANDED_STATE_PREFIX}${id}`,
        JSON.stringify([...docsExpandedPaths.value]),
      )
    } catch {
      // 本地存储不可用时仅保留内存状态
    }
  }

  /** 持久化当前项目的标签页顺序与激活项，刷新后可恢复 */
  function persistTabs() {
    const id = projectId.value
    if (!id) return
    try {
      localStorage.setItem(
        `${TABS_STATE_PREFIX}${id}`,
        JSON.stringify({
          tabs: tabs.value
            .filter((tab) => !tab.fixed)
            .map((tab) => ({ path: tab.path, name: tab.name })),
          activePath: activePath.value,
        }),
      )
    } catch {
      // 本地存储不可用时仅保留内存状态
    }
  }

  /** 恢复上次的标签页与激活项，不主动裁剪；只有用户手动关闭或文件被删除才会移除 */
  function restoreTabs(id: string): boolean {
    const saved = readTabsState(id)
    if (!saved) return false
    const seen = new Set<string>()
    const restored: OpenTab[] = [controlPanelTab()]
    for (const item of saved.tabs) {
      if (seen.has(item.path)) continue
      seen.add(item.path)
      restored.push({ path: item.path, name: item.name, dirty: false })
    }
    tabs.value = restored
    const savedActive = saved.activePath
    if (savedActive === CONTROL_PANEL_PATH) {
      activePath.value = CONTROL_PANEL_PATH
    } else if (savedActive && seen.has(savedActive)) {
      activePath.value = savedActive
    } else {
      activePath.value = CONTROL_PANEL_PATH
    }
    return restored.length > 1
  }

  let treeWatchToken = 0
  let treeWatchProject = ''
  /** 目录变化轮询的版本游标：每次取增量后推进，后端重启或落后太多时归零 */
  let treeWatchVersion = 0
  let treeWatchTimer: ReturnType<typeof setTimeout> | null = null
  let treeRefreshTimer: ReturnType<typeof setTimeout> | null = null
  let contentReloadTimer: ReturnType<typeof setTimeout> | null = null
  const pendingContentPaths = new Set<string>()
  /** 轮询间隔：目录变化不需要秒级实时，但要让 AI 写入后的树和内容及时跟上 */
  const TREE_POLL_INTERVAL = 2000

  /** 合并连续变化，避免 AI 批量写入时反复重建文件树。 */
  function scheduleTreeRefresh() {
    if (treeRefreshTimer) return
    treeRefreshTimer = setTimeout(() => {
      treeRefreshTimer = null
      void refreshTree()
    }, 300)
  }

  /** 合并连续的内容变化，避免一次写入触发多次文件读取。 */
  function scheduleContentReload(paths: string[]) {
    for (const item of paths) pendingContentPaths.add(item.replace(/\\/g, '/'))
    if (contentReloadTimer) return
    contentReloadTimer = setTimeout(() => {
      contentReloadTimer = null
      const batch = [...pendingContentPaths]
      pendingContentPaths.clear()
      void syncChangedFiles(batch)
    }, 200)
  }

  /** 磁盘内容变化后重载已打开的文档/标签内容；有未保存编辑时保留本地改动。 */
  async function syncChangedFiles(paths: string[]) {
    if (!projectId.value || !paths.length) return
    await Promise.all([...new Set(paths)].map((path) => reloadFileContent(path)))
  }

  async function reloadFileContent(path: string) {
    if (!projectId.value) return

    const docLoaded = docsContents.value[path] !== undefined
    const codeLoaded = contents.value[path] !== undefined
    if (!docLoaded && !codeLoaded) return

    const docDirty = docLoaded && docsContents.value[path] !== docsSavedContents.value[path]
    const codeTab = tabs.value.find((tab) => tab.path === path)
    const codeDirty = codeLoaded && (codeTab?.dirty ?? false)
    const needDoc = docLoaded && !docDirty
    const needCode = codeLoaded && !codeDirty
    if (!needDoc && !needCode) return

    try {
      const target = docApiTarget(path)
      const file = await filesApi.readFile(target.projectId, target.path)
      if (needDoc) {
        docsContents.value[path] = file.content
        docsSavedContents.value[path] = file.content
        boms.value[path] = file.has_bom
      }
      if (needCode) {
        contents.value[path] = file.content
        savedContents.value[path] = file.content
        boms.value[path] = file.has_bom
        if (codeTab) codeTab.dirty = false
      }
    } catch {
      // 文件可能刚被删除，交由结构变化事件处理
    }
  }

  function stopTreeWatch() {
    treeWatchToken += 1
    treeWatchProject = ''
    treeWatchVersion = 0
    if (treeWatchTimer) {
      clearTimeout(treeWatchTimer)
      treeWatchTimer = null
    }
    if (treeRefreshTimer) {
      clearTimeout(treeRefreshTimer)
      treeRefreshTimer = null
    }
    if (contentReloadTimer) {
      clearTimeout(contentReloadTimer)
      contentReloadTimer = null
    }
    pendingContentPaths.clear()
  }

  /** 重新对齐一次本地内容：整树刷新 + 重读已打开的文档与标签 */
  function resyncTree() {
    scheduleTreeRefresh()
    scheduleContentReload([
      ...Object.keys(docsContents.value),
      ...tabs.value.map((tab) => tab.path),
    ])
  }

  /**
   * 轮询目录变化，AI 或终端等创建文件后自动刷新文件树。
   * 用短请求轮询而不是 SSE：每个页签一条永久 SSE 会占满浏览器的 6 条连接额度，
   * 多开页签时刷新页面就要排队等到超时。页面不可见时暂停，重新可见后整树对齐一次。
   */
  function startTreeWatch(id: string) {
    if (!id || treeWatchProject === id) return
    stopTreeWatch()
    treeWatchProject = id
    treeWatchVersion = 0
    const token = treeWatchToken

    const tick = async () => {
      if (token !== treeWatchToken) return
      // 后台标签页不轮询，回来时先把游标归零做一次整树刷新
      if (document.hidden) {
        treeWatchVersion = 0
        treeWatchTimer = setTimeout(() => void tick(), TREE_POLL_INTERVAL)
        return
      }
      try {
        const result = await filesApi.pollTreeChanges(id, treeWatchVersion)
        if (token !== treeWatchToken) return
        treeWatchVersion = result.version
        if (result.reset) {
          resyncTree()
        } else {
          for (const change of result.changes) {
            if (change.paths.length) {
              treeRevision.value += 1
              scheduleContentReload(change.paths)
            }
            if (change.structure) scheduleTreeRefresh()
          }
        }
      } catch {
        // 请求失败或后端重启：游标归零，下一轮整树对齐
        if (token === treeWatchToken) treeWatchVersion = 0
      }
      if (token !== treeWatchToken) return
      treeWatchTimer = setTimeout(() => void tick(), TREE_POLL_INTERVAL)
    }

    void tick()
  }

  function resetEditor() {
    stopTreeWatch()
    tree.value = []
    expandedPaths.value = new Set()
    docsExpandedPaths.value = new Set()
    tabs.value = []
    activePath.value = null
    contents.value = {}
    savedContents.value = {}
    boms.value = {}
    loadingFiles.value = new Set()
    docsActivePath.value = null
    docsContents.value = {}
    docsSavedContents.value = {}
    docsLoadingFiles.value = new Set()
    clipboard.value = null
    selectedPaths.value = new Set()
    selectionAnchor.value = null
    treeMenu.value = null
    diffPath.value = null
    entryDialog.value = null
    entryBusy.value = false
    deleteDialog.value = null
    deleteBusy.value = false
    docSources.value = { project: [], user: [] }
    docsLoaded.value = false
    loadingDocs.value = false
  }

  async function loadProject(id: string) {
    if (!id) return
    if (projectId.value === id && tree.value.length) {
      startTreeWatch(id)
      return
    }

    projectId.value = id
    resetEditor()
    tabs.value = [controlPanelTab()]
    activePath.value = CONTROL_PANEL_PATH
    restoreTabs(id)
    loadingTree.value = true

    try {
      tree.value = await filesApi.fetchTree(id)
      startTreeWatch(id)
      const directories = collectDirectoryPaths(tree.value)
      const saved = new Set(readExpandedState(id))
      const restored = [...saved].filter((path) => directories.has(path))
      // 持久化的展开状态里可能有被节点预算截断的目录：逐层补拉它们的子条目
      await loadExpandedLazyDirs(restored)
      expandedPaths.value = new Set(restored)
    } catch (err) {
      fail(err)
    } finally {
      loadingTree.value = false
    }

    // 恢复刷新前的激活文件内容；标签页已在树加载前还原
    const target = activePath.value
    if (target && target !== CONTROL_PANEL_PATH) {
      await openFile(target)
    }
  }

  async function refreshTree() {
    if (!projectId.value) return

    try {
      const previouslyExpanded = [...expandedPaths.value]
      tree.value = await filesApi.fetchTree(projectId.value)
      treeRevision.value += 1
      await loadExpandedLazyDirs(previouslyExpanded)
      expandedPaths.value = new Set(
        previouslyExpanded.filter((path) => nodeAt(path)?.type === 'directory'),
      )
      selectedPaths.value = new Set([...selectedPaths.value].filter((path) => Boolean(nodeAt(path))))
      if (selectionAnchor.value && !nodeAt(selectionAnchor.value)) selectionAnchor.value = null
      persistExpanded()
    } catch (err) {
      fail(err)
    }
    await refreshDocs()
  }

  /** 文档树刷新：两块都拉（用户文档库不可用时只有项目文档） */
  async function fetchDocSources(id: string): Promise<Record<DocSource, DocRepo[]>> {
    const userId = await ensureUserDocsProject()
    const empty: DocRepo[] = []
    const [projectTree, userTree] = await Promise.all([
      docsApi.fetchDocsTree(id),
      userId
        ? docsApi.fetchDocsTree(userId).catch(() => ({ repos: empty }))
        : Promise.resolve({ repos: empty }),
    ])
    return { project: projectTree.repos, user: userTree.repos }
  }

  /** 解析用户文档库（隐藏项目）的 id；拉不到时返回空串，只展示项目文档 */
  async function ensureUserDocsProject(): Promise<string> {
    if (userDocsProjectId.value) return userDocsProjectId.value
    try {
      const info = await fetchDocsWorkspace()
      userDocsProjectId.value = info.project_id
      userDocsPath.value = info.path
    } catch {
      // 文档库不可用时只展示项目文档
    }
    return userDocsProjectId.value
  }

  async function loadDocs(id: string) {
    if (!id) return

    loadingDocs.value = true
    try {
      const sources = await fetchDocSources(id)
      applyDocSources(sources)
      docsLoaded.value = true

      // 首次进入默认展开各文档库与其一级目录；之后按用户自己的展开状态恢复
      const fallback: string[] = []
      for (const source of ['project', 'user'] as DocSource[]) {
        for (const repo of sources[source]) {
          fallback.push(docKeyOf(source, repo.docs_root))
          for (const node of repo.nodes) {
            if (node.type === 'directory' && node.name !== DOC_ASSETS_DIR) {
              fallback.push(docKeyOf(source, node.path))
            }
          }
        }
      }
      const dirs = collectDirectoryPaths(docsTree.value)
      const saved = readDocsExpandedState(id)
      const restored = saved === null ? [] : saved.filter((path) => dirs.has(path))
      // 首次进入，或旧的展开记录（路径还没带来源前缀）全对不上时，用默认展开
      const next = saved === null || (saved.length > 0 && restored.length === 0) ? fallback : restored
      docsExpandedPaths.value = new Set(next)
      persistExpanded()
    } catch (err) {
      fail(err)
    } finally {
      loadingDocs.value = false
    }
  }

  function applyDocSources(sources: Record<DocSource, DocRepo[]>) {
    docSources.value = sources
    docsLoaded.value = true
  }

  async function refreshDocs(force = false) {
    if (!projectId.value) return
    if (!docsLoaded.value && !force) return

    try {
      applyDocSources(await fetchDocSources(projectId.value))
    } catch (err) {
      fail(err)
    }
  }

  async function initDocsStructure(repo: string) {
    if (!projectId.value) return false

    try {
      const result = await docsApi.initDocs(projectId.value, repo)
      await refreshDocs(true)
      if (result.created.length) toast.success(`已创建 ${result.created.length} 个目录`)
      else toast.info('文档结构已存在')
      return true
    } catch (err) {
      fail(err)
      return false
    }
  }

  async function migrateDocsRepo(repo: string) {
    if (!projectId.value || docsMigrating.value) return false
    docsMigrating.value = true

    try {
      const result = await docsApi.migrateDocs(projectId.value, repo)
      await refreshDocs(true)
      toast.success(`已迁移 ${result.from}/ → ${result.to}/`)
      return true
    } catch (err) {
      fail(err)
      return false
    } finally {
      docsMigrating.value = false
    }
  }

  async function createDocLibrary(name: string) {
    if (!projectId.value) return false

    try {
      const result = await docsApi.createDocLibrary(projectId.value, name)
      await refreshDocs(true)
      docsExpandedPaths.value = new Set([...docsExpandedPaths.value, result.docs_root])
      persistExpanded()
      toast.success('已创建项目文档库')
      return true
    } catch (err) {
      fail(err)
      return false
    }
  }

  async function openFile(rawPath: string, options: { line?: number; endLine?: number } = {}) {
    /** 定位行：先把目标记下来，内容就绪后编辑器按它滚动 */
    const markReveal = (path: string): void => {
      const line = Math.floor(options.line ?? 0)
      if (line < 1) return
      const endLine = Math.floor(options.endLine ?? 0)
      revealTarget.value = {
        path,
        line,
        endLine: endLine > line ? endLine : null,
        seq: (revealSeq += 1),
      }
    }

    if (rawPath === CONTROL_PANEL_PATH) {
      activePath.value = rawPath
      diffPath.value = null
      return
    }
    if (!projectId.value) return

    // 对话里只写文件名或部分路径时，按后缀在文件树中定位真实文件
    const node = resolveNode(rawPath) ?? resolveLoosePath(rawPath)
    if (node && node.type !== 'file') return
    const path = node?.path ?? rawPath

    if (!tabs.value.some((tab) => tab.path === path)) {
      tabs.value.push({ path, name: node?.name ?? baseName(path), dirty: false })
    }
    activePath.value = path
    diffPath.value = null
    persistTabs()

    if (contents.value[path] !== undefined) {
      markReveal(path)
      return
    }

    // 图片等二进制文件不读文本内容，由预览区直接渲染
    if (isImageFile(path)) {
      contents.value[path] = ''
      savedContents.value[path] = ''
      markReveal(path)
      return
    }

    loadingFiles.value = new Set([...loadingFiles.value, path])
    try {
      const file = await filesApi.readFile(projectId.value, path)
      contents.value[path] = file.content
      savedContents.value[path] = file.content
      boms.value[path] = file.has_bom
      markReveal(path)
    } catch (err) {
      fail(err)
      closeTab(path)
    } finally {
      loadingFiles.value = new Set([...loadingFiles.value].filter((item) => item !== path))
    }
  }

  /** 切回固定的控制面板标签；标签缺失时补到最左侧。 */
  function openControlPanel() {
    if (!tabs.value.some((tab) => tab.fixed)) {
      tabs.value = [controlPanelTab(), ...tabs.value]
    }
    activePath.value = CONTROL_PANEL_PATH
    diffPath.value = null
    persistTabs()
  }

  /**
   * 标签关掉之后丢弃文本缓存：contents / savedContents 各自整份存了文件全文，
   * 不清理的话开过的文件会一直留在内存里（再次打开时从磁盘重新读）。
   * 未保存的改动随标签一起丢弃；boms 与文档页共用，文档页还在用就留着。
   */
  function releaseContents(paths: string[]) {
    for (const path of paths) {
      if (contents.value[path] === undefined) continue
      delete contents.value[path]
      delete savedContents.value[path]
      if (docsContents.value[path] === undefined) delete boms.value[path]
    }
  }

  function closeTab(path: string) {
    const index = tabs.value.findIndex((tab) => tab.path === path)
    if (index === -1) return
    if (tabs.value[index]?.fixed) return

    tabs.value.splice(index, 1)
    releaseContents([path])
    if (activePath.value === path) {
      const next = tabs.value[index] ?? tabs.value[index - 1]
      activePath.value = next?.path ?? null
    }
    if (diffPath.value === path) diffPath.value = null
    persistTabs()
  }

  function closeOthers(path: string) {
    const closing = tabs.value.filter((tab) => !tab.fixed && tab.path !== path)
    tabs.value = tabs.value.filter((tab) => tab.fixed || tab.path === path)
    releaseContents(closing.map((tab) => tab.path))
    activePath.value = path
    if (diffPath.value !== path) diffPath.value = null
    persistTabs()
  }

  function closeTabsToRight(path: string) {
    const index = tabs.value.findIndex((tab) => tab.path === path)
    if (index === -1) return

    const closing = tabs.value.filter((tab, itemIndex) => !tab.fixed && itemIndex > index)
    tabs.value = tabs.value.filter((tab, itemIndex) => tab.fixed || itemIndex <= index)
    releaseContents(closing.map((tab) => tab.path))
    if (!tabs.value.some((tab) => tab.path === activePath.value)) activePath.value = path
    if (!tabs.value.some((tab) => tab.path === diffPath.value)) diffPath.value = null
    persistTabs()
  }

  function closeSavedTabs() {
    const closing = tabs.value.filter((tab) => !tab.fixed && !tab.dirty)
    tabs.value = tabs.value.filter((tab) => tab.fixed || tab.dirty)
    releaseContents(closing.map((tab) => tab.path))
    if (!tabs.value.some((tab) => tab.path === activePath.value)) {
      activePath.value =
        tabs.value.find((tab) => tab.fixed)?.path ?? tabs.value.at(-1)?.path ?? null
    }
    if (!tabs.value.some((tab) => tab.path === diffPath.value)) diffPath.value = null
    persistTabs()
  }

  function updateContent(path: string, value: string) {
    contents.value[path] = value
    const tab = tabs.value.find((item) => item.path === path)
    if (tab) tab.dirty = value !== savedContents.value[path]
  }

  async function saveFile(path: string | null = activePath.value) {
    if (!path || !projectId.value) return false

    try {
      await filesApi.writeFile(projectId.value, path, contents.value[path] ?? '')
      savedContents.value[path] = contents.value[path] ?? ''
      const tab = tabs.value.find((item) => item.path === path)
      if (tab) tab.dirty = false
      return true
    } catch (err) {
      fail(err)
      return false
    }
  }

  async function openDocFile(path: string) {
    if (!projectId.value) return

    const node = resolveDocNode(path)
    if (node && node.type !== 'file') return

    docsActivePath.value = path

    if (docsContents.value[path] !== undefined) {
      // 已有缓存：非脏文档重读一次，避免显示磁盘上已被外部（如 Agent）改写的旧内容
      if (docsContents.value[path] === docsSavedContents.value[path]) {
        await reloadFileContent(path)
      }
      return
    }

    docsLoadingFiles.value = new Set([...docsLoadingFiles.value, path])
    try {
      const target = docApiTarget(path)
      const file = await filesApi.readFile(target.projectId, target.path)
      docsContents.value[path] = file.content
      docsSavedContents.value[path] = file.content
      boms.value[path] = file.has_bom
    } catch (err) {
      fail(err)
      if (docsActivePath.value === path) docsActivePath.value = null
    } finally {
      docsLoadingFiles.value = new Set(
        [...docsLoadingFiles.value].filter((item) => item !== path),
      )
    }
  }

  function updateDocContent(path: string, value: string) {
    docsContents.value[path] = value
  }

  async function saveDocFile(path: string | null = docsActivePath.value) {
    if (!path || !projectId.value) return false

    try {
      const target = docApiTarget(path)
      await filesApi.writeFile(target.projectId, target.path, docsContents.value[path] ?? '')
      docsSavedContents.value[path] = docsContents.value[path] ?? ''
      return true
    } catch (err) {
      fail(err)
      return false
    }
  }

  async function createNode(
    parent: string | null,
    type: 'file' | 'directory',
    name: string,
    openIn: 'code' | 'docs' = 'code',
    sourceHint?: DocSource,
  ): Promise<string | null> {
    if (!projectId.value) return null

    const source: DocSource = parent ? docSourceOf(parent) : (sourceHint ?? 'project')
    const target = parent
      ? docApiTarget(parent)
      : { projectId: (source === 'user' ? userDocsProjectId.value : projectId.value) ?? '', path: '' }

    try {
      const entry = await filesApi.createEntry(target.projectId, target.path, name, type)
      if (parent) {
        // 在文档页新建时只展开文档树，避免代码树被动展开
        const expanded = openIn === 'docs' ? docsExpandedPaths : expandedPaths
        expanded.value = new Set([...expanded.value, parent])
        persistExpanded()
      }
      await refreshTree()
      const key = openIn === 'docs' || isDocKey(parent ?? '') ? docKeyOf(source, entry.path) : entry.path
      if (type === 'file') {
        if (openIn === 'docs') await openDocFile(key)
        else await openFile(entry.path)
      }
      return key
    } catch (err) {
      fail(err)
      return null
    }
  }

  async function ensureDocsRoot(docsRootKey: string): Promise<boolean> {
    const source = docSourceOf(docsRootKey)
    const path = docPathOf(docsRootKey)
    // 空路径表示整个目录就是文档根（用户文档库），无需创建
    if (!path) return true
    const index = path.lastIndexOf('/')
    const parent = index === -1 ? null : docKeyOf(source, path.slice(0, index))
    const name = index === -1 ? path : path.slice(index + 1)
    const created = await createNode(parent, 'directory', name, 'code', source)
    return Boolean(created)
  }

  /** 文档页创建：文件强制 .md/.txt，文件夹不限；不指定父级时落在根仓库文档根。 */
  async function createDocNode(
    parent: string | null,
    type: 'file' | 'directory',
    rawName: string,
  ): Promise<string | null> {
    const target = parent ?? defaultDocsRoot.value
    const repo = docRepoOfPath(target)
    if (repo && !repo.exists) {
      const created = await ensureDocsRoot(docKeyOf(docSourceOf(target), repo.docs_root))
      if (!created) return null
    }

    if (type === 'directory') return createNode(target, type, rawName.trim(), 'docs')

    const name = normalizeDocName(rawName)
    if (!name) {
      toast.error('只允许创建 .md 或 .txt 文档')
      return null
    }
    return createNode(target, type, name, 'docs')
  }

  function remapRecord<T>(record: Record<string, T>, remap: (path: string) => string) {
    const next: Record<string, T> = {}
    Object.entries(record).forEach(([path, value]) => {
      next[remap(path)] = value
    })
    return next
  }

  function applyRename(oldPath: string, newPath: string) {
    const remap = (path: string) =>
      path === oldPath || path.startsWith(`${oldPath}/`)
        ? newPath + path.slice(oldPath.length)
        : path

    contents.value = remapRecord(contents.value, remap)
    savedContents.value = remapRecord(savedContents.value, remap)
    boms.value = remapRecord(boms.value, remap)
    docsContents.value = remapRecord(docsContents.value, remap)
    docsSavedContents.value = remapRecord(docsSavedContents.value, remap)
    tabs.value = tabs.value.map((tab) => {
      const path = remap(tab.path)
      return path === tab.path ? tab : { ...tab, path, name: baseName(path) }
    })
    if (activePath.value) activePath.value = remap(activePath.value)
    if (docsActivePath.value) docsActivePath.value = remap(docsActivePath.value)
    if (diffPath.value) diffPath.value = remap(diffPath.value)
    expandedPaths.value = new Set([...expandedPaths.value].map(remap))
    docsExpandedPaths.value = new Set([...docsExpandedPaths.value].map(remap))
    persistTabs()
  }

  async function renameNode(path: string, name: string) {
    if (!projectId.value) return false
    if (isDefaultDocCategoryPath(path)) {
      toast.error('默认分类目录不允许重命名')
      return false
    }

    try {
      const target = docApiTarget(path)
      const result = await filesApi.renameEntry(target.projectId, target.path, name)
      const nextKey = isDocKey(path) ? docKeyOf(docSourceOf(path), result.path) : result.path
      applyRename(path, nextKey)
      await refreshTree()
      return true
    } catch (err) {
      fail(err)
      return false
    }
  }

  async function renameDocNode(path: string, rawName: string): Promise<boolean> {
    const node = resolveNode(path)
    if (!node) return false

    if (node.type === 'directory') return renameNode(path, rawName.trim())

    const name = normalizeDocName(rawName)
    if (!name) {
      toast.error('只允许重命名为 .md 或 .txt 文档')
      return false
    }
    return renameNode(path, name)
  }

  /** 删除多个路径（含各自子节点），单次刷新文件树 */
  async function deletePaths(targets: string[]) {
    if (!projectId.value) return false
    if (targets.some((path) => isDefaultDocCategoryPath(path))) {
      toast.error('默认分类目录不允许删除')
      return false
    }

    const existing = targets.filter((path) => Boolean(resolveNode(path)))
    if (!existing.length) return false

    const paths: string[] = []
    const collect = (item: FileNode) => {
      paths.push(item.path)
      item.children?.forEach(collect)
    }
    for (const path of existing) {
      const node = resolveNode(path)
      if (node) collect(node)
    }
    const removed = new Set(paths)

    try {
      for (const path of existing) {
        const target = docApiTarget(path)
        await filesApi.deleteEntry(target.projectId, target.path)
      }
      tabs.value = tabs.value.filter((tab) => !removed.has(tab.path))
      releaseContents(paths)
      paths.forEach((item) => {
        delete boms.value[item]
        delete docsContents.value[item]
        delete docsSavedContents.value[item]
      })
      if (activePath.value && removed.has(activePath.value)) {
        activePath.value = tabs.value.at(-1)?.path ?? null
      }
      if (docsActivePath.value && removed.has(docsActivePath.value)) {
        docsActivePath.value = null
      }
      if (diffPath.value && removed.has(diffPath.value)) diffPath.value = null
      expandedPaths.value = new Set(
        [...expandedPaths.value].filter((item) => !removed.has(item)),
      )
      docsExpandedPaths.value = new Set(
        [...docsExpandedPaths.value].filter((item) => !removed.has(item)),
      )
      selectedPaths.value = new Set(
        [...selectedPaths.value].filter((item) => !removed.has(item)),
      )
      if (selectionAnchor.value && removed.has(selectionAnchor.value)) {
        selectionAnchor.value = null
      }
      persistTabs()
      await refreshTree()
      return true
    } catch (err) {
      fail(err)
      return false
    }
  }

  async function deleteNode(path: string) {
    return deletePaths([path])
  }

  function openCreateDialog(
    parent: string | null,
    type: 'file' | 'directory',
    kind: 'code' | 'docs' = 'code',
  ) {
    entryDialog.value = {
      kind,
      mode: type === 'file' ? 'create-file' : 'create-directory',
      parent,
      path: '',
      name: kind === 'docs' && type === 'file' ? '未命名.md' : '',
    }

    if (parent) {
      const target = kind === 'docs' ? docsExpandedPaths : expandedPaths
      if (!target.value.has(parent)) {
        target.value = new Set([...target.value, parent])
        persistExpanded()
      }
    }
  }

  function openRenameDialog(path: string, kind: 'code' | 'docs' = 'code') {
    if (isDefaultDocCategoryPath(path)) {
      toast.error('默认分类目录不允许重命名')
      return
    }
    const node = resolveNode(path)
    if (!node) return
    entryDialog.value = {
      kind,
      mode: 'rename',
      parent: null,
      path,
      name: node.name,
    }
  }

  function closeEntryDialog() {
    if (entryBusy.value) return
    entryDialog.value = null
  }

  async function submitEntryDialog(rawName: string) {
    const dialog = entryDialog.value
    const name = rawName.trim()
    if (!dialog || !name) return

    entryBusy.value = true
    try {
      let ok = false
      if (dialog.mode === 'rename') {
        ok =
          dialog.kind === 'docs'
            ? await renameDocNode(dialog.path, name)
            : await renameNode(dialog.path, name)
      } else {
        const type = dialog.mode === 'create-file' ? 'file' : 'directory'
        const created =
          dialog.kind === 'docs'
            ? await createDocNode(dialog.parent, type, name)
            : await createNode(dialog.parent, type, name)
        ok = created !== null
      }
      if (ok) entryDialog.value = null
    } finally {
      entryBusy.value = false
    }
  }

  function requestDelete(path: string) {
    requestDeletePaths([path])
  }

  /** 请求删除多个路径：自动去掉被其它选中目录包含的子路径 */
  function requestDeletePaths(input: string[]) {
    const targets: FileNode[] = []
    let blocked = false
    for (const path of [...input].sort()) {
      const node = resolveNode(path)
      if (!node) continue
      // 默认分类目录（设计 / 开发 / 接口 / 测试文档）不允许删除
      if (isDefaultDocCategoryPath(path)) {
        blocked = true
        continue
      }
      if (targets.some((item) => path === item.path || path.startsWith(`${item.path}/`))) {
        continue
      }
      targets.push(node)
    }
    if (blocked) toast.error('默认分类目录不允许删除')
    if (!targets.length) return

    const paths = targets.map((item) => item.path)
    if (Date.now() < readDeleteSkipUntil()) {
      void deletePaths(paths)
      return
    }

    const inTargets = (path: string) =>
      paths.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
    const dirty =
      tabs.value.some((tab) => tab.dirty && inTargets(tab.path)) ||
      Object.entries(docsContents.value).some(
        ([item, value]) =>
          inTargets(item) && value !== (docsSavedContents.value[item] ?? ''),
      )
    const name =
      targets.length === 1 ? targets[0].name : `${targets[0].name} 等 ${targets.length} 项`
    deleteDialog.value = { paths, name, dirty }
  }

  function closeDeleteDialog() {
    if (deleteBusy.value) return
    deleteDialog.value = null
  }

  async function confirmDelete(skip: boolean) {
    const target = deleteDialog.value
    if (!target) return

    deleteBusy.value = true
    try {
      if (skip) rememberDeleteSkip()
      const ok = await deletePaths(target.paths)
      if (ok) deleteDialog.value = null
    } finally {
      deleteBusy.value = false
    }
  }

  function copyNode(path: string, mode: 'copy' | 'cut') {
    if (!resolveNode(path)) return
    // 剪切 + 粘贴等于把目录搬走，默认分类目录不允许
    if (mode === 'cut' && isDefaultDocCategoryPath(path)) {
      toast.error('默认分类目录不允许移动')
      return
    }
    clipboard.value = { path, mode }
    toast.success(mode === 'copy' ? '已复制' : '已剪切')
  }

  async function pasteNode(target: string | null, docsMode = false) {
    if (!projectId.value || !clipboard.value) return false

    const { path, mode } = clipboard.value
    if (mode === 'cut' && isDefaultDocCategoryPath(path)) {
      toast.error('默认分类目录不允许移动')
      clipboard.value = null
      return false
    }
    const apiMode = mode === 'cut' ? 'move' : 'copy'

    try {
      const from = docApiTarget(path)
      const to = target ? docApiTarget(target) : { projectId: from.projectId, path: '' }
      const result = await filesApi.transferEntry(from.projectId, from.path, to.path, apiMode)
      if (mode === 'cut') {
        const nextKey = isDocKey(path) ? docKeyOf(docSourceOf(path), result.path) : result.path
        applyRename(path, nextKey)
        clipboard.value = null
      }
      if (target) {
        const expandedSet = docsMode ? docsExpandedPaths : expandedPaths
        expandedSet.value = new Set([...expandedSet.value, target])
        persistExpanded()
      }
      await refreshTree()
      return true
    } catch (err) {
      fail(err)
      return false
    }
  }

  /**
   * 把系统里拖入的本地文件上传到指定目录（空字符串为项目根）。
   * 后端直接写入工作目录，同名文件会自动加序号，不会覆盖已有文件。
   */
  async function uploadFiles(parent: string, files: File[]): Promise<void> {
    const id = projectId.value
    if (!id || !files.length) return

    uploading.value += files.length
    let saved = 0
    const failures: string[] = []
    try {
      // 串行上传：大文件同时传会抢带宽，而且需要逐条给出失败原因
      for (const file of files) {
        try {
          await filesApi.uploadFile(id, parent, file)
          saved += 1
        } catch (err) {
          failures.push(`${file.name}：${getErrorMessage(err)}`)
        }
      }
    } finally {
      uploading.value = Math.max(0, uploading.value - files.length)
    }

    if (saved) {
      if (parent) {
        expandedPaths.value = new Set([...expandedPaths.value, parent])
        persistExpanded()
      }
      await refreshTree()
      toast.success(parent ? `已上传 ${saved} 个文件到 ${parent}/` : `已上传 ${saved} 个文件`)
    }
    for (const item of failures) toast.error(`上传失败，${item}`)
  }

  function toggleExpanded(path: string) {
    const next = new Set(expandedPaths.value)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    expandedPaths.value = next
    persistExpanded()
    // 展开子条目没列全的目录（整树节点预算截断，或还没展到这里）时再拉一层
    if (next.has(path)) void loadTreeDir(path)
  }

  /**
   * 懒加载一个目录的直接子条目：整树超出节点预算后，目录节点带 lazy 标记且 children 为空，
   * 展开时按 path 补拉这一层（孙辈目录继续保持 lazy，展开时再拉）。
   */
  async function loadTreeDir(path: string) {
    const node = nodeAt(path)
    if (!projectId.value || node?.type !== 'directory' || !node.lazy) return
    if (treeDirLoading.value.has(path)) return

    treeDirLoading.value = new Set([...treeDirLoading.value, path])
    try {
      const children = await filesApi.fetchTreeDir(projectId.value, path)
      const target = nodeAt(path)
      if (target?.type !== 'directory') return
      target.children = children
      target.lazy = false
    } catch (err) {
      fail(err)
    } finally {
      const next = new Set(treeDirLoading.value)
      next.delete(path)
      treeDirLoading.value = next
    }
  }

  /** 按层级从浅到深补齐已展开的懒加载目录：父目录拉完才找得到子目录节点 */
  async function loadExpandedLazyDirs(paths: Iterable<string>) {
    const ordered = [...paths].sort(
      (left, right) => left.split('/').length - right.split('/').length,
    )
    for (const path of ordered) {
      const node = nodeAt(path)
      if (node?.type === 'directory' && node.lazy) await loadTreeDir(path)
    }
  }

  function toggleDocsExpanded(path: string) {
    const next = new Set(docsExpandedPaths.value)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    docsExpandedPaths.value = next
    persistExpanded()
  }

  function collapseAll() {
    expandedPaths.value = new Set()
    persistExpanded()
  }

  function collapseDocsAll() {
    docsExpandedPaths.value = new Set()
    persistExpanded()
  }

  function openTreeMenu(event: MouseEvent, path: string | null, docsRoot = '') {
    event.preventDefault()
    // 右键点击未选中的节点时，先把选择收敛到该节点
    if (path && !selectedPaths.value.has(path)) {
      selectedPaths.value = new Set([path])
      selectionAnchor.value = path
    }
    docsMenuRoot.value = docsRoot
    treeMenu.value = {
      x: Math.min(event.clientX, window.innerWidth - 200),
      y: Math.min(event.clientY, window.innerHeight - 340),
      path,
    }
  }

  function closeTreeMenu() {
    treeMenu.value = null
  }

  /**
   * 点击文件树节点：默认单选（同时沿用原有的打开/展开行为）；
   * ctrl 切换选中、shift 按当前可见顺序区间选择。
   */
  function selectTreePath(
    path: string,
    modifiers: { ctrl?: boolean; shift?: boolean } = {},
  ) {
    if (modifiers.shift) {
      const list = visibleTreePaths.value
      const anchor =
        selectionAnchor.value && list.includes(selectionAnchor.value)
          ? selectionAnchor.value
          : path
      const from = list.indexOf(anchor)
      const to = list.indexOf(path)
      if (from === -1 || to === -1) {
        selectedPaths.value = new Set([path])
        selectionAnchor.value = path
        return
      }
      const [start, end] = from <= to ? [from, to] : [to, from]
      selectedPaths.value = new Set(list.slice(start, end + 1))
      return
    }

    if (modifiers.ctrl) {
      const next = new Set(selectedPaths.value)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      selectedPaths.value = next
      selectionAnchor.value = path
      return
    }

    selectedPaths.value = new Set([path])
    selectionAnchor.value = path
  }

  function clearSelection() {
    if (!selectedPaths.value.size && selectionAnchor.value === null) return
    selectedPaths.value = new Set()
    selectionAnchor.value = null
  }

  /** 普通点击目录只重置 Shift 锚点，不产生多选高亮 */
  function resetSelectionAnchor(path: string) {
    selectedPaths.value = new Set()
    selectionAnchor.value = path
  }

  /** 右键菜单批量操作所用的当前选中路径（按文件树顺序） */
  function orderedSelection(paths: Set<string>) {
    const order = visibleTreePaths.value
    const selected = [...paths].filter((path) => order.includes(path))
    selected.sort((a, b) => order.indexOf(a) - order.indexOf(b))
    // 收起后不可见的选中项也保留在末尾，避免操作遗漏
    return [...selected, ...[...paths].filter((path) => !order.includes(path))]
  }

  function openDiff(path: string) {
    if (!resolveNode(path)) return
    diffCustom.value = null
    diffPath.value = path
  }

  /** 以指定文本打开对比视图，不依赖文件当前内容或是否已在文件树中 */
  function openTextDiff(path: string, original: string, modified: string) {
    diffCustom.value = { original, modified }
    diffPath.value = path
  }

  function closeDiff() {
    diffPath.value = null
    diffCustom.value = null
  }

  /** 外部（如 AI 回退）修改磁盘文件后，重新加载已打开的目标标签并刷新文件树 */
  async function reloadFiles(paths: string[] = []) {
    if (!projectId.value) return
    const targets = new Set(paths)
    for (const tab of [...tabs.value]) {
      if (tab.fixed || !targets.has(tab.path) || isImageFile(tab.path)) continue
      loadingFiles.value = new Set([...loadingFiles.value, tab.path])
      try {
        const file = await filesApi.readFile(projectId.value, tab.path)
        contents.value[tab.path] = file.content
        savedContents.value[tab.path] = file.content
        boms.value[tab.path] = file.has_bom
        tab.dirty = false
      } catch {
        // 回退可能删除了回退前新建的文件，读取失败时关闭对应标签
        closeTab(tab.path)
      } finally {
        loadingFiles.value = new Set([...loadingFiles.value].filter((item) => item !== tab.path))
      }
    }
    await refreshTree()
  }

  /** 外部（如 AI 回退）修改磁盘上的文档后，重读当前打开的文档并刷新文档树 */
  async function reloadDocsFiles(paths: string[] = []) {
    if (!projectId.value) return
    const target = docsActivePath.value
    if (target && paths.includes(target) && !isImageFile(target)) {
      docsLoadingFiles.value = new Set([...docsLoadingFiles.value, target])
      try {
        const api = docApiTarget(target)
        const file = await filesApi.readFile(api.projectId, api.path)
        docsContents.value[target] = file.content
        docsSavedContents.value[target] = file.content
        boms.value[target] = file.has_bom
      } catch {
        // 回退可能删除了新建的文档，读取失败时清空当前文档
        if (docsActivePath.value === target) docsActivePath.value = null
      } finally {
        docsLoadingFiles.value = new Set(
          [...docsLoadingFiles.value].filter((item) => item !== target),
        )
      }
    }
    await refreshDocs()
  }

  /**
   * 重新对齐文档页：刷新文档树并重读当前打开的文档。
   * 供文档页 Agent（四月）写完文档后主动调用：目录轮询有延迟，且脏文档要保留本地改动。
   */
  async function resyncDocs() {
    if (!projectId.value) return

    await refreshDocs(true)
    const target = docsActivePath.value
    if (!target || isImageFile(target)) return
    const loaded = docsContents.value[target] !== undefined
    // 有未保存的本地编辑时不覆盖用户内容
    if (loaded && docsContents.value[target] !== docsSavedContents.value[target]) return

    try {
      const api = docApiTarget(target)
      const file = await filesApi.readFile(api.projectId, api.path)
      docsContents.value[target] = file.content
      docsSavedContents.value[target] = file.content
      boms.value[target] = file.has_bom
    } catch {
      // 文档可能已被删除，交给文档树刷新处理
    }
  }

  return {
    projectId,
    tree,
    treeRevision,
    expandedPaths,
    treeDirLoading,
    revealTarget,
    docsExpandedPaths,
    contents,
    tabs,
    activePath,
    activeTab,
    activeContent,
    activeHasBom,
    activeFileLoading,
    docsActivePath,
    docsActiveContent,
    docsActiveLoading,
    docsDirty,
    loadingTree,
    docsTree,
    projectDocsTree,
    userDocsTree,
    docsAgentTree,
    docSources,
    userDocsProjectId,
    userDocsPath,
    docsMenuRoot,
    defaultDocsRoot,
    userDocsRoot,
    docRootKey,
    activeDocRepo,
    docsLoaded,
    docsMigrating,
    loadingDocs,
    clipboard,
    treeMenu,
    diffPath,
    diffCustom,
    diffNode,
    diffOriginal,
    diffModified,
    entryDialog,
    entryBusy,
    deleteDialog,
    deleteBusy,
    uploading,
    selectedPaths,
    selectionAnchor,
    visibleTreePaths,
    nodeAt,
    resolveNode,
    resolveDocNode,
    docKeyOf,
    docSourceOf,
    docPathOf,
    docApiTarget,
    docProjectIdOf,
    docOwnerOf,
    docRepoOfPath,
    docPathWithinRepo,
    isDocAssetsPath,
    isDefaultDocCategoryPath,
    loadProject,
    refreshTree,
    stopTreeWatch,
    loadDocs,
    refreshDocs,
    ensureUserDocsProject,
    initDocsStructure,
    migrateDocsRepo,
    createDocLibrary,
    openFile,
    openControlPanel,
    closeTab,
    closeOthers,
    closeTabsToRight,
    closeSavedTabs,
    updateContent,
    saveFile,
    openDocFile,
    updateDocContent,
    saveDocFile,
    createNode,
    createDocNode,
    renameNode,
    renameDocNode,
    deleteNode,
    deletePaths,
    openCreateDialog,
    openRenameDialog,
    closeEntryDialog,
    submitEntryDialog,
    requestDelete,
    requestDeletePaths,
    closeDeleteDialog,
    confirmDelete,
    copyNode,
    pasteNode,
    uploadFiles,
    toggleExpanded,
    toggleDocsExpanded,
    collapseAll,
    collapseDocsAll,
    selectTreePath,
    clearSelection,
    resetSelectionAnchor,
    orderedSelection,
    openTreeMenu,
    closeTreeMenu,
    openDiff,
    openTextDiff,
    closeDiff,
    reloadFiles,
    reloadDocsFiles,
    resyncDocs,
  }
})
