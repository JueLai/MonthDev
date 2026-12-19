<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Bot, Check } from 'lucide-vue-next'
import DocPreview from './DocPreview.vue'
import DocsAiChat from './DocsAiChat.vue'
import DocsSidebarHeader from './DocsSidebarHeader.vue'
import DocsTree from './DocsTree.vue'
import MonacoEditor from '../editor/MonacoEditor.vue'
import { getErrorMessage } from '../../api/client'
import { rawImageUrl, uploadDocAsset } from '../../api/docs'
import { useEditorStore } from '../../stores/editor'
import { useToastStore } from '../../stores/toast'
import { categoryLabel } from '../../utils/docs'
import { detectLanguage } from '../../utils/language'
import { basename, dirname, relativePath } from '../../utils/path'

const props = defineProps<{
  projectId: string
}>()

const store = useEditorStore()
const toast = useToastStore()

const mode = ref<'preview' | 'edit'>('preview')
const chatOpen = ref(true)
const fullWidth = ref(false)
const contextMenu = ref<{ x: number; y: number } | null>(null)
const activeImage = ref<string | null>(null)
const editorRef = ref<{ insertSnippet: (text: string) => void } | null>(null)

const breadcrumb = computed(() => {
  const path = store.docsActivePath
  if (!path) return ''

  const repo = store.docRepoOfPath(path)
  const relative = repo ? path.slice(repo.docs_root.length).replace(/^\//, '') : path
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

function openChat() {
  chatOpen.value = true
  activeImage.value = null
}

function openImage(path: string) {
  chatOpen.value = false
  activeImage.value = path
}

function openDoc(path: string) {
  chatOpen.value = false
  activeImage.value = null
  mode.value = 'preview'
  void store.openDocFile(path)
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
    mode.value = 'preview'
    chatOpen.value = !path
  },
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
  <div class="docs">
    <aside class="docs__sidebar">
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
    </aside>

    <section class="docs__main">
      <DocsAiChat v-if="chatOpen" />

      <template v-else-if="activeImage">
        <div class="docs-toolbar">
          <button
            type="button"
            class="docs-toolbar__home"
            title="返回 AI 助手"
            @click="openChat"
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
            title="返回 AI 助手"
            @click="openChat"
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
      </div>
    </section>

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
  width: 240px;
  min-height: 0;
  border-right: 1px solid var(--border);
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
  align-items: center;
  justify-content: center;
  min-height: 0;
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
