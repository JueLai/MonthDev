<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  Code2,
  Database,
  FileText,
  FlaskConical,
  GitBranch,
  Sparkles,
  Terminal,
  X,
} from 'lucide-vue-next'
import SectionPlaceholder from './SectionPlaceholder.vue'
import FileTree from '../components/editor/FileTree.vue'
import ExplorerHeader from '../components/editor/ExplorerHeader.vue'
import EditorTabs from '../components/editor/EditorTabs.vue'
import ControlPanel from '../components/control/ControlPanel.vue'
import MonacoEditor from '../components/editor/MonacoEditor.vue'
import DiffEditor from '../components/editor/DiffEditor.vue'
import TreeContextMenu from '../components/editor/TreeContextMenu.vue'
import DeleteEntryDialog from '../components/editor/DeleteEntryDialog.vue'
import DocsWorkspace from '../components/docs/DocsWorkspace.vue'
import DocPreview from '../components/docs/DocPreview.vue'
import GitWorkspace from '../components/versions/GitWorkspace.vue'
import TerminalWorkspace from '../components/terminal/TerminalWorkspace.vue'
import DatabaseWorkspace from '../components/database/DatabaseWorkspace.vue'
import ApiTestWorkspace from '../components/apitest/ApiTestWorkspace.vue'
import AiChatPanel from '../components/aichat/AiChatPanel.vue'
import ThemeToggle from '../components/ui/ThemeToggle.vue'
import UiAvatar from '../components/ui/UiAvatar.vue'
import { useEditorStore } from '../stores/editor'
import { useTerminalStore } from '../stores/terminal'
import { useWorkspaceStore } from '../stores/workspace'
import { useVersionStore } from '../stores/version'
import { detectLanguage, isHtmlFile, isImageFile, isMarkdownFile } from '../utils/language'
import { previewUrl, revealInExplorer } from '../api/files'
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

const currentProject = computed(() => workspace.projectById(projectId.value) ?? null)

const sections = [
  { key: 'code', label: '代码', icon: Code2 },
  { key: 'docs', label: '文档', icon: FileText },
  { key: 'tests', label: '测试', icon: FlaskConical },
  { key: 'database', label: '数据库', icon: Database },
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
const terminalMounted = ref(activeSection.value === 'terminal')
const databaseMounted = ref(activeSection.value === 'database')
const apiTestMounted = ref(activeSection.value === 'tests')

watch(activeSection, (value) => {
  if (value === 'docs') {
    docsMounted.value = true
    return
  }
  if (value === 'terminal') {
    terminalMounted.value = true
    return
  }
  if (value === 'database') {
    databaseMounted.value = true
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

async function enterProject(id: string) {
  if (!id) return

  const project = await workspace.ensureProject(id)
  projectName.value = project?.name ?? 'WorkBench'
  await store.loadProject(id)
}

/** 从控制面板打开终端：切到终端模块并选中目标会话。 */
function openTerminal(sessionId: string) {
  if (sessionId) terminalStore.setActive(sessionId)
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

/** 从 AI 对话打开工具修改前后的对比视图 */
function openAiDiff(payload: { path: string; original: string; modified: string }) {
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
const isControlPanel = computed(() => store.activePath === CONTROL_PANEL_PATH)
const isMarkdown = computed(() => Boolean(store.activePath && isMarkdownFile(store.activePath)))
const isImage = computed(() => Boolean(store.activePath && isImageFile(store.activePath)))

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

const MIN_SIDEBAR_WIDTH = 160
const MAX_SIDEBAR_WIDTH = 480
const sidebarWidth = ref(240)

function startResize(event: PointerEvent) {
  if (event.button !== 0) return

  const startX = event.clientX
  const startWidth = sidebarWidth.value
  document.body.classList.add('is-resizing')

  function handleMove(moveEvent: PointerEvent) {
    const next = startWidth + moveEvent.clientX - startX
    sidebarWidth.value = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, next))
  }

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    document.body.classList.remove('is-resizing')
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', stopResize)
}

function handleResizeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return

  event.preventDefault()
  const delta = event.key === 'ArrowLeft' ? -16 : 16
  sidebarWidth.value = Math.min(
    MAX_SIDEBAR_WIDTH,
    Math.max(MIN_SIDEBAR_WIDTH, sidebarWidth.value + delta),
  )
}

onMounted(async () => {
  document.body.classList.add('fullscreen-route')
  await enterProject(projectId.value)
})

watch(projectId, (id) => {
  if (id) enterProject(id)
})

onBeforeUnmount(() => {
  store.stopTreeWatch()
  document.body.classList.remove('fullscreen-route')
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
          >
            <component :is="section.icon" :size="14" />
            {{ section.label }}
          </button>
        </nav>
      </div>

      <div class="editor-header__right">
        <button
          v-if="activeSection === 'code'"
          type="button"
          class="editor-header__ai"
          :class="{ 'is-active': chatOpen }"
          :aria-pressed="chatOpen"
          @click="chatOpen = !chatOpen"
        >
          <Sparkles :size="14" />
          Agent
        </button>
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
        <aside class="editor-sidebar" :style="{ width: `${sidebarWidth}px` }">
          <ExplorerHeader />
          <div
            class="editor-sidebar__tree"
            @contextmenu.prevent="store.openTreeMenu($event, null)"
          >
            <FileTree :nodes="store.tree" @open-file="restoreChatSplit" />
          </div>
        </aside>

        <div
          class="editor-splitter"
          role="separator"
          aria-orientation="vertical"
          :aria-valuemin="MIN_SIDEBAR_WIDTH"
          :aria-valuemax="MAX_SIDEBAR_WIDTH"
          :aria-valuenow="sidebarWidth"
          tabindex="0"
          @pointerdown.prevent="startResize"
          @keydown="handleResizeKey"
        />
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
            <div v-if="isImage" class="editor-image">
              <img
                class="editor-image__img"
                :src="previewUrl(projectId, store.activePath)"
                :alt="store.activeTab?.name ?? ''"
              />
            </div>
            <DocPreview
              v-else-if="isMarkdown && previewMode"
              :content="store.activeContent"
              :path="store.activePath"
              :project-id="projectId"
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
            />
          </template>
          <div v-else class="editor-empty">从左侧选择文件</div>
        </template>
        <GitWorkspace
          v-if="gitMounted"
          v-show="activeSection === 'versions'"
          :project-id="projectId"
        />
        <DocsWorkspace
          v-if="docsMounted"
          v-show="activeSection === 'docs'"
          :project-id="projectId"
        />
        <TerminalWorkspace
          v-if="terminalMounted"
          v-show="activeSection === 'terminal'"
          :project-id="projectId"
        />
        <DatabaseWorkspace
          v-if="databaseMounted"
          v-show="activeSection === 'database'"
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
            activeSection !== 'database' &&
            activeSection !== 'tests'
          "
          class="editor-section"
        >
          <SectionPlaceholder :title="activeSectionTitle" />
        </div>
      </main>

      <AiChatPanel
        v-if="activeSection === 'code' && chatOpen"
        ref="chatRef"
        :project-id="projectId"
        :expanded="chatExpanded"
        @expand="chatExpanded = true"
        @restore="chatExpanded = false"
        @close="chatOpen = false"
        @open-file="openScriptFile"
        @open-diff="openAiDiff"
      />
    </div>

    <TreeContextMenu
      :mode="activeSection === 'docs' ? 'docs' : 'code'"
      @add-reference="handleAddReference"
    />
    <DeleteEntryDialog
      :target="store.deleteDialog"
      :busy="store.deleteBusy"
      @close="store.closeDeleteDialog"
      @confirm="store.confirmDelete"
    />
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

.editor-header__ai {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--banner-text-muted);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease,
    border-color 150ms ease,
    box-shadow 150ms ease;
}

.editor-header__ai:hover {
  background: var(--banner-surface);
  color: var(--banner-text);
}

.editor-header__ai.is-active {
  border-color: var(--banner-surface-strong-border);
  background: var(--banner-surface-strong);
  color: var(--banner-surface-strong-text);
  box-shadow: var(--banner-surface-strong-shadow);
}

.editor-header__ai:focus-visible {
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

/* 对话全宽模式：隐藏编辑区与分隔条，保留左侧目录，点击文件恢复分栏 */
.editor-body.is-chat-expanded .editor-splitter,
.editor-body.is-chat-expanded .editor-main {
  display: none;
}

.editor-sidebar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  overflow: hidden;
  text-align: left;
}

.editor-sidebar__tree {
  flex: 1;
  min-height: 0;
  padding: 2px 0 8px;
  overflow-y: auto;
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
  transition: background-color 150ms ease;
  pointer-events: none;
}

.editor-splitter:hover::after,
.editor-splitter:focus-visible::after {
  background: var(--accent);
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

/* 图片预览：居中显示，超出时在容器内滚动 */
.editor-image {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 16px;
  overflow: auto;
  background: var(--surface-muted);
}

.editor-image__img {
  display: block;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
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
}
</style>
