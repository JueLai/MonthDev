<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Bot, ChevronRight, Cloud, FileText, ShieldCheck } from 'lucide-vue-next'
import type { FileNode } from '../../types/editor'
import type { DocSource } from '../../stores/editor'
import DocPreview from './DocPreview.vue'
import DocsRemoteDialog from './DocsRemoteDialog.vue'
import DocsSidebarHeader from './DocsSidebarHeader.vue'
import DocsTree from './DocsTree.vue'
import MonacoEditor from '../editor/MonacoEditor.vue'
import AiChatPanel from '../aichat/AiChatPanel.vue'
import UiContextMenu from '../ui/UiContextMenu.vue'
import { SEPARATOR, type UiMenuEntry } from '../ui/contextMenu'
import { getErrorMessage } from '../../api/client'
import { rawImageUrl, uploadDocAsset } from '../../api/docs'
import { useEditorStore } from '../../stores/editor'
import { useIdePrefsStore } from '../../stores/idePrefs'
import { useToastStore } from '../../stores/toast'
import { DOC_EXTENSIONS, categoryLabel, extensionOf } from '../../utils/docs'
import { detectLanguage, isImageFile } from '../../utils/language'
import { collapseWidth } from '../../utils/collapse'
import { basename, dirname, relativePath } from '../../utils/path'
import { previewCopyItems, runPreviewCopy } from '../../utils/previewMenu'
import { registerTextEditMenuExtra } from '../../utils/globalContextMenu'
import { writeClipboard } from '../../utils/clipboard'
import { imageMarkdown } from '../../utils/markdownEdit'

const props = defineProps<{
  projectId: string
}>()

const store = useEditorStore()
const idePrefs = useIdePrefsStore()
const toast = useToastStore()

/** 「允许四月访问用户文档」：与设置面板里的同一项是同一个偏好字段 */
const allowDocsAgentUserDocs = computed({
  get: () => idePrefs.prefs.allowDocsAgentUserDocs,
  set: (value: boolean) => idePrefs.setPref('allowDocsAgentUserDocs', value),
})

const mode = ref<'preview' | 'edit'>('preview')
/** 当前操作的文档块：新建 / 右键菜单等默认作用在该块上 */
const sidebarBlock = ref<DocSource>('project')
const remoteOpen = ref(false)
/** AI 面板：与代码页一致地停靠在右侧，与文档并排显示 */
const chatOpen = ref(true)
/** 对话面板全宽模式：隐藏文档区，仅保留目录与对话面板 */
const chatExpanded = ref(false)
const fullWidth = ref(false)
const contextMenu = ref<{ x: number; y: number; selection: string } | null>(null)
const activeImage = ref<string | null>(null)
const editorRef = ref<{ insertSnippet: (text: string) => void } | null>(null)
/** 预览区（可编辑状态）：上传完的图片从光标处插回去 */
const previewRef = ref<{ insertMarkdown: (text: string) => void } | null>(null)
const chatRef = ref<InstanceType<typeof AiChatPanel> | null>(null)
/** 跨文档跳转后要对齐的锚点，预览完成滚动后清空 */
const docAnchor = ref('')

/** 文档侧栏宽度：与代码页文件树一致，可拖动调整，拖到阈值以下自动收起 */
const MIN_SIDEBAR_WIDTH = 200
const MAX_SIDEBAR_WIDTH = 380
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

  const source = store.docSourceOf(path)
  const repo = store.docRepoOfPath(path)
  const relative = store.docPathWithinRepo(path)
  const parts = relative.split('/').filter(Boolean)
  const items: string[] = []
  if (source === 'user') items.push('用户文档')
  else if (repo && repo.path) items.push(repo.name)
  if (parts.length) items.push(categoryLabel(parts[0]), ...parts.slice(1))
  return items.join(' / ')
})
/** 当前文档所在的项目：用户文档是隐藏项目，项目文档是当前项目 */
const activeDocProjectId = computed(() =>
  store.docsActivePath ? store.docProjectIdOf(store.docsActivePath) : props.projectId,
)
/** 当前文档的仓库相对路径（DocPreview 解析相对图片 / 链接用，不带来源前缀） */
const activeDocPath = computed(() => (store.docsActivePath ? store.docPathOf(store.docsActivePath) : ''))
const dirty = computed(() => store.docsDirty)
const language = computed(() =>
  store.docsActivePath ? detectLanguage(store.docsActivePath) : 'plaintext',
)

function toggleChat() {
  chatOpen.value = !chatOpen.value
}

/** 文档树右键「添加到引用」：把文档加入文档助手的引用列表，面板未打开时自动打开 */
async function addReference(path: string) {
  chatOpen.value = true
  await nextTick()
  chatRef.value?.referenceFile(path)
}

defineExpose({ addReference })

watch(chatOpen, (open) => {
  if (!open) chatExpanded.value = false
})

function openImage(path: string) {
  activeImage.value = toDocKey(path)
}

/** 把不带前缀的文档路径当作项目文档；已带前缀的原样返回 */
function toDocKey(raw: string): string {
  if (raw.startsWith('project:') || raw.startsWith('user:')) return raw
  return store.docKeyOf('project', raw)
}

/** 图片预览的地址：图片可能属于项目文档，也可能是用户文档 */
const activeImageUrl = computed(() => {
  const target = store.docApiTarget(activeImage.value ?? '')
  return rawImageUrl(target.projectId, target.path)
})

function openDoc(path: string) {
  activeImage.value = null
  mode.value = 'preview'
  docAnchor.value = ''
  void store.openDocFile(toDocKey(path))
}

/** 文档预览里点击链接：文档链接在应用内跳转，图片直接开大图 */
function openDocLink(payload: { path: string; anchor?: string }) {
  const value = payload.path.trim()
  if (!value) return
  // 链接是相对当前文档解析出来的，跟当前文档同一个来源
  const key =
    store.docSourceOf(store.docsActivePath ?? 'project:') === 'user'
      ? store.docKeyOf('user', value)
      : toDocKey(value)
  if (isImageFile(key)) {
    openImage(key)
    return
  }
  openDoc(key)
  // openDoc 会清空锚点，这里在它之后再设回来，预览渲染完成后自动滚动
  docAnchor.value = payload.anchor ?? ''
}

/** 文档页 AI 的工具结果里点开的文件：图片看大图，其余打开到文档编辑器（非文档只读查看） */
function openAgentFile(path: string) {
  const value = path.trim()
  if (!value) return
  const key = toDocKey(value)
  if (isImageFile(key)) {
    openImage(key)
    return
  }
  activeImage.value = null
  void store.openDocFile(key)
}

/** 文档页 AI 改写文件的 diff：直接打开该文档的编辑区查看 */
async function openAgentDiff(payload: { path: string }) {
  const value = payload.path.trim()
  if (!value) return
  activeImage.value = null
  await store.openDocFile(toDocKey(value))
  // 等 docsActivePath 的 watch 跑完（它会把模式重置为预览），再切到编辑模式
  await nextTick()
  mode.value = 'edit'
}

async function initRepo(repo: string) {
  await store.initDocsStructure(repo)
}

function openContextMenu(event: MouseEvent) {
  // 可编辑预览里右键交给全局编辑菜单（撤销 / 剪切 / 复制 / 粘贴），不再叠第二套菜单
  if ((event.target as HTMLElement | null)?.closest('.doc-preview__body.is-editable')) return
  contextMenu.value = {
    x: event.clientX,
    y: event.clientY,
    // 选区不是响应式的，右键当场记下
    selection: window.getSelection()?.toString() ?? '',
  }
}

function closeContextMenu() {
  contextMenu.value = null
}

/**
 * 可编辑预览区的右键：与全局编辑菜单合成一套（编辑项在前，文档页这些接在后面），
 * 不再弹两套菜单。复制选中用编辑菜单自带的「复制」，这里补上复制全文与模式 / 页宽。
 */
function runDocsEditMenuExtra(key: string): boolean {
  if (key === 'copy-all') {
    if (!store.docsActiveContent.trim()) return false
    void writeClipboard(store.docsActiveContent)
    toast.success('已复制全文')
    return true
  }
  if (key === 'preview') mode.value = 'preview'
  else if (key === 'edit') mode.value = 'edit'
  else if (key === 'width') fullWidth.value = !fullWidth.value
  else return false
  return true
}

const unregisterEditMenuExtra = registerTextEditMenuExtra(() => ({
  items: [
    {
      key: 'copy-all',
      label: '复制全文',
      icon: FileText,
      disabled: !store.docsActiveContent.trim(),
    },
    SEPARATOR,
    { key: 'preview', label: '预览模式', checked: mode.value === 'preview' },
    { key: 'edit', label: '编辑模式', checked: mode.value === 'edit' },
    SEPARATOR,
    { key: 'width', label: '固定页宽', checked: fullWidth.value },
  ],
  run: runDocsEditMenuExtra,
}))

/** 文档区右键菜单：预览区复制 + 预览/编辑模式与页宽（与全站同一套 UiContextMenu） */
const contextMenuItems = computed<UiMenuEntry[]>(() => [
  ...previewCopyItems(contextMenu.value?.selection ?? '', store.docsActiveContent),
  { key: 'preview', label: '预览模式', checked: mode.value === 'preview' },
  { key: 'edit', label: '编辑模式', checked: mode.value === 'edit' },
  SEPARATOR,
  { key: 'width', label: '固定页宽', checked: fullWidth.value },
])

function handleContextMenuSelect(key: string) {
  const copied = runPreviewCopy(key, contextMenu.value?.selection ?? '', store.docsActiveContent)
  if (copied) {
    toast.success(copied)
    return
  }
  if (key === 'preview') mode.value = 'preview'
  else if (key === 'edit') mode.value = 'edit'
  else if (key === 'width') fullWidth.value = !fullWidth.value
}

onBeforeUnmount(() => {
  stopSidebarResize?.()
  unregisterEditMenuExtra()
})

function handleUpdate(value: string) {
  if (store.docsActivePath) store.updateDocContent(store.docsActivePath, value)
}

/** 当前操作块跟着打开的文档走（在用户文档里点开一篇 → 块切到用户文档） */
watch(
  () => store.docsActivePath,
  (path) => {
    if (path) sidebarBlock.value = store.docSourceOf(path)
  },
)

/** 用户文档块是否正开着内联新建输入框（为空时不能把树整个藏掉，否则输入框无处渲染） */
const creatingInUserDocs = computed(() => {
  const state = store.entryDialog
  if (!state || state.kind !== 'docs' || state.mode === 'rename') return false
  return (state.parent ?? '') === store.docRootKey('user')
})

function createDoc() {
  store.openCreateDialog(store.docRootKey(sidebarBlock.value), 'file', 'docs')
}

async function insertImages(files: File[]) {
  const docPath = store.docsActivePath
  if (!docPath) return

  const owner = store.docOwnerOf(docPath)
  const target = store.docApiTarget(docPath)
  const repo = owner?.repo.path ?? ''

  for (const file of files) {
    try {
      const asset = await uploadDocAsset(target.projectId, repo, file)
      const relative = relativePath(dirname(target.path), asset.path)
      const snippet = imageMarkdown(basename(asset.path), relative)
      // 预览模式下预览区自己插到光标处，编辑模式插到 Monaco
      if (mode.value === 'preview') previewRef.value?.insertMarkdown(snippet)
      else editorRef.value?.insertSnippet(snippet)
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
  return walk(store.docsTree)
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
        <DocsSidebarHeader v-model:block="sidebarBlock" />
        <div class="docs__tree">
          <div v-if="store.loadingDocs" class="docs__hint">加载中…</div>
          <template v-else>
            <!-- 项目文档块 -->
            <section class="docs-block">
              <header
                class="docs-block__head"
                :class="{ 'is-active': sidebarBlock === 'project' }"
              >
                <button
                  type="button"
                  class="docs-block__title"
                  title="当前项目的文档（项目文档目录与文档库）"
                  @click="sidebarBlock = 'project'"
                >
                  项目文档
                </button>
              </header>
              <div
                class="docs-block__body"
                @contextmenu.prevent="store.openTreeMenu($event, null, store.docRootKey('project'))"
              >
                <DocsTree
                  :nodes="store.projectDocsTree"
                  :active-image="activeImage"
                  @open-image="openImage"
                  @open-doc="openDoc"
                  @init-repo="initRepo"
                />
              </div>
            </section>

            <!-- 用户文档块（本地文档库，平铺） -->
            <section class="docs-block">
              <header
                class="docs-block__head"
                :class="{ 'is-active': sidebarBlock === 'user' }"
              >
                <button
                  type="button"
                  class="docs-block__title"
                  title="存在本地的用户文档库（不随项目切换）"
                  @click="sidebarBlock = 'user'"
                >
                  用户文档
                </button>
                <button
                  type="button"
                  class="docs-block__action"
                  role="switch"
                  :aria-checked="allowDocsAgentUserDocs"
                  :title="
                    allowDocsAgentUserDocs
                      ? '已允许四月读写用户文档，点击关闭'
                      : '开启后四月可读写用户文档'
                  "
                  :aria-label="'允许四月访问用户文档'"
                  :class="{ 'is-on': allowDocsAgentUserDocs }"
                  @click="allowDocsAgentUserDocs = !allowDocsAgentUserDocs"
                >
                  <ShieldCheck :size="13" />
                </button>
                <button
                  type="button"
                  class="docs-block__action"
                  title="用户文档远程仓库"
                  aria-label="用户文档远程仓库"
                  :disabled="!store.userDocsProjectId"
                  @click="remoteOpen = true"
                >
                  <Cloud :size="13" />
                </button>
              </header>
              <div
                class="docs-block__body"
                @contextmenu.prevent="store.openTreeMenu($event, null, store.docRootKey('user'))"
              >
                <!-- 用户文档块是平铺的，没有仓库节点：把内联新建/重命名的父路径定在块根上 -->
                <DocsTree
                  :nodes="store.userDocsTree"
                  :parent-path="store.docRootKey('user')"
                  :active-image="activeImage"
                  @open-image="openImage"
                  @open-doc="openDoc"
                  @init-repo="initRepo"
                />
                <div v-if="!store.userDocsTree.length && !creatingInUserDocs" class="docs__hint">
                  用户文档库为空
                </div>
              </div>
            </section>
          </template>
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
          <img :src="activeImageUrl" :alt="basename(activeImage)" />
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
                title="预览（可直接在渲染结果上编辑）"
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
        <div v-else class="docs__content" @contextmenu.prevent="openContextMenu">
          <DocPreview
            v-if="mode === 'preview'"
            ref="previewRef"
            :content="store.docsActiveContent"
            :path="activeDocPath"
            :project-id="activeDocProjectId"
            :full-width="fullWidth"
            :anchor="docAnchor"
            editable
            @update:content="handleUpdate"
            @save="store.saveDocFile()"
            @paste-images="insertImages"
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
        ref="chatRef"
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

    <UiContextMenu
      :visible="Boolean(contextMenu)"
      :x="contextMenu?.x ?? 0"
      :y="contextMenu?.y ?? 0"
      :items="contextMenuItems"
      @select="handleContextMenuSelect"
      @close="closeContextMenu()"
    />

    <DocsRemoteDialog
      v-if="store.userDocsProjectId"
      v-model:visible="remoteOpen"
      :project-id="store.userDocsProjectId"
      :local-path="store.userDocsPath"
    />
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

/* 文档树分两块：项目文档 / 用户文档 */
.docs-block + .docs-block {
  margin-top: 6px;
}

.docs-block__head {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px 0 6px;
}

.docs-block__title {
  flex: 1;
  min-width: 0;
  padding: 2px 6px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-align: left;
  cursor: pointer;
  transition:
    color 150ms ease,
    background-color 150ms ease;
}

.docs-block__title:hover {
  background: var(--surface-hover);
  color: var(--text);
}

/* 当前块：文字提亮，提醒新建/右键目标落在哪一块 */
.docs-block__head.is-active .docs-block__title {
  color: var(--text);
}

.docs-block__action {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.docs-block__action:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.docs-block__action:disabled {
  opacity: 0.5;
  cursor: default;
}

/* 开启态：强调色，一眼看出允许四月访问用户文档 */
.docs-block__action.is-on {
  color: var(--accent);
}

.docs-block__body {
  min-width: 0;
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
