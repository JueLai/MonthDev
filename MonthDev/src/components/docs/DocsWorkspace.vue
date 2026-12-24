<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Bot, Check, ChevronRight } from 'lucide-vue-next'
import type { FileNode } from '../../types/editor'
import DocPreview from './DocPreview.vue'
import DocsSidebarHeader from './DocsSidebarHeader.vue'
import DocsTree from './DocsTree.vue'
import MonacoEditor from '../editor/MonacoEditor.vue'
import AiChatPanel from '../aichat/AiChatPanel.vue'
import { getErrorMessage } from '../../api/client'
import { rawImageUrl, uploadDocAsset } from '../../api/docs'
import { useEditorStore } from '../../stores/editor'
import { useToastStore } from '../../stores/toast'
import { DOC_EXTENSIONS, categoryLabel, extensionOf } from '../../utils/docs'
import { detectLanguage, isImageFile } from '../../utils/language'
import { collapseWidth } from '../../utils/collapse'
import { basename, dirname, relativePath } from '../../utils/path'

const props = defineProps<{
  projectId: string
}>()

const store = useEditorStore()
const toast = useToastStore()

const mode = ref<'preview' | 'edit'>('preview')
/** AI 面板：与代码页一致地停靠在右侧，与文档并排显示 */
const chatOpen = ref(true)
/** 对话面板全宽模式：隐藏文档区，仅保留目录与对话面板 */
const chatExpanded = ref(false)
const fullWidth = ref(false)
const contextMenu = ref<{ x: number; y: number } | null>(null)
const activeImage = ref<string | null>(null)
const editorRef = ref<{ insertSnippet: (text: string) => void } | null>(null)
/** 跨文档跳转后要对齐的锚点，预览完成滚动后清空 */
const docAnchor = ref('')

/** 文档侧栏宽度：与代码页文件树一致，可拖动调整，拖到阈值以下自动收起 */
const MIN_SIDEBAR_WIDTH = 200
const MAX_SIDEBAR_WIDTH = 400
const SIDEBAR_COLLAPSE_THRESHOLD = 200
const sidebarWidth = ref(240)
const sidebarCollapsed = ref(false)
const isResizing = ref(false)

function expandSidebar() {
  sidebarCollapsed.value = false
}

// 拖动中手滑抬起不会触发 pointerup（例如拖到浏览器外），卸载时手动收尾
let stopSidebarResize: (() => void) | null = null

function startResize(event: PointerEvent) {
  if (event.button !== 0) return

  stopSidebarResize?.()

  const startX = event.clientX
  const startWidth = sidebarWidth.value
  isResizing.value = true
  document.body.classList.add('is-resizing')

  function stopResize() {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', stopResize)
    isResizing.value = false
    document.body.classList.remove('is-resizing')
    stopSidebarResize = null
  }

  function handleMove(moveEvent: PointerEvent) {
    const next = startWidth + moveEvent.clientX - startX
    if (next < SIDEBAR_COLLAPSE_THRESHOLD) {
      sidebarCollapsed.value = true
      stopResize()
      return
    }
    sidebarWidth.value = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, next))
  }

  stopSidebarResize = stopResize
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


const breadcrumb = computed(() => {
  const path = store.docsActivePath
  if (!path) return ''

  const repo = store.docRepoOfPath(path)
  const relative = store.docPathWithinRepo(path)
  const parts = relative.split('/').filter(Boolean)
  const items: string[] = []
  if (repo && repo.path) items.push(repo.name)
  if (parts.length) items.push(categoryLabel(parts[0]), ...parts.slice(1))
  return items.join(' / ')
})
const dirty = computed(() => store.docsDirty)
const language = computed(() =>
  store.docsActivePath ? detectLanguage(store.docsActivePath) : 'plaintext',
)

function toggleChat() {
  chatOpen.value = !chatOpen.value
}

watch(chatOpen, (open) => {
  if (!open) chatExpanded.value = false
})

function openImage(path: string) {
  activeImage.value = path
}

function openDoc(path: string) {
  activeImage.value = null
  mode.value = 'preview'
  docAnchor.value = ''
  void store.openDocFile(path)
}

/** 文档预览里点击链接：文档链接在应用内跳转，图片直接开大图 */
function openDocLink(payload: { path: string; anchor?: string }) {
  const value = payload.path.trim()
  if (!value) return
  if (isImageFile(value)) {
    openImage(value)
    return
  }
  openDoc(value)
  // openDoc 会清空锚点，这里在它之后再设回来，预览渲染完成后自动滚动
  docAnchor.value = payload.anchor ?? ''
}

/** 文档页 AI 的工具结果里点开的文件：图片看大图，其余打开到文档编辑器（非文档只读查看） */
function openAgentFile(path: string) {
  const value = path.trim()
  if (!value) return
  if (isImageFile(value)) {
    openImage(value)
    return
  }
  activeImage.value = null
  void store.openDocFile(value)
}

/** 文档页 AI 改写文件的 diff：直接打开该文档的编辑区查看 */
async function openAgentDiff(payload: { path: string }) {
  const value = payload.path.trim()
  if (!value) return
  activeImage.value = null
  await store.openDocFile(value)
  // 等 docsActivePath 的 watch 跑完（它会把模式重置为预览），再切到编辑模式
  await nextTick()
  mode.value = 'edit'
}

async function initRepo(repo: string) {
  await store.initDocsStructure(repo)
}

function openContextMenu(event: MouseEvent) {
  contextMenu.value = {
    x: Math.min(event.clientX, window.innerWidth - 180),
    y: Math.min(event.clientY, window.innerHeight - 130),
  }
}

function closeContextMenu() {
  contextMenu.value = null
}

function setMode(next: 'preview' | 'edit') {
  mode.value = next
  closeContextMenu()
}

function toggleWidth() {
  fullWidth.value = !fullWidth.value
  closeContextMenu()
}

function handleMenuKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeContextMenu()
}

onMounted(() => {
  window.addEventListener('click', closeContextMenu)
  window.addEventListener('resize', closeContextMenu)
  window.addEventListener('scroll', closeContextMenu, true)
  window.addEventListener('keydown', handleMenuKeydown)
})

onBeforeUnmount(() => {
  stopSidebarResize?.()
  window.removeEventListener('click', closeContextMenu)
  window.removeEventListener('resize', closeContextMenu)
  window.removeEventListener('scroll', closeContextMenu, true)
  window.removeEventListener('keydown', handleMenuKeydown)
})

function handleUpdate(value: string) {
  if (store.docsActivePath) store.updateDocContent(store.docsActivePath, value)
}

function createDoc() {
  store.openCreateDialog(store.defaultDocsRoot, 'file', 'docs')
}

async function insertImages(files: File[]) {
  const docPath = store.docsActivePath
  if (!docPath) return

  const repo = store.activeDocRepo?.path ?? ''

  for (const file of files) {
    try {
      const asset = await uploadDocAsset(props.projectId, repo, file)
      const relative = relativePath(dirname(docPath), asset.path)
      editorRef.value?.insertSnippet(`![${basename(asset.path)}](${relative})`)
      await store.refreshDocs()
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
}

function imageFiles(list: FileList | null | undefined) {
  return Array.from(list ?? []).filter((file) => file.type.startsWith('image/'))
}

async function handlePaste(event: ClipboardEvent) {
  const files = imageFiles(event.clipboardData?.files)
  if (!files.length) return

  event.preventDefault()
  await insertImages(files)
}

async function handleDrop(event: DragEvent) {
  const files = imageFiles(event.dataTransfer?.files)
  if (!files.length) return

  await insertImages(files)
}

watch(
  () => store.docsActivePath,
  (path) => {
    activeImage.value = null
    // 文档看预览；非文档文件（例如 AI 引用的代码）直接进编辑区只读查看
    mode.value = path && !DOC_EXTENSIONS.includes(extensionOf(path)) ? 'edit' : 'preview'
  },
)

/** 深度优先取文档树里第一篇文档的路径（图片与代码文件不算） */
function firstDocPath(): string {
  const walk = (nodes: FileNode[]): string => {
    for (const node of nodes) {
      if (node.type === 'file') {
        if (DOC_EXTENSIONS.includes(extensionOf(node.path))) return node.path
        continue
      }
      const found = walk(node.children ?? [])
      if (found) return found
    }
    return ''
  }
  for (const repo of store.docRepos) {
    const found = walk(repo.nodes ?? [])
    if (found) return found
  }
  return ''
}

/** 是否已做过“默认打开第一篇文档”：同一轮文档加载只做一次，不打扰用户后续的选择 */
const autoOpened = ref(false)

// 进入文档页默认打开第一篇文档；对话面板全屏（文档区被隐藏）时不自动打开
watch(
  [
    () => store.docsLoaded,
    () => props.projectId,
    () => store.docsActivePath,
    () => activeImage.value,
    () => chatOpen.value && chatExpanded.value,
  ],
  ([loaded, projectId, activePath, image, chatFull]) => {
    // 文档被重置（切项目 / 重载项目）后允许再次自动打开
    if (!loaded) {
      autoOpened.value = false
      return
    }
    if (!projectId || autoOpened.value) return
    if (activePath || image || chatFull) return
    const path = firstDocPath()
    if (!path) return
    autoOpened.value = true
    openDoc(path)
  },
  { immediate: true },
)

watch(
  [() => props.projectId, () => store.projectId, () => store.docsLoaded],
  ([projectId, storeProjectId, loaded]) => {
    if (!projectId || loaded) return
    if (storeProjectId && storeProjectId !== projectId) return
    void store.loadDocs(projectId)
  },
  { immediate: true },
)
</script>

<template>
  <div class="docs" :class="{ 'is-chat-expanded': chatOpen && chatExpanded }">
    <aside
      class="docs__sidebar"
      :class="{ 'is-collapsed': sidebarCollapsed, 'is-resizing': isResizing }"
      :style="{ width: sidebarCollapsed ? '0px' : `${sidebarWidth}px` }"
      :aria-hidden="sidebarCollapsed"
    >
      <div class="docs__sidebar-content" :style="{ width: `${sidebarWidth}px` }">
        <DocsSidebarHeader />
        <div class="docs__tree" @contextmenu.prevent="store.openTreeMenu($event, null)">
          <div v-if="store.loadingDocs" class="docs__hint">加载中…</div>
          <DocsTree
            v-else
            :nodes="store.docsTree"
            :active-image="activeImage"
            @open-image="openImage"
            @open-doc="openDoc"
            @init-repo="initRepo"
          />
        </div>
      </div>
    </aside>

    <div
      class="docs-splitter"
      :class="{ 'is-collapsed': sidebarCollapsed }"
      role="separator"
      aria-orientation="vertical"
      :aria-valuemin="MIN_SIDEBAR_WIDTH"
      :aria-valuemax="MAX_SIDEBAR_WIDTH"
      :aria-valuenow="sidebarWidth"
      :aria-hidden="sidebarCollapsed"
      :tabindex="sidebarCollapsed ? -1 : 0"
      @pointerdown.prevent="startResize"
      @keydown="handleResizeKey"
    />

    <Transition name="docs-capsule">
      <button
        v-if="sidebarCollapsed"
        type="button"
        class="docs-capsule"
        title="展开文档目录"
        aria-label="展开文档目录"
        @click="expandSidebar"
      >
        <ChevronRight :size="12" />
      </button>
    </Transition>

    <section class="docs__main">
      <template v-if="activeImage">
        <div class="docs-toolbar">
          <button
            type="button"
            class="docs-toolbar__home"
            :class="{ 'is-active': chatOpen }"
            :title="chatOpen ? '隐藏 AI 助手' : '打开 AI 助手'"
            @click="toggleChat"
          >
            <Bot :size="14" />
            AI 助手
          </button>
          <span class="docs-toolbar__divider" aria-hidden="true" />
          <span class="docs-toolbar__crumb">{{ activeImage }}</span>
        </div>
        <div class="docs__image">
          <img :src="rawImageUrl(projectId, activeImage)" :alt="basename(activeImage)" />
        </div>
      </template>

      <template v-else-if="store.docsActivePath">
        <div class="docs-toolbar">
          <button
            type="button"
            class="docs-toolbar__home"
            :class="{ 'is-active': chatOpen }"
            :title="chatOpen ? '隐藏 AI 助手' : '打开 AI 助手'"
            @click="toggleChat"
          >
            <Bot :size="14" />
            AI 助手
          </button>
          <span class="docs-toolbar__divider" aria-hidden="true" />
          <span class="docs-toolbar__crumb">{{ breadcrumb }}</span>
          <span v-if="dirty" class="docs-toolbar__dirty" aria-hidden="true" />
          <div class="docs-toolbar__actions">
            <button
              v-if="dirty"
              type="button"
              class="docs-toolbar__save"
              @click="store.saveDocFile()"
            >
              保存
            </button>
            <div class="docs-switch" role="group" aria-label="文档视图">
              <button
                type="button"
                class="docs-switch__item"
                :class="{ 'is-active': mode === 'preview' }"
                @click="mode = 'preview'"
              >
                预览
              </button>
              <button
                type="button"
                class="docs-switch__item"
                :class="{ 'is-active': mode === 'edit' }"
                @click="mode = 'edit'"
              >
                编辑
              </button>
            </div>
          </div>
        </div>

        <div v-if="store.docsActiveLoading" class="docs__hint">加载中…</div>
        <div v-else class="docs__content" @contextmenu.capture.prevent.stop="openContextMenu">
          <DocPreview
            v-if="mode === 'preview'"
            :content="store.docsActiveContent"
            :path="store.docsActivePath ?? ''"
            :project-id="projectId"
            :full-width="fullWidth"
            :anchor="docAnchor"
            @open-link="openDocLink"
            @anchor-done="docAnchor = ''"
          />
          <div
            v-else
            class="docs-editor"
            @paste="handlePaste"
            @dragover.prevent
            @drop.prevent="handleDrop"
          >
            <MonacoEditor
              ref="editorRef"
              scope="docs"
              :path="store.docsActivePath ?? ''"
              :language="language"
              :model-value="store.docsActiveContent"
              @update:model-value="handleUpdate"
              @save="store.saveDocFile()"
            />
          </div>
        </div>
      </template>

      <div v-else class="docs__empty">
        <button type="button" class="docs__primary" @click="createDoc">
          新建文档
        </button>
        <button v-if="!chatOpen" type="button" class="docs__secondary" @click="toggleChat">
          <Bot :size="14" />
          打开 AI 助手
        </button>
      </div>
    </section>

    <Transition v-bind="collapseWidth">
      <AiChatPanel
        v-if="chatOpen"
        :project-id="projectId"
        scope="docs"
        :expanded="chatExpanded"
        @expand="chatExpanded = true"
        @restore="chatExpanded = false"
        @close="chatOpen = false"
        @open-file="openAgentFile"
        @open-diff="openAgentDiff"
      />
    </Transition>

    <Teleport to="body">
      <div
        v-if="contextMenu"
        class="docs-menu"
        role="menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
        @contextmenu.prevent
      >
        <button
          type="button"
          class="docs-menu__item"
          :class="{ 'is-active': mode === 'preview' }"
          role="menuitem"
          @click="setMode('preview')"
        >
          <Check v-if="mode === 'preview'" :size="13" />
          <span v-else class="docs-menu__check" />
          预览模式
        </button>
        <button
          type="button"
          class="docs-menu__item"
          :class="{ 'is-active': mode === 'edit' }"
          role="menuitem"
          @click="setMode('edit')"
        >
          <Check v-if="mode === 'edit'" :size="13" />
          <span v-else class="docs-menu__check" />
          编辑模式
        </button>
        <div class="docs-menu__separator" />
        <button type="button" class="docs-menu__item" role="menuitem" @click="toggleWidth">
          <span class="docs-menu__check" />
          {{ fullWidth ? '页宽固定' : '页宽不固定' }}
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.docs {
  display: flex;
  flex: 1;
  min-height: 0;
  background: var(--bg);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.docs__sidebar {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  overflow: hidden;
  min-height: 0;
  transition: width 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.docs__sidebar-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  border-right: 1px solid var(--border);
  transition: opacity 180ms ease;
}

.docs__sidebar.is-collapsed .docs__sidebar-content {
  opacity: 0;
  pointer-events: none;
}

/* 拖动调整宽度时关闭宽度过渡，仅在收起/展开时播放动画 */
.docs__sidebar.is-resizing {
  transition: none;
}

.docs-splitter {
  position: relative;
  z-index: 5;
  flex-shrink: 0;
  width: 0;
  cursor: col-resize;
  touch-action: none;
}

/* 拖拽热区以绝对定位覆盖在分界线上，不占据布局宽度 */
.docs-splitter::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -4px;
  width: 8px;
}

.docs-splitter::after {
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

.docs-splitter:hover::after,
.docs-splitter:focus-visible::after {
  background: var(--accent);
}

.docs-splitter.is-collapsed {
  pointer-events: none;
}

.docs-splitter.is-collapsed::after {
  opacity: 0;
}

.docs-splitter:focus-visible {
  outline: none;
}

/* 收起目录后的返回胶囊：固定在屏幕左侧，仅露出带右箭头的右半部分 */
.docs-capsule {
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

.docs-capsule:hover {
  border-color: var(--accent-hover);
  background: var(--accent-hover);
  transform: translate(-35%, -50%);
}

.docs-capsule:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
}

.docs-capsule-enter-active,
.docs-capsule-leave-active {
  transition:
    opacity 180ms ease,
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.docs-capsule-enter-from,
.docs-capsule-leave-to {
  opacity: 0;
  transform: translate(-90%, -50%);
}

@media (prefers-reduced-motion: reduce) {
  .docs__sidebar,
  .docs__sidebar-content,
  .docs-capsule,
  .docs-capsule-enter-active,
  .docs-capsule-leave-active {
    transition: none;
  }
}

.docs__tree {
  flex: 1;
  min-height: 0;
  padding: 2px 0 8px;
  overflow-y: auto;
}

.docs__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--surface);
}

.docs-toolbar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 12px 0 16px;
  border-bottom: 1px solid var(--border);
}

.docs-toolbar__crumb {
  flex: 1;
  overflow: hidden;
  font-size: 12px;
  color: var(--text-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.docs-toolbar__home {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.docs-toolbar__home:hover {
  background: var(--surface-hover);
  color: var(--text);
}

.docs-toolbar__home:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.docs-toolbar__divider {
  flex-shrink: 0;
  width: 1px;
  height: 14px;
  background: var(--border);
}

.docs-toolbar__dirty {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--danger);
}

.docs-toolbar__actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
}

.docs-toolbar__save {
  height: 22px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.docs-toolbar__save:hover {
  background: var(--surface-hover);
}

.docs-switch {
  display: flex;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
}

.docs-switch__item {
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

.docs-switch__item.is-active {
  background: var(--surface-hover);
  color: var(--text);
  font-weight: 500;
}

.docs-toolbar__save:focus-visible,
.docs-switch__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.docs-editor {
  display: flex;
  flex: 1;
  min-height: 0;
}

.docs__content {
  display: flex;
  flex: 1;
  min-height: 0;
}

.docs-menu {
  position: fixed;
  z-index: 150;
  min-width: 168px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  box-shadow: var(--shadow-2);
  font-family: 'Inter', -apple-system, 'Segoe UI', 'PingFang SC', sans-serif;
}

.docs-menu__item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.docs-menu__item:hover {
  background: var(--surface-hover);
}

.docs-menu__item.is-active {
  font-weight: 500;
}

.docs-menu__item:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.docs-menu__check {
  display: inline-flex;
  flex-shrink: 0;
  width: 13px;
  height: 13px;
}

.docs-menu__separator {
  height: 1px;
  margin: 4px 0;
  background: var(--border);
}

.docs__image {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 0;
  padding: 24px;
  overflow: auto;
  background: var(--bg);
}

.docs__image img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 4px;
}

.docs__hint {
  padding: 24px 16px;
  color: var(--text-muted);
  font-size: 13px;
}

.docs__empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 0;
}

/* 对话面板全宽模式：隐藏文档区，仅保留目录与对话面板（与代码页一致） */
.docs.is-chat-expanded .docs__main {
  display: none;
}

.docs__secondary {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.docs__secondary:hover {
  background: var(--surface-hover);
}

.docs-toolbar__home.is-active {
  background: var(--surface-hover);
  color: var(--text);
}

.docs__primary {
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.docs__primary:hover {
  background: var(--surface-hover);
}

.docs__primary:active {
  background: var(--surface-active);
}

.docs__primary:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@media (prefers-reduced-motion: reduce) {
  .docs-toolbar__save,
  .docs-switch__item,
  .docs__primary {
    transition: none;
  }
}
</style>
