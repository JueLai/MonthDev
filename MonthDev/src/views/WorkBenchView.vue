<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  ChevronRight,
  ChevronsRight,
  Code2,
  FileText,
  FlaskConical,
  GitBranch,
  RotateCw,
  SquarePen,
  Terminal,
  X,
  Upload,
} from 'lucide-vue-next'
import SectionPlaceholder from './SectionPlaceholder.vue'
import FileTree from '../components/editor/FileTree.vue'
import ExplorerHeader from '../components/editor/ExplorerHeader.vue'
import EditorTabs from '../components/editor/EditorTabs.vue'
import ControlPanel from '../components/control/ControlPanel.vue'
import MonacoEditor from '../components/editor/MonacoEditor.vue'
import EditorStatusBar from '../components/editor/EditorStatusBar.vue'
import LayoutToggles from '../components/editor/LayoutToggles.vue'
import DiffEditor from '../components/editor/DiffEditor.vue'
import TreeContextMenu from '../components/editor/TreeContextMenu.vue'
import ImageViewer from '../components/editor/ImageViewer.vue'
import DeleteEntryDialog from '../components/editor/DeleteEntryDialog.vue'
import DocsWorkspace from '../components/docs/DocsWorkspace.vue'
import DocPreview from '../components/docs/DocPreview.vue'
import GitWorkspace from '../components/versions/GitWorkspace.vue'
import TerminalWorkspace from '../components/terminal/TerminalWorkspace.vue'
import TerminalPanel from '../components/terminal/TerminalPanel.vue'
import ApiTestWorkspace from '../components/apitest/ApiTestWorkspace.vue'
import AiChatPanel from '../components/aichat/AiChatPanel.vue'
import ScratchPad from '../components/workspace/ScratchPad.vue'
import ThemeToggle from '../components/ui/ThemeToggle.vue'
import IdeSettingsButton from '../components/ui/IdeSettingsButton.vue'
import UiAvatar from '../components/ui/UiAvatar.vue'
import UiConfirmDialog from '../components/ui/UiConfirmDialog.vue'
import UiContextMenu from '../components/ui/UiContextMenu.vue'
import { SEPARATOR, type UiMenuEntry } from '../components/ui/contextMenu'
import { useEditorStore } from '../stores/editor'
import { useTerminalStore } from '../stores/terminal'
import { useWorkspaceStore } from '../stores/workspace'
import { useVersionStore } from '../stores/version'
import {
  detectLanguage,
  isHtmlFile,
  isImageFile,
  isMarkdownFile,
  languageLabel,
} from '../utils/language'
import { collapseHeight, collapseWidth } from '../utils/collapse'
import { useTreeFileDrop } from '../utils/treeFileDrop'
import { previewUrl, revealInExplorer } from '../api/files'
import { previewCopyItems, runPreviewCopy } from '../utils/previewMenu'
import { useSelfBackendRestart } from '../utils/selfBackend'
import { getErrorMessage } from '../api/client'
import { useToastStore } from '../stores/toast'
import type { Project } from '../api/types'
import { CONTROL_PANEL_PATH } from '../types/editor'

const store = useEditorStore()
const terminalStore = useTerminalStore()
const workspace = useWorkspaceStore()
const version = useVersionStore()
const route = useRoute()
const router = useRouter()

const projectId = computed(() =>
  typeof route.params.projectId === 'string' ? route.params.projectId : '',
)
const projectName = ref('WorkBench')
const projectLogo = `${import.meta.env.BASE_URL}favicon.svg`

/** 从系统拖入文件到文件树：按命中的目录上传，没命中就放到项目根目录 */
const {
  active: treeDropActive,
  targetDir: treeDropDir,
  onDragEnter: onTreeDragEnter,
  onDragOver: onTreeDragOver,
  onDragLeave: onTreeDragLeave,
  onDrop: onTreeDrop,
} = useTreeFileDrop((files, dir) => {
  void store.uploadFiles(dir, files)
})

const CHAT_OPEN_KEY = 'monthdev.ai.open'
const CHAT_EXPANDED_KEY = 'monthdev.ai.expanded'

function readChatOpen(): boolean {
  try {
    return localStorage.getItem(CHAT_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

function readChatExpanded(): boolean {
  try {
    return localStorage.getItem(CHAT_EXPANDED_KEY) === '1'
  } catch {
    return false
  }
}

const chatOpen = ref(readChatOpen())
/** 对话面板全宽模式：隐藏左侧目录与编辑区，仅保留对话面板 */
const chatExpanded = ref(readChatExpanded())

watch(chatOpen, (open) => {
  try {
    localStorage.setItem(CHAT_OPEN_KEY, open ? '1' : '0')
  } catch {
    // 本地存储不可用时忽略
  }
  if (!open) chatExpanded.value = false
})

watch(chatExpanded, (expanded) => {
  try {
    localStorage.setItem(CHAT_EXPANDED_KEY, expanded ? '1' : '0')
  } catch {
    // 本地存储不可用时忽略
  }
})

const TERMINAL_OPEN_KEY = 'monthdev.terminal.open'
const TERMINAL_HEIGHT_KEY = 'monthdev.terminal.height'
const TERMINAL_MIN_HEIGHT = 140
const TERMINAL_DEFAULT_HEIGHT = 220

function readTerminalOpen(): boolean {
  try {
    return localStorage.getItem(TERMINAL_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

function readTerminalHeight(): number {
  try {
    const value = Number(localStorage.getItem(TERMINAL_HEIGHT_KEY))
    return Number.isFinite(value) && value >= TERMINAL_MIN_HEIGHT
      ? value
      : TERMINAL_DEFAULT_HEIGHT
  } catch {
    return TERMINAL_DEFAULT_HEIGHT
  }
}

const terminalPanelOpen = ref(readTerminalOpen())
const terminalPanelHeight = ref(readTerminalHeight())

watch(terminalPanelOpen, (open) => {
  try {
    localStorage.setItem(TERMINAL_OPEN_KEY, open ? '1' : '0')
  } catch {
    // 本地存储不可用时忽略
  }
})

watch(terminalPanelHeight, (height) => {
  try {
    localStorage.setItem(TERMINAL_HEIGHT_KEY, String(height))
  } catch {
    // 本地存储不可用时忽略
  }
})

function toggleAiPanel() {
  chatOpen.value = !chatOpen.value
}

const SCRATCH_OPEN_KEY = 'monthdev.scratchpad.open'

function readScratchOpen(): boolean {
  try {
    return localStorage.getItem(SCRATCH_OPEN_KEY) === '1'
  } catch {
    return false
  }
}

/** 悬浮记事本：内容与位置自行持久化，这里只记录开关状态 */
const scratchOpen = ref(readScratchOpen())

watch(scratchOpen, (open) => {
  try {
    localStorage.setItem(SCRATCH_OPEN_KEY, open ? '1' : '0')
  } catch {
    // 本地存储不可用时忽略
  }
})

function toggleScratchPad() {
  scratchOpen.value = !scratchOpen.value
}

function toggleTerminalPanel() {
  if (!terminalPanelOpen.value) restoreChatSplit()
  terminalPanelOpen.value = !terminalPanelOpen.value
}

function expandTerminalPanel() {
  selectSection('terminal')
}

const currentProject = computed(() => workspace.projectById(projectId.value) ?? null)
const isSelfProject = computed(() => currentProject.value?.source.type === 'self')
const {
  selfSupervised,
  restartingBackend,
  restartConfirmVisible,
  loadSelfStatus,
  restartBackend,
} = useSelfBackendRestart(() => isSelfProject.value)

const sections = [
  { key: 'code', label: '代码', icon: Code2 },
  { key: 'docs', label: '文档', icon: FileText },
  { key: 'tests', label: '测试', icon: FlaskConical },
  { key: 'versions', label: '版本管理', icon: GitBranch },
  { key: 'terminal', label: '终端', icon: Terminal },
] as const

const activeSection = ref<(typeof sections)[number]['key']>(
  (() => {
    const value = typeof route.query.section === 'string' ? route.query.section : ''
    return sections.some((section) => section.key === value)
      ? (value as (typeof sections)[number]['key'])
      : 'code'
  })(),
)
const activeSectionTitle = computed(
  () => sections.find((section) => section.key === activeSection.value)?.label ?? '',
)
const gitMounted = ref(activeSection.value === 'versions')
const docsMounted = ref(activeSection.value === 'docs')
const apiTestMounted = ref(activeSection.value === 'tests')

watch(activeSection, (value) => {
  if (value === 'docs') {
    docsMounted.value = true
    return
  }
  if (value === 'tests') {
    apiTestMounted.value = true
    return
  }
  if (value !== 'versions') return
  if (!gitMounted.value) {
    gitMounted.value = true
  } else if (projectId.value) {
    version.loadAll(projectId.value, { silent: true })
  }
})

function selectSection(key: (typeof sections)[number]['key']) {
  if (activeSection.value === key) return
  activeSection.value = key
  const query = { ...route.query }
  if (key === 'code') delete query.section
  else query.section = key
  if (key !== 'versions') delete query.commit
  router.push({ query })
}

watch(
  () => route.query.section,
  (value) => {
    const key = typeof value === 'string' ? value : 'code'
    if (sections.some((section) => section.key === key)) {
      activeSection.value = key as (typeof sections)[number]['key']
    }
  },
)

/** 顶栏模块标签的右键菜单（代码 / 文档 / 测试 / 版本管理 / 终端） */
const navMenu = ref<{ x: number; y: number; key: (typeof sections)[number]['key'] } | null>(null)

const navMenuItems = computed<UiMenuEntry[]>(() => {
  const target = navMenu.value
  const section = target && sections.find((item) => item.key === target.key)
  if (!section) return []
  const active = activeSection.value === section.key
  return [
    {
      key: 'switch',
      label: active ? `${section.label}（当前模块）` : `切换到${section.label}`,
      icon: section.icon,
      disabled: active,
    },
    SEPARATOR,
    { key: 'exit', label: '退出项目', icon: ArrowLeft, danger: true },
  ]
})

function openNavMenu(event: MouseEvent, key: (typeof sections)[number]['key']) {
  navMenu.value = { x: event.clientX, y: event.clientY, key }
}

function handleNavMenuSelect(key: string) {
  const target = navMenu.value
  if (!target) return
  if (key === 'switch') selectSection(target.key)
  else if (key === 'exit') void router.push('/')
}

/** 代码 tab 的 Markdown 预览区右键菜单（预览是渲染出的 DOM，没有输入控件，得自己接管） */
const previewMenu = ref<{ x: number; y: number; selection: string } | null>(null)

const previewMenuItems = computed<UiMenuEntry[]>(() => [
  ...previewCopyItems(previewMenu.value?.selection ?? '', store.activeContent),
  { key: 'edit', label: '编辑视图', icon: SquarePen },
])

function openPreviewMenu(event: MouseEvent) {
  previewMenu.value = {
    x: event.clientX,
    y: event.clientY,
    // 选区不是响应式的，右键当场记下
    selection: window.getSelection()?.toString() ?? '',
  }
}

function handlePreviewMenuSelect(key: string) {
  const copied = runPreviewCopy(key, previewMenu.value?.selection ?? '', store.activeContent)
  if (copied) {
    toast.success(copied)
    return
  }
  if (key === 'edit') previewMode.value = false
}

async function enterProject(id: string) {
  if (!id) return

  const project = await workspace.ensureProject(id)
  projectName.value = project?.name ?? 'WorkBench'
  await loadSelfStatus()
  await store.loadProject(id)
}

/** 从控制面板打开终端：本地会话优先在底部面板打开，SSH 会话进入终端模块。 */
function openTerminal(sessionId: string) {
  const session = terminalStore.sessions.find((item) => item.id === sessionId)
  if (sessionId) terminalStore.setActive(sessionId)
  if (session?.kind === 'ssh') {
    selectSection('terminal')
    return
  }
  restoreChatSplit()
  terminalPanelOpen.value = true
}

/** 从 AI 对话打开 Agent 终端：刷新列表后定位到对应会话并展开底部终端面板。 */
function openAiTerminal(sessionId: string) {
  restoreChatSplit()
  void terminalStore
    .load(projectId.value)
    .then(() => {
      terminalStore.setActive(sessionId)
      terminalPanelOpen.value = true
    })
    .catch((error) => toast.error(getErrorMessage(error)))
}

/** 状态栏终端入口：代码页展开底部面板，其他模块进入终端模块。 */
function openTerminalFromStatus() {
  if (activeSection.value === 'code') {
    restoreChatSplit()
    terminalPanelOpen.value = true
    return
  }
  selectSection('terminal')
}

/** 对话全宽时打开文件后恢复分栏，让编辑区重新可见 */
function restoreChatSplit() {
  if (chatExpanded.value) chatExpanded.value = false
}

/** 从控制面板打开脚本文件：在代码编辑器里新增并激活对应标签。 */
function openScriptFile(path: string) {
  restoreChatSplit()
  void store.openFile(path)
}

/** 代码页 Markdown 预览里点击相对链接：直接在编辑器标签里打开目标文件 */
function openPreviewLink(payload: { path: string }) {
  const value = payload.path.trim()
  if (value) void store.openFile(value)
}

function handleProjectUpdated(project: Project) {
  projectName.value = project.name
}

const language = computed(() =>
  store.activeTab ? detectLanguage(store.activeTab.name) : 'plaintext',
)
const diffTitle = computed(() => {
  const name = store.diffNode?.name ?? store.diffPath?.split('/').pop() ?? ''
  return store.diffCustom ? `${name} · AI 修改` : `${name} · 已保存 ↔ 当前`
})

/** 从 AI 对话打开工具修改前后的对比视图，对话全宽时同样恢复分栏让对比视图可见 */
function openAiDiff(payload: { path: string; original: string; modified: string }) {
  restoreChatSplit()
  store.openTextDiff(payload.path, payload.original, payload.modified)
}
const diffLanguage = computed(() =>
  store.diffNode ? detectLanguage(store.diffNode.name) : 'plaintext',
)
const previewMode = ref(false)
const chatRef = ref<InstanceType<typeof AiChatPanel> | null>(null)

/** 编辑器选中代码并点击“引用”后，加入对话引用列表；面板未打开时自动打开 */
async function handleQuoteSelection(payload: {
  path: string
  startLine: number
  endLine: number
  content: string
}) {
  chatOpen.value = true
  await nextTick()
  chatRef.value?.quoteSelection(payload)
}

/** 文件树或编辑器右键“添加到引用”：把文件加入对话引用，面板未打开时自动打开 */
async function handleAddReference(path: string) {
  chatOpen.value = true
  await nextTick()
  chatRef.value?.referenceFile(path)
}

/** 文件树多选右键“添加到引用”：一次把所选文件全部加入引用 */
async function handleAddReferences(paths: string[]) {
  chatOpen.value = true
  await nextTick()
  let added = 0
  for (const path of paths) {
    if (chatRef.value?.referenceFile(path, false)) added += 1
  }
  if (added > 0) toast.success(`已添加 ${added} 个文件到对话引用`)
  else toast.info('所选文件已在引用列表中')
}
const isControlPanel = computed(() => store.activePath === CONTROL_PANEL_PATH)
const isMarkdown = computed(() => Boolean(store.activePath && isMarkdownFile(store.activePath)))
const isImage = computed(() => Boolean(store.activePath && isImageFile(store.activePath)))

interface EditorCursorState {
  line: number
  column: number
  tabSize: number
  insertSpaces: boolean
  selectionLines: number
  selectedChars: number
}

const editorCursor = ref<EditorCursorState>({
  line: 1,
  column: 1,
  tabSize: 2,
  insertSpaces: true,
  selectionLines: 0,
  selectedChars: 0,
})

function handleCursorChange(payload: EditorCursorState) {
  editorCursor.value = payload
}

watch(
  () => store.activePath,
  () => {
    editorCursor.value = {
      ...editorCursor.value,
      line: 1,
      column: 1,
      selectionLines: 0,
      selectedChars: 0,
    }
  },
)

/** 状态栏右侧的文件信息仅在代码编辑区可见且有文本文件时展示 */
const showEditorStatus = computed(
  () =>
    activeSection.value === 'code' &&
    !(chatOpen.value && chatExpanded.value) &&
    !store.diffPath &&
    Boolean(store.activePath) &&
    !isControlPanel.value &&
    !isImage.value,
)
const activeLanguageLabel = computed(() =>
  store.activePath ? languageLabel(store.activePath) : '',
)

function handleUpdate(value: string) {
  if (store.activePath) store.updateContent(store.activePath, value)
}

function openInBrowser(path: string) {
  if (!projectId.value || !isHtmlFile(path)) return
  window.open(previewUrl(projectId.value, path), '_blank', 'noopener')
}

const toast = useToastStore()

async function revealInExplorerAt(path: string) {
  if (!projectId.value) return
  try {
    await revealInExplorer(projectId.value, path)
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

const MIN_SIDEBAR_WIDTH = 200
const MAX_SIDEBAR_WIDTH = 380
/** 拖动缩窄到该宽度以下时自动收起文件树 */
const SIDEBAR_COLLAPSE_THRESHOLD = 200
/** vibe 模式下往右推过最大宽度的引导区：进入后右侧探出预告动画，松手才退出 vibe */
const SIDEBAR_PUSH_DISTANCE = 48
const sidebarWidth = ref(200)
const sidebarCollapsed = ref(false)
const isResizing = ref(false)
/**
 * 往右推的引导进度：0 = 没进引导区，1 = 已超过最大宽度一个引导区。
 * 宽度停在最大宽度不动，进度只用来驱动右侧探出的预告动画。
 */
const sidebarPush = ref(0)
const sidebarPushReady = computed(() => sidebarPush.value > 0)

function setSidebarPush(value: number) {
  sidebarPush.value = Math.min(1, Math.max(0, value))
}

function collapseSidebar() {
  sidebarCollapsed.value = true
}

function expandSidebar() {
  sidebarCollapsed.value = false
}

function toggleSidebar() {
  if (sidebarCollapsed.value) expandSidebar()
  else collapseSidebar()
}

function startResize(event: PointerEvent) {
  if (event.button !== 0) return

  const startX = event.clientX
  const startWidth = sidebarWidth.value
  isResizing.value = true
  document.body.classList.add('is-resizing')

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    isResizing.value = false
    document.body.classList.remove('is-resizing')
    // 在引导区里松手：退出 vibe 模式，编辑区（文件预览）重新回来
    if (sidebarPush.value > 0) {
      sidebarPush.value = 0
      chatExpanded.value = false
    }
  }

  function handleMove(moveEvent: PointerEvent) {
    const next = startWidth + moveEvent.clientX - startX
    if (next < SIDEBAR_COLLAPSE_THRESHOLD) {
      sidebarPush.value = 0
      collapseSidebar()
      stopResize()
      return
    }
    // vibe 模式：宽度停在极限不动，超出部分驱动右侧引导动画，松手才退出 vibe
    if (chatExpanded.value && next > MAX_SIDEBAR_WIDTH) {
      sidebarWidth.value = MAX_SIDEBAR_WIDTH
      setSidebarPush((next - MAX_SIDEBAR_WIDTH) / SIDEBAR_PUSH_DISTANCE)
      return
    }
    sidebarPush.value = 0
    sidebarWidth.value = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, next))
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

/** 键盘往右越过最大宽度时的引导计时，避免“按一下就直接退出 vibe” */
let pushTimer: number | undefined

function clearPushTimer() {
  if (pushTimer === undefined) return
  window.clearTimeout(pushTimer)
  pushTimer = undefined
}

function handleResizeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return

  event.preventDefault()
  clearPushTimer()
  const delta = event.key === 'ArrowLeft' ? -16 : 16
  const next = sidebarWidth.value + delta
  if (chatExpanded.value && next > MAX_SIDEBAR_WIDTH) {
    // 先亮出引导动画（宽度按步长走，不一下跳到极限），短暂停留后退出 vibe
    sidebarWidth.value = MAX_SIDEBAR_WIDTH
    setSidebarPush(1)
    pushTimer = window.setTimeout(() => {
      pushTimer = undefined
      sidebarPush.value = 0
      chatExpanded.value = false
    }, 400)
    return
  }
  sidebarPush.value = 0
  sidebarWidth.value = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, next))
}

/** 点击文件树空白区域时清空多选 */
function handleTreeBackgroundClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  if (target?.closest('.file-tree__item, .file-tree__delete, .file-tree__inline, input')) return
  store.clearSelection()
}

/** 焦点在输入框里时不响应文件树快捷键 */
function isTypingTarget(target: EventTarget | null) {
  const el = target as HTMLElement | null
  if (!el) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable
}

/** Esc 清空文件树多选；Delete 删除选中的节点（与右键菜单同一条动作） */
function handleTreeKeydown(event: KeyboardEvent) {
  if (activeSection.value !== 'code') return

  if (event.key === 'Escape') {
    store.clearSelection()
    return
  }

  if (event.key !== 'Delete' || event.ctrlKey || event.metaKey || event.altKey) return
  if (isTypingTarget(event.target)) return

  const paths = store.orderedSelection(store.selectedPaths)
  if (!paths.length) return

  event.preventDefault()
  store.requestDeletePaths(paths)
}

onMounted(async () => {
  document.body.classList.add('fullscreen-route')
  window.addEventListener('keydown', handleTreeKeydown)
  await enterProject(projectId.value)
})

watch(projectId, (id) => {
  if (id) enterProject(id)
})

onBeforeUnmount(() => {
  store.stopTreeWatch()
  window.removeEventListener('keydown', handleTreeKeydown)
  document.body.classList.remove('fullscreen-route')
  clearPushTimer()
})
</script>

<template>
  <div class="editor-page">
    <header class="editor-header">
      <div class="editor-header__left">
        <UiAvatar class="editor-header__logo" :src="projectLogo" :name="projectName" :size="20" />
        <span class="editor-header__brand">Workbench</span>
        <span class="editor-header__divider" aria-hidden="true" />
        <nav class="editor-header__nav" role="tablist" aria-label="项目模块">
          <button
            v-for="section in sections"
            :key="section.key"
            type="button"
            role="tab"
            class="editor-header__nav-item"
            :class="{ 'is-active': activeSection === section.key }"
            :aria-selected="activeSection === section.key"
            @click="selectSection(section.key)"
            @contextmenu.prevent="openNavMenu($event, section.key)"
          >
            <component :is="section.icon" :size="14" />
            {{ section.label }}
          </button>
        </nav>
        <UiContextMenu
          :visible="Boolean(navMenu)"
          :x="navMenu?.x ?? 0"
          :y="navMenu?.y ?? 0"
          :items="navMenuItems"
          @select="handleNavMenuSelect"
          @close="navMenu = null"
        />
      </div>

      <div class="editor-header__right">
        <LayoutToggles
          v-if="activeSection === 'code'"
          :sidebar-open="!sidebarCollapsed"
          :terminal-open="terminalPanelOpen"
          :ai-open="chatOpen"
          @toggle-sidebar="toggleSidebar"
          @toggle-terminal="toggleTerminalPanel"
          @toggle-ai="toggleAiPanel"
        />
        <template v-if="isSelfProject">
          <span
            class="editor-header__self-badge"
            title="内置自举项目：可直接开发 MonthDev 自身，修改后端后需重启生效"
          >
            自举
          </span>
          <button
            v-if="selfSupervised"
            type="button"
            class="editor-header__self-restart"
            :disabled="restartingBackend"
            title="重新构建并重启后端，使后端改动生效"
            @click="restartConfirmVisible = true"
          >
            <RotateCw :size="13" :class="{ 'is-spinning': restartingBackend }" />
            {{ restartingBackend ? '重启中…' : '重启后端' }}
          </button>
        </template>
        <IdeSettingsButton />
        <ThemeToggle />
        <RouterLink to="/" class="editor-header__back" title="退出项目">
          <ArrowLeft :size="14" />
          退出项目
        </RouterLink>
      </div>
    </header>

    <div
      class="editor-body"
      :class="{ 'is-chat-expanded': activeSection === 'code' && chatOpen && chatExpanded }"
    >
      <template v-if="activeSection === 'code'">
        <aside
          class="editor-sidebar"
          :class="{ 'is-collapsed': sidebarCollapsed, 'is-resizing': isResizing }"
          :style="{ width: sidebarCollapsed ? '0px' : `${sidebarWidth}px` }"
          :aria-hidden="sidebarCollapsed"
        >
          <div class="editor-sidebar__content" :style="{ width: `${sidebarWidth}px` }">
            <ExplorerHeader @collapse="collapseSidebar" />
            <div
              class="editor-sidebar__tree"
              :class="{
                'is-drop-active': treeDropActive,
                'is-drop-root': treeDropActive && treeDropDir === '',
              }"
              @contextmenu.prevent="store.openTreeMenu($event, null)"
              @click="handleTreeBackgroundClick"
              @dragenter="onTreeDragEnter"
              @dragover="onTreeDragOver"
              @dragleave="onTreeDragLeave"
              @drop="onTreeDrop"
            >
              <div v-if="treeDropActive" class="editor-sidebar__drop-hint">
                <Upload :size="12" />
                <span>释放以上传到 {{ treeDropDir || '项目根目录' }}</span>
              </div>
              <FileTree
                :nodes="store.tree"
                :drop-target="treeDropActive ? treeDropDir : null"
                @open-file="restoreChatSplit"
              />
            </div>
          </div>
        </aside>

        <div
          class="editor-splitter"
          :class="{ 'is-collapsed': sidebarCollapsed, 'is-push': sidebarPushReady }"
          :style="{ '--editor-sidebar-push': String(sidebarPush) }"
          role="separator"
          aria-orientation="vertical"
          :aria-valuemin="MIN_SIDEBAR_WIDTH"
          :aria-valuemax="MAX_SIDEBAR_WIDTH"
          :aria-valuenow="sidebarWidth"
          :aria-hidden="sidebarCollapsed"
          :tabindex="sidebarCollapsed ? -1 : 0"
          @pointerdown.prevent="startResize"
          @keydown="handleResizeKey"
        >
          <div v-if="!sidebarCollapsed" class="editor-peek" aria-hidden="true">
            <span class="editor-peek__pill">
              <ChevronsRight :size="13" />
            </span>
          </div>
        </div>

        <Transition name="sidebar-capsule">
          <button
            v-if="sidebarCollapsed"
            type="button"
            class="editor-sidebar-capsule"
            title="展开文件树"
            aria-label="展开文件树"
            @click="expandSidebar"
          >
            <ChevronRight :size="12" />
          </button>
        </Transition>
      </template>

      <main class="editor-main">
        <template v-if="activeSection === 'code'">
          <EditorTabs>
            <template #actions>
              <div
                v-if="isMarkdown && !store.diffPath"
                class="code-switch"
                role="group"
                aria-label="Markdown 视图"
              >
                <button
                  type="button"
                  class="code-switch__item"
                  :class="{ 'is-active': !previewMode }"
                  @click="previewMode = false"
                >
                  编辑
                </button>
                <button
                  type="button"
                  class="code-switch__item"
                  :class="{ 'is-active': previewMode }"
                  @click="previewMode = true"
                >
                  预览
                </button>
              </div>
            </template>
          </EditorTabs>
          <template v-if="store.diffPath">
            <div class="diff-header">
              <span class="diff-header__title">{{ diffTitle }}</span>
              <button type="button" class="diff-header__close" @click="store.closeDiff()">
                <X :size="13" />
                退出对比
              </button>
            </div>
            <DiffEditor
              :path="store.diffPath"
              :original="store.diffOriginal"
              :modified="store.diffModified"
              :language="diffLanguage"
            />
          </template>
          <ControlPanel
            v-else-if="isControlPanel"
            :project-id="projectId"
            :project="currentProject"
            @open-terminal="openTerminal"
            @open-file="openScriptFile"
            @updated="handleProjectUpdated"
          />
          <div v-else-if="store.loadingTree" class="editor-empty">加载目录中…</div>
          <div v-else-if="store.activeFileLoading" class="editor-empty">加载文件中…</div>
          <template v-else-if="store.activePath">
            <ImageViewer
              v-if="isImage"
              class="editor-image"
              :src="previewUrl(projectId, store.activePath)"
              :alt="store.activeTab?.name ?? ''"
            />
            <DocPreview
              v-else-if="isMarkdown && previewMode"
              :content="store.activeContent"
              :path="store.activePath"
              :project-id="projectId"
              @open-link="openPreviewLink"
              @contextmenu.prevent="openPreviewMenu"
            />
            <MonacoEditor
              v-show="!isImage && !(isMarkdown && previewMode)"
              scope="code"
              :path="store.activePath"
              :language="language"
              :model-value="store.activeContent"
              quotable
              referenceable
              @update:model-value="handleUpdate"
              @save="store.saveFile()"
              @open-in-browser="openInBrowser"
              @reveal-in-explorer="revealInExplorerAt"
              @quote-selection="handleQuoteSelection"
              @add-reference="handleAddReference"
              @cursor-change="handleCursorChange"
            />
            <!-- Markdown 预览区右键菜单：复制选中 / 复制全文 / 切回编辑视图 -->
            <UiContextMenu
              :visible="Boolean(previewMenu)"
              :x="previewMenu?.x ?? 0"
              :y="previewMenu?.y ?? 0"
              :items="previewMenuItems"
              @select="handlePreviewMenuSelect"
              @close="previewMenu = null"
            />
          </template>
          <div v-else class="editor-empty">从左侧选择文件</div>
          <Transition v-bind="collapseHeight">
            <div v-if="terminalPanelOpen" class="terminal-dock">
              <TerminalPanel
                :project-id="projectId"
                :height="terminalPanelHeight"
                @update:height="terminalPanelHeight = $event"
                @close="terminalPanelOpen = false"
                @expand="expandTerminalPanel"
              />
            </div>
          </Transition>
        </template>
        <GitWorkspace
          v-if="gitMounted"
          v-show="activeSection === 'versions'"
          :project-id="projectId"
          :active="activeSection === 'versions'"
        />
        <DocsWorkspace
          v-if="docsMounted"
          v-show="activeSection === 'docs'"
          :project-id="projectId"
        />
        <TerminalWorkspace
          v-if="activeSection === 'terminal'"
          :project-id="projectId"
        />
        <ApiTestWorkspace
          v-if="apiTestMounted"
          v-show="activeSection === 'tests'"
          :project-id="projectId"
        />
        <div
          v-if="
            activeSection !== 'code' &&
            activeSection !== 'versions' &&
            activeSection !== 'docs' &&
            activeSection !== 'terminal' &&
            activeSection !== 'tests'
          "
          class="editor-section"
        >
          <SectionPlaceholder :title="activeSectionTitle" />
        </div>
      </main>

      <Transition v-bind="collapseWidth">
        <AiChatPanel
          v-if="activeSection === 'code' && chatOpen"
          ref="chatRef"
          :project-id="projectId"
          :expanded="chatExpanded"
          :scratch-open="scratchOpen"
          @toggle-scratch="toggleScratchPad"
          @expand="chatExpanded = true"
          @restore="chatExpanded = false"
          @close="chatOpen = false"
          @open-file="openScriptFile"
          @open-diff="openAiDiff"
          @open-terminal="openAiTerminal"
        />
      </Transition>
    </div>

    <EditorStatusBar
      :project-id="projectId"
      :section="activeSection"
      :path="store.activePath"
      :show-file-info="showEditorStatus"
      :diff-mode="Boolean(store.diffPath)"
      :line="editorCursor.line"
      :column="editorCursor.column"
      :tab-size="editorCursor.tabSize"
      :insert-spaces="editorCursor.insertSpaces"
      :selection-lines="editorCursor.selectionLines"
      :selected-chars="editorCursor.selectedChars"
      :has-bom="store.activeHasBom"
      :content="store.activeContent"
      :language="activeLanguageLabel"
      @open-versions="selectSection('versions')"
      @open-terminal="openTerminalFromStatus"
    />

    <TreeContextMenu
      :mode="activeSection === 'docs' ? 'docs' : 'code'"
      @add-reference="handleAddReference"
      @add-references="handleAddReferences"
    />
    <ScratchPad v-if="scratchOpen" :project-id="projectId" @close="scratchOpen = false" />
    <DeleteEntryDialog
      :target="store.deleteDialog"
      :busy="store.deleteBusy"
      @close="store.closeDeleteDialog"
      @confirm="store.confirmDelete"
    />
    <UiConfirmDialog
      v-model:visible="restartConfirmVisible"
      title="重启后端"
      confirm-text="重启"
      :loading="restartingBackend"
      @confirm="restartBackend"
    >
      重启后端会重新构建最新源码，并中断正在进行的 AI 对话与 Agent 终端，确定继续吗？
    </UiConfirmDialog>
  </div>
</template>

<style scoped>
.editor-page {
  display: flex;
  flex-direction: column;
  height: 100svh;
  background: var(--bg);
  color: var(--text);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
  font-size: 14px;
  letter-spacing: normal;
}

.editor-header {
  position: relative;
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 42px;
  padding: 0 16px;
  background: var(--banner-bg);
  border-bottom: 1px solid var(--banner-border);
  box-shadow: var(--banner-shadow);
}

.editor-header__left {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.editor-header__back {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 4px;
  color: var(--banner-text);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.editor-header__back:hover {
  background: var(--banner-surface);
}

.editor-header__back:active {
  background: var(--banner-surface);
  color: var(--banner-surface-strong-text);
}

.editor-header__back:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.editor-header__right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  min-width: 0;
}

.editor-header__self-badge {
  flex-shrink: 0;
  padding: 1px 8px;
  border: 1px solid var(--banner-divider);
  border-radius: 999px;
  color: var(--banner-text);
  font-size: 11px;
  font-weight: 500;
  line-height: 18px;
}

.editor-header__self-restart {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--banner-text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    opacity 150ms ease;
}

.editor-header__self-restart:hover:not(:disabled) {
  background: var(--banner-surface);
}

.editor-header__self-restart:disabled {
  opacity: 0.6;
  cursor: default;
}

.editor-header__self-restart:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.editor-header__self-restart .is-spinning {
  animation: self-restart-spin 0.9s linear infinite;
}

@keyframes self-restart-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .editor-header__self-restart .is-spinning {
    animation: none;
  }
}

.editor-header .editor-header__logo {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  border: 1px solid var(--banner-logo-border);
  border-radius: 5px;
  background: var(--banner-logo-bg);
  box-shadow: var(--banner-logo-shadow);
  color: var(--banner-text-muted);
}

.editor-header__brand {
  flex-shrink: 0;
  color: var(--banner-text);
  font-size: 13px;
  font-weight: 600;
}

.editor-header__divider {
  flex-shrink: 0;
  width: 1px;
  height: 16px;
  background: var(--banner-divider);
}

.editor-header__nav {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  margin-left: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.editor-header__nav::-webkit-scrollbar {
  display: none;
}

.editor-header__nav-item {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--banner-text-muted);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    box-shadow 150ms ease;
}

.editor-header__nav-item:hover {
  background: var(--banner-surface);
  color: var(--banner-text);
}

.editor-header__nav-item.is-active {
  background: var(--banner-surface-strong);
  color: var(--banner-surface-strong-text);
  box-shadow: var(--banner-surface-strong-shadow);
}

.editor-header__nav-item:focus-visible {
  outline: 1px solid var(--banner-focus);
  outline-offset: -1px;
}

.editor-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

/* 对话全宽模式：隐藏编辑区，保留左侧目录与分隔条（仍可拖拽调整目录宽度），点击文件恢复分栏 */
.editor-body.is-chat-expanded .editor-main {
  display: none;
}

.editor-sidebar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  overflow: hidden;
  text-align: left;
  transition: width 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.editor-sidebar__content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  transition: opacity 180ms ease;
}

.editor-sidebar.is-collapsed .editor-sidebar__content {
  opacity: 0;
  pointer-events: none;
}

.editor-sidebar__tree {
  flex: 1;
  min-height: 0;
  padding: 2px 0 8px;
  overflow-y: auto;
}

/* 系统文件拖入文件树：整个树区域高亮，提示当前落点 */
.editor-sidebar__tree.is-drop-active {
  background: var(--accent-soft);
  outline: 1px dashed var(--accent);
  outline-offset: -4px;
}

.editor-sidebar__drop-hint {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0 8px 4px;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--accent);
  color: #fff;
  font-size: 11px;
  line-height: 1.4;
  pointer-events: none;
}

.editor-sidebar__drop-hint span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 拖动调整宽度时关闭宽度过渡，仅在收起/展开时播放动画 */
.editor-sidebar.is-resizing {
  transition: none;
}

.editor-splitter.is-collapsed {
  pointer-events: none;
}

.editor-splitter.is-collapsed::after {
  opacity: 0;
}

/* 收起文件树后的返回胶囊：固定在屏幕左侧，左半部分藏在屏幕外，仅露出带右箭头的右半部分 */
.editor-sidebar-capsule {
  position: fixed;
  top: 50%;
  left: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 45px;
  height: 20px;
  padding: 0 0 0 22px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  box-shadow: 2px 0 4px rgb(0 0 0 / 18%);
  transform: translate(-50%, -50%);
  cursor: pointer;
  transition:
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease,
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.editor-sidebar-capsule:hover {
  border-color: var(--accent-hover);
  background: var(--accent-hover);
  color: #fff;
  transform: translate(-35%, -50%);
}

.editor-sidebar-capsule:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}

.sidebar-capsule-enter-active,
.sidebar-capsule-leave-active {
  transition:
    opacity 180ms ease,
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sidebar-capsule-enter-from,
.sidebar-capsule-leave-to {
  opacity: 0;
  transform: translate(-90%, -50%);
}

@media (prefers-reduced-motion: reduce) {
  .editor-sidebar,
  .editor-sidebar__content,
  .editor-sidebar-capsule,
  .sidebar-capsule-enter-active,
  .sidebar-capsule-leave-active {
    transition: none;
  }
}

.editor-splitter {
  position: relative;
  z-index: 5;
  flex-shrink: 0;
  width: 0;
  cursor: col-resize;
  touch-action: none;
}

/* 拖拽热区以绝对定位覆盖在分界线上，不占据布局宽度，避免侧栏与编辑区之间出现空白 */
.editor-splitter::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  width: 8px;
}

.editor-splitter::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -1px;
  width: 1px;
  background: var(--border);
  transition:
    background-color 150ms ease,
    opacity 180ms ease;
  pointer-events: none;
}

.editor-splitter:hover::after,
.editor-splitter:focus-visible::after {
  background: var(--accent);
}

/* 进入往右推的引导区：分割线加细加亮，配合右侧胶囊表达“再往右还有东西” */
.editor-splitter.is-push::after {
  left: -1px;
  width: 1px;
  background: var(--accent);
}

/*
 * 引导动画：vibe 模式下把文件树往右推过最大宽度时，右边缘出现一条细强调线
 * + 居中弹出的圆形箭头胶囊。透明度与滑入位移跟着进度走，不再整条覆盖编辑器。
 * 这里只给动画、不写文案：松手后会发生什么，留给用户自己发现。
 */
.editor-peek {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  pointer-events: none;
}

/* 右侧 1px 强调线 */
.editor-peek::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  right: 0;
  width: 1px;
  background: var(--accent);
  opacity: var(--editor-sidebar-push, 0);
}

.editor-peek__pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin-right: 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  box-shadow: 0 1px 4px rgb(15 17 21 / 12%);
  opacity: var(--editor-sidebar-push, 0);
  transform: translateX(calc((1 - var(--editor-sidebar-push, 0)) * 10px));
  transition:
    opacity 140ms ease,
    transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.editor-splitter:focus-visible {
  outline: none;
}

.editor-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}

.terminal-dock {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  min-height: 0;
}

.editor-section {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.editor-empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 14px;
}

/* 图片预览：容器只负责占据剩余高度，缩放平移由 ImageViewer 接管 */
.editor-image {
  flex: 1;
  min-height: 0;
}

.code-switch {
  display: flex;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.code-switch__item {
  height: 20px;
  padding: 0 10px;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.code-switch__item.is-active {
  background: var(--surface-hover);
  color: var(--text);
  font-weight: 500;
}

.code-switch__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.diff-header {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  height: 32px;
  padding: 0 12px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.diff-header__title {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
}

.diff-header__close {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.diff-header__close:hover {
  background: var(--surface-hover);
}

.diff-header__close:active {
  background: var(--surface-active);
}

.diff-header__close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .editor-header__back,
  .editor-header__nav-item,
  .diff-header__close,
  .code-switch__item {
    transition: none;
  }

  .editor-peek__pill {
    transition: none;
  }
}
</style>
